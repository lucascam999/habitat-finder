// Every snake says at the top of its Intel page how venomous it is and how bad a
// bite is (Lucas, 28 Dec 2026). A new snake fails here until it has `venom` in
// data/species-profiles.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSchemas, readJson } from './helpers.js';
import { BITE_MORE, BITE_SOURCES, BITE_STEPS, FIRST_AID, VENOM_TITLE, allSources, longestFang, venomGuide, venomNote } from '../../src/venom.js';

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

const guides = readJson('data/venom-guide.json').guides;

test('every snake is in exactly one record of Venom and fangs, and nothing else is', () => {
  const count = new Map(snakes.map((s) => [s.id, 0]));
  const strangers = [];
  for (const g of guides) {
    for (const id of g.snakes) if (count.has(id)) count.set(id, count.get(id) + 1); else strangers.push(id);
    strangers.push(...(g.own || []).filter((o) => !g.snakes.includes(o.id)).map((o) => `${g.id}: ${o.id}`));
  }
  assert.deepEqual(strangers, []);
  assert.deepEqual([...count].filter(([, n]) => n !== 1), [], 'add it to the snakes of one record in data/venom-guide.json');
});

test('a fang nobody has measured says so, and names whose size it gives', () => {
  const bad = [];
  for (const s of snakes) {
    const { size, fangType } = venomGuide(s.id, guides);
    if (!size) { if (!/^No fangs/.test(fangType)) bad.push(`${s.id}: no size`); continue; }
    if (size.mm ? size.from || size.mm[0] > size.mm[1] : !/^Nobody has published a measurement/.test(size.text)) bad.push(s.id);
    if (size.from && !size.text.includes(species.find((x) => x.id === size.from)?.commonName)) bad.push(`${s.id}: does not name ${size.from}`);
  }
  assert.deepEqual(bad, []);
  assert.deepEqual(longestFang(guides), ['coastal-taipan', 12.1]);
});

test('the note and the guide agree on which snakes have no venom', () => {
  const none = snakes.filter((s) => profiles.get(s.id).venom.level === 'none').map((s) => s.id);
  assert.deepEqual(snakes.filter((s) => /^No venom/.test(venomGuide(s.id, guides).type)).map((s) => s.id), none);
});

test('no source of either was only read as an abstract', () => {
  const all = [...guides.flatMap((g) => g.sources), ...snakes.flatMap((s) => profiles.get(s.id).venom.sources)];
  assert.deepEqual(all.filter((s) => /abstract/i.test(s.title)).map((s) => s.url), []);
});

test("one snake's own facts take the place of its group's", () => {
  const list = [{ id: 'g', snakes: ['a', 'b'], type: 'X', bite: ['one'], own: [{ id: 'b', bite: ['two'] }] }];
  assert.deepEqual(venomGuide('a', list), { id: 'g', snakes: ['a', 'b'], type: 'X', bite: ['one'] });
  assert.deepEqual(venomGuide('b', list).bite, ['two']);
  assert.equal(venomGuide('c', list), null);
});

test('a box never says no bite is written up when the same page describes one', () => {
  const none = snakes.filter((s) => /no (?:written.up bite|bite [^.]*written up)/i.test(profiles.get(s.id).venom.bite));
  const facts = (id) => profiles.get(id).ecology?.facts ?? [];
  assert.deepEqual(none.filter((s) => facts(s.id).some((f) => /^A bite (?:on|to)|\bbitten\b|after a bite from/i.test(f.text))).map((s) => s.id), []);
});

test('the snakebite steps are all there, in the order of the official advice', () => {
  const said = BITE_STEPS.map((s) => s.join(' '));
  const order = [/away from the snake/i, /call 000/i, /still/i, /over the bite/i, /whole arm or leg/i, /splint/i, /mark the bite/i, /stay with them/i];
  assert.equal(said.length, order.length);
  order.forEach((re, i) => assert.match(said[i], re));
  for (const word of ['wash', 'cut', 'suck', 'tourniquet', 'CPR', '112']) assert.ok(BITE_MORE.flat().join(' ').includes(word), word);
  assert.ok(BITE_SOURCES.every((s) => /^https:/.test(s.url) && /^\d{4}-\d\d-\d\d$/.test(s.checked)));
});
