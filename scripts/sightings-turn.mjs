// Whose turn it is in the daily sightings job. iNaturalist asks for about one
// request a second and 10,000 a day (inaturalist.org/pages/api+recommended+practices),
// and a spot takes 7 or 8. So a day reads this many spots in full, those read
// longest ago first and new ones before them. The rest get what was posted or
// changed since the day before, from a few requests for the whole country, and
// are read in full when their turn comes: every 3 days at 1,500 spots, every
// 5 at 3,000.
//
// The job works through its turn a batch at a time and saves each one
// (sightings-daily.sh), so a run that is cut off loses one batch, not the day.
//
//   node scripts/sightings-turn.mjs --out <ids.json> [--count 150] [--before-today]   the next batch
//   node scripts/sightings-turn.mjs --out <ids.json> --missing       only spots with no feed yet
import { readFileSync, writeFileSync } from 'node:fs';

/**
 * Measured, 30 Dec 2026: iNaturalist answered every request for the first 600
 * spots (about 100 minutes), then turned 1,436 away over the next 150, which
 * took two and a half hours instead of 25 minutes.
 */
export const SPOTS_A_DAY = 600;

/**
 * @param {{ id: string }[]} spots
 * @param {{ id: string, asOf: string }[]} read  Local records as they are, before today's run.
 * @returns {Set<string>} ids of the spots to read in full
 */
export function turnOf(spots, read, count = SPOTS_A_DAY) {
  const asOf = new Map(read.map((r) => [r.id, r.asOf]));
  const at = (s) => asOf.get(s.id) ?? '';
  return new Set([...spots].sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : a.id < b.id ? -1 : 1)).slice(0, count).map((s) => s.id));
}

/** Spots data/sightings.json has nothing for: added since it was last read. */
export const unread = (spots, feeds) => { const have = new Set(feeds.map((f) => f.id)); return spots.filter((s) => !have.has(s.id)).map((s) => s.id); };

const json = (f, root) => JSON.parse(readFileSync(new URL(f, root), 'utf8'));
/** The spots to read in full now, the same for each script of the job: the batch the job picked, else a whole day's. */
export const readTurn = (spots, root = new URL('../', import.meta.url)) => (process.env.SIGHTINGS_TURN
  ? new Set(JSON.parse(readFileSync(process.env.SIGHTINGS_TURN, 'utf8')))
  : turnOf(spots, json('data/local-records.json', root).spots));

if (import.meta.url === `file://${process.argv[1]}`) {
  const { sync } = await import('./records/sync.mjs');
  sync();
  const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
  const root = new URL('../', import.meta.url);
  const spots = json('data/spots.json', root).spots;
  const missing = unread(spots, json('data/sightings.json', root).spots);
  const read = json('data/local-records.json', root).spots;
  // On a small list the day's turns would come round again: --before-today leaves out what was read today.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
  const done = new Set(process.argv.includes('--before-today') ? read.filter((r) => r.asOf >= today).map((r) => r.id) : []);
  const ids = process.argv.includes('--missing') ? missing : [...turnOf(spots.filter((s) => !done.has(s.id)), read, Number(arg('--count') ?? SPOTS_A_DAY))];
  writeFileSync(arg('--out'), JSON.stringify(ids));
  console.log(`${ids.length} spots picked of ${spots.length}, ${missing.length} have no sightings yet`);
}
