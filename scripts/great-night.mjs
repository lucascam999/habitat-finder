#!/usr/bin/env node
// Great-night check (Lucas, 19 Dec: email at 3pm when a spot scores 8/10 or
// more). Scores every verified spot for tonight with live weather and records,
// then prints the site scores, best first, as JSON. Spots closed by NPWS are
// left out, as in the app. This script sends nothing: with --issue it writes
// the GitHub issue that .github/workflows/great-night.yml posts, and GitHub
// emails it.
//
//   NODE_USE_ENV_PROXY=1 node scripts/great-night.mjs [--threshold 8] [--date YYYY-MM-DD]
//     [--issue issue.json --owner login [--test]]

import { runoffSpots } from '../src/spot-habitat.js';
import { searchedShare } from '../src/feasibility.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { scoreSpotLive, localDate } from '../src/scoring/live.js';
import { regionalContext } from '../src/scoring/regions.js';
import { learnFromWalks, spotMix } from '../src/scoring/learn.js';
import { siteScore, gateWalkInKm } from '../src/scoring/site.js';
import { DEFAULT_FILTER, candidates } from '../src/spot-filter.js';
import { kmBetween } from '../src/data.js';
import { closuresFor } from '../src/closures.js';
import { alertIssue, strictFetcher } from '../src/great-night.js';
import { recordsFromFile } from '../src/scores.js';
import { regionalPriors, notFieldTargets, profileZones } from '../src/scoring/habitat-prior.js';
import { sync } from './records/sync.mjs';
import { SHARED_URL, sharedMaxH, unpackFeed, feedFetcher } from '../src/scoring/forecast.js';

sync();

// The app's shared forecast when it is fresh, so the alert gives the app's numbers.
let feed = null;
try {
  const res = await fetch(SHARED_URL);
  if (res.ok) feed = unpackFeed(await res.json());
  if (feed && Date.now() - Date.parse(feed.asOf) >= sharedMaxH(feed) * 3600000) feed = null;
} catch { /* ask Open-Meteo per spot */ }

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const threshold = Number(arg('--threshold', 8));
const date = arg('--date', localDate());

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
const data = { species: read('species').species, spots: read('spots').spots };
// Same stored records as the app, so the alert and the app agree.
const fileRecords = new Map(read('local-records').spots.map((r) => [r.id, recordsFromFile(r)]));
const groupModels = new Map(read('scoring-model').groups.map((g) => [g.id, g]));
const profiles = new Map(read('activity-profiles').profiles.map((p) => [p.id, p]));
// Each spot's own region: rarity, best months, local climate (as the app).
const regional = regionalContext(read('regional-profiles').regions, profiles, groupModels);
// Only the walks in the repo: the ones on Lucas's phone stay there.
const calibration = learnFromWalks(read('walk-logs').logs, { baseP2: (id) => profiles.get(id)?.p2 ?? null });
const habitatFor = regionalPriors(data.spots, fileRecords, data.species, { exclude: notFieldTargets(read('species-profiles').profiles), zones: profileZones(read('species-profiles').profiles), routes: read('routes').routes, regions: read('regional-profiles').regions, hidden: new Set(data.species.filter((s) => s.threatened).map((s) => s.id)) });
const runoff = runoffSpots(read('spot-habitat').checks);
const searchedAt = searchedShare(read('feasibility').checks, read('routes').routes, read('species-profiles').profiles);
const origin = DEFAULT_FILTER.origin;
const names = new Map(data.species.map((s) => [s.id, s.commonName]));
const speciesById = new Map(data.species.map((s) => [s.id, s]));

const routes = read('routes').routes;
const routesById = new Map(routes.map((r) => [r.id, r]));
const routeNames = new Map(routes.map((r) => [r.id, (r.options || []).flatMap((o) => o.mappedNames || [])]));
const closures = closuresFor(data.spots, read('access').access, read('park-alerts').alerts, routeNames);

// Same spots the app would consider: walk and cruise, night, inside the radius.
const pool = new Map();
for (const mode of ['walk', 'cruise']) for (const s of candidates(data.spots, { ...DEFAULT_FILTER, time: 'night', mode })) {
  if (closures.get(s.id)?.status !== 'closed') pool.set(s.id, s);
}

const rows = [];
for (const spot of pool.values()) {
  try {
    const { run: fetcher, state } = strictFetcher({ fetcher: feedFetcher(date === localDate() ? feed : null) });
    const region = regional.regionOf(spot.location);
    const score = await scoreSpotLive({ spot, data, groupModels: regional.modelsFor(region, date), profiles: regional.profilesFor(region), date, calibration, fetcher, records: fileRecords.get(spot.id) ?? null, habitat: habitatFor(spot), mix: spotMix(spot, routesById.get(spot.id)), runoff: runoff.has(spot.id), searched: searchedAt(spot.id) });
    if (state.failed) throw new Error(state.failed);
    const km = Math.round(kmBetween(origin, spot.location) * 10) / 10;
    const site = siteScore(score, { spot, speciesById, profiles: regional.profilesFor(region), km, gateWalkKm: gateWalkInKm(spot, data.spots, routesById.get(spot.id)) });
    const pct = (g) => Math.round((score.groups[g]?.today ?? 0) * 100);
    const top = Object.values(score.groups).filter((g) => g.id !== 'dusk').flatMap((g) => g.species).sort((a, b) => b.today - a.today).slice(0, 3)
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

const issuePath = arg('--issue');
if (issuePath) {
  const issue = alertIssue({ date, threshold, great }, { owner: arg('--owner'), test: process.argv.includes('--test') });
  if (issue) writeFileSync(issuePath, JSON.stringify(issue));
}

// Fail loudly when the check is not worth trusting, so GitHub flags the run.
const failed = rows.filter((r) => r.error);
if (!rows.length || failed.length > rows.length / 2) {
  console.error(`Great-night check failed: ${failed.length} of ${rows.length} spots could not be scored (${failed[0]?.error ?? 'no spots'})`);
  process.exitCode = 1;
}
