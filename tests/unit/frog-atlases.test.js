import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readJson } from './helpers.js';
import { SOURCES, atlasColumns, atlasLine, dayOf, stillLikely } from '../../scripts/frogid/atlases.mjs';
import { localRecords } from '../../src/frogid-records.js';
import { effortLine, foundHere, nightsLine } from '../../src/found-here.js';

// Every record here is made up.
const TERMS = ['order', 'scientificName', 'decimalLatitude', 'decimalLongitude', 'coordinateUncertaintyInMeters', 'eventDate', 'occurrenceStatus', 'dataGeneralizations', 'datasetName', 'identificationVerificationStatus'];
const meta = `<core>${TERMS.map((t, i) => `<field index="${i}" term="http://x/${t}"/>`).join('')}</core><extension><field index="0" term="http://x/order"/></extension>`;
const col = atlasColumns(meta);
const row = (o = {}) => Object.values({ order: 'Anura', name: 'Aus bus', lat: '-30.12345', lng: '140.12345', acc: '10.0', date: '2015-02-03', status: 'PRESENT', blurred: '', set: '', checked: '', ...o }).map((x) => `"${x}"`).join('\t');
const read = (o) => atlasLine(row(o), col, (n) => (n === 'Aus bus' ? 'a' : null));

test('atlases: a frog on a day at a place is read, whichever way the day is written', () => {
  assert.deepEqual(read(), { id: 'a', who: '', lat: -30.12345, lng: 140.12345, acc: 10, day: '2015-02-03', evening: '2015-02-03' });
  assert.deepEqual(['2015-02-03T00:00:00Z', '3/02/2015', '03/02/2015', '2015', '2015-02', ''].map(dayOf), ['2015-02-03', '2015-02-03', '2015-02-03', null, null, null]);
  assert.throws(() => atlasColumns('<core></core>'), /no order/);
});

test('atlases: absent, unsure, rescued, old and other animals are left out', () => {
  for (const o of [{ status: 'ABSENT' }, { checked: 'verification required' }, { checked: 'Unconfirmed' }, { set: 'Wildlife Rehab Database' }, { date: '1999-12-31' }, { date: '2015' }, { order: 'Squamata' }, { name: 'Cus dus' }, { lat: '' }]) assert.equal(read(o), null, JSON.stringify(o));
});

test('atlases: a blurred place is never a place, and no accuracy is never beside a walk', () => {
  assert.equal(read({ blurred: 'Record is Vulnerable. Generalised to 10km' }).acc, Infinity);
  assert.equal(read({ blurred: 'Record locations have been denatured' }).acc, Infinity);
  assert.equal(read({ acc: '' }).acc, 1000);
  assert.equal(read({ acc: '', lat: '-30.1' }).acc, Infinity);
});

test('atlases: a frog last recorded before FrogID, and not since where many people listened, is left out', () => {
  const line = { id: 's', species: [{ id: 'gone', nights: 1 }, { id: 'heard', nights: 1 }, { id: 'photo', nights: 1 }, { id: 'survey', nights: 2 }] };
  const near = [{ id: 'gone', day: '2009-01-01' }, { id: 'survey', day: '2020-01-01' }];
  const inat = { species: [{ id: 'photo' }] };
  assert.deepEqual(stillLikely(line, near, { nights: 90, species: [{ id: 'heard' }] }, inat).species.map((s) => s.id), ['heard', 'photo', 'survey']);
  assert.equal(stillLikely(line, near, { nights: 5, species: [] }, inat), line, 'few listeners say nothing');
});

test('atlases: days join the spot\u2019s record beside FrogID\u2019s, and the page says so', () => {
  const got = localRecords({
    'local-records': [{ id: 's', radiusKm: 2, herpTotal: 0, species: [] }],
    'frogid-records': [{ id: 's', radiusKm: 2, nights: 3, species: [{ id: 'a', nights: 2, visits: 1 }] }],
    'atlas-records': [{ id: 's', radiusKm: 2, nights: 4, species: [{ id: 'a', nights: 4, visits: 1 }] }]
  }).get('s');
  assert.deepEqual(got.species, [{ id: 'a', allTime: 6, last90: 0, visits: 2, frogid: 2, atlas: 4 }]);
  const f = foundHere({ spot: { id: 's', zones: [] }, record: got, speciesById: new Map([['a', { id: 'a', commonName: 'A', activity: 'nocturnal' }]]) });
  assert.match(effortLine(f), /^Nobody has put .* on iNaturalist/);
  assert.match(nightsLine(f, 'frogid'), /on 3 nights/);
  assert.match(nightsLine(f, 'atlas'), /on 4 days since 2000/);
  assert.deepEqual([f.sources.inat, f.sources.frogid, f.sources.atlas].map((l) => l.map((r) => r.records)), [[], [2], [4]]);
});

test('atlas data in the app: frogs only, none threatened, every source credited with its licence', () => {
  const species = new Map(readJson('data/species.json').species.map((s) => [s.id, s]));
  const { spots, sources } = readJson('data/atlas-records.json');
  const days = readJson('data/atlas-visits.json').spots.map((s) => ({ id: s.id, species: Object.keys(s.days).map((id) => ({ id })) }));
  for (const s of [...spots, ...days]) for (const f of s.species) assert.ok(species.get(f.id)?.group === 'frogs' && !species.get(f.id).threatened, `${s.id}: ${f.id}`);
  assert.deepEqual(sources.map((s) => s.id), SOURCES.map((s) => s.id));
  const page = 'docs/research/frog-atlases.md';
  assert.ok(existsSync(page));
  const text = readFileSync(page, 'utf8');
  for (const s of SOURCES) assert.ok(text.includes(`[${s.title}](${s.url})`) && /^CC BY/.test(s.licence), s.title);
});
