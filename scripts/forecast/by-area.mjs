// The shared forecast cut up by area, so a phone fetches only the weather of the
// spots it has (src/areas.js, src/scoring/forecast.js). Each part is laid out
// like the whole one.
//
// Usage: node scripts/forecast/by-area.mjs <forecast.json> <out-dir>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { regionsOf } from '../../src/scoring/habitat-prior.js';
import { gridKey } from '../../src/scoring/forecast.js';

/** @returns {Map<string, object>} area id to its part of the forecast */
export function byArea(feed, spots, regions) {
  const { places, ...rest } = feed;
  const out = new Map();
  const areaOf = regionsOf(spots, regions);
  for (const { id, location } of spots) {
    const area = areaOf.get(id);
    const key = gridKey(location.lat, location.lng);
    if (!places[key]) continue;
    if (!out.has(area)) out.set(area, { ...rest, places: {} });
    out.get(area).places[key] = places[key];
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [from, dir] = process.argv.slice(2);
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
  const data = (name) => read(new URL(`../../data/${name}.json`, import.meta.url));
  mkdirSync(dir, { recursive: true });
  const parts = byArea(read(from), data('spots').spots, data('regional-profiles').regions);
  for (const [id, part] of parts) writeFileSync(`${dir}/${id}.json`, JSON.stringify(part));
  console.log(`forecast cut into ${parts.size} areas`);
}
