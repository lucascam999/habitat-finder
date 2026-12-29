// Crocodile country: the Queensland Government says crocodile habitat starts
// near Gladstone and no waterway north of it can be considered crocodile free.
// Every spot up there warns about it, with the government's own page as a source.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { crocodileWarning } from '../../src/crocodiles.js';

// A little south of Gladstone (23.85 S), because the page says "near Gladstone".
const CROC_COUNTRY_SOUTH = -24.2;

test('every Queensland spot from Gladstone north warns about crocodiles, with the government source', () => {
  const bad = [];
  const spots = readJson('data/spots.json').spots.filter((s) => s.state === 'QLD' && s.location.lat > CROC_COUNTRY_SOUTH);
  assert.ok(spots.length, 'no spots up there: has the state or location field changed?');
  for (const s of spots) {
    if (!s.hazards.some((h) => /crocodile country/i.test(h) && /5 m from the edge/.test(h))) bad.push(`${s.id}: no crocodile country warning in hazards`);
    if (!s.verified.sources.some((x) => /^https:\/\/www\.qld\.gov\.au\/.*crocodiles\//.test(x.url))) bad.push(`${s.id}: no Queensland Government crocodile page in its sources`);
  }
  assert.deepEqual(bad, []);
});

test('no stop on a walk up there sends anyone to the water', () => {
  const up = new Set(readJson('data/spots.json').spots.filter((s) => s.state === 'QLD' && s.location.lat > CROC_COUNTRY_SOUTH).map((s) => s.id));
  const bad = [];
  for (const r of readJson('data/routes.json').routes.filter((x) => up.has(x.id))) for (const o of r.options) for (const s of o.stops ?? []) {
    if (['crossing', 'waterfall', 'creekside', 'pond', 'swamp'].includes(s.kind) && !/crocodile country/i.test(s.text)) bad.push(`${r.id}: ${s.title}`);
  }
  assert.deepEqual(bad, [], 'CROC_TEXT in scripts/routes/build.py, CROC in bush_stops.py');
});

test('a spot up there with tidal water beside it has the red crocodile warning, and never says there are none', () => {
  const spots = readJson('data/spots.json').spots.filter((s) => s.state === 'QLD' && s.location.lat > CROC_COUNTRY_SOUTH);
  const tidal = new Set(readJson('data/spot-habitat.json').checks.filter((c) => c.options.some((o) => o.tidalM > 0)).map((c) => c.id));
  assert.deepEqual(spots.filter((s) => tidal.has(s.id) && !s.crocodiles).map((s) => s.id), [], 'add `crocodiles` (where, source) to these');
  const text = (s) => [...s.hazards, ...s.howTo ?? [], s.crocodiles?.where ?? ''].join(' ');
  assert.deepEqual(spots.filter((s) => /crocodile.free|no crocodiles|crocodiles? (are|is)(n't| not) /i.test(text(s))).map((s) => s.id), []);
});

test('the red warning says where, what to do and links the official page', () => {
  const w = crocodileWarning({ route: { kind: 'walking-track' }, crocodiles: { where: 'The bridge.', source: { url: 'https://example.org' } } });
  assert.match(w.text, /can kill/);
  assert.match(w.text, /more than 5 m/);
  assert.equal(w.where, 'The bridge.');
  assert.equal(crocodileWarning({ route: {} }), null);
});
