#!/usr/bin/env node
// Fit how weather and time of day change the share of Sydney daytime
// iNaturalist records that are day reptiles, after season and observer effort.
// The day twin of fit-weather.mjs; feeds the day group (id dusk) in
// data/scoring-model.json.
//
//   NODE_USE_ENV_PROXY=1 node scripts/fit-day-weather.mjs [--cache /tmp/day-cache.json]
//     [--out docs/research/day-weather-fit.json]
//
// Method (docs/research/scoring-model.md, "Day"):
// - One row per daylight hour since 2016, sunrise to sunset. y = records of
//   the animals in that hour. Effort = all other taxa's records in the same
//   hour, which counts people out with a camera.
// - Poisson GLM with log(effort) as offset: hour's weather in bins, place in
//   the day (0 sunrise to 1 sunset), a 2-harmonic season curve and a year
//   trend. Multipliers are relative to the best bin with 30 or more records,
//   with 95% intervals widened for overdispersion.
// - Check: fitted on 2016 to 2022, then hours from 2023 on are ranked by the
//   fitted weather and time of day alone and compared, worst to best fifth.
// - Caveat: people pick fine days to walk, and birds and flowers are logged
//   on dull ones, so effort is an imperfect yardstick. Read direction and size.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { sunsetUtc, dayLengthMin } from '../src/scoring/astro.js';

const args = process.argv.slice(2);
const arg = (name, dflt) => (args.includes(name) ? args[args.indexOf(name) + 1] : dflt);
const cachePath = arg('--cache', null);
const outPath = arg('--out', 'docs/research/day-weather-fit.json');
const POINT = { lat: -33.75, lng: 151.1 };
const START = '2016-01-01';
const SPLIT = '2023-01-01';
const BOX = 'nelat=-33.4&nelng=151.4&swlat=-34.2&swlng=150.6';

const BINS = {
  dayPart: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9],
  temp: [10, 13, 16, 19, 22, 25, 28, 31, 34],
  cloud: [10, 30, 50, 70, 90, 99],
  rain: [0.1, 0.5, 2],
  wind: [5, 10, 15, 20, 25]
};

// Fresh water, land and sea are different searches: marine animals, escaped
// pets and garden sliders are left out.
const NOT_WILD = /sea-|slider|kingsnake|cornsnake|python/;
const all = JSON.parse(readFileSync('data/species.json')).species.filter((s) => s.group === 'dusk' && !NOT_WILD.test(s.id));
const BIG_SKINK = /blue-tongue|shingle|land-mullet|cunningham|black-rock|pink-tong/;
const kinds = {
  snakes: all.filter((s) => s.taxon === 'snake'),
  turtles: all.filter((s) => s.taxon === 'turtle'),
  monitors: all.filter((s) => /monitor/.test(s.id)),
  dragons: all.filter((s) => /dragon/.test(s.id)),
  bigSkinks: all.filter((s) => BIG_SKINK.test(s.id))
};
const taken = new Set(Object.values(kinds).flat());
kinds.smallSkinks = all.filter((s) => !taken.has(s) && s.activity === 'diurnal');
kinds.duskAndDawn = all.filter((s) => !taken.has(s) && s.activity === 'crepuscular');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(url) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'habitat-finder-refit' } });
      if (r.ok) return await r.json();
      console.error(`HTTP ${r.status} ${url.slice(0, 60)}`);
    } catch (e) { console.error(e.message); }
    await wait(4000 * (i + 1));
  }
  throw new Error(`failed ${url}`);
}

const cache = cachePath && existsSync(cachePath) ? JSON.parse(readFileSync(cachePath)) : {};
const save = () => { if (cachePath) writeFileSync(cachePath, JSON.stringify(cache)); };
cache.hist ??= {};
for (const [k, list] of [['effort', null], ...Object.entries(kinds)]) {
  if (cache.hist[k]) continue;
  const t = list ? `&taxon_id=${list.map((s) => s.inatTaxonId).join(',')}` : '';
  const d = await getJson(`https://api.inaturalist.org/v1/observations/histogram?${BOX}&verifiable=true&date_field=observed&interval=hour&d1=${START}${t}`);
  cache.hist[k] = Object.fromEntries(Object.entries(d.results.hour).filter(([, n]) => n));
  save();
  await wait(1200);
}
if (!cache.wx) {
  const end = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  cache.wx = await getJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${POINT.lat}&longitude=${POINT.lng}&start_date=${START}&end_date=${end}&hourly=temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,cloud_cover&timezone=GMT&wind_speed_unit=kmh`);
  save();
}

const W = cache.wx.hourly;
const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' });
const suns = new Map();
const rows = [];
const mean = (a, b) => (a === null || b === null || b === undefined ? null : (a + b) / 2);
for (let i = 0; i + 1 < W.time.length; i++) {
  const key = `${W.time[i]}:00Z`;
  const ms = Date.parse(key);
  const date = localDate.format(new Date(ms));
  if (!suns.has(date)) { const set = sunsetUtc(date, POINT.lat, POINT.lng).getTime?.() ?? sunsetUtc(date, POINT.lat, POINT.lng); const len = dayLengthMin(date, POINT.lat, POINT.lng) * 60000; suns.set(date, [set - len, len]); }
  const [rise, len] = suns.get(date);
  const dayPart = (ms + 1800000 - rise) / len;
  if (dayPart < 0 || dayPart > 1) continue;
  const w = { dayPart, temp: mean(W.temperature_2m[i], W.temperature_2m[i + 1]), cloud: mean(W.cloud_cover[i], W.cloud_cover[i + 1]), rain: W.precipitation[i + 1], wind: mean(W.wind_speed_10m[i], W.wind_speed_10m[i + 1]) };
  if (Object.values(w).some((v) => v === null || v === undefined)) continue;
  const effort = cache.hist.effort[key] ?? 0;
  if (effort < 3) continue;
  rows.push({ date, key, w, effort, doy: (Date.parse(date) - Date.parse(`${date.slice(0, 4)}-01-01`)) / 86400000, year: Number(date.slice(0, 4)) - 2020 });
}

const binOf = (v, cuts) => cuts.filter((c) => v >= c).length;
const label = (cuts, i) => (i === 0 ? `<${cuts[0]}` : i === cuts.length ? `${cuts[i - 1]}+` : `${cuts[i - 1]} to ${cuts[i]}`);

/** Poisson GLM by iteratively reweighted least squares, sparse dummy rows. */
function glm(X, y, off, p) {
  const beta = new Float64Array(p);
  beta[0] = Math.log(y.reduce((a, b) => a + b, 0) / off.reduce((a, b) => a + Math.exp(b), 0));
  let cov;
  for (let it = 0; it < 30; it++) {
    const A = Array.from({ length: p }, () => new Float64Array(p));
    const g = new Float64Array(p);
    for (let i = 0; i < X.length; i++) {
      let eta = off[i];
      for (const [j, v] of X[i]) eta += beta[j] * v;
      const mu = Math.exp(eta);
      for (const [j, v] of X[i]) { g[j] += (y[i] - mu) * v; for (const [k, u] of X[i]) A[j][k] += mu * v * u; }
    }
    for (let j = 0; j < p; j++) A[j][j] += 1e-3; // tiny ridge, for empty bins
    cov = inverse(A);
    let step = 0;
    for (let j = 0; j < p; j++) { let d = 0; for (let k = 0; k < p; k++) d += cov[j][k] * g[k]; d = Math.max(-2, Math.min(2, d)); beta[j] += d; step = Math.max(step, Math.abs(d)); }
    if (step < 1e-6) break;
  }
  return { beta, cov };
}
function inverse(M) {
  const n = M.length;
  const A = M.map((r, i) => { const x = new Float64Array(2 * n); x.set(r); x[n + i] = 1; return x; });
  for (let c = 0; c < n; c++) {
    let q = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[q][c])) q = r;
    [A[c], A[q]] = [A[q], A[c]];
    const d = A[c][c];
    for (let k = 0; k < 2 * n; k++) A[c][k] /= d;
    for (let r = 0; r < n; r++) if (r !== c && A[r][c]) { const f = A[r][c]; for (let k = 0; k < 2 * n; k++) A[r][k] -= f * A[c][k]; }
  }
  return A.map((r) => r.slice(n));
}

const start = {};
let P = 6; // intercept, 4 season terms, year
for (const [k, cuts] of Object.entries(BINS)) { start[k] = P; P += cuts.length; } // first bin is the reference
const designOf = (r) => {
  const t = (2 * Math.PI * r.doy) / 365.25;
  const x = [[0, 1], [1, Math.sin(t)], [2, Math.cos(t)], [3, Math.sin(2 * t)], [4, Math.cos(2 * t)], [5, r.year / 4]];
  for (const [k, cuts] of Object.entries(BINS)) { const b = binOf(r.w[k], cuts); if (b) x.push([start[k] + b - 1, 1]); }
  return x;
};
const X = rows.map(designOf);

const result = {};
for (const k of [...Object.keys(kinds), 'all']) {
  const count = (r) => (k === 'all' ? Object.keys(kinds).reduce((a, g) => a + (cache.hist[g][r.key] ?? 0), 0) : cache.hist[k][r.key] ?? 0);
  const y = rows.map(count);
  const off = rows.map((r, i) => Math.log(Math.max(1, r.effort - y[i])));
  const { beta, cov } = glm(X, y, off, P);
  let chi = 0;
  X.forEach((x, i) => { const mu = Math.exp(off[i] + x.reduce((a, [j, v]) => a + beta[j] * v, 0)); chi += (y[i] - mu) ** 2 / mu; });
  const phi = Math.max(1, chi / (rows.length - P));
  const effects = {};
  for (const [name, cuts] of Object.entries(BINS)) {
    const bins = Array.from({ length: cuts.length + 1 }, (_, b) => ({ bin: label(cuts, b), hours: 0, records: 0, est: b ? beta[start[name] + b - 1] : 0, j: b ? start[name] + b - 1 : null }));
    rows.forEach((r, i) => { const b = bins[binOf(r.w[name], cuts)]; b.hours++; b.records += y[i]; });
    const best = bins.filter((b) => b.records >= 30).reduce((a, b) => (!a || b.est > a.est ? b : a), null) ?? bins[0];
    effects[name] = bins.map((b) => {
      const v = (b.j === null ? 0 : cov[b.j][b.j]) + (best.j === null ? 0 : cov[best.j][best.j]) - (b.j === null || best.j === null ? 0 : 2 * cov[b.j][best.j]);
      const se = Math.sqrt(Math.max(0, v) * phi);
      const x = (d) => Math.round(Math.exp(b.est - best.est + d) * 100) / 100;
      return { bin: b.bin, hours: b.hours, records: b.records, multiplier: x(0), low: x(-1.96 * se), high: x(1.96 * se) };
    });
  }
  // Held-out check: fit before the split, rank later hours on weather and time of day.
  const early = rows.map((r) => r.date < SPLIT);
  const pick = (xs) => xs.filter((_, i) => early[i]);
  const b2 = glm(pick(X), pick(y), pick(off), P).beta;
  const late = rows.map((r, i) => ({ r, i })).filter(({ i }) => !early[i])
    .map(({ r, i }) => ({ y: y[i], e: Math.exp(off[i]) * Math.exp(X[i].filter(([j]) => j >= 1 && j <= 4).reduce((a, [j, v]) => a + b2[j] * v, 0)), s: X[i].filter(([j]) => j >= 6).reduce((a, [j, v]) => a + b2[j] * v, 0) }))
    .sort((a, b) => a.s - b.s);
  const fifths = Array.from({ length: 5 }, (_, q) => late.slice(Math.floor((q * late.length) / 5), Math.floor(((q + 1) * late.length) / 5)));
  const rate = fifths.map((f) => f.reduce((a, x) => a + x.y, 0) / f.reduce((a, x) => a + x.e, 0));
  result[k] = { records: y.reduce((a, b) => a + b, 0), overdispersion: Math.round(phi * 100) / 100, effects, heldOut: { from: SPLIT, records: late.reduce((a, x) => a + x.y, 0), worstToBestFifth: rate.map((x) => Math.round((x / rate[2]) * 100) / 100) } };
}
// Hot days apart: does the best time move earlier? Records per 100 other
// records by place in the day, on days reaching 32 C or more against the rest
// of October to March (warm season both, so season is held roughly level).
const peakOf = new Map();
for (const r of rows) peakOf.set(r.date, Math.max(peakOf.get(r.date) ?? -99, r.w.temp));
const PARTS = [0.25, 0.5, 0.75];
const hotDays = {};
for (const k of Object.keys(kinds)) {
  const cell = () => Array.from({ length: 4 }, () => ({ records: 0, effort: 0 }));
  const by = { hot: cell(), other: cell() };
  for (const r of rows) {
    if (![10, 11, 12, 1, 2, 3].includes(Number(r.date.slice(5, 7)))) continue;
    const c = by[peakOf.get(r.date) >= 32 ? 'hot' : 'other'][binOf(r.w.dayPart, PARTS)];
    c.records += cache.hist[k][r.key] ?? 0;
    c.effort += r.effort;
  }
  hotDays[k] = Object.fromEntries(Object.entries(by).map(([n, cs]) => [n, cs.map((c, i) => ({ dayPart: label(PARTS, i), records: c.records, per100: Math.round((c.records / c.effort) * 1000) / 10 }))]));
}
for (const [k, h] of Object.entries(hotDays)) console.log(`${k}: hot ${h.hot.map((c) => `${c.per100} (${c.records})`).join(', ')} | other ${h.other.map((c) => `${c.per100} (${c.records})`).join(', ')}`);
writeFileSync(outPath, `${JSON.stringify({ generated: new Date().toISOString().slice(0, 10), point: POINT, from: START, to: rows.at(-1).date, daylightHours: rows.length, kinds: Object.fromEntries(Object.entries(kinds).map(([k, l]) => [k, l.map((s) => s.id)])), result, hotDays }, null, 1)}\n`);
for (const [k, r] of Object.entries(result)) {
  console.log(`\n${k}: ${r.records} records, dispersion ${r.overdispersion}, held-out fifths ${r.heldOut.worstToBestFifth.join(' ')}`);
  for (const [n, bins] of Object.entries(r.effects)) console.log(`  ${n}: ${bins.map((b) => `${b.bin}=${b.multiplier}${b.records < 30 ? '?' : ''}`).join('  ')}`);
}
