#!/usr/bin/env node
// Fit how recent rain changes a frog guild's share of Sydney night frog
// records, after season. Used to size the guild rain curves in
// data/scoring-model.json (docs/research/scoring-model.md, "Species guilds").
//
//   NODE_USE_ENV_PROXY=1 node scripts/fit-guilds.mjs [--cache /tmp/guild-cache.json] [--out docs/research/guild-fit.json]
//
// Method:
// - iNaturalist research-grade frog records (Anura) in the Sydney box since
//   2016, timed 7pm to midnight local. One row per evening with any frog record.
// - y = guild records, n = all frog records that evening. The other frogs are
//   the effort baseline, so the result is the guild's rain response OVER AND
//   ABOVE the frog group's own rain curve.
// - Binomial GLM (logit link): season (2 harmonics) + year + rain bins.
//   Multipliers are relative to the driest bin, with 95% intervals.
// - Caveat: people go frogging after rain, which raises all frog records; the
//   baseline absorbs most of that. Small guilds give wide intervals.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const cachePath = opt('--cache', null);
const outPath = opt('--out', 'docs/research/guild-fit.json');
const BOX = 'nelat=-33.4&nelng=151.4&swlat=-34.2&swlng=150.6';
const POINT = { lat: -33.75, lng: 151.1 };
const START = '2016-01-01';

const model = JSON.parse(readFileSync('data/scoring-model.json'));
const guilds = model.groups.flatMap((g) => g.guilds ?? []);
const species = JSON.parse(readFileSync('data/species.json')).species;
const taxonToSpecies = new Map(species.map((s) => [s.inatTaxonId, s.id]));

const BINS = { rain24: [1, 5, 15], rain72: [1, 5, 15, 30] };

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

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
function localOf(iso) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

async function frogRecords() {
  const out = [];
  let idAbove = 0;
  for (;;) {
    const url = `https://api.inaturalist.org/v1/observations?taxon_id=20979&${BOX}&d1=${START}&quality_grade=research&per_page=200&order_by=id&order=asc&id_above=${idAbove}`;
    const j = await getJson(url);
    if (!j.results.length) break;
    for (const o of j.results) {
      idAbove = o.id;
      if (!o.time_observed_at) continue;
      // Walk up the ancestry so subspecies count as their species.
      const ids = [o.taxon?.id, ...(o.taxon?.ancestor_ids ?? [])];
      const sp = ids.map((t) => taxonToSpecies.get(t)).find(Boolean) ?? null;
      out.push({ t: o.time_observed_at, sp });
    }
    process.stderr.write(`${out.length} `);
    await new Promise((res) => setTimeout(res, 1100));
  }
  return out;
}

async function rainHours() {
  const end = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${POINT.lat}&longitude=${POINT.lng}&start_date=${START}&end_date=${end}&hourly=precipitation&timezone=Australia%2FSydney`;
  const j = await getJson(url);
  return { time: j.hourly.time, rain: j.hourly.precipitation };
}

// IRLS for a binomial GLM with a dense design matrix.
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
function fitBinomial(X, y, n) {
  const k = X[0].length;
  let beta = new Array(k).fill(0);
  let XtWX;
  for (let it = 0; it < 30; it++) {
    XtWX = Array.from({ length: k }, () => new Array(k).fill(0));
    const XtWz = new Array(k).fill(0);
    X.forEach((x, i) => {
      const eta = x.reduce((a, v, j) => a + v * beta[j], 0);
      const mu = 1 / (1 + Math.exp(-eta));
      const w = Math.max(1e-9, n[i] * mu * (1 - mu));
      const z = eta + (y[i] - n[i] * mu) / w;
      for (let a = 0; a < k; a++) {
        XtWz[a] += x[a] * w * z;
        for (let b = 0; b < k; b++) XtWX[a][b] += x[a] * w * x[b];
      }
    });
    const next = solve(XtWX, XtWz);
    const delta = Math.max(...next.map((v, j) => Math.abs(v - beta[j])));
    beta = next;
    if (delta < 1e-8) break;
  }
  const se = beta.map((_, j) => Math.sqrt(Math.max(0, solve(XtWX, XtWX.map((_, i) => (i === j ? 1 : 0)))[j])));
  return { beta, se };
}

const binOf = (cuts, v) => cuts.filter((c) => v >= c).length;
const label = (cuts, b) => (b === 0 ? `< ${cuts[0]}` : b === cuts.length ? `>= ${cuts[b - 1]}` : `${cuts[b - 1]} to ${cuts[b]}`);

function fitGuild(rows, members, input) {
  const cuts = BINS[input];
  const nb = cuts.length + 1;
  const keep = rows.filter((r) => r[input] !== null);
  const X = keep.map((r) => {
    const doy = (2 * Math.PI * r.doy) / 365.25;
    const bins = Array.from({ length: nb - 1 }, (_, b) => (binOf(cuts, r[input]) === b + 1 ? 1 : 0));
    return [1, Math.sin(doy), Math.cos(doy), Math.sin(2 * doy), Math.cos(2 * doy), (r.year - 2021) / 5, ...bins];
  });
  const y = keep.map((r) => members.reduce((a, s) => a + (r.bySpecies[s] ?? 0), 0));
  const n = keep.map((r) => r.total);
  const { beta, se } = fitBinomial(X, y, n);
  const out = [];
  for (let b = 0; b < nb; b++) {
    const evenings = keep.filter((r) => binOf(cuts, r[input]) === b);
    const guildRecords = evenings.reduce((a, r) => a + members.reduce((s, m) => s + (r.bySpecies[m] ?? 0), 0), 0);
    const coef = b === 0 ? 0 : beta[5 + b];
    const s = b === 0 ? 0 : se[5 + b];
    const r2 = (x) => Math.round(x * 100) / 100;
    out.push({ bin: label(cuts, b), evenings: evenings.length, guildRecords, ratio: r2(Math.exp(coef)), low: r2(Math.exp(coef - 1.96 * s)), high: r2(Math.exp(coef + 1.96 * s)) });
  }
  return out;
}

const cache = cachePath && existsSync(cachePath) ? JSON.parse(readFileSync(cachePath)) : {};
cache.frogs ??= await frogRecords();
cache.rain ??= await rainHours();
if (cachePath) writeFileSync(cachePath, JSON.stringify(cache));

const hourIdx = new Map(cache.rain.time.map((t, i) => [t, i]));
const rainBack = (date, h) => {
  const s = hourIdx.get(`${date}T19:00`);
  if (s === undefined || s < h) return null;
  let total = 0;
  for (let i = s - h; i < s; i++) total += cache.rain.rain[i] ?? 0;
  return total;
};

const evenings = new Map();
for (const rec of cache.frogs) {
  const { date, hour } = localOf(rec.t);
  if (hour < 19) continue;
  const e = evenings.get(date) ?? { date, total: 0, bySpecies: {} };
  e.total += 1;
  if (rec.sp) e.bySpecies[rec.sp] = (e.bySpecies[rec.sp] ?? 0) + 1;
  evenings.set(date, e);
}
const rows = [...evenings.values()].map((e) => {
  const d = new Date(`${e.date}T12:00:00Z`);
  return { ...e, year: d.getUTCFullYear(), doy: (d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000, rain24: rainBack(e.date, 24), rain72: rainBack(e.date, 72) };
});

const result = { generated: new Date().toISOString().slice(0, 10), point: POINT, start: START, evenings: rows.length, frogRecords: rows.reduce((a, r) => a + r.total, 0), method: 'Binomial GLM: logit(guild share of night frog records) = season (2 harmonics) + year + rain bins. Ratio is relative to the driest bin and sits on top of the frog group rain curve.', guilds: {} };
for (const g of guilds) {
  result.guilds[g.id] = { members: g.species, records: rows.reduce((a, r) => a + g.species.reduce((s, m) => s + (r.bySpecies[m] ?? 0), 0), 0) };
  for (const input of Object.keys(BINS)) result.guilds[g.id][input] = fitGuild(rows, g.species, input);
}
writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result.guilds, null, 1));
