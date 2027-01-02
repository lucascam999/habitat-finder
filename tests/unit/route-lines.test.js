import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDataset } from '../../src/data.js';
import { offlinePlan } from '../../src/offline.js';
import { createRouteLines, hasLines, learnLines, lightSchema, lineBlob, optionBounds, routeFile } from '../../src/route-lines.js';
import { groundText } from '../../src/scoring/why.js';
import { gateWalkInKm } from '../../src/scoring/site.js';
import { defaultOption, orderedOptions, outsideParking, routeStats } from '../../src/spot-detail.js';
import { slimRoute } from '../../scripts/records/slim-routes.mjs';
import { loadSchemas, readJson } from './helpers.js';

const schema = loadSchemas().routes;
const { routes } = readJson('data/routes.json');
const lightFile = readJson('data/routes-light.json');
const spots = readJson('data/spots.json').spots;
const byId = (list) => new Map(list.map((r) => [r.id, r]));

test('the light routes pass their checks, one for every route, with cruise lines kept', () => {
  const { records, issues } = checkDataset('routes', lightFile, lightSchema(schema));
  assert.deepEqual(issues, []);
  assert.deepEqual(records.map((r) => r.id), routes.map((r) => r.id));
  for (const [i, r] of routes.entries()) {
    assert.ok(hasLines(r), `${r.id}: a whole route has its sources`);
    assert.ok(!hasLines(records[i]), r.id);
    r.options.forEach((o, n) => {
      const slim = records[i].options[n];
      assert.equal(Boolean(slim.path), o.mode === 'cruise', `${r.id} ${o.id}`);
      assert.deepEqual(optionBounds(slim), optionBounds(o), `${r.id} ${o.id}`);
    });
  }
  assert.ok(checkDataset('routes', lightFile, schema).issues.length, 'a whole route still needs its lines');
});

test('scores, reasons and lists read the same from a light route', () => {
  const light = byId(lightFile.routes);
  const checks = byId(readJson('data/spot-habitat.json').checks);
  const numbers = (r) => orderedOptions(r).map((o) => routeStats(o));
  for (const r of routes) {
    const spot = spots.find((s) => s.id === r.id);
    const slim = light.get(r.id);
    assert.equal(defaultOption(slim)?.id, defaultOption(r)?.id);
    assert.deepEqual(numbers(slim), numbers(r));
    for (const g of ['frogs', 'snakes']) assert.equal(groundText(g, slim, checks.get(r.id)), groundText(g, r, checks.get(r.id)));
    assert.equal(gateWalkInKm(spot, spots, slim), gateWalkInKm(spot, spots, r));
    assert.deepEqual(outsideParking(spot, spots, slim), outsideParking(spot, spots, r));
  }
});

test('the saved map covers the same ground from a light route', () => {
  const few = spots.filter((_, i) => i % 9 === 0);
  assert.deepEqual(offlinePlan(few, byId(lightFile.routes)), offlinePlan(few, byId(routes)));
});

// Made up: two walks and what the network holds.
const src = [{ title: 'Made up', url: 'https://example.org', checked: '2026-12-26' }];
const walk = (id, options = ['a']) => ({
  id, sources: src,
  options: options.map((x) => ({ id: x, label: 'Loop', mode: 'walk', pick: 'main', summary: 'A loop.', return: 'loop', lengthKm: 1, climbM: 5, steepestPct: 3, level: 'easy', surface: {}, habitatMix: {}, path: [[-33, 151], [-33.01, 151.01]], profile: [[0, 5], [30, 6]] }))
});
function setup({ net = {} } = {}) {
  const routes = new Map(['one', 'two'].map((id) => [id, slimRoute(walk(id))]));
  const asked = [];
  const state = { net };
  const lines = createRouteLines({
    routes, schema,
    get: async (id) => { asked.push(id); if (!state.net[id]) throw new Error('no signal'); return state.net[id]; }
  });
  return { routes, asked, lines, state };
}

test('a line is fetched once, when asked for, and only for that spot', async () => {
  const { lines, asked, routes } = setup({ net: { one: walk('one') } });
  assert.equal(lines.whole('one'), null);
  assert.equal(lines.bounds('one').length, 1);
  assert.deepEqual(await Promise.all([lines.load('one'), lines.load('one')]), [true, true]);
  assert.equal(await lines.load('one'), true);
  assert.deepEqual(asked, ['one']);
  assert.equal(routes.get('one').options[0].path.length, 2);
  assert.ok(!lines.has('two'));
  assert.equal(await lines.load('not-a-spot'), true, 'nothing to fetch');
});

test('several spots are fetched once each, and one that fails is asked for once more', async () => {
  const { lines, asked } = setup({ net: { one: walk('one') } });
  await lines.loadAll(['one', 'two', 'one']);
  assert.ok(lines.has('one') && !lines.has('two'));
  assert.deepEqual(asked.sort(), ['one', 'two', 'two']);
});

test('no signal and no copy says so, and works on the next try', async () => {
  const { lines, state } = setup();
  assert.equal(await lines.load('one'), false);
  assert.ok(!lines.has('one'));
  Object.assign(state, { net: { one: walk('one') } });
  assert.equal(await lines.load('one'), true);
});

test('a broken file, or one for other route options, is never drawn', async () => {
  const bad = walk('one');
  delete bad.options[0].path;
  assert.equal(await setup({ net: { one: bad } }).lines.load('one'), false);
  assert.equal(await setup({ net: { one: walk('one', ['b']) } }).lines.load('one'), false);
  assert.equal(await setup({ net: { one: walk('two') } }).lines.load('one'), false);
});

test('a downloaded state with an older copy of a walk: the line comes from the website', async () => {
  const old = walk('one');
  const now = walk('one', ['a', 'b']);
  const moved = structuredClone(old);
  moved.options[0].path[1] = [-33.02, 151.02];
  for (const [fresh, n] of [[now, 2], [moved, 1]]) {
    const routes = new Map([['one', slimRoute(fresh)]]);
    const asked = [];
    let signal = true;
    const make = () => createRouteLines({ routes, schema, get: async (url, _, live = false) => { asked.push(live); if (live && !signal) throw new Error('no signal'); return live ? fresh : old; } });
    assert.equal(await make().load('one'), true);
    assert.deepEqual(asked, [false, true]);
    assert.deepEqual(routes.get('one').options.map((o) => o.path), fresh.options.map((o) => o.path));
    // No signal: the older line if it is for the same routes, else none.
    routes.set('one', slimRoute(fresh));
    signal = false;
    assert.equal(await make().load('one'), n === 1);
  }
});

test('a line is read out of its area\'s part, asks where it went after a new version, and last of all from a file of its own', async (t) => {
  const net = { a: 'xxONEyy', b: 'zONE2' };
  const asked = [];
  const was = globalThis.fetch;
  t.after(() => { globalThis.fetch = was; });
  globalThis.fetch = async (url, { headers }) => {
    const hash = String(url).match(/packs\/(.+)\.bin/)[1];
    asked.push(hash);
    if (!net[hash]) return new Response('', { status: 404 });
    const [from, to] = headers.Range.match(/\d+/g).map(Number);
    return new Response(net[hash].slice(from, to + 1), { status: 206 });
  };
  const files = [];
  const read = async (o = {}) => (await lineBlob('part-walk', { file: async (url) => { files.push(url); return new Blob(['own']); }, area: async () => ({ id: 'x', lines: { hash: 'b', at: { 'part-walk': [1, 4] } } }), ...o })).text();
  assert.equal(await read(), 'own', 'an area that does not say where its lines are');
  learnLines({ id: 'x', lines: { hash: 'a', at: { 'part-walk': [2, 3] } } });
  assert.equal(await read(), 'ONE');
  delete net.a; // a new version of the site went live
  assert.equal(await read(), 'ONE2');
  assert.deepEqual(asked, ['a', 'a', 'b']);
  delete net.b;
  assert.equal(await read({ area: async () => { throw new Error('no signal'); } }), 'own');
  assert.deepEqual(files, [routeFile('part-walk'), routeFile('part-walk')]);
});
