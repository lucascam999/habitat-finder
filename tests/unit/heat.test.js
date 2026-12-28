// The red heatmap for a target species (data/heat, scripts/heatmap.py, src/heat.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { readJson } from './helpers.js';
import { buildSchema } from '../../src/data.js';
import { validate } from '../../src/validate.js';
import { heatBounds, heatOpacity, heatPixels } from '../../src/heat.js';

const species = readJson('data/species.json').species.filter((s) => !s.escapee);
const root = new URL('../../data/heat/', import.meta.url);
const files = existsSync(root) ? readdirSync(root).map((f) => readJson(`data/heat/${f}`)) : [];
const byId = new Map(files.map((f) => [f.id, f]));

test('every species in the target list has a heatmap file, in a shape the map can draw', () => {
  assert.deepEqual(species.filter((s) => !byId.has(s.id)).map((s) => s.id), [], 'run scripts/heatmap.py <speciesId>');
  const schema = buildSchema(readJson('schemas/heat.schema.json'), readJson('schemas/common.json'));
  for (const f of files) {
    assert.deepEqual(validate(f, schema), [], f.id);
    assert.ok(f.rows.every((r) => /^[0-9a-z]*$/.test(r) && r.length <= f.across), f.id);
    assert.ok(f.records > 0 || !f.rows.length, f.id);
  }
});

test('squares stay about 4 km, and threatened or rarely seen species are broad areas', () => {
  for (const f of files) assert.ok(f.cell >= 0.04, f.id);
  for (const s of species) if (s.threatened || byId.get(s.id).records < 30) assert.equal(byId.get(s.id).broad, true, s.id);
});

test('a broad heatmap has no sharp peak: neighbours are always close', () => {
  for (const f of files.filter((x) => x.broad && x.rows.length && !x.id.includes('sea-'))) {
    const at = (y, x) => parseInt(f.rows[y]?.[x] || '0', 36);
    let step = 0;
    // Well inland only: on the coast and lakes a square next door can be water, cut to nothing.
    // The outermost column is left out too: the blur has nothing west of it to work with.
    const y0 = Math.max(0, Math.round((-36.4 - f.south) / f.cell));
    // South Australia's coast is cut to nothing the same way, and so is the Gulf's, a little further east.
    const west = (y) => Math.max(2, Math.round(((f.south + y * f.cell < -18 ? 141.2 : 142.4) - f.west) / f.cell));
    const inland = (y) => Math.round(((f.south + y * f.cell < -23 ? 149.7 : 145.2) - f.west) / f.cell);
    for (let y = y0; y < f.rows.length; y++) for (let x = west(y); x < inland(y); x++) step = Math.max(step, Math.abs(2 * at(y, x) - at(y, x - 1) - at(y, x + 1)));
    assert.ok(step <= 5, `${f.id}: jumps by ${step} of 35`);
  }
});

test('a common frog is dense nearly everywhere, a coastal snake is not', () => {
  // Between Broken Hill and the coast, Bega to Lismore: in the tropics the tree snake is everywhere.
  const share = (id) => {
    const f = byId.get(id);
    let dense = 0; let all = 0;
    for (let lat = -36.5; lat < -29; lat += 0.04) for (let lng = 141; lng < 150; lng += 0.04) {
      all += 1;
      if (parseInt(f.rows[Math.round((lat - f.south) / f.cell)]?.[Math.round((lng - f.west) / f.cell)] || '0', 36) >= 12) dense += 1;
    }
    return dense / all;
  };
  assert.ok(share('common-eastern-froglet') > 2 * share('common-tree-snake'));
});

test('the image is north up, coloured from low to high, and clear where there is nothing', () => {
  const g = { south: -34, west: 151, cell: 0.04, across: 3, rows: ['', '', 'z', 'z'] };
  const px = heatPixels(g, [0, 0, 0], [200, 100, 50]);
  assert.deepEqual([px.width, px.height], [3, 4]);
  assert.deepEqual([...px.data.slice(0, 4)], [200, 100, 50, 255]);
  assert.equal(px.data[7], 0);
  assert.equal(px.data[3 * 3 * 4 + 3], 0);
  const [[s, w], [n, e]] = heatBounds(g);
  assert.deepEqual([s, w, n, e].map((v) => Math.round(v * 100) / 100), [-34, 151, -33.84, 151.12]);
});

test('the red fades as you zoom in', () => {
  assert.equal(heatOpacity(7), 0.8);
  assert.ok(heatOpacity(10) < 0.8 && heatOpacity(13) <= 0.21 && heatOpacity(17) === heatOpacity(13));
});
