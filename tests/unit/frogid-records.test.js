import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { activity, columns, parseLine, spotRecord } from '../../scripts/frogid/build.mjs';
import { applyFrogid, blend } from '../../scripts/frogid/seasons.mjs';
import { localRecords, withFrogid } from '../../src/frogid-records.js';
import { countVisits } from '../../src/scoring/local.js';
import { effortLine, foundHere, nightsLine } from '../../src/found-here.js';

// Every record here is made up.
const col = { who: 0, name: 1, lat: 2, lng: 3, acc: 4, date: 5, time: 6 };
const line = (...c) => c.map((x) => `"${x}"`).join('\t');
const frogOf = (n) => ({ 'Aus bus': 'a', 'Cus dus': 'rare' }[n] ?? null);

test('FrogID release: columns come from its own layout, and early mornings belong to the night before', () => {
  const meta = '<field index="0" term="http://x/occurrenceID"/>' + ['recordedBy', 'scientificName', 'decimalLatitude', 'decimalLongitude', 'coordinateUncertaintyInMeters', 'eventDate', 'eventTime'].map((t, i) => `<field index="${i + 3}" term="http://x/${t}"/>`).join('');
  assert.equal(columns(meta).time, 9);
  assert.throws(() => columns('<field index="1" term="x/recordedBy"/>'), /no scientificName/);
  const r = parseLine(line('7', 'Aus bus', '-30', '140', '8', '2022-01-02', '01:30:00+1100'), col, frogOf);
  assert.deepEqual([r.id, r.evening, r.day, new Date(r.at).toISOString()], ['a', '2022-01-01', '2022-01-02', '2022-01-01T14:30:00.000Z']);
  assert.equal(parseLine(line('7', 'Aus bus', '', '140', '8', '2022-01-02', '01:30:00+1100'), col, frogOf), null);
  assert.equal(parseLine(line('7', 'Aus bus', '-30', '140', '', '2022-01-02', '21:30:00+1100'), col, frogOf).acc, Infinity, 'no accuracy is not exact');
});

test('FrogID near a spot: one night a person, no threatened frogs, no blurred places, visits only beside the walk', () => {
  const spot = { id: 's', location: { lat: -30, lng: 140 } };
  const route = { options: [{ path: [[-30, 140], [-30.001, 140]] }] };
  const at = (o) => ({ id: 'a', who: '1', lat: -30, lng: 140, acc: 8, evening: '2023-01-01', day: '2023-01-01', ...o });
  const near = [at(), at(), at({ who: '2' }), at({ lat: -30.01, who: '3' }), at({ evening: '2018-01-01', day: '2018-01-01' }), at({ acc: 10000, who: '4' }), at({ id: 'rare', who: '5' }), at({ lat: -30.5, who: '6' })];
  const { record, days } = spotRecord(spot, route, near, new Map([['a', { id: 'a' }], ['rare', { id: 'rare', threatened: true }]]), '2021-12-01');
  assert.deepEqual(record, { id: 's', radiusKm: 2, nights: 5, species: [{ id: 'a', nights: 4, visits: 2 }] });
  assert.deepEqual(days, { a: ['2023-01-01'] });
});

test('A frog put in both FrogID and iNaturalist on one day is one visit', () => {
  const spot = { id: 's', location: { lat: -30, lng: 140 } };
  const obs = ['2023-01-01', '2023-01-05'].map((observed_on) => ({ location: '-30,140', observed_on, taxon: { id: 9 }, user: { id: 1 } }));
  const species = [{ id: 'a', inatTaxonId: 9 }];
  assert.deepEqual(countVisits(obs, species, spot, null), { a: 2 });
  assert.deepEqual(countVisits(obs, species, spot, null, { a: ['2023-01-01'] }), { a: 1 });
});

test('Spot records: FrogID nights and visits join iNaturalist\u2019s, and the page says so', () => {
  const inat = { id: 's', radiusKm: 2, herpTotal: 4, species: [{ id: 'a', allTime: 3, last90: 1, visits: 1 }] };
  const frogid = { id: 's', radiusKm: 2, nights: 6, species: [{ id: 'a', nights: 5, visits: 2 }, { id: 'b', nights: 1 }] };
  const got = localRecords({ 'local-records': [inat], 'frogid-records': [frogid] }).get('s');
  assert.deepEqual(got.species, [{ id: 'a', allTime: 8, last90: 1, visits: 3, frogid: 5 }, { id: 'b', allTime: 1, last90: 0, frogid: 1 }]);
  assert.equal(inat.species[0].allTime, 3, 'the file\u2019s own record is left alone');
  assert.equal(withFrogid(inat, undefined), inat);
  const f = foundHere({ spot: { id: 's', zones: [] }, record: got, speciesById: new Map([['a', { id: 'a', commonName: 'A', activity: 'nocturnal' }], ['b', { id: 'b', commonName: 'B', activity: 'nocturnal' }]]) });
  assert.match(effortLine(f), /4 reptile and frog records/);
  assert.match(nightsLine(f, 'frogid'), /on 6 nights/);
  assert.deepEqual(f.sources.inat.map((r) => [r.id, r.records]), [['a', 3]]);
  assert.match(effortLine({ ...f, total: 0 }), /^Nobody has put .* on iNaturalist/);
});

test('Season blend: leaves a frog with few nights alone, follows which frogs call, and gives the same twice', () => {
  const flat = new Array(12).fill(1);
  const all = new Array(12).fill(1000);
  const summer = [400, 400, 0, 0, 0, 0, 0, 0, 0, 0, 0, 400];
  assert.equal(blend(flat, summer.map((n) => n / 100), all, flat), null);
  const got = blend(flat, summer, all, flat);
  assert.ok(got[0] === 1 && got[6] < 0.6 && got[6] >= 0.5, `${got}`);
  const profiles = [{ id: 'a', basis: '100 records', season: flat, afterSunset: flat, records: { total: 100, evening: 50 } }];
  const regions = [{ id: 'syd', reference: true }, { id: 'far', species: [{ id: 'a', records: 2, share: 0.1 }] }];
  const area = (id) => ({ id, all: { months: all, afterSunset: all }, species: [{ id: 'a', months: summer, afterSunset: summer }] });
  const run = () => applyFrogid({ profiles, regions, areas: [area('syd'), area('far')], frogs: new Set(['a']) });
  assert.equal(run(), 3);
  const once = structuredClone({ profiles, regions });
  run();
  assert.deepEqual({ profiles, regions }, once);
  assert.deepEqual(profiles[0].seasonBase, flat);
  assert.equal(regions[1].species[0].seasonBase, null);
});

test('Season blend: hours do not wrap round from morning to dusk', () => {
  const flat = new Array(12).fill(1);
  const got = blend(flat, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 900], new Array(12).fill(1000), flat, false);
  assert.ok(got[0] < 0.6);
});

test('FrogID data in the app: no threatened frog at a spot, and every area is there', () => {
  const species = new Map(readJson('data/species.json').species.map((s) => [s.id, s]));
  const { spots, source } = readJson('data/frogid-records.json');
  assert.match(source.licence, /CC BY-NC/);
  for (const s of spots) for (const f of s.species) assert.ok(species.get(f.id)?.group === 'frogs' && !species.get(f.id).threatened, `${s.id}: ${f.id}`);
  for (const s of readJson('data/frogid-visits.json').spots) for (const id of Object.keys(s.days)) assert.ok(!species.get(id).threatened, `${s.id}: ${id}`);
  const areas = new Set(readJson('data/frogid-activity.json').areas.map((a) => a.id));
  assert.ok(areas.has('sydney'));
  assert.ok(activity([], { lat: -30, lng: 140 }).species.length === 0);
});
