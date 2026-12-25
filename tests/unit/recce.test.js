import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchemas, readJson } from './helpers.js';
import { validate } from '../../src/validate.js';
import { applyChanges, issueLink, makeRecord, mergeRecce, parseIssue, pathKm, recordProblems, simplify, threatenedNamed, tidyStore } from '../../src/recce-core.js';
import { ingest } from '../../scripts/recce-ingest.mjs';

const spot = readJson('tests/fixtures/good/spots.json').spots[0];
const schema = loadSchemas().recce;
const park = (over = {}) => ({ ...makeRecord({ id: 'parking-1', spotId: spot.id, kind: 'parking', name: 'Side of the road', at: { lat: -33.701234567, lng: 151.1 }, signs: 'none-seen', via: 'map', seenOn: '2026-12-23' }), ...over });
const species = [{ commonName: "Test's Broad-headed Snake", scientificName: 'Testus fakus', threatened: true }, { commonName: 'Common Test Frog', scientificName: 'Rana testa' }];
const issue = (number, add, remove = [], over = {}) => ({ number, title: number % 2 ? 'Spot details: 1 change' : 'Recce: 1 change', user: { login: 'owner' }, body: new URL(issueLink(add, remove).url).searchParams.get('body'), ...over });
const run = (issues, recce = []) => ingest(issues, { recce, spots: [spot], species, schema, owner: 'owner' });

test('records from the panel pass the schema', () => {
  assert.deepEqual(validate(park(), schema.$defs.record, schema), []);
  assert.equal(park().lat, -33.70123);
  const road = makeRecord({ id: 'road-1', spotId: spot.id, kind: 'road', name: ' ', path: [[-33.7, 151.1], [-33.71, 151.11]], via: 'gps', seenOn: '2026-12-23' });
  assert.deepEqual(validate(road, schema.$defs.record, schema), []);
  assert.deepEqual(recordProblems(road, spot), []);
});

test('a note far from its spot, or the wrong shape, is refused', () => {
  assert.match(recordProblems(park({ lat: -35 }), spot)[0], /km from the spot/);
  assert.match(recordProblems(park({ kind: 'road' }), spot)[0], /needs a path/);
  assert.match(recordProblems(park(), undefined)[0], /not found/);
});

test('a long recorded drive is thinned but keeps its ends and length', () => {
  const path = Array.from({ length: 2000 }, (_, i) => [-33.7 + i * 0.00002, 151.1 + Math.sin(i / 90) * 0.004]);
  const out = simplify(path);
  assert.ok(out.length <= 60 && out.length > 10, String(out.length));
  assert.deepEqual([out[0], out.at(-1)], [path[0], path.at(-1)]);
  assert.ok(Math.abs(pathKm(out) - pathKm(path)) / pathKm(path) < 0.05);
});

test('phone changes sit on top of live notes until they are live', () => {
  const live = [park(), park({ id: 'parking-2' })];
  const edited = park({ name: 'Edited' });
  const store = { records: [edited, park({ id: 'parking-3' })], removed: ['parking-2'] };
  assert.deepEqual(mergeRecce(live, store).map((x) => [x.rec.id, x.rec.name, x.state]), [['parking-1', 'Edited', 'phone'], ['parking-3', 'Side of the road', 'phone']]);
  assert.deepEqual(tidyStore([edited], store), { records: [park({ id: 'parking-3' })], removed: [] });
});

test('the form link round trips and stays short enough for GitHub', () => {
  const many = Array.from({ length: 60 }, (_, i) => park({ id: `parking-${i}` }));
  const link = issueLink(many);
  assert.ok(link.url.length <= 7500);
  assert.equal(link.sent.length + link.left, 60);
  assert.equal(parseIssue(new URL(link.url).searchParams.get('body')).add.length, link.sent.length);
  assert.throws(() => parseIssue('nothing here'));
});

test('threatened species names are caught, others are not', () => {
  assert.equal(threatenedNamed('saw a tests broad headed snake here', species).length, 1);
  assert.equal(threatenedNamed('common test frog calling', species).length, 0);
});

test('ingest: adds, replaces and removes', () => {
  const out = run([issue(1, [park()]), issue(2, [park({ name: 'Newer' })], ['old'])], [park({ id: 'old' })]);
  assert.deepEqual(out.results.map((r) => r.ok), [true, true]);
  assert.deepEqual(out.recce.map((r) => [r.id, r.name]), [['parking-1', 'Newer']]);
  assert.equal(applyChanges(out.recce, { add: [], remove: ['parking-1'] }).length, 0);
});

test('ingest: ignores other people, refuses bad notes without stopping good ones', () => {
  const out = run([
    issue(1, [park()], [], { user: { login: 'someone-else' } }),
    issue(2, [park()], [], { title: 'A normal issue' }),
    issue(3, [park({ extra: 'x' })]),
    issue(4, [park({ name: 'Testus fakus under rock' })]),
    issue(5, [park({ spotId: 'nope' })]),
    issue(6, [], [], { body: null }),
    issue(7, [park({ id: 'fine' })])
  ]);
  assert.deepEqual(out.results.map((r) => [r.number, r.ok]), [[3, false], [4, false], [5, false], [6, false], [7, true]]);
  assert.deepEqual(out.recce.map((r) => r.id), ['fine']);
});
