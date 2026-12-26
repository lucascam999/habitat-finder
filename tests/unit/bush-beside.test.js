// Real bush on both sides of every walk (Lucas, 27 Dec 2026, scripts/feasibility/bush-rule.json).
// A walk fails when the bush within 100 m either side is under minBeside100 (where the
// vegetation condition map reaches, so mown parkland is not counted as bush), or when it runs
// beside houses for housesFrom % or more without a large area of good bush beside it (goodBeside100)
// and with no creek, gully or rock face beside the trail.
// A `reviewed` reason (issue bush-beside) in data/feasibility.json settles a walk a look has cleared.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';

const rule = readJson('scripts/feasibility/bush-rule.json');
const spots = readJson('data/spots.json').spots;
const habitat = new Map(readJson('data/spot-habitat.json').checks.map((c) => [c.id, c]));
const feas = new Map(readJson('data/feasibility.json').checks.map((c) => [c.id, c]));

export function bushFaults(o, f, r = rule) {
  const out = [];
  const b = o.bushBeside;
  if (!b) return out;
  if (b.condition && b.m100 < r.minBeside100) out.push(`only ${b.m100}% real bush within 100 m either side`);
  if (!b.condition && b.m100 < r.minBeside100) out.push(`only ${b.m100}% bush within 100 m either side, even counting parkland`);
  const w = o.trailWater ?? {}, l = o.trailLand ?? {};
  const feature = (w.near ?? 0) >= r.features.near || (w.gully ?? 0) >= r.features.gully || (l.rockFace ?? 0) >= r.features.rockFace;
  if ((f?.housesPct ?? 0) >= r.housesFrom && (b.m100 ?? 0) < r.goodBeside100 && !feature) out.push(`${f.housesPct}% beside houses with no creek, gully or rock face beside the trail`);
  return out;
}

test('every walk has real bush either side, or a reviewed reason', () => {
  const look = new Set(rule.toLook.ids);
  const bad = [];
  for (const s of spots) {
    const h = habitat.get(s.id), f = feas.get(s.id);
    if (!h || look.has(s.id) || f?.reviewed?.some((x) => x.issue === 'bush-beside')) continue;
    const fo = new Map((f?.options ?? []).map((o) => [o.id, o]));
    for (const o of h.options) {
      if (fo.get(o.id)?.mode && fo.get(o.id).mode !== 'walk') continue;
      for (const why of bushFaults(o, fo.get(o.id))) bad.push(`${s.id}/${o.id}: ${why}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('the to-look list only holds walks that still fail', () => {
  const stale = rule.toLook.ids.filter((id) => {
    const h = habitat.get(id), f = feas.get(id);
    if (!h || f?.reviewed?.some((x) => x.issue === 'bush-beside')) return true;
    const fo = new Map((f?.options ?? []).map((o) => [o.id, o]));
    return !h.options.some((o) => bushFaults(o, fo.get(o.id)).length);
  });
  assert.deepEqual(stale, []);
});

test('the rule reads mown parkland and backs of houses as faults', () => {
  assert.equal(bushFaults({ bushBeside: { m100: 20, condition: true } }, {}).length, 1);
  assert.equal(bushFaults({ bushBeside: { m100: 50, condition: true } }, { housesPct: 25 }).length, 1);
  assert.equal(bushFaults({ bushBeside: { m100: 50, condition: true }, trailWater: { near: 40 } }, { housesPct: 25 }).length, 0);
  assert.equal(bushFaults({ bushBeside: { m100: 80, condition: true } }, { housesPct: 25 }).length, 0);
  assert.equal(bushFaults({ bushBeside: { m100: 80, condition: true } }, { housesPct: 10 }).length, 0);
});
