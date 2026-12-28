// Make src/state-outlines.js: small outlines of the states for the map on the
// Offline page. Run again only if scripts/states/borders.json changes.
// Usage: node scripts/packs/outlines.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { STATES } from '../../src/states.js';

const { source, states } = JSON.parse(readFileSync(new URL('../states/borders.json', import.meta.url), 'utf8'));
// Flat drawing of 112.5 to 154.2 east, 9.5 to 44 south, squeezed for the middle latitude.
const X = 7.0;
const Y = 7.8;
const STEP = 1.3; // leave out points closer than this, in drawing units
const point = ([lng, lat]) => [(lng - 112.5) * X, (-lat - 9.5) * Y];

const out = {};
for (const [code, g] of Object.entries(states)) {
  if (STATES[code]?.packWith) continue; // downloaded with the state around it
  let d = '';
  for (const [ring] of g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates]) {
    const xs = ring.map(([x]) => x);
    if (Math.max(...xs) - Math.min(...xs) < 0.6) continue; // small islands
    let last = null;
    for (const p of ring.map(point)) {
      if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < STEP) continue;
      d += `${last ? 'L' : 'M'}${p.map((v) => v.toFixed(1)).join(' ')}`;
      last = p;
    }
    d += 'Z';
  }
  out[code] = d;
}
writeFileSync(new URL('../../src/state-outlines.js', import.meta.url), `// Made by scripts/packs/outlines.mjs from scripts/states/borders.json.
// Outlines: ${source}.
export const OUTLINE_BOX = '0 0 292 270';
export const OUTLINES = ${JSON.stringify(out, null, 2)};
`);
