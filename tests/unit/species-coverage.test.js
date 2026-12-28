// Every frog and reptile recorded around a live spot has a full profile in
// Intel (Lucas, 26 Dec). A new spot fails here if its area has a species we
// have not written up. How to fix it: scripts/species-coverage/README.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';

const species = readJson('data/species.json').species;
const spots = readJson('data/spots.json').spots;
const profiles = new Map(readJson('data/species-profiles.json').profiles.map((p) => [p.id, p]));
const squares = readJson('scripts/species-coverage/recorded.json').squares;
const { alias, leftOut, north, middle, mallee, lowlands, otways, tropics, southAustralia, westernAustralia, tasmania } = readJson('scripts/species-coverage/names.json');
const HELP = 'see scripts/species-coverage/README.md';

const byName = new Map(species.map((s) => [s.scientificName, s.id]));
// The Atlas still files the tree frogs under Litoria, as they were before the 2025 split.
for (const s of species) if (s.family === 'Pelodryadidae') byName.set(`Litoria ${s.scientificName.split(' ')[1]}`, s.id);
for (const [name, id] of Object.entries(alias)) byName.set(name, id);

// The spot's own 20 km square and the ones touching it.
const step = (v) => Math.floor(v * 5 + 1e-6);
const bySquare = new Map(squares.map((r) => [r.square.map((v) => Math.round(v * 5)).join(), r.species]));
function around(spot) {
  const [a, b] = [step(spot.location.lat), step(spot.location.lng)];
  if (!bySquare.has(`${a},${b}`)) return null;
  const names = new Set();
  for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) for (const n of Object.keys(bySquare.get(`${a + i},${b + j}`) || {})) names.add(n);
  return names;
}

test('every spot sits inside the area whose species have been checked', () => {
  assert.deepEqual(spots.filter((s) => !around(s)).map((s) => s.id), [], HELP);
});

test('every species recorded around a spot is in Intel, or left out for a stated reason', () => {
  const missing = new Map();
  const farNorth = (spot, n) => tropics.alias[n] && spot.location.lat >= tropics.south && spot.location.lng >= tropics.aliasFrom;
  for (const spot of spots) for (const n of around(spot) || []) if (!byName.has(n) && !leftOut[n] && !farNorth(spot, n)) missing.set(n, spot.id);
  assert.deepEqual([...missing].map(([n, id]) => `${n} (near ${id})`), [], HELP);
});

test('names.json points at real species and gives reasons', () => {
  const ids = new Set(species.map((s) => s.id));
  for (const [n, id] of Object.entries(alias)) assert.ok(ids.has(id), `${n}: ${id}`);
  for (const id of [...Object.values(north.alias), ...north.species, ...Object.values(middle.alias)]) assert.ok(ids.has(id), id);
  for (const id of [...tropics.species, ...tropics.notHere, ...Object.values(tropics.alias)]) assert.ok(ids.has(id), id);
  for (const id of [...Object.values(mallee.alias), ...mallee.notHere, ...Object.values(lowlands.alias), ...Object.values(otways.alias), ...Object.values(southAustralia.alias), ...southAustralia.species, ...southAustralia.notHere, ...Object.values(westernAustralia.alias), ...Object.values(westernAustralia.northAlias), ...westernAustralia.species, ...westernAustralia.notHere, ...Object.values(tasmania.alias), ...tasmania.species, ...tasmania.notHere]) assert.ok(ids.has(id), id);
  for (const id of middle.species) assert.ok(north.species.includes(id), id);
  for (const [n, why] of Object.entries(leftOut)) assert.ok(why.length > 15 && !byName.has(n), n);
});

test('every species in Intel has a full profile', () => {
  const thin = [];
  for (const s of species.filter((x) => !x.escapee)) {
    const p = profiles.get(s.id);
    const need = {
      summary: p?.summary, season: p?.when?.text, weather: p?.triggers?.text, where: p?.where?.text, how: p?.how?.text,
      features: p?.identification?.features, size: p?.identification?.size, diet: p?.diet, conservation: p?.conservation,
      source: p?.sources?.some((x) => !x.url.includes('inaturalist.org'))
    };
    for (const [k, v] of Object.entries(need)) if (!v) thin.push(`${s.id}: ${k}`);
  }
  assert.deepEqual(thin, [], 'say "Not given in the sources read" where research found nothing');
});

test('a northern species is not claimed near Sydney, nor a southern lookalike in the north', () => {
  const rows = new Map(readJson('data/species-ranges.json').ranges.map((r) => [r.id, r.squares]));
  const southern = { 'coastal-carpet-python': 'diamond-python', 'robust-bleating-tree-frog': 'screaming-tree-frog' };
  // A square is named by its south edge. Some of them also live on the coast and ranges down to about Taree.
  const limit = (id) => (middle.species.includes(id) ? -32 : -30);
  for (const id of north.species) assert.ok((rows.get(id) || []).every(([lat]) => lat >= limit(id)), id);
  for (const [here, there] of Object.entries(southern)) {
    assert.ok(rows.get(here).length, here);
    assert.ok(rows.get(there).every(([lat]) => lat <= -30), there);
  }
});

test('a far-north species is not claimed in the south, and is known up there', () => {
  const rows = new Map(readJson('data/species-ranges.json').ranges.map((r) => [r.id, r.squares]));
  for (const id of tropics.species) assert.ok((rows.get(id) || []).every(([lat]) => lat >= tropics.south), id);
  for (const id of tropics.notHere) assert.ok(rows.get(id).every(([lat]) => lat < tropics.south), id);
  assert.ok(rows.get('saltwater-crocodile').length && rows.get('white-lipped-tree-frog').length);
});

test('names that mean another animal in South Australia are kept apart there', () => {
  const rows = new Map(readJson('data/species-ranges.json').ranges.map((r) => [r.id, r.squares]));
  const west = ([, lng]) => lng < southAustralia.west;
  for (const id of southAustralia.species) assert.ok(rows.get(id).length && rows.get(id).every(west), id);
  for (const id of southAustralia.notHere) assert.ok(!(rows.get(id) || []).some(west), id);
});

test('names that mean another animal in Tasmania are kept apart there', () => {
  const rows = new Map(readJson('data/species-ranges.json').ranges.map((r) => [r.id, r.squares]));
  const south = ([lat]) => lat < tasmania.north;
  for (const id of tasmania.species) assert.ok(rows.get(id).length && rows.get(id).every(south), id);
  for (const id of tasmania.notHere) assert.ok(!(rows.get(id) || []).some(south), id);
});

test('names that mean another animal in Western Australia are kept apart there', () => {
  const rows = new Map(readJson('data/species-ranges.json').ranges.map((r) => [r.id, r.squares]));
  for (const id of westernAustralia.species) assert.ok(rows.get(id).length && rows.get(id).every(([, lng]) => lng < westernAustralia.reach), id);
  for (const id of westernAustralia.notHere) assert.ok(!(rows.get(id) || []).some(([, lng]) => lng < westernAustralia.west), id);
});

test('the mallee dragon north of the Murray is not claimed in the Victorian Mallee', () => {
  const rows = new Map(readJson('data/species-ranges.json').ranges.map((r) => [r.id, r.squares]));
  // West of about 139.7 the river turns south, so that country is on its other side again.
  const south = ([lat, lng]) => lat < -34.2 && lng < 143 && lng > 139.7;
  for (const id of mallee.notHere) assert.ok(!rows.get(id).some(south), id);
  for (const id of Object.values(mallee.alias)) assert.ok(rows.get(id).some(south), id);
});
