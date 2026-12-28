// Every snake says at the top of its Intel page how venomous it is and how bad a
// bite is (Lucas, 28 Dec 2026). A new snake fails here until it has `venom` in
// data/species-profiles.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchemas, readJson } from './helpers.js';
import { FIRST_AID, VENOM_TITLE, allSources, venomNote } from '../../src/venom.js';

const species = readJson('data/species.json').species;
const profiles = new Map(readJson('data/species-profiles.json').profiles.map((p) => [p.id, p]));
const snakes = species.filter((s) => s.taxon === 'snake');

test('every snake has a venom note, and nothing else does', () => {
  const missing = snakes.filter((s) => !profiles.get(s.id)?.venom).map((s) => s.id);
  assert.deepEqual(missing, [], 'add venom to its profile: level, bite, basis and sources (schemas/species-profiles.schema.json)');
  assert.deepEqual(species.filter((s) => s.taxon !== 'snake' && profiles.get(s.id)?.venom).map((s) => s.id), []);
});

test('the level and the words agree', () => {
  const bad = [];
  for (const s of snakes) {
    const { level, bite, basis } = profiles.get(s.id).venom;
    if (['dangerous', 'moderate'].includes(level) && /harmless|not dangerous/i.test(bite)) bad.push(`${s.id}: ${level} but called harmless`);
    if (level === 'none' && /^Can kill|serious illness/.test(bite)) bad.push(`${s.id}: not venomous but called dangerous`);
    if (basis === 'related-species' && level !== 'none' && !/relative|like |other |this (one )?species/.test(bite)) bad.push(`${s.id}: say that it leans on other snakes`);
  }
  assert.deepEqual(bad, []);
});

test('snakes that have killed people are never played down', () => {
  const deadly = /^(Pseudonaja|Notechis|Oxyuranus|Acanthophis|Pseudechis|Austrelaps|Tropidechis|Hoplocephalus|Hydrophis) |^Cryptophis nigrescens$/;
  assert.deepEqual(snakes.filter((s) => deadly.test(s.scientificName) && profiles.get(s.id).venom.level !== 'dangerous').map((s) => s.id), []);
});

test('the schema has a heading for every level', () => {
  const { enum: levels } = loadSchemas()['species-profiles'].$defs.record.properties.venom.properties.level;
  assert.deepEqual([...levels].sort(), Object.keys(VENOM_TITLE).sort());
});

test('the note tells you what to do, and its sources are listed once', () => {
  assert.equal(venomNote({}), null);
  const src = { url: 'https://example.org/a', title: 'A', checked: '2026-12-28' };
  const p = { sources: [src], venom: { level: 'dangerous', bite: 'Can kill.', basis: 'species', sources: [src] } };
  assert.match(venomNote(p).aid, /^Bitten\? Keep still, call 000/);
  assert.match(venomNote({ venom: { ...p.venom, level: 'none' } }).aid, /Treat it as venomous: keep still, call 000/);
  assert.deepEqual(allSources(p, {}).map((s) => s.url), [src.url, FIRST_AID.url]);
  assert.deepEqual(allSources({ sources: [src] }, {}), [src]);
});
