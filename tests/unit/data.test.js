import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { DATASETS, checkAll, checkDataset } from '../../src/data.js';
import { ROOT, loadFiles, loadSchemas } from './helpers.js';

const schemas = loadSchemas();

test('the shipped data/ files all pass with no issues', () => {
  const { issues } = checkAll(loadFiles('data'), schemas);
  assert.deepEqual(issues, []);
});

test('every schema record definition is usable by the validator', () => {
  for (const [name, schema] of Object.entries(schemas)) {
    assert.doesNotThrow(() => checkDataset(name, { schemaVersion: 1, [schema.file.key]: [{}] }, schema), name);
  }
});

test('good fixture: every record survives', () => {
  const { data, issues } = checkAll(loadFiles('tests/fixtures/good'), schemas);
  assert.deepEqual(issues, []);
  assert.deepEqual(data.spots.map((s) => s.id), ['test-gully-walk', 'test-park-cruise']);
});

test('a walk in a reserve that shuts at sunset stays listed; a cruise there does not', () => {
  const files = loadFiles('tests/fixtures/good');
  const access = JSON.parse(JSON.stringify(files.access));
  access.access.push({ ...access.access[0], id: 'test-sunset-reserve', closure: 'whole-park', nightWalkInLegal: false, roadCruiseLegal: false });
  const spots = JSON.parse(JSON.stringify(files.spots));
  const walk = spots.spots.find((s) => s.id === 'test-gully-walk');
  spots.spots = [{ ...walk, id: 'test-sunset-walk', accessId: 'test-sunset-reserve' }];
  const { data, issues } = checkAll({ ...files, access, spots }, schemas);
  assert.deepEqual(issues.filter((i) => i.id === 'test-sunset-walk'), []);
  assert.ok(data.spots.some((s) => s.id === 'test-sunset-walk'));
});

test('broken fixture: bad spots are dropped one by one, the good one survives', () => {
  const { data, issues } = checkAll(loadFiles('tests/fixtures/broken'), schemas);
  assert.deepEqual(data.spots.map((s) => s.id), ['test-gully-walk']);
  const byId = (id) => issues.filter((i) => i.id === id).map((i) => i.message).join(' | ');
  assert.match(byId('test-diurnal-night-target'), /diurnal and may only be a dusk target/);
  assert.match(byId('test-bad-schema'), /unknown key "colour"/);
  assert.match(byId('test-bad-schema'), /must be one of "likely", "possible", "occasional"/);
  assert.match(byId('test-illegal-walkin'), /openHoursOnly is for cruise roads/);
  assert.match(byId('test-wrong-tenure'), /tenure says "A private owner"/);
  assert.match(byId('test-far-parking'), /parking is .* km from the spot location/);
  assert.match(byId('test-cruise-off-road'), /road-cruise-only spot must have a public-road route/);
  assert.match(byId('test-private-land'), /must be one of true/);
  assert.match(byId('test-open-bush'), /walking-track/);
  assert.match(byId('test-cruise-in-sunset-reserve'), /allows no road cruise/);
});

test('corrupt fixture: an unreadable file loses only its own records', () => {
  const { data, issues } = checkAll(loadFiles('tests/fixtures/corrupt'), schemas);
  assert.equal(data.species.length, 2);
  assert.equal(data.access.length, 0);
  assert.ok(issues.some((i) => i.dataset === 'access'));
});

test('wrong schemaVersion is reported, not crashed on', () => {
  const { records, issues } = checkDataset('spots', { schemaVersion: 2, spots: [] }, schemas.spots);
  assert.equal(records.length, 0);
  assert.match(issues[0].message, /expected 1/);
});

test('duplicate ids are rejected', () => {
  const sub = { id: 'dup', name: 'Dup' };
  const { records, issues } = checkDataset('subareas', { schemaVersion: 1, subareas: [sub, sub] }, schemas.subareas);
  assert.equal(records.length, 1);
  assert.match(issues[0].message, /duplicate id/);
});

test('every fixture folder has every dataset', () => {
  for (const dir of readdirSync(ROOT + 'tests/fixtures')) {
    const files = readdirSync(`${ROOT}tests/fixtures/${dir}`).sort();
    assert.deepEqual(files, DATASETS.map((n) => `${n}.json`).sort(), dir);
  }
});

test('roadmap steps are numbered 1 to n with no gaps', () => {
  const { data } = checkAll(loadFiles('data'), schemas);
  assert.deepEqual(data.roadmap.map((r) => r.step), data.roadmap.map((_, i) => i + 1));
});

test('unverified candidates: real file passes its schema and stays off verified spots', () => {
  const { data, issues } = checkAll(loadFiles('data'), schemas);
  assert.deepEqual(issues.filter((i) => i.dataset === 'candidates'), []);
  assert.ok(data.candidates.length > 0);
  const spotIds = new Set(data.spots.map((s) => s.id));
  for (const c of data.candidates) {
    assert.equal(c.tier, 'unverified');
    assert.ok(!spotIds.has(c.id), c.id);
  }
});
