// Turn habitat tiles (<name>.json) into packed, gzipped ones (<name>.json.gz) and
// remove the plain ones. A tile that would not come back exactly the same is only gzipped.
// Usage: node scripts/habitat/pack-tiles.mjs <tile.json> ... (pack.sh runs it)
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { packGeo } from '../packs/format.mjs';

for (const file of process.argv.slice(2)) {
  const body = readFileSync(file);
  writeFileSync(`${file}.gz`, gzipSync(packGeo(JSON.parse(body)) ?? body, { level: 9 }));
  unlinkSync(file);
}
