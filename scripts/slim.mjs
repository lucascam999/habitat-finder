// Make a built site smaller: GitHub Pages allows 1 GB, and the data grows with
// every spot. The last step of a build, after the packs (scripts/packs/build.mjs)
// have read everything they need.
//
//   node scripts/slim.mjs <site-dir>
//
// - habitat tiles that are inside a downloadable part (packs/habitat.json) lose their
//   own file: the map reads them out of the part (src/habitat-detail.js)
// - the many small files (areas, route lines, heatmaps, trails) are zipped, and
//   the page says so for src/packed.js
// - lists the app no longer asks for whole (they come by area) are taken out
import { readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { ALL_ROUTES } from '../src/route-lines.js';
import { EXTRA, WHOLE } from './packs/build.mjs';

export const ZIPPED = ['data/areas', 'data/heat', 'data/trails', 'data/spot-best', 'records/routes'];
const zip = promisify(gzip);

/** @returns {Promise<{ saved: number, removed: string[] }>} bytes saved, and the lists taken out */
export async function slim(site) {
  const page = join(site, 'index.html');
  const html = await readFile(page, 'utf8');
  if (/<html[^>]* data-packed=/.test(html)) throw new Error(`${site} is already slim`);
  if (!html.includes('<html ')) throw new Error(`${page} has no <html> tag to mark`);
  let saved = 0;
  const habitat = JSON.parse(await readFile(join(site, 'packs/habitat.json'), 'utf8'));
  for (const [hash, front] of Object.values(habitat.parts)) {
    const part = await readFile(join(site, 'packs', `${hash}.bin`));
    for (const [path] of JSON.parse(part.subarray(4, front).toString())) {
      if (!/^data\/habitat\/(zones|communities|private)\/\d+_\d+\.json$/.test(path)) throw new Error(`${path} in a habitat part`);
      const file = join(site, habitat.gz ? `${path}.gz` : path);
      saved += (await stat(file)).size;
      await rm(file);
    }
  }
  await writeFile(join(site, 'data/habitat/index.json'), JSON.stringify(habitat));
  await rm(join(site, 'packs/habitat.json'));
  for (const dir of ZIPPED) {
    const files = (await readdir(join(site, dir))).filter((f) => f.endsWith('.json'));
    if (!files.length) throw new Error(`${dir} is empty`);
    for (let i = 0; i < files.length; i += 50) {
      await Promise.all(files.slice(i, i + 50).filter((f) => !f.startsWith('.')).map(async (f) => {
        const file = join(site, dir, f);
        const body = await readFile(file);
        const small = await zip(body, { level: 9 });
        await writeFile(`${file}.gz`, small);
        await rm(file);
        saved += body.length - small.length;
      }));
    }
  }
  const asked = new Set([...WHOLE, ...EXTRA, ALL_ROUTES]);
  const removed = (await readdir(join(site, 'data'))).filter((f) => f.endsWith('.json') && !asked.has(`data/${f}`));
  for (const f of removed) {
    saved += (await stat(join(site, 'data', f))).size;
    await rm(join(site, 'data', f));
  }
  await writeFile(page, html.replace('<html ', '<html data-packed="gz" '));
  return { saved, removed };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { saved, removed } = await slim(process.argv[2]);
  console.log(`site made ${(saved / 1e6).toFixed(1)} MB smaller; not asked for whole any more: ${removed.join(', ')}`);
}
