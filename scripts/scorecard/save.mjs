#!/usr/bin/env node
// Save what the app says today, before anyone goes out: every spot's chance for
// every species, tonight and by day tomorrow. judge.mjs compares them later
// with what turned up. Scored by the app's own code (src/scores.js), on the
// shared forecast every phone reads. No walks from anyone's phone.
//
//   node scripts/scorecard/save.mjs --dir <folder>   writes <folder>/YYYY-MM-DD.json.gz
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { NEW_URL, readNew, withNew } from '../../src/sightings.js';
import { createScorer } from '../../src/scores.js';
import { SHARED_URL, gridKey, sharedMaxH, unpackFeed } from '../../src/scoring/forecast.js';
import { localDate } from '../../src/scoring/live.js';
import { NIGHT_FROM, addDays, localStamp, packPart } from './core.mjs';
import { arg, loadData, read, withWeather } from './shared.mjs';

const dir = arg('--dir');
if (!dir) throw new Error('Usage: save.mjs --dir <folder>');
const now = new Date();
const today = localDate('Australia/Sydney', now);
const path = `${dir}/${today}.json.gz`;
if (existsSync(path)) { console.log(`Already saved for ${today}: the first one stands.`); process.exit(0); }

const data = loadData();
// The newest sightings joined in, as the live app does.
const fresh = await fetch(NEW_URL).then((r) => (r.ok ? r.json() : null), () => null);
const joined = fresh && readNew(fresh);
if (joined) data.sightings = data.sightings.map((f) => withNew(f, joined, read('data/sightings').checked, today));

const forecast = unpackFeed(await fetch(SHARED_URL).then((r) => (r.ok ? r.json() : null)));
if (!forecast || now - Date.parse(forecast.asOf) > sharedMaxH(forecast) * 3600000) throw new Error('No recent shared forecast: nothing saved');
// A spot added since the last forecast waits for tomorrow.
const spots = data.spots.filter((s) => forecast.byKey[gridKey(s.location.lat, s.location.lng)]);
const scorer = createScorer(data, { date: today, ...withWeather(forecast.byKey, data.spots) });
const species = [];
const seen = new Map();
const index = (id) => { if (!seen.has(id)) { seen.set(id, species.length); species.push(id); } return seen.get(id); };
const file = { schemaVersion: 1, savedAt: now.toISOString(), code: process.env.GITHUB_SHA ?? null };
// A run that starts late is not a prediction of tonight.
const parts = [['day', addDays(today, 1)], ...(localStamp(now).slice(11) < NIGHT_FROM ? [['night', today]] : [])];
for (const [part, date] of parts) file[part] = packPart(await scorer.scoreWeek(spots, [date]), part, date, index);
const count = Object.keys(file.day.spots).length;
if (count < data.spots.length / 2) throw new Error(`Only ${count} of ${data.spots.length} spots could be scored: nothing saved`);
mkdirSync(dir, { recursive: true });
writeFileSync(path, gzipSync(JSON.stringify({ ...file, forecastAsOf: forecast.asOf, species }), { level: 9 }));
console.log(`Saved ${parts.map(([p, d]) => `${p} ${d} (${Object.keys(file[p].spots).length} spots)`).join(', ')}, forecast of ${forecast.asOf}`);
