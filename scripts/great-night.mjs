#!/usr/bin/env node
// Great-night check: scores every verified spot for tonight exactly as the app
// does (src/scores.js) and rates the night near the start point out of 10, the
// same number Plan and Today show (src/scoring/day-rating.js). At 9 or more
// ("Definitely go") it writes the GitHub issue that
// .github/workflows/great-night.yml posts, and GitHub emails it.
// It used to wait for one spot to score 8/10, which no spot can reach
// (26 Dec 2026: the best is 6.8 on a perfect night, drive included).
// Spots closed by NPWS are left out, as in the app. This script sends nothing.
//
//   NODE_USE_ENV_PROXY=1 node scripts/great-night.mjs [--threshold 9] [--date YYYY-MM-DD]
//     [--issue issue.json --owner login [--test]]

import { readFileSync, writeFileSync } from 'node:fs';
import { localDate } from '../src/scoring/live.js';
import { dayRating, NEAR } from '../src/scoring/day-rating.js';
import { DEFAULT_FILTER, matchesTime } from '../src/spot-filter.js';
import { buildSchema, checkAll, DATASETS, kmBetween } from '../src/data.js';
import { closuresFor } from '../src/closures.js';
import { alertIssue, GREAT, strictFetcher } from '../src/great-night.js';
import { createScorer } from '../src/scores.js';
import { sync } from './records/sync.mjs';
import { SHARED_URL } from '../src/scoring/forecast.js';

sync();

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const threshold = Number(arg('--threshold', GREAT));
const date = arg('--date', localDate());

// Loaded and checked against the schemas as in the app (src/load.js).
const read = (path) => JSON.parse(readFileSync(new URL(`../${path}.json`, import.meta.url)));
const common = read('schemas/common');
const { data } = checkAll(
  Object.fromEntries(DATASETS.map((n) => [n, read(`data/${n}`)])),
  Object.fromEntries(DATASETS.map((n) => [n, buildSchema(read(`schemas/${n}.schema`), common)]))
);
const origin = DEFAULT_FILTER.origin;
const names = new Map(data.species.map((s) => [s.id, s.commonName]));
const routeNames = new Map(data.routes.map((r) => [r.id, (r.options || []).flatMap((o) => o.mappedNames || [])]));
const closures = closuresFor(data.spots, data.access, [...data['park-alerts'], ...data['state-alerts']], routeNames);

// Only the walks in the repo teach these scores: the ones on Lucas's phone stay there.
const { run: fetcher, state } = strictFetcher();
// The app's shared forecast first (same numbers as every phone, no Open-Meteo
// calls); a missing or stale feed is not a failure: it asks Open-Meteo instead.
const quiet = (url, o) => (url === SHARED_URL ? fetch(url, o) : fetcher(url, o));
const scorer = createScorer(data, { date, fetcher: quiet, storage: null, sharedUrl: SHARED_URL });
scorer.setPlace(origin);
await scorer.whenAll();

// The same spots the app rates a night on.
const pool = data.spots.filter((s) => closures.get(s.id)?.status !== 'closed' && matchesTime(s, 'night') && !s.openHoursOnly);
const kmTo = (s) => kmBetween(origin, s.location);
const rating = dayRating(pool.filter((s) => scorer.rows.has(s.id)).map((s) => ({ km: kmTo(s), score: scorer.rows.get(s.id).score })));

const rows = pool.map((spot) => {
  const row = scorer.rows.get(spot.id);
  if (!row) return { id: spot.id, name: spot.name, error: state.failed ?? scorer.unscored.get(spot.id) ?? 'not scored' };
  const { score } = row;
  const km = Math.round(kmTo(spot) * 10) / 10;
  const pct = (g) => Math.round((score.groups[g]?.today ?? 0) * 100);
  const top = Object.values(score.groups).filter((g) => g.id !== 'dusk').flatMap((g) => g.species).sort((a, b) => b.today - a.today).slice(0, 3)
    .map((s) => `${names.get(s.speciesId) || s.speciesId} ${Math.round(s.today * 100)}%`);
  return { id: spot.id, name: spot.name, km, score: scorer.site(spot.id, km).ten, snakes: pct('snakes'), frogs: pct('frogs'), geckos: pct('geckos'), likely: top, vetoes: score.vetoes.map((v) => v.label) };
}).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
const best = rows.filter((r) => r.score > 0 && r.km <= NEAR.km).slice(0, 5);
const result = { date, threshold, rating: rating?.ten ?? null, word: rating?.go.word ?? null, great: Boolean(rating) && rating.ten >= threshold && !rating.go.warn, best };
console.log(JSON.stringify({ ...result, origin: origin.name, all: rows }, null, 2));

// Fail loudly when the check is not worth trusting, so GitHub flags the run,
// and never send an alert from it.
const failed = rows.filter((r) => r.error);
const issuePath = arg('--issue');
if (!rows.length || !rating || failed.length > rows.length / 2) {
  console.error(`Great-night check failed: ${failed.length} of ${rows.length} spots could not be scored (${failed[0]?.error ?? 'no spots'})`);
  process.exitCode = 1;
} else if (issuePath) {
  const issue = alertIssue(result, { owner: arg('--owner'), test: process.argv.includes('--test') });
  if (issue) writeFileSync(issuePath, JSON.stringify(issue));
}
