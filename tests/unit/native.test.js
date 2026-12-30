// The app's side of recording a walk (src/native.js, src/gps.js), with a made-up
// phone. The real one is run in an emulator: app/test.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTracker } from '../../src/gps.js';
import { appOpenedFile, inApp, linkHash, onAppBack, phoneLocation, setUpApp, walkRecorder } from '../../src/native.js';

const T0 = Date.parse('2026-12-27T10:00:00Z');
const settle = () => new Promise((r) => setTimeout(r, 5));
let phone;
beforeEach(() => {
  phone = { file: [], calls: [], start: async () => ({ off: false }), waking: [], seen: 'visible' };
  globalThis.document = { get visibilityState() { return phone.seen; }, addEventListener: (_, f) => { phone.waking.push(f); } };
  globalThis.Capacitor = {
    isNativePlatform: () => true, getPlatform: () => 'android', PluginHeaders: [{ name: 'WalkRecorder' }],
    addListener: (_, __, f) => { phone.fix = f; },
    async nativePromise(_, method, o) {
      phone.calls.push(method);
      if (method === 'start') return phone.start();
      if (method === 'stop') { phone.file = []; return undefined; }
      const rows = phone.file.filter((r) => r[0] > o.since);
      return { fixes: rows.slice(0, 3), more: rows.length > 3 };
    }
  };
});
afterEach(() => { delete globalThis.Capacitor; delete globalThis.document; });

const row = (i, accuracy = 8) => [T0 + i * 20000, -33.7 - i * 0.00015, 151.1, accuracy, 0.8, -1];
function tracking(walk) {
  const store = { walk };
  const t = createTracker({ geo: null, recorder: walkRecorder(), get: () => structuredClone(store.walk), set: (w) => { store.walk = structuredClone(w); } });
  return { t, store };
}

test('a browser has no recorder', () => {
  delete globalThis.Capacitor;
  assert.equal(inApp(), false);
  assert.equal(walkRecorder(), null);
});

test('what the phone recorded while the app was closed joins the walk, with no gap', async () => {
  const before = [0, 1, 2].map((i) => [row(i)[1], 151.1, new Date(row(i)[0]).toISOString()]);
  phone.file = Array.from({ length: 40 }, (_, i) => row(i)); // the phone kept going for 13 minutes
  const { t, store } = tracking({ gps: true, startedAt: new Date(T0).toISOString(), track: before });
  t.start();
  await settle();
  assert.equal(store.walk.track.length, 40);
  assert.equal(store.walk.track.filter((p) => p[3]).length, 0);
  // Asleep it leaves the file alone, and catches up on waking.
  phone.seen = 'hidden';
  phone.file.push(row(40), row(41));
  phone.fix();
  await settle();
  assert.equal(store.walk.track.length, 40);
  phone.seen = 'visible';
  for (const f of phone.waking) f();
  await settle();
  assert.equal(store.walk.track.length, 42);
  t.stop();
  assert.equal(phone.calls.at(-1), 'stop');
});

test('a walk that is gone ends a recording left over, once', async () => {
  const { t } = tracking(null);
  t.stop();
  t.stop();
  assert.deepEqual(phone.calls, ['stop']);
});

test('no permission is said in words, and weak GPS too', async () => {
  phone.start = async () => { throw Object.assign(new Error('no'), { code: 'DENIED' }); };
  const a = tracking({ gps: true, startedAt: new Date(T0 - 1).toISOString() });
  a.t.start();
  await settle();
  assert.match(a.t.state().error, /Allow precise location/);
  phone.start = async () => ({ off: false });
  phone.file = [row(0, 70)];
  const b = tracking({ gps: true, startedAt: new Date(T0 - 1).toISOString() });
  b.t.start();
  await settle();
  assert.match(b.t.state().error, /Weak GPS, only good to 70 m/);
  assert.equal(b.store.walk.track.length, 1);
  assert.equal(b.t.here(), null); // too rough to pin a find on
});

test('the app shows the live site and keeps no signing key', () => {
  const read = (p) => readFileSync(new URL(`../../app/${p}`, import.meta.url), 'utf8');
  const config = JSON.parse(read('capacitor.config.json'));
  assert.equal(config.server.url, 'https://lucascam999.github.io/habitat-finder/');
  assert.ok(read('web/index.html').includes(config.server.url));
  assert.ok(read('ios/App/App/Info.plist').includes('<string>lucascam999.github.io</string>'));
  assert.match(read('android/.gitignore'), /^\*\.jks$/m);
  assert.match(read('android/.gitignore'), /^\*\.keystore$/m);
});

test('back closes what is open, then goes back a page, then leaves without closing the app', () => {
  const real = { location: globalThis.location, history: globalThis.history };
  const did = [];
  Object.assign(document, { documentElement: { dataset: {} }, querySelector: () => null });
  Capacitor.PluginHeaders = [{ name: 'App' }];
  Capacitor.nativePromise = async (_, method) => { did.push(method); };
  globalThis.location = { hash: '' };
  globalThis.history = { back: () => did.push('back') };
  try {
    setUpApp();
    let open = true;
    onAppBack(() => { const was = open; open = false; if (was) did.push('closed'); return was; });
    location.hash = '#spot=a';
    phone.fix({ canGoBack: true });
    phone.fix({ canGoBack: true });
    location.hash = '';
    phone.fix({ canGoBack: true });
    assert.deepEqual(did, ['closed', 'back', 'minimizeApp']);
  } finally {
    onAppBack(() => false);
    Object.assign(globalThis, real);
  }
});

test('the clock and battery stay light on their dark strip, whichever theme is on', () => {
  const asked = {};
  const root = { dataset: { theme: 'light' } };
  let changed;
  Object.assign(globalThis.document, { documentElement: root, querySelector: () => null });
  globalThis.MutationObserver = class { constructor(f) { changed = f; } observe() {} };
  Capacitor.PluginHeaders = [{ name: 'SystemBars' }];
  Capacitor.nativePromise = async (_, method, o) => { asked[o.bar] = o.style; };
  try {
    setUpApp();
    assert.deepEqual(asked, { StatusBar: 'DARK', NavigationBar: 'LIGHT' });
    root.dataset.theme = 'dark';
    changed();
    assert.deepEqual(asked, { StatusBar: 'DARK', NavigationBar: 'DARK' });
  } finally { delete globalThis.MutationObserver; }
});

test('an iPhone is asked where it is through the app, not the page', async () => {
  let answer = async () => ({ fix: [T0, -33.7, 151.1, 9, -1, -1] });
  Capacitor.nativePromise = (_, method) => { assert.equal(method, 'position'); return answer(); };
  const geo = phoneLocation();
  const ask = (o) => new Promise((r) => geo.getCurrentPosition(r, r, o));
  assert.deepEqual((await ask()).coords, { latitude: -33.7, longitude: 151.1, accuracy: 9, altitude: null, altitudeAccuracy: null, speed: null, heading: null });
  let seen = 0;
  const id = geo.watchPosition(() => { seen++; });
  await settle();
  geo.clearWatch(id);
  assert.equal(seen, 1);
  answer = async () => { throw Object.assign(new Error('no'), { code: 'DENIED' }); };
  assert.equal((await ask()).code, 1);
  answer = () => new Promise(() => {});
  assert.equal((await ask({ timeout: 5 })).code, 3);
});

test('a file opened with the app is read once, and its iPhone copy removed', async () => {
  const did = [];
  const got = [];
  Capacitor.PluginHeaders = [{ name: 'App' }, { name: 'Filesystem' }];
  Capacitor.nativePromise = async (_, method, { path }) => { did.push([method, path]); if (path.endsWith('gone')) throw new Error('gone'); return { data: btoa('id,user') }; };
  appOpenedFile(async (f) => got.push(await f.text()));
  for (const url of ['https://example.org/', 'content://mail/1', 'file:///Inbox/a.zip', 'content://mail/gone']) { phone.fix({ url }); await settle(); }
  assert.deepEqual(got, ['id,user', 'id,user', '']);
  assert.deepEqual(did, [['readFile', 'content://mail/1'], ['readFile', 'file:///Inbox/a.zip'], ['deleteFile', 'file:///Inbox/a.zip'], ['readFile', 'content://mail/gone']]);
});

test('only a link to the site itself opens a page in the app', () => {
  assert.equal(linkHash('https://lucascam999.github.io/habitat-finder/#species=bandy-bandy'), '#species=bandy-bandy');
  assert.equal(linkHash('https://lucascam999.github.io/habitat-finder/'), null);
  assert.equal(linkHash('https://example.com/habitat-finder/#species=bandy-bandy'), null);
  assert.equal(linkHash('content://made.up/1'), null);
});

test('what opened the app reaches both the file and the link reader, though the phone tells only the first', async () => {
  const { appOpenedFile: files, appOpenedLink: links } = await import('../../src/native.js?fresh');
  Capacitor.PluginHeaders = [{ name: 'App' }, { name: 'Filesystem' }];
  Capacitor.nativePromise = async () => ({ data: btoa('id,user') });
  let waiting = { url: 'content://mail/1' }; // kept by the phone until someone listens, then gone
  Capacitor.addListener = (_, __, f) => { if (waiting) queueMicrotask(() => { f(waiting); waiting = null; }); };
  const got = [];
  links((hash) => got.push(hash));
  await settle();
  files(async (f) => got.push(await f.text()));
  await settle();
  assert.deepEqual(got, ['id,user']);
});

test('the app keeps the place when the phone says it was left', async () => {
  const { keepPlace } = await import('../../src/reopen.js');
  const on = {};
  const kept = {};
  globalThis.addEventListener = () => {};
  Capacitor.PluginHeaders = [{ name: 'App' }];
  Capacitor.addListener = (_, name, f) => { on[name] = f; };
  try {
    keepPlace(() => ({ view: 'plan' }), [{ setItem: (k, v) => { kept[k] = JSON.parse(v); } }], () => 5);
    on.pause();
  } finally { delete globalThis.addEventListener; }
  assert.deepEqual(kept, { 'hf-place': { view: 'plan', at: 5 } });
});
