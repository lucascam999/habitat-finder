#!/usr/bin/env node
// Everyone's FrogID records, from the yearly public release the Australian
// Museum gives the Atlas of Living Australia (CC BY-NC 4.0). Every frog in it
// was named by FrogID's own experts. Never the live map or anyone's recordings:
// FrogID's terms (4.2) don't allow a dataset made from those.
//
//   node scripts/frogid/build.mjs [--zip file.zip] [--if-new]
//
// --if-new stops early when the release is the one already used and every spot
// has its line. Run by .github/workflows/frogid.yml. Writes:
//
// data/frogid-records.json   per spot, for the app: separate nights each frog
//   was recorded within the spot's radius, and visits beside its walks in the
//   last 5 years (the same rules as iNaturalist visits, src/scoring/local.js).
// data/frogid-visits.json  the days of those visits, so scripts/local-records.mjs
//   doesn't count a frog someone put in both FrogID and iNaturalist twice.
// data/frogid-activity.json  for refit-profiles.mjs and fit-regions.mjs:
//   nights per month and per hour from sunset, for each region.
//
// A night is one person, one evening, one 2 km square, so ten recordings of
// one pond count once. No person or place is written. Threatened frogs
// never get a line at a spot (reserve level only), and a place FrogID has
// blurred is never used as a place.
import { spawn, execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { frogMatcher } from '../../src/frogid.js';
import { kmBetween } from '../../src/data.js';
import { sunsetUtc } from '../../src/scoring/astro.js';
import { VISIT_M, VISIT_YEARS, isStray, nearWalk } from '../../src/scoring/local.js';
import { AFTER_SUNSET_FROM, AFTER_SUNSET_HOURS } from '../../src/scoring/night-clock.js';
import { sync } from '../records/sync.mjs';

export const RELEASE = 'https://dwca-exports.ala.org.au/dr14760.zip';
export const SOURCE = { url: 'https://doi.org/10.15468/wazqft', title: 'Australian Museum: FrogID dataset, through the Atlas of Living Australia', licence: 'CC BY-NC 4.0' };
/** A place less exact than this is left out near spots: FrogID blurs sensitive frogs to 10 km. */
export const PLACE_M = 1000;
const CELL = 0.02; // degrees, about 2 km, as refit-profiles.mjs
const SYDNEY = { nelat: -33.4, nelng: 151.4, swlat: -34.2, swlng: 150.6 }; // the same box as refit-profiles.mjs
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FIELDS = { who: 'recordedBy', name: 'scientificName', lat: 'decimalLatitude', lng: 'decimalLongitude', acc: 'coordinateUncertaintyInMeters', date: 'eventDate', time: 'eventTime' };

/** Column numbers from the archive's own meta.xml, so a new layout can't be misread. */
export function columns(meta) {
  const at = new Map([...meta.matchAll(/<field index="(\d+)" term="([^"]+)"/g)].map((m) => [m[2].split('/').pop(), Number(m[1])]));
  return Object.fromEntries(Object.entries(FIELDS).map(([k, term]) => {
    if (!at.has(term)) throw new Error(`FrogID release has no ${term} column`);
    return [k, at.get(term)];
  }));
}

/** One line of the release as a record, or null when it has no use here. */
export function parseLine(line, col, frogOf) {
  const cells = line.split('\t').map((c) => c.replace(/^"|"$/g, ''));
  const id = frogOf(cells[col.name] ?? '');
  const [lat, lng] = [Number(cells[col.lat] || NaN), Number(cells[col.lng] || NaN)];
  const at = Date.parse(`${cells[col.date]}T${String(cells[col.time]).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')}`);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(at)) return null;
  const hour = Number(cells[col.time].slice(0, 2));
  let evening = cells[col.date];
  if (hour < 9) evening = new Date(Date.parse(`${evening}T12:00:00Z`) - 86400000).toISOString().slice(0, 10); // after midnight belongs to the night before
  const acc = Number(cells[col.acc]);
  return { id, day: cells[col.date], who: cells[col.who], lat, lng, acc: cells[col.acc] && Number.isFinite(acc) ? acc : Infinity, at, evening, hour };
}

const cellOf = (r) => `${Math.floor(r.lat / CELL)}:${Math.floor(r.lng / CELL)}`;
export const nightKey = (r) => `${r.who}|${r.evening}|${cellOf(r)}`;

/** Threatened everywhere, or on the list where the spot is: nothing about it is kept at a spot. */
export const listedAt = (s, spot) => Boolean(s.threatened) || [s.status?.[(spot.state ?? 'NSW').toLowerCase()], s.status?.national].some((x) => ['V', 'E', 'CE'].includes(x?.level));

/** A spot's line (nights within its radius, visits beside its walks) and the days of those visits. */
export function spotRecord(spot, route, near, speciesById, visitsSince) {
  const radiusKm = spot.sightings?.radiusKm ?? 2;
  const all = new Set();
  const nights = {};
  const visits = {};
  const days = {};
  for (const r of near) {
    if (r.acc > PLACE_M || kmBetween(r, spot.location) > radiusKm) continue;
    all.add(nightKey(r));
    const s = speciesById.get(r.id);
    if (!s || listedAt(s, spot) || isStray(s, spot.location.lat, spot.location.lng)) continue;
    (nights[r.id] ??= new Set()).add(nightKey(r));
    if (r.evening >= visitsSince && r.acc <= VISIT_M && nearWalk(r.lat, r.lng, spot, route)) {
      (visits[r.id] ??= new Set()).add(`${r.who}|${r.evening}`);
      (days[r.id] ??= new Set()).add(r.day);
    }
  }
  return {
    record: {
      id: spot.id,
      radiusKm,
      nights: all.size,
      species: Object.keys(nights).sort().map((id) => ({ id, nights: nights[id].size, ...(visits[id] ? { visits: visits[id].size } : {}) }))
    },
    days: Object.fromEntries(Object.keys(days).sort().map((id) => [id, [...days[id]].sort()]))
  };
}

/** Nights per month and per hour from sunset for one area, each frog and all frogs together. */
export function activity(records, { lat, lng }) {
  const sunsets = new Map();
  const seen = new Set();
  const empty = () => ({ months: new Array(12).fill(0), afterSunset: new Array(AFTER_SUNSET_HOURS).fill(0) });
  const all = empty();
  const species = {};
  const add = (who, key, r, bin) => {
    if (!seen.has(`m|${key}`)) { seen.add(`m|${key}`); who.months[Number(r.evening.slice(5, 7)) - 1]++; }
    if (bin >= 0 && bin < AFTER_SUNSET_HOURS && !seen.has(`${bin}|${key}`)) { seen.add(`${bin}|${key}`); who.afterSunset[bin]++; }
  };
  for (const r of records) {
    if (!sunsets.has(r.evening)) sunsets.set(r.evening, sunsetUtc(r.evening, lat, lng));
    const bin = Math.floor((r.at - sunsets.get(r.evening)) / 3600000 - AFTER_SUNSET_FROM);
    const key = nightKey(r);
    add(all, key, r, bin);
    if (r.id) add((species[r.id] ??= empty()), `${r.id}|${key}`, r, bin);
  }
  return { all, species: Object.keys(species).sort().map((id) => ({ id, ...species[id] })) };
}

async function readRelease(zip, frogOf) {
  const col = columns(execFileSync('unzip', ['-p', zip, 'meta.xml'], { encoding: 'utf8' }));
  const unzip = spawn('unzip', ['-p', zip, 'occurrence.tsv'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const done = new Promise((ok, bad) => { unzip.on('error', bad); unzip.on('close', (code) => (code ? bad(new Error(`unzip stopped with ${code}`)) : ok())); });
  const out = [];
  let bad = 0;
  for await (const line of createInterface({ input: unzip.stdout, crlfDelay: Infinity })) {
    const r = parseLine(line, col, frogOf);
    if (r) out.push(r); else bad++;
  }
  await done;
  if (out.length < 900000 || bad > out.length / 100) throw new Error(`FrogID release looks wrong: ${out.length} records, ${bad} unreadable`);
  return out;
}

async function main() {
  sync();
  const read = (f) => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
  const args = process.argv.slice(2);
  const spotsFile = join(ROOT, 'data/frogid-records.json');
  const old = existsSync(spotsFile) ? JSON.parse(readFileSync(spotsFile, 'utf8')) : null;
  const { spots } = read('data/spots.json');
  const head = await fetch(RELEASE, { method: 'HEAD' });
  if (!head.ok) throw new Error(`FrogID release: HTTP ${head.status}`);
  const tag = head.headers.get('etag')?.replaceAll('"', '') ?? null;
  const have = new Set(old?.spots.map((s) => s.id));
  if (args.includes('--if-new') && tag && old?.release === tag && spots.every((s) => have.has(s.id))) { console.log('Nothing new from FrogID.'); return; }

  let zip = args.includes('--zip') ? args[args.indexOf('--zip') + 1] : null;
  const dir = zip ? null : mkdtempSync(join(tmpdir(), 'frogid-'));
  if (!zip) {
    zip = join(dir, 'frogid.zip');
    const res = await fetch(RELEASE);
    if (!res.ok) throw new Error(`FrogID release: HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(zip));
  }
  const species = read('data/species.json').species;
  const records = await readRelease(zip, frogMatcher(species));
  if (dir) rmSync(dir, { recursive: true });
  const through = records.reduce((a, r) => (r.evening > a ? r.evening : a), '');
  const today = new Date().toISOString().slice(0, 10);
  const visitsSince = `${Number(today.slice(0, 4)) - VISIT_YEARS}${today.slice(4)}`;
  const top = { schemaVersion: 1, source: SOURCE, release: tag, through, checked: today, records: records.length };

  // Squares of 0.1 degrees, so each place reads only its own part of Australia.
  const grid = new Map();
  const sq = (lat, lng) => `${Math.floor(lat * 10)}:${Math.floor(lng * 10)}`;
  for (const r of records) { const k = sq(r.lat, r.lng); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(r); }
  const around = ({ lat, lng }, km) => {
    const out = [];
    const dy = km / 110;
    const dx = km / (111 * Math.cos((lat * Math.PI) / 180));
    for (let y = Math.floor((lat - dy) * 10); y <= Math.floor((lat + dy) * 10); y++) {
      for (let x = Math.floor((lng - dx) * 10); x <= Math.floor((lng + dx) * 10); x++) out.push(grid.get(`${y}:${x}`) ?? []);
    }
    return out.flat();
  };

  const speciesById = new Map(species.map((s) => [s.id, s]));
  const routes = new Map(read('data/routes.json').routes.map((r) => [r.id, r]));
  const lines = (list) => list.map((x) => JSON.stringify(x)).join(',\n');
  const write = (file, key, list) => writeFileSync(file, `${JSON.stringify(top).slice(0, -1)},"${key}":[\n${lines(list)}\n]}\n`);
  const made = spots.map((s) => spotRecord(s, routes.get(s.id), around(s.location, s.sightings?.radiusKm ?? 2), speciesById, visitsSince)).sort((a, b) => (a.record.id < b.record.id ? -1 : 1));
  const out = made.map((m) => m.record);
  write(spotsFile, 'spots', out);
  write(join(ROOT, 'data/frogid-visits.json'), 'spots', made.filter((m) => Object.keys(m.days).length).map((m) => ({ id: m.record.id, days: m.days })));

  const box = SYDNEY;
  const areas = [];
  for (const r of read('data/regional-profiles.json').regions) {
    const centre = r.reference ? { lat: (box.nelat + box.swlat) / 2, lng: (box.nelng + box.swlng) / 2 } : r.centre;
    const inside = r.reference
      ? records.filter((x) => x.lat >= box.swlat && x.lat <= box.nelat && x.lng >= box.swlng && x.lng <= box.nelng)
      : around(centre, r.radiusKm).filter((x) => kmBetween(x, centre) <= r.radiusKm);
    areas.push({ id: r.id, ...activity(inside, centre) });
  }
  write(join(ROOT, 'data/frogid-activity.json'), 'areas', areas);
  const with1 = out.filter((s) => s.species.length).length;
  console.log(`${records.length} FrogID records to ${through}: frogs near ${with1} of ${out.length} spots, ${out.filter((s) => s.species.some((x) => x.visits)).length} with visits beside the walk`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
