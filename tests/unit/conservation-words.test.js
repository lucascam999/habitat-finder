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
