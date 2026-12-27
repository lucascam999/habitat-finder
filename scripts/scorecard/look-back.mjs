#!/usr/bin/env node
// A first answer without waiting: score the last 80 days with today's app and
// the weather of those days, then judge as judge.mjs does. The finds being
// tested are taken out of the records behind the scores first. Weaker than
// chances saved beforehand: the season and weather curves were fitted on ten
// years that include these days, and spots were chosen knowing some finds.
//
//   node scripts/scorecard/look-back.mjs --dir <folder>   writes past.json and past.md
import { mkdirSync, writeFileSync } from 'node:fs';
import { createScorer } from '../../src/scores.js';
import { batchUrl, gridKey } from '../../src/scoring/forecast.js';
import { localDate } from '../../src/scoring/live.js';
import { PARTS, addDays, judge, outings, packPart, scorecard, words } from './core.mjs';
import { areaEffort, arg, loadData, read, sleep, walkRows, withWeather } from './shared.mjs';

const DAYS = 80; // Open-Meteo gives 92 past days; scores need 10 before the first
const CHUNK = 30; // about 230 calls a request against the free 600 a minute
const dir = arg('--dir');
if (!dir) throw new Error('Usage: look-back.mjs --dir <folder>');
const today = localDate();
const [from, to] = [addDays(today, -DAYS), addDays(today, -1)];
const data = loadData();
const species = new Map(data.species.map((s) => [s.id, s]));
const groupOf = (id) => species.get(id)?.group;
const feed = read('data/sightings').spots;
const outs = outings(feed, groupOf).filter((o) => o.date >= from && o.date <= to);

// Take the last 90 days out of what the scores know.
const seen = new Map(feed.map((f) => {
  const visits = new Map();
  for (const r of f.records) if (r.nearWalk) (visits.get(r.speciesId) ?? visits.set(r.speciesId, new Set()).get(r.speciesId)).add(`${r.observer}|${r.observed}`);
  return [f.id, visits];
}));
const held = {
  ...data,
  sightings: [],
  'local-records': data['local-records'].map((r) => ({
    ...r,
    species: r.species.map((s) => ({ ...s, allTime: Math.max(0, s.allTime - s.last90), last90: 0, visits: Math.max(0, (s.visits ?? 0) - (seen.get(r.id)?.get(s.id)?.size ?? 0)) }))
  }))
};

// Weather for the walks with finds; the others borrow the nearest of those.
const wanted = [...new Set(outs.map((o) => o.spot))].map((id) => data.spots.find((s) => s.id === id)).filter(Boolean);
const keys = [...new Set(wanted.map((s) => gridKey(s.location.lat, s.location.lng)))].sort();
const weather = {};
for (let i = 0; i < keys.length; i += CHUNK) {
  const { url, keys: order } = batchUrl(keys.slice(i, i + CHUNK), 'Australia/Sydney', 92);
  let body = null;
  for (let t = 0; t < 4 && !body; t++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'herp-forecast-feed' } }).catch(() => null);
    if (res?.ok) body = await res.json();
    else { console.error(`Open-Meteo HTTP ${res?.status ?? 'error'}`); await sleep(65000); }
  }
  if (!body) throw new Error('Open-Meteo did not answer');
  [body].flat().forEach((om, j) => { weather[order[j]] = om; });
  await sleep(30000);
}
const scorer = createScorer(held, { date: today, repoWalks: [], ...withWeather(weather, data.spots) });

const index = new Map();
const number = (id) => { if (!index.has(id)) index.set(id, index.size); return index.get(id); };
const files = [];
for (let d = from; d <= to; d = addDays(d, 1)) {
  // Every walk one day a week is enough to rank places; the walks with finds need every day.
  const rows = await scorer.scoreWeek((Date.parse(d) / 86400000) % 7 === 0 ? data.spots : wanted, [d]);
  if (!rows.length) throw new Error(`No scores for ${d}`);
  files.push({ savedAt: new Date().toISOString(), ...Object.fromEntries(Object.keys(PARTS).map((p) => [p, packPart(rows, p, d, number)])) });
  scorer.weekRows.clear();
}
for (const f of files) f.species = [...index.keys()];

const spots = new Map(data.spots.map((s) => [s.id, s]));
const effort = await areaEffort(outs, (id) => spots.get(id), addDays(from, -20), today);
const days = judge(files, outs, { groupOf, effort, late: true });
const weekly = files.filter((f) => (Date.parse(f.day.date) / 86400000) % 7 === 0);
const card = scorecard(days, { groupOf, walks: await walkRows(weekly, days, data.spots, groupOf) });
mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}/past.json`, `${JSON.stringify({ schemaVersion: 1, checked: today, ...card, days }, null, 1)}\n`);
writeFileSync(`${dir}/past.md`, words(card, {
  name: (id) => species.get(id)?.commonName ?? id,
  title: `Looking back over ${DAYS} days`,
  intro: `Worked out ${today}, after the fact, with those days' own finds taken out of the records behind the scores. Weaker evidence than chances saved beforehand. How to read this: docs/research/scorecard.md on main.`
}));
console.log(words(card, { name: (id) => species.get(id)?.commonName ?? id }));
