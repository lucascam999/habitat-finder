import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackup } from '../../src/backup.js';
import { mergeProfile } from '../../src/account-data.js';
import { LOGS_KEY } from '../../src/log-core.js';
import { fakeFirebase } from '../fake-firebase.js';

const PASS = 'a-long-password';
const walk = (id, extra = {}) => ({ id, date: '2030-01-02', spotId: 'test-spot', hours: 2, method: 'walk', found: [], endedAt: '2030-01-02T12:00:00Z', ...extra });

function phone(fire, { init = {}, pics = [] } = {}) {
  const m = new Map(Object.entries({ 'hf.home.v1': '{"home":1}', 'hf.theme.v1': 'dark', ...init }));
  const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
  const p = new Map(pics.map((x) => [x.id, x]));
  const move = (test, change) => { let n = 0; for (const [id, x] of p) if (test(x.logId)) { p.set(id, { ...x, logId: change(x.logId) }); n += 1; } return n; };
  const photos = {
    allPhotos: async () => [...p.values()], putPhoto: async (x) => p.set(x.id, x), toBase64: async (b) => b, fromBase64: (t) => t,
    setAside: async (ids, who) => move((l) => ids.includes(l), (l) => `${who}|${l}`),
    bringBack: async (who) => move((l) => l.startsWith(`${who}|`), (l) => l.slice(who.length + 1)),
    removePhotos: async (id) => { for (const [k, x] of p) if (x.logId === id) p.delete(k); }
  };
  let switches = 0;
  const backup = createBackup({ storage, photos, config: { projectId: 'p', apiKey: 'k' }, fetcher: fire.fetcher, onSwitch: () => { switches += 1; } });
  return { m, p, backup, switches: () => switches, ids: () => JSON.parse(m.get(LOGS_KEY) || '[]').map((l) => l.id).sort(), text: () => [...m].map((x) => x.join('=')).join('\n') };
}

/** Someone with an account that already holds walks, a photo and settings. */
async function owner(fire) {
  const one = phone(fire, { init: { [LOGS_KEY]: JSON.stringify([walk('a'), walk('b')]), 'hf-targets': '["test-snake"]', 'hf.savedSpots.v1': '["test-spot"]', 'hf.inatUser.v1': 'someone' }, pics: [{ id: 'p1', logId: 'a', blob: 'cGhvdG8=' }] });
  await one.backup.signUp('one@test.example', PASS);
  assert.equal(one.backup.status().error, '');
  assert.deepEqual(one.ids(), ['a', 'b'], 'making an account changes nothing on the phone');
  return one;
}

test('look at one account, log out, make a new one: it starts empty', async () => {
  const fire = fakeFirebase();
  await owner(fire);
  const b = phone(fire, { init: { 'hf-targets': '[]', 'hf.home.v1': '{"home":2}' } });
  await b.backup.signIn('one@test.example', PASS);
  assert.equal(b.m.get('hf.home.v1'), '{"home":1}', 'home comes with the account');
  b.m.set('hf.startPlaces.v1', '[{"name":"one@test place"}]');
  b.m.set('hf.mapFilter.v1', '{"date":"2030-01-02","filter":{"radiusKm":50,"origin":{"name":"one@test place"}}}');
  assert.deepEqual(b.ids(), ['a', 'b']);
  assert.equal(b.p.get('p1').logId, 'a');
  assert.equal(b.m.get('hf-targets'), '["test-snake"]');
  assert.equal(b.m.get('hf.inatUser.v1'), 'someone');
  assert.equal(b.switches(), 1);

  assert.deepEqual(await b.backup.signOut(), { kept: false });
  assert.deepEqual(b.ids(), []);
  assert.equal(b.p.size, 0);
  assert.doesNotMatch(b.text(), /test-snake|someone|test-spot|one@test/);
  assert.equal(b.m.get('hf.home.v1'), '{"home":2}', 'only the home set on this phone with no login is back');
  assert.equal(b.m.get('hf.startPlaces.v1'), undefined);
  assert.equal(JSON.parse(b.m.get('hf.mapFilter.v1')).filter.origin, null);

  await b.backup.signUp('two@test.example', PASS);
  assert.deepEqual(b.ids(), []);
  assert.equal(b.m.get('hf-targets'), '[]');
  assert.equal([...fire.docs.keys()].filter((k) => /^users\/u2\/(walks|photos)/.test(k)).length, 0);
  // The first account is untouched.
  assert.equal([...fire.docs].filter(([k, d]) => k.startsWith('users/u1/walks/') && !d.fields.deleted.booleanValue).length, 2);
});

test('nothing unsaved is lost at log out: it warns, waits on the phone and comes back', async () => {
  const fire = fakeFirebase();
  const one = await owner(fire);
  one.m.set(LOGS_KEY, JSON.stringify([walk('a'), walk('b'), walk('c')]));
  one.p.set('p2', { id: 'p2', logId: 'c', blob: 'cGhvdG8=' });
  fire.down = true;
  assert.deepEqual(await one.backup.signOut(), { waiting: true });
  assert.deepEqual(one.ids(), ['a', 'b', 'c'], 'still logged in, nothing touched');
  assert.equal(one.backup.status().on, true);
  assert.deepEqual(await one.backup.signOut({ anyway: true }), { kept: true });
  assert.deepEqual(one.ids(), []);
  assert.equal(one.p.get('p2').logId, 'u1|c');
  fire.down = false;
  // Someone else uses the phone in between, and gets none of it.
  await one.backup.signUp('two@test.example', PASS);
  assert.deepEqual(one.ids(), []);
  await one.backup.signOut();
  await one.backup.signIn('one@test.example', PASS);
  assert.deepEqual(one.ids(), ['a', 'b', 'c']);
  assert.equal(one.p.get('p2').logId, 'c');
  assert.ok(fire.docs.has('users/u1/walks/c') && fire.docs.has('users/u1/photos/p2'));
  assert.ok(![...fire.docs.keys()].some((k) => k.startsWith('users/u2/walks')));
});

test('a photo that will not upload counts as unsaved', async () => {
  const fire = fakeFirebase();
  const one = await owner(fire);
  one.p.set('p3', { id: 'p3', logId: 'b', blob: 'cGhvdG8=' });
  fire.failPhotos = true;
  assert.deepEqual(await one.backup.signOut(), { waiting: true });
  assert.equal(one.p.size, 2);
});

test('walks left by someone who logged out in an older version never join the next account', async () => {
  const fire = fakeFirebase();
  const one = await owner(fire);
  one.m.delete('hf.backup.account.v1'); // the old log out: walks stay in view
  assert.equal(one.backup.guestWalks(), 0);
  await one.backup.signUp('two@test.example', PASS);
  assert.deepEqual(one.ids(), []);
  assert.ok(![...fire.docs.keys()].some((k) => k.startsWith('users/u2/walks')));
  await one.backup.signOut();
  await one.backup.signIn('one@test.example', PASS);
  assert.deepEqual(one.ids(), ['a', 'b']);
});

test('walks made with no login: a new account takes them, an existing one asks', async () => {
  const fire = fakeFirebase();
  await owner(fire);
  const guest = () => phone(fire, { init: { [LOGS_KEY]: JSON.stringify([walk('g')]) }, pics: [{ id: 'pg', logId: 'g', blob: 'cGhvdG8=' }] });
  const apart = guest();
  assert.equal(apart.backup.guestWalks(), 1);
  await apart.backup.signIn('one@test.example', PASS, { addWalks: false });
  assert.deepEqual(apart.ids(), ['a', 'b']);
  await apart.backup.signOut();
  assert.deepEqual(apart.ids(), ['g'], 'back once the account is logged out');
  assert.equal(apart.p.get('pg').logId, 'g');
  const added = guest();
  await added.backup.signIn('one@test.example', PASS, { addWalks: true });
  assert.deepEqual(added.ids(), ['a', 'b', 'g']);
  const joined = guest();
  await joined.backup.signUp('three@test.example', PASS);
  assert.deepEqual(joined.ids(), ['g']);
});

test('no switching with a walk running, and a wrong password changes nothing', async () => {
  const fire = fakeFirebase();
  const one = await owner(fire);
  one.m.set('hf.activeWalk.v1', '{"spotId":"test-spot"}');
  await assert.rejects(one.backup.signOut(), { code: 'WALK_ON' });
  one.m.delete('hf.activeWalk.v1');
  const before = one.text();
  await assert.rejects(one.backup.signIn('one@test.example', 'wrong-password'), { code: 'INVALID_LOGIN_CREDENTIALS' });
  assert.equal(one.text(), before);
});

test('a full phone cannot lose anything half way through', async () => {
  const fire = fakeFirebase();
  const one = await owner(fire);
  one.m.set('hf.recceDraft.v1', '{}'); // not covered online, so it must be put away
  const before = one.text().split('\n').filter((l) => !l.startsWith('hf.backup')).sort();
  const set = one.m.set.bind(one.m);
  one.m.set = (k, v) => { if (k === 'hf.of.u1|hf.recceDraft.v1') throw new Error('quota'); return set(k, v); };
  await assert.rejects(one.backup.signOut({ anyway: true }), { code: 'STORAGE' });
  assert.deepEqual(one.text().split('\n').filter((l) => !l.startsWith('hf.backup')).sort(), before);
  assert.equal(one.p.get('p1').logId, 'a');
});

test('settings: one side changed wins, both changed keeps both, clearing sticks', () => {
  const T = 'hf-targets';
  const U = 'hf.inatUser.v1';
  const m = (b, a, r) => mergeProfile(b, a, r);
  assert.equal(m({ [T]: '["x"]' }, { [T]: '["x","y"]' }, { [T]: '["x"]' })[T], '["x","y"]');
  assert.equal(m({ [T]: '["x"]' }, { [T]: '["x"]' }, { [T]: '[]' })[T], '[]');
  assert.equal(m({ [T]: '["x"]' }, { [T]: '["x","y"]' }, { [T]: '["x","z"]' })[T], '["x","y","z"]');
  assert.equal(m(undefined, {}, { [U]: 'someone' })[U], 'someone');
  assert.equal(m({ [U]: 'someone' }, { [U]: '' }, { [U]: 'someone' })[U], '');
});
