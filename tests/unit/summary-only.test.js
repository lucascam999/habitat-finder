// A source we have only a summary of (its abstract, or a summary of a report that
// would not open whole) says "summary only" where it is listed: on a species page
// and in the park lists of Species expected at this site. The label goes once the
// whole text is read and the facts are marked read: full (29 Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { lifeSources } from '../../src/species-life.js';
import { parkSpecies } from '../../scripts/records/park-species.mjs';
import { readFileSync } from 'node:fs';

const profiles = readJson('data/species-profiles.json').profiles;

test('every life history fact says how much of its source was read', (t) => {
  const facts = profiles.flatMap((p) => (p.ecology?.facts || []).map((f) => ({ id: p.id, ...f })));
  assert.deepEqual(facts.filter((f) => !['full', 'abstract'].includes(f.read)).map((f) => f.id), []);
  t.diagnostic(`${facts.filter((f) => f.read === 'abstract').length} of ${facts.length} facts rest on a summary only`);
});

test('a source is summary only unless a fact from it was read in full', () => {
  const src = (url, title = 'A paper') => ({ url, title, checked: '2026-12-29' });
  const p = { ecology: { facts: [
    { read: 'abstract', source: src('a') },
    { read: 'abstract', source: src('b') }, { read: 'full', source: src('b') },
    { read: 'full', source: src('c', 'A paper (abstract only)') }
  ] } };
  const out = Object.fromEntries(lifeSources(p, [src('d', 'Another (abstract)')]).map((s) => [s.url, s]));
  assert.equal(out.a.summaryOnly, true);
  assert.equal(out.b.summaryOnly, false);
  assert.equal(out.c.summaryOnly, false);
  assert.equal(out.c.title, 'A paper');
  assert.equal(out.d.summaryOnly, true, 'a title that said abstract keeps saying so, as a note');
});

test('park lists we have only part of in full say so', (t) => {
  const text = readFileSync('data/published-records.json', 'utf8');
  const { sources } = JSON.parse(parkSpecies(text));
  const records = JSON.parse(text).records;
  for (const s of sources) {
    const reads = records.filter((r) => r.source.url === s.url).map((r) => r.read);
    assert.equal(Boolean(s.summaryOnly), reads.some((r) => r !== 'full'), s.url);
  }
  t.diagnostic(`${sources.filter((s) => s.summaryOnly).length} of ${sources.length} park lists are summary only`);
});
