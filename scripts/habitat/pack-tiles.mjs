// Turn habitat tiles (<name>.json) into packed, gzipped ones (<name>.json.gz) and
// remove the plain ones. A tile that would not come back exactly the same is only gzipped.
// Usage: node scripts/habitat/pack-tiles.mjs <numbers.json> <tile.json> ... (pack.sh runs it,
// with the numbers from steady.mjs)
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { packGeo } from '../packs/format.mjs';
import { steady } from './steady.mjs';

const [numbers, ...files] = process.argv.slice(2);
const by = JSON.parse(readFileSync(numbers, 'utf8'));
for (const file of files) {
  const tile = steady(JSON.parse(readFileSync(file, 'utf8')), by);
  writeFileSync(`${file}.gz`, gzipSync(packGeo(tile) ?? JSON.stringify(tile), { level: 9 }));
  unlinkSync(file);
}
