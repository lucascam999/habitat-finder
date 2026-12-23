import test from 'node:test';
import assert from 'node:assert/strict';
import { planSync, prints, readLocal } from '../../src/backup-core.js';
import { createBackup } from '../../src/backup.js';
import { LOGS_KEY } from '../../src/log-core.js';

// Made-up walks at made-up spots.
export const walk = (id, extra = {}) => ({ id, date: '2030-01-02', spotId: 'test-spot', hours: 2, method: 'walk', found: [], endedAt: '2030-01-02T12:00:00Z', track: [[-1, 1, 't'], [-1.1, 1, 't', 1]], ...extra });
const row = (log, extra = {}) => ({ ...prints(log), changedAt: log.editedAt || log.endedAt, deleted: false, updateTime: 'u1', ...extra });
const plan = (logs, remote, base) => Object.fromEntries(planSync(logs, new Map(Object.entries(remote)), base).map((x) => [x.id, x.act]));

test('one side changed: that side wins, nothing is dropped', () => {
  const a = walk('a');
  const a2 = walk('a', { notes: 'edited', editedAt: '2030-01-03T00:00:00Z' });
  assert.deepEqual(plan([a], {}, {}), { a: 'upload' });
  assert.deepEqual(plan([], { a: row(a) }, {}), { a: 'download' });
  assert.deepEqual(plan([a2], { a: row(a) }, { a: prints(a) }), { a: 'upload' });
  assert.deepEqual(plan([a], { a: row(a2) }, { a: prints(a) }), { a: 'download' });
  assert.deepEqual(plan([a], { a: row(a) }, { a: prints(a) }), {});
});

test('a clash keeps the newer and saves the other; weather alone is no clash', () => {
  const base = { a: prints(walk('a')) };
  const older = walk('a', { notes: 'one', editedAt: '2030-01-03T00:00:00Z' });
  const newer = walk('a', { notes: 'two', editedAt: '2030-01-04T00:00:00Z' });
  assert.deepEqual(plan([older], { a: row(newer) }, base), { a: 'keepRemote' });
  assert.deepEqual(plan([newer], { a: row(older) }, base), { a: 'keepLocal' });
  assert.deepEqual(plan([walk('a', { weather: { t: 1 } })], { a: row(newer) }, base), { a: 'download' });
});

test('an edit beats a delete, and a lost store is never a delete', () => {
  const a = walk('a');
  const a2 = walk('a', { notes: 'edited' });
  const base = { a: prints(a) };
  assert.deepEqual(plan([], { a: row(a) }, base), { a: 'markDeleted' });
  assert.deepEqual(plan([], { a: row(a2) }, base), { a: 'download' });
  assert.deepEqual(plan([a], { a: row(a, { deleted: true }) }, base), { a: 'removeLocal' });
  assert.deepEqual(plan([a2], { a: row(a, { deleted: true }) }, base), { a: 'upload' });
  assert.equal(readLocal(null).lost, true);
  assert.equal(readLocal('{broken').corrupt, '{broken');
  assert.equal(readLocal('[]').lost, false);
});

export function memory(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
const logsOf = (s) => JSON.parse(s.getItem(LOGS_KEY) || '[]');

test('no signal or signed out leaves the phone untouched', async () => {
  const text = JSON.stringify([walk('a')]);
  const storage = memory({ [LOGS_KEY]: text });
  const backup = createBackup({ storage, config: { projectId: 'p', apiKey: 'k' }, fetcher: async () => { throw new Error('offline'); } });
  await backup.sync();
  await assert.rejects(backup.signIn('a@b.example', 'x'), { code: 'OFFLINE' });
  storage.setItem('hf.backup.account.v1', JSON.stringify({ uid: 'u', refreshToken: 'r' }));
  await backup.sync();
  assert.match(backup.status().error, /No connection/);
  assert.equal(storage.getItem(LOGS_KEY), text);
  assert.equal(logsOf(storage).length, 1);
});
