#!/usr/bin/env node
// The animal chances the app gave before each of the last nights and days, in
// files a phone can read one at a time ("How did we go?", src/how-went.js). They
// are the ones scripts/scorecard/save.mjs saved, only split by date and area:
// nothing is worked out here, so nothing can be worked out after the fact.
//
//   node scripts/recently-chances.mjs --from <predictions folder> --dir <folder>
//   writes <folder>/<date>/<area>.json
//
// Run by .github/workflows/recently.yml, after the scores.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NIGHTS } from '../src/recently.js';
import { addDays } from '../src/sydney-time.js';

const PARTS = ['night', 'day'];

/**
 * @param {object[]} files  Saved predictions, each with a night and the day after it.
 * @param {string[]} dates
 * @param {(spotId: string) => string|undefined} areaOf
 * @returns {Map<string, object>}  "date/area" -> file
 */
export function split(files, dates, areaOf) {
  const out = new Map();
  for (const f of files) for (const part of PARTS) {
    const p = f[part];
    if (!p || !dates.includes(p.date)) continue;
    for (const [id, xs] of Object.entries(p.spots)) {
      const area = areaOf(id);
      if (!area) continue;
      const key = `${p.date}/${area}`;
      const to = out.get(key) ?? out.set(key, { schemaVersion: 1, date: p.date, species: [] }).get(key);
      const at = to[part] ??= { savedAt: f.savedAt, spots: {} };
      at.spots[id] = xs.map((x, i) => {
        if (i % 2) return x;
        const name = f.species[x];
        const had = to.species.indexOf(name);
        return had < 0 ? to.species.push(name) - 1 : had;
      });
    }
  }
  return out;
}

async function main() {
  const { arg, loadData, savedFiles } = await import('./scorecard/shared.mjs');
  const { regionsOf } = await import('../src/scoring/habitat-prior.js');
  const { localDate } = await import('../src/scoring/live.js');
  const dir = arg('--dir');
  const from = arg('--from');
  if (!dir || !from) throw new Error('Usage: recently-chances.mjs --from <folder> --dir <folder>');
  const data = loadData();
  const areaOf = regionsOf(data.spots, data['regional-profiles']);
  const today = localDate('Australia/Sydney', new Date());
  // Tonight's and tomorrow's are in too, ready for the morning after.
  const dates = Array.from({ length: NIGHTS + 2 }, (_, i) => addDays(today, 1 - i));
  const files = split(savedFiles(from).slice(-(NIGHTS + 2)), dates, (id) => areaOf.get(id));
  rmSync(dir, { recursive: true, force: true });
  for (const [key, file] of files) {
    mkdirSync(`${dir}/${file.date}`, { recursive: true });
    writeFileSync(`${dir}/${key}.json`, `${JSON.stringify(file)}\n`);
  }
  console.log(`${files.size} files of chances, for ${[...new Set([...files.values()].map((f) => f.date))].sort().join(', ') || 'no dates'}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
