// Real bush on both sides of every walk (Lucas, 27 and 29 Dec 2026, scripts/feasibility/bush-rule.json).
// A walk fails when the bush within 100 m either side is under minBeside100 (where the
// vegetation condition map reaches, mown parkland is not counted as bush). Houses beside
// it are a note on the page, never a fault here.
// A `reviewed` reason (issue bush-beside) in data/feasibility.json settles a walk a look has cleared.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';

const rule = readJson('scripts/feasibility/bush-rule.json');
const spots = readJson('data/spots.json').spots;
const habitat = new Map(readJson('data/spot-habitat.json').checks.map((c) => [c.id, c]));
const feas = new Map(readJson('data/feasibility.json').checks.map((c) => [c.id, c]));

export function bushFaults(o, r = rule) {
  const out = [];
  const b = o.bushBeside;
  if (!b) return out;
  if (b.condition && b.m100 < r.minBeside100) out.push(`only ${b.m100}% real bush within 100 m either side`);
  if (!b.condition && b.m100 < r.minBeside100) out.push(`only ${b.m100}% bush within 100 m either side, even counting parkland`);
  return out;
}

test('every walk has real bush either side, or a reviewed reason', () => {
  const bad = [];
  for (const s of spots) {
    const h = habitat.get(s.id), f = feas.get(s.id);
    if (!h || f?.reviewed?.some((x) => x.issue === 'bush-beside')) continue;
    const fo = new Map((f?.options ?? []).map((o) => [o.id, o]));
    for (const o of h.options) {
      if (fo.get(o.id)?.mode && fo.get(o.id).mode !== 'walk') continue;
      for (const why of bushFaults(o)) bad.push(`${s.id}/${o.id}: ${why}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('the rule reads mown parkland as a fault, and houses never', () => {
  assert.equal(bushFaults({ bushBeside: { m100: 20, condition: true } }).length, 1);
  assert.equal(bushFaults({ bushBeside: { m100: 50, condition: true } }).length, 0);
  assert.deepEqual(Object.keys(rule), ['about', 'minBeside100']);
});
