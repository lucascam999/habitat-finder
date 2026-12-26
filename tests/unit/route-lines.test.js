import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDataset } from '../../src/data.js';
import { offlinePlan } from '../../src/offline.js';
import { createRouteLines, hasLines, lightSchema, optionBounds } from '../../src/route-lines.js';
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

// Made up: two walks and what the network and the saved copy hold.
const src = [{ title: 'Made up', url: 'https://example.org', checked: '2026-12-26' }];
const walk = (id, options = ['a']) => ({
  id, sources: src,
  options: options.map((x) => ({ id: x, label: 'Loop', mode: 'walk', pick: 'main', summary: 'A loop.', return: 'loop', lengthKm: 1, climbM: 5, steepestPct: 3, level: 'easy', surface: {}, habitatMix: {}, path: [[-33, 151], [-33.01, 151.01]], profile: [[0, 5], [30, 6]] }))
});
function setup({ net = {}, saved = null, online = true } = {}) {
  const routes = new Map(['one', 'two'].map((id) => [id, slimRoute(walk(id))]));
  const asked = [];
  let opened = 0;
  const state = { online, net };
  const lines = createRouteLines({
    routes, schema, online: () => state.online,
    get: async (url) => { asked.push(url); const id = url.match(/([^/]+)\.json$/)[1]; if (!state.net[id]) throw new Error('no signal'); return state.net[id]; },
    savedFile: async () => { opened++; return saved && { routes: saved }; }
  });
  return { routes, asked, lines, state, opened: () => opened };
}

test('a line is fetched once, when asked for, and only for that spot', async () => {
  const { lines, asked, routes, opened } = setup({ net: { one: walk('one') } });
  assert.equal(lines.whole('one'), null);
  assert.equal(lines.bounds('one').length, 1);
  assert.deepEqual(await Promise.all([lines.load('one'), lines.load('one')]), [true, true]);
  assert.equal(await lines.load('one'), true);
  assert.deepEqual(asked, ['records/routes/one.json']);
  assert.equal(opened(), 0);
  assert.equal(routes.get('one').options[0].path.length, 2);
  assert.ok(!lines.has('two'));
  assert.equal(await lines.load('not-a-spot'), true, 'nothing to fetch');
});

test('with no signal every line comes from the saved copy, read once', async () => {
  const { lines, asked, opened } = setup({ saved: [walk('one'), walk('two')], online: false });
  await lines.loadAll(['one', 'two', 'one']);
  assert.ok(lines.has('one') && lines.has('two'));
  assert.deepEqual(asked, []);
  assert.equal(opened(), 1);
});

test('signal that drops half way falls back to the saved copy', async () => {
  const { lines } = setup({ saved: [walk('one')] });
  assert.equal(await lines.load('one'), true);
});

test('no signal and no copy says so, and works on the next try', async () => {
  const { lines, state } = setup({ online: false });
  assert.equal(await lines.load('one'), false);
  assert.ok(!lines.has('one'));
  Object.assign(state, { online: true, net: { one: walk('one') } });
  assert.equal(await lines.load('one'), true);
});

test('a broken file, or one for other route options, is never drawn', async () => {
  const bad = walk('one');
  delete bad.options[0].path;
  assert.equal(await setup({ net: { one: bad } }).lines.load('one'), false);
  assert.equal(await setup({ net: { one: walk('one', ['b']) } }).lines.load('one'), false);
  assert.equal(await setup({ net: { one: walk('two') } }).lines.load('one'), false);
});
