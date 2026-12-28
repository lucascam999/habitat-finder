// Crocodile country: the Queensland Government says crocodile habitat starts
// near Gladstone and no waterway north of it can be considered crocodile free.
// Every spot up there warns about it, with the government's own page as a source.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';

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
    if (['crossing', 'waterfall', 'creekside'].includes(s.kind) && !/crocodile country/i.test(s.text)) bad.push(`${r.id}: ${s.title}`);
  }
  assert.deepEqual(bad, [], 'CROC_TEXT in scripts/routes/build.py');
});

test('a walk up there with tidal water close by never takes anyone to a creek', () => {
  const up = new Set(readJson('data/spots.json').spots.filter((s) => s.state === 'QLD' && s.location.lat > CROC_COUNTRY_SOUTH).map((s) => s.id));
  const tidal = new Set(readJson('data/spot-habitat.json').checks.filter((c) => up.has(c.id)).flatMap((c) => c.options.filter((o) => o.tidalM > 0).map((o) => `${c.id}/${o.id}`)));
  const bad = [];
  for (const r of readJson('data/routes.json').routes.filter((x) => up.has(x.id))) for (const o of r.options.filter((x) => tidal.has(`${r.id}/${x.id}`))) for (const s of o.stops ?? []) {
    if (['crossing', 'waterfall', 'creekside'].includes(s.kind)) bad.push(`${r.id}: ${s.title}`);
  }
  assert.deepEqual(bad, [], 'turn the walk back before the creek');
});
