// What a species page says in words about its status must agree with the
// listings shown above it (fact check, 30 Dec 2026: 16 pages said "Not listed."
// for animals endangered or vulnerable in another state).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));
const LISTED = ['NT', 'V', 'E', 'CE'];

test('no page says "Not listed" about an animal a state or the nation lists', () => {
  const words = new Map(read('species-profiles').profiles.map((p) => [p.id, p.conservation || '']));
  for (const { id, status } of read('species').species) {
    if (!status) continue;
    const on = ['nsw', 'national', 'vic', 'qld', 'sa', 'wa', 'tas'].filter((k) => LISTED.includes(status[k]?.level));
    if (on.length) assert.doesNotMatch(words.get(id) || '', /^(Not listed|Least concern)\.(\s|$)/i, `${id} is listed: ${on.join(', ')}`);
  }
});

test('pages never call records near Sydney "local"', () => {
  for (const p of read('species-profiles').profiles) {
    for (const key of ['when', 'where', 'how']) assert.doesNotMatch(p[key]?.text || '', /\blocal (timed |iNaturalist |research-grade )*records\b/i, `${p.id} ${key}: say where the records are from`);
  }
});

// A page is read all over the country, so "the area" or "out west" means nothing
// on it (fact check, 31 Dec 2026: lines left over from when the app was Sydney only).
test('species pages name the place instead of "the area", "this area" or "out west"', () => {
  const vague = /\b(in|of) (the|this) area\b(?! (of|around|where|near)\b)|\bnearest to here\b|\bout west\b|\bon the western side\b(?! of\b)|\bwild species here\b/i;
  for (const p of read('species-profiles').profiles) {
    const texts = [p.summary, p.when?.text, p.where?.text, p.how?.text, ...(p.identification?.lookAlikes || []).map((l) => l.howToTell)];
    for (const text of texts) assert.doesNotMatch(text || '', vague, `${p.id}: name the place`);
  }
  for (const l of read('lookalikes').pairs) {
    for (const text of [l.a.says, l.b.says, l.tell, ...(l.compare || []).flatMap((c) => [c.a, c.b])]) assert.doesNotMatch(text || '', vague, `${l.id}: name the place`);
  }
  for (const r of read('field-tips').records) {
    for (const t of [...(r.tips || []), ...(r.facts || [])]) assert.doesNotMatch(`${t.title || ''}. ${t.text}`, vague, `${r.id} tip: name the place`);
  }
});

// In winter few reptiles are reported, so a burrower turned up under cover makes
// a bigger share of them without being out more (fact check, 31 Dec 2026).
test('a share of sightings that peaks in winter says how little it means', () => {
  for (const { id, when } of read('species-profiles').profiles) {
    const share = /share of (?:all )?reptile sightings(?![^.]*none in)[^.]*\b(?:June|July)\b/.test(when?.text || '');
    if (share) assert.match(when.text, /says little about when it is out/, `${id}: a winter share is not a season`);
  }
});
