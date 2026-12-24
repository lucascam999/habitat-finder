// Lookalike pairs: every one points at real species and photos, and reads the
// right way round from either page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson, loadFiles, loadSchemas } from './helpers.js';
import { checkAll } from '../../src/data.js';
import { lookalikesFor } from '../../src/lookalikes.js';

const { pairs } = readJson('data/lookalikes.json');
const { data, issues } = checkAll(loadFiles('data'), loadSchemas());

test('every pair passes its checks', () => {
  assert.deepEqual(issues.filter((i) => i.dataset === 'lookalikes'), []);
  assert.equal(data.lookalikes.length, pairs.length);
});

test("Lucas's snake, gecko and frog targets each have a comparison", () => {
  for (const id of ['bandy-bandy', 'golden-crowned-snake', 'thick-tailed-gecko', 'lesueurs-velvet-gecko', 'giant-burrowing-frog', 'southern-death-adder']) {
    assert.ok(lookalikesFor(id, pairs).length, `${id} has no lookalike`);
  }
});

test('the open species comes first from both pages', () => {
  const p = pairs[0];
  const [fromA] = lookalikesFor(p.a.speciesId, [p]);
  const [fromB] = lookalikesFor(p.b.speciesId, [p]);
  assert.equal(fromA.rows[0].self, p.compare[0].a);
  assert.equal(fromB.rows[0].self, p.compare[0].b);
  assert.equal(fromB.other.speciesId, p.a.speciesId);
});

test('a pair with a missing species, wrong photo or repeat is dropped with a reason', () => {
  const pair = (id, a, b) => ({ id, a, b, named: false, byEye: 'yes', tell: 'Test.', compare: [{ part: 'x', a: '1', b: '2' }, { part: 'y', a: '1', b: '2' }], sources: [{ url: 'https://example.com/', title: 'Test', checked: '2026-12-24' }] });
  const files = loadFiles('data');
  const [good] = files.lookalikes.pairs;
  files.lookalikes.pairs = [good, { ...good, id: 'again', a: good.b, b: good.a },
    pair('gone', { speciesId: 'no-such-frog', photoId: 1 }, good.b), pair('photo', { ...good.a, photoId: 1 }, files.lookalikes.pairs[1].b)];
  const res = checkAll(files, loadSchemas());
  assert.deepEqual(res.data.lookalikes.map((r) => r.id), [good.id]);
  assert.equal(res.issues.filter((i) => i.dataset === 'lookalikes').length, 3);
});
