// Published records of where a species lives (papers, park plans, council
// studies), at park or reserve level only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { buildSchema, checkDataset } from '../../src/data.js';

// Not loaded by the app (1.6 MB): the scoring build reads it, so it is checked here.
const file = readJson('data/published-records.json');
const records = file.records;

test('published records pass their schema', () => {
  const schema = buildSchema(readJson('schemas/published-records.schema.json'), readJson('schemas/common.json'));
  const { issues } = checkDataset('published-records', file, schema);
  assert.deepEqual(issues, []);
});
const species = new Set(readJson('data/species.json').species.map((s) => s.id));
const access = new Set(readJson('data/access.json').access.map((a) => a.id));

test('every published record names a known species and access record, once', () => {
  const bad = [];
  const seen = new Set();
  for (const r of records) {
    if (!species.has(r.speciesId)) bad.push(`${r.id}: no species ${r.speciesId}`);
    if (r.accessId && !access.has(r.accessId)) bad.push(`${r.id}: no access record ${r.accessId}`);
    if (seen.has(r.id)) bad.push(`${r.id}: listed twice`);
    seen.add(r.id);
  }
  assert.deepEqual(bad, []);
});

test('published records stay at park level: no coordinates or grid references in the text', () => {
  const fine = /-?\d{2}\.\d{3,}|\b\d{6,7}\s*[EN]\b|\bGR\s*\d/;
  assert.deepEqual(records.filter((r) => fine.test(r.summary) || fine.test(r.place)).map((r) => r.id), []);
});
