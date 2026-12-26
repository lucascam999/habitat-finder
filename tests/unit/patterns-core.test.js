import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_WALKS, alike, holm, ranks, surprise, surprises } from '../../scripts/backup/patterns-core.mjs';

// Made-up spots: "height" runs 0 to 99, "noise" has nothing to do with it.
const pool = Array.from({ length: 100 }, (_, i) => ({ id: `s${i}`, features: { height: i, noise: (i * 37) % 100, same: 5 } }));

test('something every walked spot shares is found, and the rest is not', () => {
  const rows = alike(['s95', 's96', 's97', 's98', 's99'], pool, { tries: 4000 });
  assert.equal(rows[0].key, 'height');
  assert.equal(rows[0].holds, true);
  assert.equal(rows.find((r) => r.key === 'noise').holds, false);
  assert.ok(!rows.some((r) => r.key === 'same'), 'a feature with one value says nothing');
});

test('spots spread over the range share nothing, and the answer repeats', () => {
  const pick = ['s5', 's30', 's50', 's70', 's94'];
  const a = alike(pick, pool, { tries: 2000 });
  assert.ok(a.every((r) => !r.holds));
  assert.deepEqual(a, alike(pick, pool, { tries: 2000 }));
});

test('ties share a rank and trying more things makes luck likelier', () => {
  assert.deepEqual(ranks([1, 1, 3]), [0.25, 0.25, 1]);
  const [a, b] = holm([{ luck: 0.03 }, { luck: 0.5 }]);
  assert.equal(a.corrected, 0.06);
  assert.equal(a.holds, false);
  assert.equal(b.corrected, 0.5);
});

test('a walk is judged on found less expected, not on a raw count', () => {
  const t = (speciesId) => ({ speciesId, group: 'frogs', presence: 1, p2: 0.5, exposure: 1 });
  const s = surprise({ id: 'w', hours: 2, targets: [t('a'), t('b')], found: [{ speciesId: 'a', how: 'heard' }] }, () => null);
  assert.deepEqual(s.frogs, { found: 1, expected: 1, gap: 0 });
});

test('a real link shows over enough walks; too few walks say so instead', () => {
  const nights = Array.from({ length: 10 }, (_, i) => ({ gaps: { frogs: { gap: i } }, factors: { rain: i * 2, gust: (i * 7) % 10, temp: null } }));
  const { rows } = surprises(nights, { tries: 2000 });
  assert.equal(rows[0].key, 'rain');
  assert.equal(rows[0].holds, true);
  assert.equal(rows.find((r) => r.key === 'gust').holds, false);
  const few = surprises(nights.slice(0, MIN_WALKS - 1));
  assert.equal(few.rows.length, 0);
  assert.ok(few.thin.length);
});
