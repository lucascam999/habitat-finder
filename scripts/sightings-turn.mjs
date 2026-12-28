// Whose turn it is in the daily sightings job. iNaturalist asks for about one
// request a second and 10,000 a day (inaturalist.org/pages/api+recommended+practices),
// and a spot takes 7 or 8. So a day reads this many spots in full, those read
// longest ago first and new ones before them. The rest get what was posted or
// changed since the day before, from a few requests for the whole country, and
// are read in full when their turn comes: every 3 days at 3,000 spots, every
// 10 at 10,000.
import { readFileSync } from 'node:fs';

/** Judgement call: about 8,500 requests, which leaves room for the other jobs that ask iNaturalist. */
export const SPOTS_A_DAY = 1150;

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

/** Today's turn, the same for each script of the job: the last of them (local-records.mjs) is what moves it on. */
export const readTurn = (spots, root = new URL('../', import.meta.url)) => turnOf(spots, JSON.parse(readFileSync(new URL('data/local-records.json', root), 'utf8')).spots);
