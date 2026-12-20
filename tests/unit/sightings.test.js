import test from 'node:test';
import assert from 'node:assert/strict';
import { toRecord, feedFor, matchSpecies, daysBack } from '../../scripts/sightings-feed.mjs';
import { feedBySpecies, speciesLine, ago, clock } from '../../src/sightings.js';
import { checkAll } from '../../src/data.js';
import { loadSchemas, loadFiles, readJson } from './helpers.js';

const schemas = loadSchemas();

// Made-up iNaturalist observations in the API shape.
const OBS = [
  { id: 11, observed_on: '2026-12-18', time_observed_at: '2026-12-18T21:40:00+11:00', quality_grade: 'research', obscured: false, geoprivacy: null, taxon_geoprivacy: 'open', place_guess: '1 Example St, Testville', location: '-33.7,151.1', taxon: { id: 9002, name: 'Testus noctis minor', preferred_common_name: 'Little Test Frog', ancestor_ids: [1, 20978, 9001] } },
  { id: 12, observed_on: '2026-11-01', time_observed_at: null, quality_grade: 'needs_id', obscured: true, geoprivacy: null, taxon_geoprivacy: 'obscured', taxon: { id: 9100, name: 'Testus rarus', ancestor_ids: [1, 26036] } }
];
const byTaxon = new Map([[9001, 'test-night-frog']]);

test('sightings feed: records carry no place data and keep obscured flags', () => {
  const a = toRecord(OBS[0], byTaxon);
  assert.deepEqual(a, { taxonId: 9002, name: 'Testus noctis minor', commonName: 'Little Test Frog', speciesId: 'test-night-frog', observed: '2026-12-18', time: '21:40', grade: 'research', obscured: false, url: 'https://www.inaturalist.org/observations/11' });
  const b = toRecord(OBS[1], byTaxon);
  assert.equal(b.obscured, true);
  assert.equal(b.grade, 'needs_id');
  assert.equal(b.time, undefined);
  assert.equal(b.speciesId, undefined);
  assert.equal(matchSpecies({ id: 9001, ancestor_ids: [] }, byTaxon), 'test-night-frog');
});

test('sightings feed: one spot record passes the schema', () => {
  const spot = { id: 'test-gully-walk', location: { lat: -33.7, lng: 151.1 }, sightings: { radiusKm: 2 } };
  const feed = feedFor(spot, { total_results: 2, results: OBS }, byTaxon, '2026-12-20');
  assert.equal(feed.last7Days, 1);
  assert.equal(daysBack('2026-12-20', 90), '2026-09-21');
  const { issues } = checkAll({ ...loadFiles('tests/fixtures/good'), sightings: { schemaVersion: 1, spots: [feed] } }, schemas);
  assert.deepEqual(issues.filter((i) => i.dataset === 'sightings'), []);
  assert.doesNotMatch(JSON.stringify(feed), /Example St|-33\.7,151\.1/);
});

test('sightings feed: grouped by species, night first, newest first', () => {
  const species = new Map(readJson('tests/fixtures/good/species.json').species.map((s) => [s.id, s]));
  const feed = readJson('tests/fixtures/good/sightings.json').spots[0];
  const g = feedBySpecies(feed, species, '2026-12-20');
  assert.deepEqual(g.night.map((r) => r.key), ['test-night-frog', 't1003']);
  assert.deepEqual(g.day.map((r) => r.key), ['test-day-snake']);
  assert.equal(g.night[0].count, 2);
  assert.equal(g.night[0].isNew, true);
  assert.equal(g.night[1].isNew, false);
  assert.equal(speciesLine(g.night[0]), '2 records, last 2 days ago, 9:40 pm');
  assert.equal(ago('2026-12-19', '2026-12-20'), 'yesterday');
  assert.equal(clock('00:05'), '12:05 am');
});

test('sightings feed: the real file passes its schema and names real spots', () => {
  const { data, issues } = checkAll(loadFiles('data'), schemas);
  assert.deepEqual(issues.filter((i) => i.dataset === 'sightings'), []);
  const ids = new Set(data.spots.map((s) => s.id));
  for (const f of data.sightings) assert.ok(ids.has(f.id), f.id);
});
