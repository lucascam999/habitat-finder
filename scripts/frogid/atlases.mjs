#!/usr/bin/env node
// Frogs, snakes and lizards near every spot from the state wildlife atlases, museums and survey
// groups that share their records for reuse through the Atlas of Living
// Australia (docs/research/frog-atlases.md). FrogID and iNaturalist have their
// own scripts and are not read here.
//
//   node scripts/frogid/atlases.mjs [--dir folder] [--if-due]
//
// --dir    a folder of archives already downloaded (dr368.zip and so on).
// --if-due stops early when the last run is under 28 days old and every spot has
//          its line. Run by .github/workflows/frogid.yml. About 5 GB is
//          downloaded, one archive at a time, and nothing of it is kept.
//
// data/atlas-records.json  per spot, for the app: separate days each animal was
//   recorded within the spot's radius since 2000, and days beside its walks in
//   the last 5 years.
// data/atlas-visits.json   those days, so scripts/local-records.mjs doesn't
//   count an animal that is on iNaturalist too twice.
//
// A snake or lizard counts only where the ground is not built up (built-up.py,
// needs rasterio and scipy), and never when a rescuer or snake catcher wrote it
// down: people call them to houses, and that is no reason to go anywhere.
// Threatened animals never get a line, and a place the atlas has blurred is never
// used as a place, the same as FrogID (scripts/frogid/build.mjs).
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { frogMatcher } from '../../src/frogid.js';
import { VISIT_YEARS, taxonMap } from '../../src/scoring/local.js';
import { sync } from '../records/sync.mjs';
import { PLACE_M, spotRecord } from './build.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** Their licences, read 28 Dec 2026 on each source's own page at the Atlas of Living Australia. */
export const SOURCES = [
  { id: 'dr368', title: 'NSW BioNet Atlas', licence: 'CC BY 4.0' },
  { id: 'dr1097', title: 'Victorian Biodiversity Atlas', licence: 'CC BY-NC 4.0' }, // its page also says CC BY: the stricter one is followed
  { id: 'dr1132', title: 'WildNet, Queensland', licence: 'CC BY 4.0' },
  { id: 'dr2008', title: 'ACT Wildlife Atlas', licence: 'CC BY-NC 4.0' },
  { id: 'dr499', title: 'Australian Wildlife Conservancy surveys', licence: 'CC BY 4.0' },
  { id: 'dr737', title: 'Melbourne Water Frog Census', licence: 'CC BY 4.0' },
  { id: 'dr23984', title: 'Glenelg Hopkins Soundscape Project', licence: 'CC BY 4.0' },
  { id: 'dr340', title: 'Australian Museum', licence: 'CC BY 4.0' },
  { id: 'dr342', title: 'Museums Victoria', licence: 'CC BY 4.0' },
  { id: 'dr344', title: 'Queensland Museum', licence: 'CC BY 4.0' },
  { id: 'dr341', title: 'Australian National Wildlife Collection', licence: 'CC BY 4.0' },
  { id: 'dr19123', title: 'NatureMapr', licence: 'CC BY 3.0 AU' }
].map((s) => ({ ...s, url: `https://collections.ala.org.au/public/show/${s.id}` }));
/** Older records say less about now, and their places are rougher. */
export const SINCE = '2000-01-01';
/** FrogID nights near a spot since Nov 2017 that count as well listened to (judgement call). */
export const LISTENED = 60;
const FROGID_FROM = '2017-11-10';
const DUE_DAYS = 28;
/** More of the ground within 100 m built up than this is houses and streets, as cover.py. */
const BUILT_MAX = 0.1;
const FIELDS = { order: 'order', name: 'scientificName', lat: 'decimalLatitude', lng: 'decimalLongitude', acc: 'coordinateUncertaintyInMeters', date: 'eventDate', status: 'occurrenceStatus', blurred: 'dataGeneralizations', set: 'datasetName', checked: 'identificationVerificationStatus', notes: 'occurrenceRemarks' };

/** Column numbers of the archive's main table, from its own meta.xml. */
export function atlasColumns(meta) {
  const at = new Map([...meta.split('<extension')[0].matchAll(/<field index="(\d+)" term="([^"]+)"/g)].map((m) => [m[2].split('/').pop(), Number(m[1])]));
  return Object.fromEntries(Object.entries(FIELDS).map(([k, term]) => {
    if (!at.has(term)) throw new Error(`Archive has no ${term} column`);
    return [k, at.get(term)];
  }));
}

/** The archives write a day as 2021-09-17 or 17/09/2021. A month or a year alone is no day. */
export function dayOf(text) {
  const iso = /^(\d{4})-(\d\d)-(\d\d)(?=T|$|\/)/.exec(text);
  if (iso) return iso[0];
  const au = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  return au ? `${au[3]}-${au[2].padStart(2, '0')}-${au[1].padStart(2, '0')}` : null;
}

const decimals = (t) => (t.split('.')[1] ?? '').length;

/**
 * An atlas's name for a snake or lizard to our species, by place where a name was split
 * (taxonMap in src/scoring/local.js). A subspecies we don't list counts as its species.
 */
export function reptileMatcher(species) {
  const ours = species.filter((s) => s.group !== 'frogs' && !s.escapee);
  const exact = new Map(ours.map((s) => [s.scientificName.toLowerCase(), s]));
  const whole = new Map(ours.filter((s) => s.inatRollupId).map((s) => [s.scientificName.toLowerCase().split(' ').slice(0, 2).join(' '), s.inatRollupId]));
  const maps = new Map();
  return (name, lat, lng) => {
    const words = name.toLowerCase().replace(/\s*\([^)]*\)/g, '').split(' '); // "Genus (Subgenus) species"
    const two = words.slice(0, 2).join(' ');
    const key = `${Math.floor(lat * 10)}:${Math.floor(lng * 10)}`;
    if (!maps.has(key)) maps.set(key, taxonMap(ours, lat, lng));
    if (whole.has(two)) return maps.get(key).get(whole.get(two)) ?? null;
    const s = exact.get(words.join(' ')) ?? exact.get(two);
    return s ? maps.get(key).get(s.inatTaxonId) ?? s.id : null;
  };
}

// What rescuers and snake catchers write, and animals let go somewhere new or kept as pets:
// they say where a person was, never where to look (Lucas's rule).
const MOVED = /encounter (broad|narrow):|rescue|relocat|translocat|snake.?catch|released\b|taken into care|escapee|captive|\bpet\b/i;

/** One line as a record, or null: not an animal of ours, not seen, unsure, rescued, too old, no day or no place. */
export function atlasLine(line, col, frogOf, reptileOf = () => null) {
  const cells = line.split('\t').map((c) => c.replace(/^"|"$/g, ''));
  const c = (k) => cells[col[k]] ?? '';
  const frog = c('order') === 'Anura';
  if ((!frog && c('order') !== 'Squamata') || c('status') === 'ABSENT') return null;
  // A rescued animal says where a person was, and these two words are the atlases' own for not sure.
  if (/rehab/i.test(c('set')) || MOVED.test(c('notes')) || /verification required|unconfirmed/i.test(c('checked'))) return null;
  const day = dayOf(c('date'));
  const [lat, lng] = [Number(c('lat') || NaN), Number(c('lng') || NaN)];
  if (!day || day < SINCE || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const id = frog ? frogOf(c('name')) : reptileOf(c('name'), lat, lng);
  if (!id) return null;
  // No accuracy given: near the spot only when the place has 4 decimals, and never beside a walk.
  const acc = /generali[sz]ed|denatured/i.test(c('blurred')) ? Infinity
    : Number(c('acc')) > 0 ? Number(c('acc'))
      : decimals(c('lat')) >= 4 && decimals(c('lng')) >= 4 ? PLACE_M : Infinity;
  return { id, who: '', lat, lng, acc, day, evening: day, ...(frog ? {} : { reptile: true }) };
}

/**
 * Leave out a frog that seems gone: only on record before FrogID began, at a
 * place FrogID has been used on many nights since, and on neither FrogID nor
 * iNaturalist there.
 */
export function stillLikely(line, near, frogid, inat, frogs) {
  if ((frogid?.nights ?? 0) < LISTENED) return line;
  const known = new Set([...(frogid?.species ?? []), ...(inat?.species ?? [])].map((s) => s.id));
  const since = new Set(near.filter((r) => r.day >= FROGID_FROM).map((r) => r.id));
  return { ...line, species: line.species.filter((s) => known.has(s.id) || since.has(s.id) || !frogs.has(s.id)) };
}

/** Snakes and lizards recorded where the ground is built up, taken out. */
async function outsideTowns(records) {
  const ask = records.filter((r) => r.reptile);
  const shares = await new Promise((ok, bad) => {
    const p = execFile('python3', ['-I', join(ROOT, 'scripts/frogid/built-up.py')], { maxBuffer: 1e8 }, (err, out) => (err ? bad(err) : ok(JSON.parse(out))));
    p.stdin.end(JSON.stringify(ask.map((r) => [r.lat, r.lng])));
  });
  if (shares.length !== ask.length) throw new Error('built-up.py lost some places');
  const towns = new Set(ask.filter((_, i) => shares[i] > BUILT_MAX));
  console.log(`${towns.size} of ${ask.length} snakes and lizards near spots were among buildings: left out`);
  return records.filter((r) => !towns.has(r));
}

async function readArchive(zip, frogOf, reptileOf, out) {
  const col = atlasColumns(execFileSync('unzip', ['-p', zip, 'meta.xml'], { encoding: 'utf8' }));
  const unzip = spawn('unzip', ['-p', zip, 'occurrence.tsv'], { stdio: ['ignore', 'pipe', 'inherit'] });
  // Birds and plants are most of an atlas: grep drops them many times faster than Node would.
  const grep = spawn('grep', ['-aE', '"(Anura|Squamata)"'], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, LC_ALL: 'C' } });
  const ended = (p, name, fine) => new Promise((ok, bad) => { p.on('error', bad); p.on('close', (code) => (fine.includes(code) ? ok() : bad(new Error(`${name} stopped with ${code}`)))); });
  const done = Promise.all([ended(unzip, 'unzip', [0]), ended(grep, 'grep', [0, 1])]);
  unzip.stdout.pipe(grep.stdin);
  let n = 0;
  for await (const line of createInterface({ input: grep.stdout, crlfDelay: Infinity })) {
    const r = atlasLine(line, col, frogOf, reptileOf);
    if (r) { out.push(r); n++; }
  }
  await done;
  return n;
}

async function main() {
  sync();
  const read = (f) => JSON.parse(readFileSync(join(ROOT, f), 'utf8'));
  const args = process.argv.slice(2);
  const file = join(ROOT, 'data/atlas-records.json');
  const old = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const { spots } = read('data/spots.json');
  const today = new Date().toISOString().slice(0, 10);
  const have = new Set(old?.spots.map((s) => s.id));
  if (args.includes('--if-due') && old && Date.parse(today) - Date.parse(old.checked) < DUE_DAYS * 86400000 && spots.every((s) => have.has(s.id))) { console.log('The wildlife atlases are not due.'); return; }

  const given = args.includes('--dir') ? args[args.indexOf('--dir') + 1] : null;
  const species = read('data/species.json').species;
  const frogOf = frogMatcher(species);
  const reptileOf = reptileMatcher(species);
  const dir = given ?? mkdtempSync(join(tmpdir(), 'atlas-'));
  let records = [];
  const counts = {};
  for (const s of SOURCES) {
    const zip = join(dir, `${s.id}.zip`);
    if (!given) {
      const res = await fetch(`https://dwca-exports.ala.org.au/${s.id}.zip`);
      if (!res.ok) throw new Error(`${s.title}: HTTP ${res.status}`);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(zip));
    }
    counts[s.id] = await readArchive(zip, frogOf, reptileOf, records);
    if (!given) rmSync(zip);
    // A source that shrinks by half has changed its layout: keep what we have.
    const before = old?.sources.find((x) => x.id === s.id)?.records ?? 0;
    if (counts[s.id] < before / 2) throw new Error(`${s.title} looks wrong: ${counts[s.id]} records, ${before} before`);
    console.log(`${s.title}: ${counts[s.id]} records`);
  }
  if (!given) rmSync(dir, { recursive: true });

  // Only squares of 0.1 degrees beside a spot matter from here: most of Australia is dropped.
  const wanted = new Set(spots.flatMap((s) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => `${Math.floor(s.location.lat * 10) + y}:${Math.floor(s.location.lng * 10) + x}`))));
  const total = records.length;
  records = await outsideTowns(records.filter((r) => r.acc <= PLACE_M && wanted.has(`${Math.floor(r.lat * 10)}:${Math.floor(r.lng * 10)}`)));
  const grid = new Map();
  for (const r of records) {
    const k = `${Math.floor(r.lat * 10)}:${Math.floor(r.lng * 10)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(r);
  }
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
  const frogs = new Set(species.filter((s) => s.group === 'frogs').map((s) => s.id));
  const routes = new Map(read('data/routes.json').routes.map((r) => [r.id, r]));
  const inat = new Map(read('data/local-records.json').spots.map((s) => [s.id, s]));
  const frogid = new Map(read('data/frogid-records.json').spots.map((s) => [s.id, s]));
  const frogidDays = new Map(read('data/frogid-visits.json').spots.map((s) => [s.id, s.days]));
  const visitsSince = `${Number(today.slice(0, 4)) - VISIT_YEARS}${today.slice(4)}`;
  const made = spots.map((s) => {
    // A frog on FrogID beside this walk the same day is the same visit.
    const days = frogidDays.get(s.id) ?? {};
    const near = around(s.location, s.sightings?.radiusKm ?? 2).map((r) => (days[r.id]?.includes(r.day) ? { ...r, acc: Math.max(r.acc, PLACE_M) } : r));
    const { record, days: visited } = spotRecord(s, routes.get(s.id), near, speciesById, visitsSince);
    const line = stillLikely(record, near, frogid.get(s.id), inat.get(s.id), frogs);
    return { record: line, days: visited };
  }).sort((a, b) => (a.record.id < b.record.id ? -1 : 1));
  const top = { schemaVersion: 1, checked: today, since: SINCE, sources: SOURCES.map((s) => ({ ...s, records: counts[s.id] })) };
  const write = (path, list) => writeFileSync(path, `${JSON.stringify(top).slice(0, -1)},"spots":[\n${list.map((x) => JSON.stringify(x)).join(',\n')}\n]}\n`);
  const out = made.map((m) => m.record);
  write(file, out);
  write(join(ROOT, 'data/atlas-visits.json'), made.filter((m) => Object.keys(m.days).length).map((m) => ({ id: m.record.id, days: m.days })));
  console.log(`${total} records: animals near ${out.filter((s) => s.species.length).length} of ${out.length} spots, ${out.filter((s) => s.species.some((x) => x.visits)).length} with visits beside the walk`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
