// Research data: every habitat zone points at real evidence, and no map unit
// or vegetation formation lands in two zones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAll } from '../../src/data.js';
import { loadFiles, loadSchemas } from './helpers.js';

const { data } = checkAll(loadFiles('data'), loadSchemas());

test('habitat zones cite only evidence that exists', () => {
  const ids = new Set(data.evidence.map((e) => e.id));
  for (const zone of data['habitat-zones']) {
    for (const [group, p] of Object.entries(zone.potential)) {
      for (const id of p.evidence) assert.ok(ids.has(id), `${zone.id}.${group}: unknown evidence "${id}"`);
      if (p.evidence.length === 0) assert.equal(p.judgementCall, true, `${zone.id}.${group}: no evidence, so it must be marked a judgement call`);
    }
  }
});

test('each formation and map unit sits in one zone only', () => {
  for (const key of ['formations', 'mapUnits']) {
    const seen = new Map();
    for (const zone of data['habitat-zones']) {
      for (const v of zone[key]) {
        assert.ok(!seen.has(v), `${v} is in both ${seen.get(v)} and ${zone.id}`);
        seen.set(v, zone.id);
      }
    }
  }
});

test('the map zones are the 4 Sydney zones plus the 4 inland ones', () => {
  // Lucas approved a fifth zone on 26 Dec 2026 for the tablelands and slopes, and gave a
  // standing yes to more. The two dry inland ones came with the Riverina and far west,
  // and spinifex with Shark Bay and the Pilbara.
  assert.deepEqual(data['habitat-zones'].map((z) => z.id).sort(),
    ['grassy-woodland', 'heath-rock', 'mallee-woodland', 'saltbush-mulga', 'spinifex', 'wet-forest-gully', 'wetland-creek', 'woodland-ridge']);
});

test('species profiles cite evidence that exists', () => {
  const ids = new Set(data.evidence.map((e) => e.id));
  for (const p of data['species-profiles']) {
    if (p.callingRecordsByMonth) assert.ok(ids.has(p.callingRecordsByMonth.evidence), `${p.id}: unknown evidence`);
  }
});

test('every species profile matches a species in species.json', () => {
  const ids = new Set(data.species.map((s) => s.id));
  for (const p of data['species-profiles']) assert.ok(ids.has(p.id), `profile "${p.id}" has no species record`);
});
