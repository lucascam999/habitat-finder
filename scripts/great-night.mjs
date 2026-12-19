#!/usr/bin/env node
// Great-night check (Lucas, 19 Dec: email at 3pm when a spot scores 8/10 or
// more). Scores every verified spot for tonight with live weather and records,
// then prints the site scores, best first, as JSON. The scheduled task reads
// this and sends the email; this script sends nothing.
//
//   NODE_USE_ENV_PROXY=1 node scripts/great-night.mjs [--threshold 8] [--date YYYY-MM-DD]

import { readFileSync } from 'node:fs';
import { scoreSpotLive, localDate } from '../src/scoring/live.js';
import { calibrate, trialsFromLogs } from '../src/scoring/calibrate.js';
import { siteScore } from '../src/scoring/site.js';
import { DEFAULT_FILTER, candidates } from '../src/spot-filter.js';
import { kmBetween } from '../src/data.js';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const threshold = Number(arg('--threshold', 8));
const date = arg('--date', localDate());

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
const data = { species: read('species').species, spots: read('spots').spots };
const groupModels = new Map(read('scoring-model').groups.map((g) => [g.id, g]));
const profiles = new Map(read('activity-profiles').profiles.map((p) => [p.id, p]));
const calibration = calibrate(trialsFromLogs(read('walk-logs').logs));
const origin = DEFAULT_FILTER.origin;
const names = new Map(data.species.map((s) => [s.id, s.commonName]));
const speciesById = new Map(data.species.map((s) => [s.id, s]));

// Same spots the app would consider: walk and cruise, night, inside the radius.
const pool = new Map();
for (const mode of ['walk', 'cruise']) for (const s of candidates(data.spots, { ...DEFAULT_FILTER, mode })) pool.set(s.id, s);

const rows = [];
for (const spot of pool.values()) {
  try {
    const score = await scoreSpotLive({ spot, data, groupModels, profiles, date, calibration });
    const km = Math.round(kmBetween(origin, spot.location) * 10) / 10;
    const site = siteScore(score, { spot, speciesById, profiles, km });
    const pct = (g) => Math.round((score.groups[g]?.today ?? 0) * 100);
    const top = Object.values(score.groups).flatMap((g) => g.species).sort((a, b) => b.today - a.today).slice(0, 3)
      .map((s) => `${names.get(s.speciesId) || s.speciesId} ${Math.round(s.today * 100)}%`);
    rows.push({ id: spot.id, name: spot.name, km, score: site.ten, snakes: pct('snakes'), frogs: pct('frogs'), geckos: pct('geckos'), dusk: pct('dusk'), likely: top, vetoes: score.vetoes.map((v) => v.label) });
  } catch (err) {
    rows.push({ id: spot.id, name: spot.name, error: String(err.message || err) });
  }
  await new Promise((r) => setTimeout(r, 1200)); // gentle on iNaturalist
}
rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
const great = rows.filter((r) => r.score >= threshold);
console.log(JSON.stringify({ date, threshold, origin: origin.name, great, all: rows }, null, 2));
