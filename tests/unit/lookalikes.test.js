// Lookalike pairs: every one points at real species and photos, and reads the
// right way round from either page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson, loadFiles, loadSchemas } from './helpers.js';
import { checkAll } from '../../src/data.js';
import { lookalikesFor, ringAt, snakeWarning } from '../../src/lookalikes.js';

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
  const pair = (id, a, b) => ({ id, a, b, named: false, byEye: 'yes', check: 'Test it', compare: [{ part: 'x', a: '1', b: '2' }, { part: 'y', a: '1', b: '2' }], sources: [{ url: 'https://example.com/', title: 'Test', checked: '2026-12-24' }] });
  const files = loadFiles('data');
  const [good] = files.lookalikes.pairs;
  files.lookalikes.pairs = [good, { ...good, id: 'again', a: good.b, b: good.a },
    pair('gone', { speciesId: 'no-such-frog', photoId: 1, says: 'Test' }, good.b), pair('photo', { ...good.a, photoId: 1 }, files.lookalikes.pairs[1].b)];
  const res = checkAll(files, loadSchemas());
  assert.deepEqual(res.data.lookalikes.map((r) => r.id), [good.id]);
  assert.equal(res.issues.filter((i) => i.dataset === 'lookalikes').length, 3);
});

test('a ring only where one look settles it, and never on a photo that may not be altered', () => {
  const photos = new Map(data['species-photos'].flatMap((r) => r.photos.map((p) => [p.photoId, p])));
  for (const p of pairs) {
    assert.equal(Boolean(p.tell), p.byEye === 'hard', `${p.id}: tell is for pairs that are hard by eye`);
    if (p.byEye === 'hard') assert.ok(!p.a.ring && !p.b.ring, `${p.id}: a ring says one look settles it`);
    for (const s of [p.a, p.b]) {
      if (s.ring) assert.ok(s.focus, `${p.id}: a ring needs a focus`);
      if (s.focus) assert.ok(!photos.get(s.photoId).licence.endsWith('-nd'), `${p.id}: ${s.photoId} may not be altered`);
    }
  }
});

test('every ring sits inside its frame, whatever the shape of the photo', () => {
  for (const p of pairs) {
    for (const { ring, focus } of [p.a, p.b].filter((s) => s.ring)) {
      for (const [w, h] of [[1024, 683], [768, 1024]]) {
        const at = ringAt(focus, focus, w, h); // the middle of the focus is always on show
        assert.ok(at.left >= -0.01 && at.left <= 100.01 && at.top >= -0.01 && at.top <= 100.01, `${p.id} ${w}x${h}`);
      }
      assert.ok(Math.abs(ring[0] - focus[0]) <= focus[2] / 2, `${p.id}: the ring is off the side of the photo`);
    }
  }
});

test('nothing asks anyone to touch, catch or turn over an animal', () => {
  for (const p of pairs) {
    const words = [p.check, p.a.says, p.b.says].join(' ');
    assert.ok(!/\b(catch|hold|pick up|lift|flip|turn over|underneath it|belly|handle)\b/i.test(words), `${p.id}: ${words}`);
  }
});

test('the snake warning never calls a snake harmless', () => {
  const snake = (id, commonName) => ({ id, commonName, taxon: 'snake' });
  const lizard = { id: 'l', commonName: 'Lizard', taxon: 'lizard' };
  const venomOf = (id) => ({ d: 'dangerous', w: 'weak', n: 'none' })[id];
  assert.equal(snakeWarning(snake('d', 'D'), snake('w', 'W'), venomOf)[0], 'Both are venomous.');
  assert.equal(snakeWarning(snake('n', 'N'), snake('d', 'D'), venomOf)[0], 'The D is dangerously venomous.');
  assert.equal(snakeWarning(lizard, snake('n', 'N'), venomOf)[0], 'Keep back from any snake.');
  for (const id of 'dwn') assert.match(snakeWarning(lizard, snake(id, 'S'), venomOf)[1], /never a reason to treat a snake as harmless/);
});
