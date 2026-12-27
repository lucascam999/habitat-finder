import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carried, feedFor } from '../../scripts/records/carry-over.mjs';

const spot = (o = {}, count = 1, url = 'https://example.org/a') => `${JSON.stringify({ id: 'a', name: 'A', ...o, sightings: { radiusKm: 2, allTime: count, source: { url } } }, null, 2)}\n`;

test('carry over: the daily refresh never undoes what main changed meanwhile', () => {
  const start = spot();
  const read = spot({}, 5);
  assert.equal(carried('spots', read, start, start), read);
  assert.equal(carried('spots', read, null, start), null); // taken out
  assert.equal(carried('spots', read, spot({ name: 'B' }), start), spot({ name: 'B' }, 5)); // changed: only the counts
  assert.equal(carried('spots', read, spot({}, 1, 'https://example.org/moved'), start), null);
  assert.equal(carried('local-records', '{"id":"a","n":2}', '{"id":"a","n":3}', '{"id":"a","n":1}'), null);
  assert.equal(carried('local-records', '{"id":"a","n":2}', '{"id":"a","n":1}', '{"id":"a","n":1}'), '{"id":"a","n":2}');
  assert.deepEqual(JSON.parse(feedFor('{"checked":"x","spots":[{"id":"a"},{"id":"gone"}]}', new Set(['a']))), { checked: 'x', spots: [{ id: 'a' }] });
});
