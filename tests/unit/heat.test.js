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
    const [y0, x1] = [Math.round((-36.4 - f.south) / f.cell), Math.round((149.7 - f.west) / f.cell)];
    for (let y = y0; y < f.rows.length; y++) for (let x = 1; x < x1; x++) step = Math.max(step, Math.abs(2 * at(y, x) - at(y, x - 1) - at(y, x + 1)));
    assert.ok(step <= 5, `${f.id}: jumps by ${step} of 35`);
  }
});

test('a common frog is dense nearly everywhere, a coastal snake is not', () => {
  const share = (id) => { const r = byId.get(id).rows; return r.flatMap((x) => [...x]).filter((c) => parseInt(c, 36) >= 12).length / r.reduce((n, x) => n + x.length, 0); };
  assert.ok(share('common-eastern-froglet') > 2 * share('common-tree-snake'));
});

test('the image is north up, coloured from low to high, and clear where there is nothing', () => {
  const g = { south: -34, west: 151, cell: 0.04, across: 3, rows: ['', '', 'z', 'z'] };
  const px = heatPixels(g, [0, 0, 0], [9, 9, 9], [200, 100, 50]);
  assert.deepEqual([px.width, px.height], [3, 4]);
  assert.deepEqual([...px.data.slice(0, 4)], [200, 100, 50, 255]);
  assert.equal(px.data[7], 0);
  assert.equal(px.data[3 * 3 * 4 + 3], 0);
  const [[s, w], [n, e]] = heatBounds(g);
  assert.deepEqual([s, w, n, e].map((v) => Math.round(v * 100) / 100), [-34, 151, -33.84, 151.12]);
});

test('the red is strong at any zoom with a gradient, and thins at street level', () => {
  assert.equal(heatOpacity(7), 0.8);
  for (const z of [8, 9.5, 10, 11, 12]) assert.ok(heatOpacity(z) >= 0.6, `zoom ${z}`);
  assert.ok(heatOpacity(13) < heatOpacity(12) && heatOpacity(14) === 0.25 && heatOpacity(17) === 0.25);
  // Even a low square inside the circle is a third solid.
  const px = heatPixels({ south: -34, west: 151, cell: 0.04, across: 1, rows: ['5', '5'] }, [0, 0, 0], [9, 9, 9], [99, 9, 9]);
  assert.ok(px.data[3] > 255 / 3);
});
