#!/usr/bin/env node
// Blend FrogID's calendar into the frogs' season and time-of-night curves.
// Run after scripts/refit-profiles.mjs and scripts/fit-regions.mjs, and after
// scripts/frogid/build.mjs:  node scripts/frogid/seasons.mjs
//
// FrogID only holds recordings with a frog in them, so its months alone say
// when people record. What it does show is which frogs call: a frog's share of
// all FrogID nights each month. That share times the frogs' own effort-corrected
// season (iNaturalist, all frogs against all wildlife) is its FrogID curve.
//
// The new curve is the plain average of that and the curve already there.
// Checked on iNaturalist finds from 2023 on, with the curves built from earlier
// ones: docs/research/frogid-data.md. The curve from before is kept as
// seasonBase or afterSunsetBase, so running this twice changes nothing.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sync } from '../records/sync.mjs';

/** Fewer FrogID nights than this in an area say too little: the curve stays as it was. */
export const MIN_NIGHTS = 30;
const SHRINK = 60; // as scripts/refit-profiles.mjs

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const r2 = (x) => Math.round(x * 100) / 100;
const norm = (xs) => { const m = Math.max(...xs); return m > 0 ? xs.map((x) => x / m) : xs.map(() => 1); };
const smooth = (xs, round) => xs.map((x, i) => 0.25 * ((round ? xs.at(i - 1) : xs[i - 1]) ?? x) + 0.5 * x + 0.25 * (xs[round ? (i + 1) % xs.length : i + 1] ?? x));

/** All frogs together: their curves averaged by how many records each rests on. */
export function pooled(curves) {
  const out = new Array(curves[0]?.curve.length ?? 12).fill(0);
  for (const { curve, n } of curves) { const t = sum(curve) || 1; curve.forEach((v, i) => { out[i] += (n * v) / t; }); }
  return norm(out);
}

/** A frog's curve averaged with FrogID's. `counts` and `all`: its nights and every frog's, per month or hour. */
export function blend(base, counts, all, group, round = true) {
  const n = sum(counts);
  if (n < MIN_NIGHTS) return null;
  const total = sum(all);
  const share = smooth(counts.map((c, i) => (all[i] ? c / n / (all[i] / total) : 0)), round);
  const own = norm(share.map((v, i) => v * group[i]));
  const w = n / (n + SHRINK);
  const frogid = norm(own.map((v, i) => w * v + (1 - w) * group[i]));
  return norm(norm(base).map((v, i) => (v + frogid[i]) / 2)).map(r2);
}

/** Changes both files' records in place. Returns how many curves were blended. */
export function applyFrogid({ profiles, regions, areas, frogs }) {
  const area = new Map(areas.map((a) => [a.id, { ...a, of: new Map(a.species.map((s) => [s.id, s])) }]));
  const ref = regions.find((r) => r.reference);
  const syd = area.get(ref.id);
  const mine = profiles.filter((p) => frogs.has(p.id));
  const floor = (xs) => xs.map((v) => Math.max(0.02, v));
  // Only frogs with Sydney records of their own: the rest have borrowed curves and counts.
  const real = mine.filter((p) => /^\d+ records/.test(p.basis) && p.records.total > 0);
  const seasonOf = (p) => p.seasonBase ?? p.season;
  const group = pooled(real.map((p) => ({ curve: seasonOf(p), n: p.records.total })));
  const nightGroup = pooled(real.filter((p) => p.afterSunset).map((p) => ({ curve: p.afterSunsetBase ?? p.afterSunset, n: p.records.evening ?? 0 })));
  const base = new Map(mine.map((p) => [p.id, seasonOf(p)]));
  let count = 0;
  const put = (rec, key, was, now) => {
    const from = `${key}Base`;
    if (now) { rec[from] = was; rec[key] = now; count++; } else if (rec[from]) { rec[key] = rec[from]; delete rec[from]; }
  };
  for (const p of mine) {
    const f = syd.of.get(p.id);
    const season = f && blend(seasonOf(p), f.months, syd.all.months, group);
    put(p, 'season', seasonOf(p), season && floor(season));
    if (p.afterSunset) put(p, 'afterSunset', p.afterSunsetBase ?? p.afterSunset, f && blend(p.afterSunsetBase ?? p.afterSunset, f.afterSunset, syd.all.afterSunset, nightGroup, false));
  }
  for (const r of regions) {
    const a = area.get(r.id);
    if (r.reference || !a || !r.species) continue;
    // A season FrogID alone gave (seasonBase null) is worked out again from nothing.
    const own = r.species.filter((s) => frogs.has(s.id));
    const was = (s) => (s.seasonBase === undefined ? s.season : s.seasonBase) ?? null;
    const here = own.filter((s) => was(s) && s.records >= 5);
    const n = sum(here.map((s) => s.records));
    const w = n / (n + SHRINK);
    const regional = here.length ? pooled(here.map((s) => ({ curve: was(s), n: s.records }))) : group;
    const g = norm(regional.map((v, i) => w * v + (1 - w) * group[i]));
    for (const s of own) {
      const f = a.of.get(s.id);
      const old = was(s);
      const season = f && blend(old ?? base.get(s.id), f.months, a.all.months, g);
      if (season) { s.seasonBase = old; s.season = floor(season); count++; } else if (s.seasonBase !== undefined) { if (old) s.season = old; else delete s.season; delete s.seasonBase; }
    }
  }
  return count;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  sync();
  const file = (name) => new URL(`../../data/${name}.json`, import.meta.url);
  const read = (name) => JSON.parse(readFileSync(file(name)));
  const [activity, regional] = [read('activity-profiles'), read('regional-profiles')];
  const frogs = new Set(read('species').species.filter((s) => s.group === 'frogs').map((s) => s.id));
  const n = applyFrogid({ profiles: activity.profiles, regions: regional.regions, areas: read('frogid-activity').areas, frogs });
  writeFileSync(file('activity-profiles'), `${JSON.stringify(activity, null, 2)}\n`);
  writeFileSync(file('regional-profiles'), `${JSON.stringify(regional, null, 2)}\n`);
  console.log(`${n} frog curves blended with FrogID`);
}
