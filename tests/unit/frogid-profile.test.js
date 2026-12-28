// Reading a linked FrogID profile. Every person and recording here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanFrogidUser, FROGID_CHECK_KEY, FROGID_USER_KEY, frogidLine, getFrogidUser, lastFrogidCheck, newAnswers, setFrogidUser, syncFrogid } from '../../src/frogid-profile.js';
import { mergeFrogid, frogMatcher, readFrogid } from '../../src/frogid.js';
import { clearPersonal, looseKeys, PROFILE_KEYS } from '../../src/account-data.js';

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } }; };
const rec = (id, frogs = [], extra = {}) => ({ id, user_id: 7, captured_at: '2026-01-02T10:30:00.123Z', lat: -30, lng: 140, validated_frog_ids: frogs, geoprivacy: 'open', validated_status: frogs.length ? 'published' : 'pending', validated_type: frogs.length ? 'frogs' : 'unidentified', ...extra });
const frogs = { 1: 'Aus bus', 2: 'Cus dus', 3: null };
const server = (list) => { const asked = []; return { asked, get: async (user) => { asked.push(user); return { captures: structuredClone(list.now), frogs }; } }; };

test('the link, its end, or the number all give the user number', () => {
  for (const s of ['https://www.frogid.net.au/p/made-up-name-7/', 'frogid.net.au/p/made-up-7?x=1', 'made-up-7', '7', ' 7 ']) assert.equal(cleanFrogidUser(s), '7', s);
  for (const s of ['', 'made-up', 'https://example.org/p/x-7/', 'https://www.frogid.net.au/frogs/7', 'me@example.org', 'a b 7']) assert.equal(cleanFrogidUser(s), null, s);
});

test('nothing is asked with no link, in a browser, or again within 6 hours', async () => {
  const store = memory();
  const s = server({ now: [rec(1, [1]), rec(2)] });
  assert.equal(await syncFrogid({ get: s.get, store }), null);
  setFrogidUser('7', store);
  assert.equal(await syncFrogid({ get: null, store, force: true }), null);
  assert.match(frogidLine(store), /app on your phone checks/);
  assert.equal(await syncFrogid({ store, force: true }), null, 'a browser never asks');
  assert.deepEqual(s.asked, []);
  assert.deepEqual(await syncFrogid({ get: s.get, store }), { changed: true });
  assert.deepEqual(s.asked, ['7']);
  assert.equal(await syncFrogid({ get: s.get, store }), null);
  assert.deepEqual(await syncFrogid({ get: s.get, store, force: true }), { changed: false });
  assert.equal(s.asked.length, 2);
  assert.match(frogidLine(store), /1 confirmed, 1 still waiting/);
});

test('confirmed frogs are saved, pending ones wait, and a changed answer replaces the old one', async () => {
  const store = memory();
  const list = { now: [rec(1, [1]), rec(2)] };
  const { get } = server(list);
  setFrogidUser('7', store);
  await syncFrogid({ get, store });
  assert.deepEqual(Object.keys(readFrogid(store)), ['1']);
  const saved = readFrogid(store);
  saved['1'].walk = 'w';
  store.setItem('hf.frogid.v1', JSON.stringify(saved));
  list.now = [rec(1, [2]), rec(2, [1]), rec(3, [], { validated_type: 'not_a_frog', validated_status: 'validated' })];
  assert.deepEqual(await syncFrogid({ get, store, force: true }), { changed: true });
  const now = readFrogid(store);
  assert.deepEqual([now['1'].names, now['1'].was, now['1'].walk, now['2'].names, now['3']], [['Cus dus'], ['Aus bus'], 'w', ['Aus bus'], undefined]);
  list.now = [];
  await syncFrogid({ get, store, force: true });
  assert.equal(Object.keys(readFrogid(store)).length, 2, 'one gone from the profile stays');
});

test('a file loaded before is the same recording, and keeps its better place', () => {
  const file = mergeFrogid({}, { user: '7', captures: [{ id: '1', at: '2026-01-02T10:30:00.000Z', lat: -30, lng: 140, acc: 8, changed: '2026-01-05T00:00:00.000Z', names: ['Aus bus'] }] });
  const names = { 1: 'Aus bus', 2: 'Cus dus' };
  assert.deepEqual(newAnswers([rec(1, [1])], file, names), [], 'nothing to save, so nothing to back up');
  const [c] = newAnswers([rec(1, [2, 1])], file, names);
  assert.deepEqual([c.at, c.acc, c.names], ['2026-01-02T10:30:00.000Z', 8, ['Cus dus', 'Aus bus']]);
  assert.equal(newAnswers([rec(9, [1], { geoprivacy: 'obscured' })], {}, names)[0].hidden, true);
});

test('a page that changed, a private profile, someone else\u2019s or no signal changes nothing', async () => {
  const store = memory();
  setFrogidUser('7', store);
  const quiet = console.info;
  console.info = () => {};
  const fail = (status) => async () => { throw Object.assign(new Error('x'), { status }); };
  const says = async (get) => (await syncFrogid({ get, store, force: true })).error;
  try {
    assert.equal(await says(async () => ({ captures: { page: 1 }, frogs })), 'private');
    assert.equal(await says(async () => ({ captures: [rec(1, [1], { user_id: 8 })], frogs })), 'private');
    assert.equal(await says(fail(404)), 'private');
    assert.equal(await says(fail(429)), 'busy');
    assert.equal(await says(fail(500)), 'offline');
    assert.equal(await says(fail(502)), 'offline');
    assert.equal(await says(async () => ({ captures: [rec(1, [1])], frogs: {} })), 'offline', 'no name for a frog');
  } finally { console.info = quiet; }
  assert.deepEqual(readFrogid(store), {});
  assert.equal(lastFrogidCheck(store), null);
});

test('unlinked while it was asking: nothing is saved', async () => {
  const store = memory();
  setFrogidUser('7', store);
  assert.equal(await syncFrogid({ store, get: async () => { setFrogidUser('', store); return { captures: [rec(1, [1])], frogs }; } }), null);
  assert.deepEqual(readFrogid(store), {});
});

test('the link belongs to the account, and goes from the phone on log out', () => {
  assert.ok(PROFILE_KEYS.includes(FROGID_USER_KEY));
  const store = memory();
  setFrogidUser('7', store);
  store.setItem(FROGID_CHECK_KEY, '{}');
  assert.deepEqual(looseKeys(store), []);
  clearPersonal(store);
  assert.equal(getFrogidUser(store), '');
});

test('frogs FrogID lists under an older genus are ours', () => {
  const match = frogMatcher([{ id: 'perons', group: 'frogs', scientificName: 'Pengilleyia peronii' }, { id: 'marsh', group: 'frogs', scientificName: 'Limnodynastes peronii' }]);
  assert.deepEqual([match('Litoria peronii'), match('Limnodynastes peronii')], ['perons', 'marsh']);
});

test('in the phone app it asks FrogID itself: that person\u2019s page, then the frog names', async () => {
  const asked = [];
  globalThis.Capacitor = { isNativePlatform: () => true, PluginHeaders: [{ name: 'CapacitorHttp' }],
    nativePromise: async (plugin, method, { url }) => { asked.push(url); return { status: 200, data: url.endsWith('/user/7') ? [rec(1, [1])] : JSON.stringify([{ id: 1, latin_name: 'Aus bus' }]) }; } };
  try {
    const store = memory();
    setFrogidUser('7', store);
    assert.deepEqual(await syncFrogid({ store }), { changed: true });
    assert.deepEqual(readFrogid(store)['1'].names, ['Aus bus']);
    assert.deepEqual(asked, ['https://www.frogid.net.au/api/user/captures/embed/user/7', 'https://d2pifd398unoeq.cloudfront.net/frogs.json.gz']);
  } finally { delete globalThis.Capacitor; }
});
