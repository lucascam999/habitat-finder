// The zoom 12 squares within about 1 km of every live walk, as ["x_y"].
//   node scripts/own-map/near.mjs <out.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { spotTiles } from '../packs/build.mjs';
import { sync } from '../records/sync.mjs';

sync();
const read = (f) => JSON.parse(readFileSync(new URL(`../../data/${f}.json`, import.meta.url), 'utf8'));
const routes = new Map(read('routes-light').routes.map((r) => [r.id, r]));
const near = new Set(read('spots').spots.flatMap((s) => [...spotTiles(s, routes.get(s.id))]));
writeFileSync(process.argv[2], JSON.stringify([...near].sort()));
console.log(`${near.size} squares near walks`);
