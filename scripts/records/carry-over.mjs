// Puts what the daily refresh read onto the newest main. The refresh runs for
// over an hour, and spots are added, changed and taken out meanwhile, so a
// plain rebase clashes (27 Dec 2026: an hour's reading lost). main always wins:
//   - a spot taken out stays out
//   - a spot changed on main keeps the change and gets only the new counts,
//     or nothing if its sightings area moved
//   - local records changed on main stay as main has them
//
// Usage: node scripts/records/carry-over.mjs <folder with the refresh's files> <commit it started from>
// Run on a clean checkout of the newest main. The folder holds data/sightings.json
// and records/, as the refresh left them.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { ROOT } from './sync.mjs';

/**
 * What one record file should hold now.
 * @param {string} set  'spots' or 'local-records'
 * @param {string} read  as the refresh left it
 * @param {string|null} main  as main has it now, null if taken out
 * @param {string|null} start  as it was when the refresh started
 * @returns {string|null} null to leave main alone
 */
export function carried(set, read, main, start) {
  if (main === null || read === start || read === main) return null;
  if (main === start) return read;
  if (set !== 'spots') return null;
  const spot = JSON.parse(main);
  const { sightings } = JSON.parse(read);
  if (spot.sightings?.source?.url !== sightings.source.url || spot.sightings.radiusKm !== sightings.radiusKm) return null;
  return `${JSON.stringify({ ...spot, sightings }, null, 2)}\n`;
}

/** The sightings feed as a file, a line for each spot: GitHub takes no file over 100 MB, and this is about half the size. */
export const feedText = ({ spots, ...file }) => `${JSON.stringify(file).slice(0, -1)},"spots":[\n${spots.map((s) => JSON.stringify(s)).join(',\n')}\n]}\n`;

/** The sightings feed without spots that main has taken out. */
export function feedFor(read, ids) {
  const file = JSON.parse(read);
  return feedText({ ...file, spots: file.spots.filter((f) => ids.has(f.id)) });
}

function main([from, base]) {
  if (!from || !base) throw new Error('Usage: carry-over.mjs <folder> <commit>');
  const text = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : null);
  const moved = new Set(execFileSync('git', ['diff', '--name-only', base, 'HEAD', '--', 'records'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 }).split('\n'));
  const atStart = (f) => {
    try { return execFileSync('git', ['show', `${base}:${f}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; }
  };
  let saved = 0;
  for (const set of ['spots', 'local-records']) {
    for (const name of readdirSync(`${from}/records/${set}`).filter((n) => n.endsWith('.json') && !n.startsWith('_'))) {
      const f = `records/${set}/${name}`;
      const now = text(ROOT + f);
      const out = carried(set, text(`${from}/${f}`), now, moved.has(f) ? atStart(f) : now);
      if (out !== null) { writeFileSync(ROOT + f, out); saved++; }
    }
  }
  const ids = new Set(readdirSync(`${ROOT}records/spots`).map((n) => n.replace(/\.json$/, '')));
  writeFileSync(`${ROOT}data/sightings.json`, feedFor(text(`${from}/data/sightings.json`), ids));
  console.log(`${saved} records carried over`);
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));
