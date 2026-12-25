import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createBackup } from '../../src/backup.js';
import { createApi } from '../../src/backup-api.js';
import { LOGS_KEY } from '../../src/log-core.js';

const config = { projectId: 'demo-habitat', apiKey: 'fake', auth: 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1', token: 'http://127.0.0.1:9099/securetoken.googleapis.com/v1/token', store: 'http://127.0.0.1:8080/v1' };
const walk = (id, extra = {}) => ({ id, date: '2030-01-02', spotId: 'test-spot', hours: 2, method: 'walk', found: [], endedAt: '2030-01-02T12:00:00Z', track: [[-1, 1, 't'], [-1.1, 1, 't', 1]], ...extra });
let n = 0;
const mail = () => `person${++n}@test.example`;
const PASS = 'a-long-password';

function phone(logs, photoList = []) {
  const m = new Map(logs ? [[LOGS_KEY, JSON.stringify(logs)]] : []);
  const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
  const pics = new Map(photoList.map((p) => [p.id, p]));
  const photos = { allPhotos: async () => [...pics.values()], putPhoto: async (p) => pics.set(p.id, p), toBase64: async (b) => b, fromBase64: (t) => t, setAside: async () => {}, bringBack: async () => 0, removePhotos: async (id) => { for (const [k, x] of pics) if (x.logId === id) pics.delete(k); } };
  let applied = 0;
  const opts = { canApply: true };
  const backup = createBackup({ storage, config, photos, canApply: () => opts.canApply, onApplied: () => { applied++; } });
  const get = () => JSON.parse(storage.getItem(LOGS_KEY) || '[]');
  return { m, pics, backup, opts, get, one: (id) => get().find((l) => l.id === id), set: (l) => storage.setItem(LOGS_KEY, JSON.stringify(l)), applied: () => applied };
}
const ok = (p) => { assert.equal(p.backup.status().error, ''); assert.ok(p.backup.status().lastOk); };

test('existing walks and photos go up whole and come back on a new phone', async () => {
  const email = mail();
  const logs = [walk('a', { notes: 'pi\u00f1a, "quotes"\nand lines', drawn: [{ kind: 'walk', path: [[1, 2], [3, 4]] }] }), walk('b'), walk('big', { track: Array.from({ length: 9000 }, (_, i) => [-33.123456, 151.123456, `2030-01-02T12:00:${i}`]) })];
  const one = phone(logs, [{ id: 'p1', logId: 'a', added: 'x', blob: btoa('photo') }, { id: 'p2', logId: 'active', blob: btoa('not yet') }]);
  await one.backup.signUp(email, PASS);
  ok(one);
  assert.deepEqual(one.get(), logs);
  const two = phone(null);
  await two.backup.signIn(email, PASS);
  ok(two);
  assert.deepEqual(two.get().sort((x, y) => x.id.localeCompare(y.id)), logs);
  assert.deepEqual([...two.pics.keys()], ['p1']);
  assert.equal(two.pics.get('p1').blob, btoa('photo'));
  assert.equal(two.applied() > 0, true);
});

test('lost store restores, delete is recoverable, delete reaches the other phone', async () => {
  const email = mail();
  const one = phone([walk('a'), walk('b')]);
  await one.backup.signUp(email, PASS);
  const two = phone(null);
  await two.backup.signIn(email, PASS);
  one.m.delete(LOGS_KEY);
  await one.backup.sync();
  assert.equal(one.get().length, 2);
  one.m.set(LOGS_KEY, '[{"broken');
  await one.backup.sync();
  assert.equal(one.get().length, 2);
  assert.equal(JSON.parse(one.m.get(`${LOGS_KEY}.unreadable`)), '[{"broken');
  one.set(one.get().filter((l) => l.id !== 'a'));
  await one.backup.sync();
  ok(one);
  assert.deepEqual(one.get().map((l) => l.id), ['b']);
  await two.backup.sync();
  assert.deepEqual(two.get().map((l) => l.id), ['b']);
  const [item] = await two.backup.kept();
  assert.equal(item.kind, 'deleted');
  await two.backup.restore(item);
  ok(two);
  await one.backup.sync();
  assert.deepEqual(one.get().map((l) => l.id).sort(), ['a', 'b']);
});

test('both phones edit one walk: newer shows, older is kept and can be used', async () => {
  const email = mail();
  const one = phone([walk('a')]);
  await one.backup.signUp(email, PASS);
  const two = phone(null);
  await two.backup.signIn(email, PASS);
  one.set([walk('a', { notes: 'older', editedAt: '2030-01-03T00:00:00Z' })]);
  two.set([walk('a', { notes: 'newer', editedAt: '2030-01-04T00:00:00Z' })]);
  await two.backup.sync();
  two.opts.canApply = true;
  one.opts.canApply = false; // an edit form is open
  await one.backup.sync();
  assert.equal(one.one('a').notes, 'older');
  one.opts.canApply = true;
  await one.backup.sync();
  assert.equal(one.one('a').notes, 'newer');
  const kept = await one.backup.kept();
  assert.equal(kept.length, 1);
  await one.backup.restore(kept[0]);
  assert.equal(one.one('a').notes, 'older');
  await two.backup.sync();
  assert.equal(two.one('a').notes, 'older');
  assert.equal((await two.backup.kept()).length, 2);
});

test('strangers get nothing, the reader only reads, and it can be cut off', async () => {
  const one = phone([walk('a')], [{ id: 'p1', logId: 'a', blob: btoa('photo') }]);
  await one.backup.signUp(mail(), PASS);
  const key = await one.backup.addReader();
  const [email, password, uid] = key.split(':');
  const api = createApi(config);
  const stranger = (await api.signUp(mail(), PASS)).idToken;
  const reader = (await api.signIn(email, password)).idToken;
  const denied = { code: 'PERMISSION_DENIED' };
  const put = (t, path) => api.commit(t, [{ path: `users/${uid}/${path}`, fields: { json: 'x' } }]);
  for (const c of ['walks', 'photos', 'versions', 'readers']) await assert.rejects(api.list(stranger, `users/${uid}/${c}`, ['hash']), denied);
  for (const t of [stranger, reader]) for (const p of ['walks/a', 'walks/new', 'photos/x', 'versions/x', 'readers/x']) await assert.rejects(put(t, p), denied);
  assert.equal((await fetch(`${config.store}/projects/demo-habitat/databases/(default)/documents/users/${uid}/walks/a`)).status, 403);
  assert.equal((await api.list(reader, `users/${uid}/walks`, ['hash'])).length, 1);
  const own = (await api.signUp(mail(), PASS)).uid;
  await assert.rejects(api.list(reader, `users/${own}/walks`, ['hash']), denied);
  const out = mkdtempSync(join(tmpdir(), 'walks-'));
  await promisify(execFile)('node', ['scripts/backup/read.mjs', out, '--photos'], { env: { ...process.env, GITHUB_ACTIONS: '', HF_BACKUP_READER: key, HF_BACKUP_CONFIG: JSON.stringify(config) } });
  assert.equal(JSON.parse(readFileSync(join(out, 'walks.json')))[0].id, 'a');
  assert.equal(readFileSync(join(out, 'p1.jpg'), 'utf8'), 'photo');
  await one.backup.removeReaders();
  await assert.rejects(api.list(reader, `users/${uid}/walks`, ['hash']), denied);
});

test('log out clears the phone, a new account starts empty, settings follow the account', async () => {
  const [mailA, mailB] = [mail(), mail()];
  const one = phone([walk('a')]);
  one.m.set('hf-targets', '["test-snake"]');
  await one.backup.signUp(mailA, PASS);
  ok(one);
  assert.deepEqual(await one.backup.signOut(), { kept: false });
  assert.equal(one.m.get(LOGS_KEY), undefined);
  await one.backup.signUp(mailB, PASS);
  ok(one);
  assert.equal(one.m.get('hf-targets'), '[]');
  await one.backup.signOut();
  await one.backup.signIn(mailA, PASS);
  ok(one);
  assert.deepEqual(one.get().map((l) => l.id), ['a']);
  assert.equal(one.m.get('hf-targets'), '["test-snake"]');
});
