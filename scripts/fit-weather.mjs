#!/usr/bin/env node
// Fit how weather changes the share of Sydney night-time iNaturalist records
// that are frogs, nocturnal snakes or geckos, after season and observer effort.
//
// Run after refit-profiles.mjs (it reads the same cache):
//   node scripts/fit-weather.mjs --cache /tmp/inat-cache.json [--out docs/research/weather-fit.json]
//
// Method (docs/research/scoring-model.md):
// - One row per evening, 2016 to now. y = the group's records timed 7pm to
//   midnight local. Effort = all other taxa's records in the same hours (moths,
//   spiders, mammals...), which counts people out at night with a camera.
// - Binomial GLM (logit link): chance a night record is the group, given
//   weather bins, a 2-harmonic season curve and a year trend. With small
//   shares this is close to a log-rate ratio per unit of effort.
// - Each weather input is cut into bins and reported as a multiplier relative
//   to its best bin, with a 95% interval, so it maps straight onto the
//   piecewise curves in data/scoring-model.json.
// - Caveat: other night taxa (moths) also like warm, humid nights, so effects
//   are understated, never overstated. People also choose good nights to go
//   herping, which overstates them. Read the results as direction and rough size.

import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const cachePath = args[args.indexOf('--cache') + 1];
const outPath = args.includes('--out') ? args[args.indexOf('--out') + 1] : 'docs/research/weather-fit.json';
const POINT = { lat: -33.75, lng: 151.1 }; // central northern Sydney
const START = '2016-01-01';
const BOX = 'nelat=-33.4&nelng=151.4&swlat=-34.2&swlng=150.6';

const BINS = {
  tempWindow: [10, 12, 14, 16, 18, 20, 22, 24],
  meanMin10: [8, 10, 12, 14, 16, 18],
  rain72: [0.2, 2, 5, 10, 25],
  rainDuring: [0.2, 1, 3],
  rhWindow: [50, 60, 70, 80, 90],
  windMax: [5, 10, 15, 20, 25],
  gustMax: [15, 25, 35, 45],
  moonlight: [0.1, 0.3, 0.6]
};

async function getJson(url) {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'habitat-finder-refit' } });
      if (r.ok) return await r.json();
      console.error(`HTTP ${r.status}`);
    } catch (e) {
      console.error(e.message);
    }
    await new Promise((res) => setTimeout(res, 4000 * (i + 1)));
  }
  throw new Error(`failed ${url}`);
}

const fmtDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
function localOf(iso) {
  const parts = Object.fromEntries(fmtDate.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

// Small dense linear algebra for IRLS.
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}
function invert(A) {
  const n = A.length;
  return Array.from({ length: n }, (_, j) => solve(A, A.map((_, i) => (i === j ? 1 : 0)))).reduce((acc, col, j) => {
    col.forEach((v, i) => { acc[i][j] = v; });
    return acc;
  }, Array.from({ length: n }, () => new Array(n).fill(0)));
}

function fitBinomial(X, y, n, ridge = 1e-3) {
  const p = X[0].length;
  let beta = new Array(p).fill(0);
  for (let it = 0; it < 50; it++) {
    const H = Array.from({ length: p }, () => new Array(p).fill(0));
    const g = new Array(p).fill(0);
    for (let i = 0; i < X.length; i++) {
      const eta = X[i].reduce((a, x, j) => a + x * beta[j], 0);
      const mu = 1 / (1 + Math.exp(-eta));
      const w = n[i] * mu * (1 - mu);
      for (let j = 0; j < p; j++) {
        g[j] += X[i][j] * (y[i] - n[i] * mu);
        for (let k = j; k < p; k++) H[j][k] += w * X[i][j] * X[i][k];
      }
    }
    for (let j = 0; j < p; j++) {
      H[j][j] += ridge;
      g[j] -= ridge * beta[j];
      for (let k = 0; k < j; k++) H[j][k] = H[k][j];
    }
    const step = solve(H, g);
    beta = beta.map((b, j) => b + step[j]);
    if (Math.max(...step.map(Math.abs)) < 1e-7) {
      return { beta, cov: invert(H) };
    }
  }
  throw new Error('IRLS did not converge');
}

function binOf(edges, v) {
  let i = 0;
  while (i < edges.length && v >= edges[i]) i++;
  return i;
}
const label = (edges, i) => (i === 0 ? `< ${edges[0]}` : i === edges.length ? `>= ${edges[i - 1]}` : `${edges[i - 1]} to ${edges[i]}`);

async function main() {
  const cache = JSON.parse(readFileSync(cachePath));
  const species = JSON.parse(readFileSync('data/species.json')).species;
  const groupOf = (s) => (s.activity === 'diurnal' ? 'dusk' : s.group);
  const groupIds = {};
  for (const s of species) (groupIds[groupOf(s)] ??= new Set()).add(s.inatTaxonId);

  // Night effort: all-taxa records 7pm to midnight per local evening.
  const hourly = await getJson(`https://api.inaturalist.org/v1/observations/histogram?${BOX}&verifiable=true&date_field=observed&interval=hour&d1=${START}`);
  const effort = new Map();
  for (const [iso, c] of Object.entries(hourly.results.hour)) {
    if (!c) continue;
    const l = localOf(iso);
    if (l.hour >= 19) effort.set(l.date, (effort.get(l.date) ?? 0) + c);
  }

  // Group records and all herp records in the same window.
  const counts = { frogs: new Map(), snakes: new Map(), geckos: new Map() };
  const herpsNight = new Map();
  for (const r of cache.herps) {
    if (!r.time) continue;
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})/.exec(r.time);
    if (!m || Number(m[2]) < 19 || m[1] < START) continue;
    herpsNight.set(m[1], (herpsNight.get(m[1]) ?? 0) + 1);
    for (const g of Object.keys(counts)) {
      if (r.taxa.some((t) => groupIds[g].has(t))) counts[g].set(m[1], (counts[g].get(m[1]) ?? 0) + 1);
    }
  }

  // Weather for every evening.
  const end = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
  const wx = await getJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${POINT.lat}&longitude=${POINT.lng}&start_date=${START}&end_date=${end}&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_gusts_10m,cloud_cover&daily=temperature_2m_min&timezone=Australia%2FSydney`);
  const { moonlight } = await import('../src/scoring/astro.js');
  const H = wx.hourly;
  const di = new Map(wx.daily.time.map((d, i) => [d, i]));
  const rows = [];
  for (let i = 0; i + 23 < H.time.length; i += 24) {
    const date = H.time[i].slice(0, 10);
    const w = [20, 21, 22].map((h) => i + h);
    const v = (k) => w.map((j) => H[k][j]);
    if (v('temperature_2m').some((x) => x === null)) continue;
    const s = i + 20;
    const rain72 = H.precipitation.slice(Math.max(0, s - 72), s).reduce((a, b) => a + (b ?? 0), 0);
    const d = di.get(date);
    const mins = wx.daily.temperature_2m_min.slice(Math.max(0, d - 9), d + 1).filter((x) => x !== null);
    const offset = wx.utc_offset_seconds ?? 36000;
    const ml = w.map((j) => moonlight(new Date(Date.parse(`${H.time[j]}:00Z`) - offset * 1000 + 1800000), POINT.lat, POINT.lng, H.cloud_cover[j]));
    const tot = effort.get(date) ?? 0;
    const herp = herpsNight.get(date) ?? 0;
    const other = tot - herp;
    if (other < 5) continue;
    const month = Number(date.slice(5, 7));
    const doy = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${date.slice(0, 4)}-01-01T00:00:00Z`)) / 86400000;
    rows.push({
      date, month, doy, year: Number(date.slice(0, 4)), other,
      tempWindow: v('temperature_2m').reduce((a, b) => a + b) / 3,
      rhWindow: v('relative_humidity_2m').reduce((a, b) => a + b) / 3,
      windMax: Math.max(...v('wind_speed_10m')),
      gustMax: Math.max(...v('wind_gusts_10m')),
      rainDuring: Math.max(...v('precipitation')),
      rain72,
      meanMin10: mins.reduce((a, b) => a + b, 0) / mins.length,
      moonlight: ml.reduce((a, b) => a + b) / 3
    });
  }
  console.error(`${rows.length} evenings with night effort`);

  const result = { generated: new Date().toISOString().slice(0, 10), point: POINT, start: START, evenings: rows.length, method: 'Binomial GLM per group and per weather input: logit(share of night records) = season (2 harmonics) + year + weather bins. One weather input at a time, then all together.', groups: {} };
  for (const g of Object.keys(counts)) {
    result.groups[g] = { records: [...counts[g].values()].reduce((a, b) => a + b, 0), single: {}, joint: {} };
    const ys = rows.map((r) => counts[g].get(r.date) ?? 0);
    const ns = rows.map((r, i) => r.other + ys[i]);
    const base = (r) => {
      const a = (2 * Math.PI * r.doy) / 365.25;
      return [1, Math.sin(a), Math.cos(a), Math.sin(2 * a), Math.cos(2 * a), (r.year - 2021) / 5];
    };
    const report = (fit, offset, edges, key) => {
      const k = edges.length + 1;
      const coefs = [0, ...fit.beta.slice(offset, offset + k - 1)];
      const ses = [0, ...Array.from({ length: k - 1 }, (_, j) => Math.sqrt(fit.cov[offset + j][offset + j]))];
      const nBin = new Array(k).fill(0);
      rows.forEach((r) => { nBin[binOf(edges, r[key])]++; });
      const best = Math.max(...coefs.filter((_, i) => nBin[i] >= 30));
      return coefs.map((c, i) => ({
        bin: label(edges, i),
        evenings: nBin[i],
        multiplier: Math.round(Math.exp(c - best) * 100) / 100,
        low: Math.round(Math.exp(c - best - 1.96 * ses[i]) * 100) / 100,
        high: Math.round(Math.exp(c - best + 1.96 * ses[i]) * 100) / 100
      }));
    };
    // One input at a time (with season and year).
    for (const [key, edges] of Object.entries(BINS)) {
      const X = rows.map((r) => {
        const b = binOf(edges, r[key]);
        return [...base(r), ...Array.from({ length: edges.length }, (_, j) => (b === j + 1 ? 1 : 0))];
      });
      result.groups[g].single[key] = report(fitBinomial(X, ys, ns), 6, edges, key);
    }
    // Joint model: temperature, 10-day warmth, rain72, humidity, wind, moon.
    const jointKeys = ['tempWindow', 'meanMin10', 'rain72', 'rhWindow', 'windMax', 'moonlight'];
    const X = rows.map((r) => {
      const out = base(r);
      for (const key of jointKeys) {
        const b = binOf(BINS[key], r[key]);
        out.push(...Array.from({ length: BINS[key].length }, (_, j) => (b === j + 1 ? 1 : 0)));
      }
      return out;
    });
    const fit = fitBinomial(X, ys, ns, 0.5);
    let off = 6;
    for (const key of jointKeys) {
      result.groups[g].joint[key] = report(fit, off, BINS[key], key);
      off += BINS[key].length;
    }
    console.error(`${g}: ${result.groups[g].records} night records`);
  }
  writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
  console.error(`wrote ${outPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
