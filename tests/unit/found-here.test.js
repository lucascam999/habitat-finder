// "Species expected at this site": what is on record around each spot, all year.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { closeLine, effortLine, foundHere, yearWords } from '../../src/found-here.js';
import { localRecords } from '../../src/frogid-records.js';
import { PLACE_ACCESS, PLACE_SPOTS, parkSpecies } from '../../scripts/records/park-species.mjs';

const species = new Map(readJson('data/species.json').species.map((s) => [s.id, s]));
const spots = readJson('data/spots.json').spots;
const access = new Set(readJson('data/access.json').access.map((a) => a.id));
const records = new Map(readJson('data/local-records.json').spots.map((r) => [r.id, r]));
const park = readJson('data/park-species.json');
const of = (spot, p = park) => foundHere({ spot, record: records.get(spot.id) ?? null, speciesById: species, park: p });

test('every spot has something to show, and a species is never in two groups', () => {
  for (const spot of spots) {
    const f = of(spot);
    const ids = [...f.night, ...f.day, ...f.park, ...f.threatened, ...f.expected].map((r) => r.id);
    // A spot with neither records nor listed targets waits for the scores' habitat estimates.
    if (spot.zones.some((z) => z.targets.length)) assert.ok(ids.length, `${spot.id}: nothing to show`);
    assert.equal(new Set(ids).size, ids.length, `${spot.id}: a species is listed twice`);
    assert.ok(effortLine(f).length > 20, spot.id);
  }
});

test('threatened species never carry a count, a distance or a tie to the walk', () => {
  let n = 0;
  for (const spot of spots) {
    const f = of(spot);
    for (const r of [...f.night, ...f.day, ...f.park]) assert.ok(!r.threatened, `${spot.id}: ${r.id}`);
    for (const r of f.threatened) {
      n++;
      for (const k of ['records', 'visits', 'last90']) assert.ok(!(k in r), `${spot.id}: ${r.id} shows ${k}`);
    }
  }
  assert.ok(n > 50);
});

test('expected species have no record nearby and none on the park list', () => {
  for (const spot of spots) {
    const f = of(spot);
    const known = new Set((records.get(spot.id)?.species ?? []).map((r) => r.id));
    for (const id of Object.keys({ ...park.places[spot.accessId], ...park.places[spot.id] })) known.add(id);
    for (const r of f.expected) assert.ok(!known.has(r.id), `${spot.id}: ${r.id} is on record`);
  }
});

const made = new Map([
  ['frog', { id: 'frog', commonName: 'Frog', activity: 'nocturnal' }],
  ['gecko', { id: 'gecko', commonName: 'Gecko', activity: 'nocturnal' }],
  ['skink', { id: 'skink', commonName: 'Skink', activity: 'diurnal' }],
  ['pet', { id: 'pet', commonName: 'Pet', activity: 'nocturnal', escapee: true }],
  ['rare', { id: 'rare', commonName: 'Rare', activity: 'nocturnal', threatened: true }]
]);
const spot = { id: 's', accessId: 'a', zones: [{ targets: [{ speciesId: 'gecko', likelihood: 'occasional' }, { speciesId: 'frog', likelihood: 'likely' }] }, { targets: [{ speciesId: 'gecko', likelihood: 'likely' }] }] };

test('most records first, day apart from night, escapees left out', () => {
  const record = { herpTotal: 30, radiusKm: 2, species: [{ id: 'gecko', allTime: 2, last90: 0 }, { id: 'frog', allTime: 9, last90: 1, visits: 3 }, { id: 'skink', allTime: 20, last90: 0 }, { id: 'pet', allTime: 50, last90: 0 }, { id: 'rare', allTime: 4, last90: 1 }] };
  const f = foundHere({ spot, record, speciesById: made });
  assert.deepEqual(f.night.map((r) => r.id), ['frog', 'gecko']);
  assert.deepEqual(f.day.map((r) => r.id), ['skink']);
  assert.deepEqual(f.threatened, [{ id: 'rare', name: 'Rare', night: true, threatened: true, level: null }]);
  assert.deepEqual(f.expected, []);
  assert.equal(closeLine(f.night[0], 'walk'), 'Seen beside the walk on 3 visits in 5 years, 1 in the last 90 days');
  assert.equal(closeLine(f.night[1], 'road'), 'None logged beside the road in 5 years');
});

test('each source lists its own animals with its own count, threatened left out of all', () => {
  const record = { herpTotal: 30, radiusKm: 2, frogidNights: 8, species: [{ id: 'gecko', allTime: 0, last90: 0, visits: 2 }, { id: 'frog', allTime: 9, last90: 1, visits: 3, frogid: 6, atlas: 3 }, { id: 'skink', allTime: 20, last90: 0 }, { id: 'rare', allTime: 4, last90: 1, frogid: 4 }] };
  const f = foundHere({ spot, record, speciesById: made });
  const of = (key) => f.sources[key].map((r) => [r.id, r.records]);
  assert.deepEqual(of('inat'), [['skink', 20], ['gecko', 2]]);
  assert.deepEqual(of('frogid'), [['frog', 6]]);
  assert.deepEqual(of('atlas'), [['frog', 3]]);
  assert.equal(f.recorded, 3);
});

test('every recorded animal is in at least one source', () => {
  const joined = localRecords({ 'local-records': readJson('data/local-records.json').spots, 'frogid-records': readJson('data/frogid-records.json').spots, 'atlas-records': readJson('data/atlas-records.json').spots });
  for (const spot of spots) {
    const f = foundHere({ spot, record: joined.get(spot.id) ?? null, speciesById: species, park });
    const listed = new Set(Object.values(f.sources).flat().map((r) => r.id));
    for (const r of [...f.night, ...f.day]) assert.ok(listed.has(r.id), `${spot.id}: ${r.id} has no source`);
    for (const r of Object.values(f.sources).flat()) assert.ok(!r.threatened, `${spot.id}: ${r.id}`);
  }
});

test('no records reads as unknown, and the best habitat label wins', () => {
  const f = foundHere({ spot, record: { herpTotal: 0, radiusKm: 3, species: [] }, speciesById: made });
  assert.match(effortLine(f), /unknown, not empty/);
  assert.deepEqual(f.expected.map((r) => [r.id, r.likelihood]), [['frog', 'likely'], ['gecko', 'likely']]);
  const g = foundHere({ spot, record: null, speciesById: made, suited: [{ speciesId: 'skink', likelihood: 'possible' }] });
  assert.deepEqual(g.expected.map((r) => r.id), ['skink']);
  assert.match(effortLine(foundHere({ spot, record: null, speciesById: made })), /not been looked up/);
});

test('the park list keeps the newest word, says when a source doubts it, and never spreads a council list', () => {
  const rec = (o) => ({ speciesId: 'frog', place: 'A Park', accessId: 'a', year: 2001, yearIs: 'record', read: 'full', summary: 'Found in the park.', source: { url: 'https://example.org/1', title: 'One' }, ...o });
  const out = JSON.parse(parkSpecies(JSON.stringify({ records: [
    rec({}), rec({ year: 2015, summary: 'Listed, but not found in the survey.', source: { url: 'https://example.org/2', title: 'Two' } }),
    rec({ speciesId: 'gecko', accessId: 'x-council-bushland', place: 'Some Reserve' }), rec({ speciesId: 'skink', read: 'snippet' })] })));
  assert.deepEqual(Object.keys(out.places), ['a']);
  assert.deepEqual(Object.keys(out.places.a), ['frog']);
  assert.equal(yearWords(out.places.a.frog), 'may be gone');
  assert.equal(out.sources[out.places.a.frog.source].title, 'Two');
  assert.equal(yearWords({ year: 2021 }), 'listed 2021');
  assert.equal(yearWords({ year: 2013, found: true }), 'found 2013');
});

test('the park list matches the published records and names real places and spots', () => {
  const published = readJson('data/published-records.json');
  assert.deepEqual(park, JSON.parse(parkSpecies(JSON.stringify(published))));
  const names = new Set(published.records.map((r) => r.place));
  const ids = new Set(spots.map((s) => s.id));
  for (const [place, to] of Object.entries(PLACE_ACCESS)) { assert.ok(names.has(place), place); for (const a of to) assert.ok(access.has(a), a); }
  for (const [place, to] of Object.entries(PLACE_SPOTS)) { assert.ok(names.has(place), place); for (const s of to) assert.ok(ids.has(s), s); }
});
