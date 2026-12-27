import test from 'node:test';
import assert from 'node:assert/strict';
import { codeFrom, fromShared, joinUrl, names, toShared } from '../../src/shared-core.js';
import { coveredKm } from '../../src/walk-core.js';
import { clearPersonal, looseKeys } from '../../src/account-data.js';

const log = { id: '2030-01-02-x', date: '2030-01-02', spotId: 'test-spot', hours: 2, method: 'walk', notes: 'secret note', lessons: 'secret lesson', conditions: { frogs: 'chorus' }, before: { km: 12.3, ten: 5 }, after: { ten: 6 }, where: { mix: {} }, startedAt: '2030-01-02T09:00:00Z', endedAt: '2030-01-02T11:00:00Z', found: [{ speciesId: 'test-frog', how: 'heard', count: 2, pts: [[-33, 151, null, 'placed']], tags: { ground: ['wet'] } }], drawn: [{ mode: 'walk', path: [[-33, 151], [-33.1, 151]], rough: [[1, 1]] }] };
const copy = toShared(log, { by: 'Alex', title: 'Test Track', people: ['Sam'], photos: ['p1'] });

test('a shared copy leaves out notes, lessons and saved scores', () => {
  const t = JSON.stringify(copy);
  for (const w of ['secret', 'before', 'after', '12.3', 'rough']) assert.ok(!t.includes(w), w);
});
test('it comes out the other side as a walk the Log can show', () => {
  const w = fromShared('ab', JSON.parse(JSON.stringify(copy)));
  assert.deepEqual(w.found, log.found);
  assert.deepEqual(coveredKm(w), coveredKm(log));
  assert.ok(coveredKm(w).walk > 0);
  assert.equal(w.id, 'joined-ab');
  assert.deepEqual(w.joined, { sid: 'ab', title: 'Test Track', by: 'Alex', people: ['Sam'], photos: ['p1'] });
});
test('nonsense from someone else is dropped, not shown', () => {
  assert.equal(fromShared('ab', null), null);
  assert.equal(fromShared('ab', { ...copy, date: '2030-99-99' }), null);
  assert.equal(fromShared('ab', { ...copy, spotId: '<b>' }), null);
  const w = fromShared('ab', { ...copy, hours: 'x', found: [null, { speciesId: 'a b', how: 'seen' }, { speciesId: 'ok', how: 'eaten' }, { speciesId: 'ok', how: 'seen', count: -1, pts: [['x', 1], [999, 1], [1, 2]] }], track: 'no', drawn: [{ path: 3 }], photos: ['../x', 'fine'], people: { length: 5 }, place: { lat: 'x' }, by: 7 });
  assert.deepEqual(w.found, [{ speciesId: 'ok', how: 'seen', pts: [[1, 2]] }]);
  assert.deepEqual([w.hours, w.track, w.drawn, w.place, w.joined.photos, w.joined.people], [2, undefined, undefined, undefined, ['fine'], []]);
});
test('join links carry the secret after the # only', () => {
  const code = 'a'.repeat(32);
  const url = new URL(joinUrl('https://test.example/app/', code));
  assert.equal(url.search + url.pathname, '/app/');
  assert.equal(codeFrom(url.hash), code);
  for (const bad of ['', '#join=', '#join=a/b', `#join=${code}0`, '#spot=x']) assert.equal(codeFrom(bad), null);
  assert.equal(names(['you', 'Sam', 'Jo']), 'you, Sam and Jo');
});
test('joined walks go at log out and never block it', () => {
  const m = new Map([['hf.joinedWalks.v1', '[]'], ['hf.sharing.v1', '{}'], ['hf.shareName.v1', '"Sam"'], ['hf.theme.v1', 'x']]);
  const store = { get length() { return m.size; }, key: (i) => [...m.keys()][i], getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  assert.deepEqual(looseKeys(store), []);
  clearPersonal(store);
  assert.deepEqual([...m.keys()], ['hf.theme.v1']);
});
