import test from 'node:test';
import assert from 'node:assert/strict';
import { keepUp, toRecord, feedFor, matchSpecies, daysBack, besideWalk, forScores } from '../../scripts/sightings-feed.mjs';
import { areaUrl, newBySpot } from '../../scripts/new-sightings.mjs';
import { turnOf, unread } from '../../scripts/sightings-turn.mjs';
import { feedText } from '../../scripts/records/carry-over.mjs';
import { troubles } from '../../scripts/sightings-health.mjs';
import { feedBySpecies, speciesLine, ago, clock, readNew, withNew, checkedWords } from '../../src/sightings.js';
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

// ---- New sightings between daily refreshes ---------------------------------
const spotAt = (id, lat, lng, radiusKm = 2) => ({ id, location: { lat, lng }, sightings: { radiusKm } });
const obs = (id, o = {}) => ({ ...OBS[0], id, created_at: '2026-12-21T21:00:00+11:00', location: '-33.7,151.1', positional_accuracy: 10, user: { id: 77, login: 'someone' }, ...o });
const link = (id) => `https://www.inaturalist.org/observations/${id}`;

test('new sightings: only what the daily file lacks, sorted to the spots in range', () => {
  const listed = forScores(obs(1), toRecord(obs(1), byTaxon), spotAt('a', -33.7, 151.1));
  const spots = [spotAt('a', -33.7, 151.1), spotAt('b', -33.71, 151.1), spotAt('far', -34.5, 150)];
  const daily = { checked: '2026-12-21', spots: spots.map((s) => ({ id: s.id, records: s.id === 'a' ? [listed] : [] })) };
  const out = newBySpot([
    obs(1), // listed at a, unchanged
    obs(2),
    obs(3, { created_at: '2026-11-01T10:00:00+11:00' }), // old post, left out of the daily list on purpose
    obs(4, { location: null }) // private position
  ], spots, daily, byTaxon);
  assert.deepEqual(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.map((r) => r.url)])), { a: [link(2)], b: [link(1), link(2)] });
  assert.equal(out.a[0].nearWalk, true);
  assert.match(out.a[0].observer, /^[0-9a-f]{10}$/);
  assert.equal(out.b[1].observer, undefined);
  assert.equal(out.b[1].nearWalk, undefined); // 1.1 km off
  assert.doesNotMatch(JSON.stringify(out), /-33\.7|Example St|positional|someone/);
  const upgraded = newBySpot([obs(1, { quality_grade: 'needs_id' })], spots, daily, byTaxon);
  assert.equal(upgraded.a[0].grade, 'needs_id');
});

test('new sightings: obscured, threatened and vague records are never tied to a walk', () => {
  const spot = spotAt('a', -33.7, 151.1);
  const tied = (o, near) => besideWalk(o, toRecord(o, byTaxon), spot, near);
  assert.equal(tied(obs(1)), true);
  assert.equal(tied(obs(1, { obscured: true })), false);
  assert.equal(tied(obs(1), { threatened: new Set(['test-night-frog']) }), false);
  assert.equal(tied(obs(1, { positional_accuracy: 900 })), false);
});

test('new sightings: join the daily feed once each, and the newer file wins', () => {
  const feed = feedFor(spotAt('a', -33.7, 151.1), { total_results: 1, results: [obs(1, { quality_grade: 'needs_id' })] }, byTaxon, '2026-12-21');
  const file = { schemaVersion: 1, checkedAt: '2026-12-22T00:00:00Z', base: '2026-12-21', spots: { a: [toRecord(obs(1), byTaxon), toRecord(obs(2), byTaxon), { name: 'x', observed: '2026-12-22', url: 'javascript:alert(1)' }] } };
  const fresh = readNew(file);
  const joined = withNew(feed, fresh, '2026-12-21', '2026-12-22');
  assert.equal(joined.records.length, 2);
  assert.equal(joined.last90Days, 2);
  assert.equal(joined.last7Days, 2);
  assert.equal(joined.records[0].grade, 'research');
  assert.equal(withNew(feed, fresh, '2026-12-22', '2026-12-22').records[0].grade, 'needs_id');
  assert.equal(feed.records.length, 1);
  assert.equal(withNew(null, fresh, '2026-12-21', '2026-12-22'), null);
  assert.equal(readNew({ schemaVersion: 2 }), null);
  assert.deepEqual(checkedWords(fresh, '2026-12-21', new Date('2026-12-22T02:00:00Z')).stale, false);
  assert.deepEqual(checkedWords(fresh, '2026-12-21', new Date('2026-12-23T02:00:00Z')).stale, true);
  assert.equal(checkedWords(null, '2026-12-20', new Date('2026-12-21T02:00:00Z')).text, 'Refreshed 20 Dec.');
});

test('new sightings: one request covers every spot, and staleness is reported', () => {
  const url = new URL(areaUrl(readJson('data/spots.json').spots, '2026-12-26', '2026-12-27'));
  assert.equal(url.searchParams.get('updated_since'), '2026-12-26T00:00:00+11:00');
  assert.equal(url.searchParams.get('captive'), 'false');
  const now = Date.parse('2026-12-27T00:00:00Z');
  assert.deepEqual(troubles({ checkedAt: '2026-12-26T20:00:00Z', daily: '2026-12-26', now }), []);
  assert.equal(troubles({ checkedAt: '2026-12-26T10:00:00Z', daily: '2026-12-25', now }).length, 2);
  assert.match(troubles({ checkedAt: null, daily: '2026-12-27', now })[0], /never worked/);
});

test('an animal only wild further north is left out south of its line', async () => {
  const { isStray, parseLocal } = await import('../../src/scoring/local.js');
  const turtle = { id: 'made-up-turtle', inatTaxonId: 900, nativeNorthOf: -29.5, activity: 'diurnal' };
  assert.equal(isStray(turtle, -33.8), true);
  assert.equal(isStray(turtle, -27.4), false);
  assert.equal(isStray({ id: 'local' }, -33.8), false);
  const inland = { id: 'made-up-python', nativeWestOf: 149 };
  assert.equal(isStray(inland, -29, 153.5), true);
  assert.equal(isStray(inland, -29, 142), false);
  const resp = { results: [{ taxon: { id: 900 }, count: 4 }] };
  assert.deepEqual(parseLocal({ allTime: resp }, [turtle], -33.8, 151).local, {});
  assert.equal(parseLocal({ allTime: resp }, [turtle], -27.4, 152.8).local['made-up-turtle'].allTime, 4);
  const seen = { records: [{ taxonId: 900, speciesId: 'made-up-turtle', name: 'x', observed: '2026-12-20', grade: 'research', obscured: false, url: 'https://www.inaturalist.org/observations/1' }] };
  const by = new Map([[turtle.id, turtle]]);
  assert.equal(feedBySpecies(seen, by, '2026-12-21', -33.8).day.length, 0);
  assert.equal(feedBySpecies(seen, by, '2026-12-21', -27.4).day.length, 1);
});

test('daily read: spots read longest ago go first, new ones before them, the same every time', () => {
  const spots = ['d', 'b', 'new', 'a', 'c'].map((id) => ({ id }));
  const read = [{ id: 'a', asOf: '2026-12-20' }, { id: 'b', asOf: '2026-12-18' }, { id: 'c', asOf: '2026-12-18' }, { id: 'd', asOf: '2026-12-21' }];
  assert.deepEqual([...turnOf(spots, read, 3)], ['new', 'b', 'c']);
  assert.equal(turnOf(spots, read, 100).size, 5);
});

test('daily read: every spot is reached within the days its number needs', () => {
  const spots = Array.from({ length: 25 }, (_, i) => ({ id: `s${i}` }));
  let read = [];
  const seen = new Set();
  for (const day of ['2026-12-01', '2026-12-02', '2026-12-03']) {
    const turn = turnOf(spots, read, 10);
    read = [...read.filter((r) => !turn.has(r.id)), ...[...turn].map((id) => ({ id, asOf: day }))];
    turn.forEach((id) => seen.add(id));
  }
  assert.equal(seen.size, 25);
});

test('daily read: a spot between turns gains new posts and loses what is over 90 days old', () => {
  const rec = (n, observed, name = 'x') => ({ taxonId: 1, name, observed, grade: 'research', obscured: false, url: `https://www.inaturalist.org/observations/${n}` });
  const old = { id: 'a', radiusKm: 2, last90Days: 3, last7Days: 0, records: [rec(3, '2026-12-01'), rec(2, '2026-11-01'), rec(1, '2026-09-01')], source: { url: 'https://www.inaturalist.org/observations?lat=1&d1=2026-09-01&captive=false', title: 't', checked: '2026-12-20' } };
  const now = keepUp(old, [rec(4, '2026-12-20'), rec(2, '2026-11-01', 'renamed')], '2026-12-21');
  assert.deepEqual(now.records.map((r) => [r.url.split('/').pop(), r.name]), [['4', 'x'], ['3', 'x'], ['2', 'renamed']]);
  assert.equal(now.last90Days, 3);
  assert.equal(now.last7Days, 1);
  assert.equal(now.source.checked, '2026-12-21');
  assert.match(now.source.url, /&d1=2026-09-22&captive/);
  assert.equal(old.records.length, 3);
});

test('daily read: the file has a line for each spot and reads the same', () => {
  const file = { schemaVersion: 1, checked: '2026-12-28', spots: [{ id: 'a', records: [] }, { id: 'b', records: [] }] };
  assert.deepEqual(JSON.parse(feedText(file)), file);
  assert.equal(feedText(file).trimEnd().split('\n').length, 4);
  assert.deepEqual(JSON.parse(feedText({ ...file, spots: [] })).spots, []);
});

test('daily read: spots with no sightings yet are found, and many of them raise the alarm', () => {
  assert.deepEqual(unread([{ id: 'a' }, { id: 'b' }], [{ id: 'a' }]), ['b']);
  const now = Date.parse('2026-12-27T02:00:00Z');
  const fine = { checkedAt: '2026-12-27T00:00:00Z', daily: '2026-12-27', now, spots: 1000 };
  assert.deepEqual(troubles({ ...fine, missing: 40 }), []);
  assert.match(troubles({ ...fine, missing: 600 })[0], /600 of 1000 spots/);
});
