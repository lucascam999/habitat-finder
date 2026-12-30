// Goes through the site in Safari on the simulated iPhone, with real touches,
// and keeps a picture and a few measurements of each screen. It judges little:
// look at the pictures. Usage: node app/test/safari.mjs <address> <simulator id> <folder> [graphics]
// graphics: only what canvases and the map do when the part of Safari that draws is stopped, as iOS does when short
// of room.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';

const [url, sim, out, only] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const note = (o) => { console.log(JSON.stringify(o)); appendFileSync(`${out}/notes.jsonl`, `${JSON.stringify(o)}\n`); };
// Not fetch: it gives up after 5 minutes, and a borrowed Mac can take longer to start.
const call = (method, path, body, ms = 120000) => new Promise((done, fail) => {
  const req = request({ host: '127.0.0.1', port: 5555, method, path, headers: { 'content-type': 'application/json' }, timeout: path === '/session' ? 1500000 : ms }, (res) => {
    let text = '';
    res.setEncoding('utf8').on('data', (d) => { text += d; }).on('end', () => {
      const { value } = JSON.parse(text);
      if (res.statusCode < 400) done(value); else fail(new Error(`${value?.error}: ${value?.message}`.slice(0, 500)));
    });
  });
  req.on('error', fail).on('timeout', () => req.destroy(new Error('no answer')));
  req.end(method === 'POST' ? JSON.stringify(body ?? {}) : undefined);
});
const { sessionId, capabilities } = await call('POST', '/session', { capabilities: { alwaysMatch: { platformName: 'iOS', browserName: 'Safari', 'appium:automationName': 'XCUITest', 'appium:udid': sim, 'appium:noReset': true, 'appium:safariInitialUrl': url, 'appium:usePreinstalledWDA': true, 'appium:prebuiltWDAPath': process.env.WDA, 'appium:isHeadless': true, 'appium:wdaLaunchTimeout': 400000, 'appium:wdaConnectionTimeout': 400000, 'appium:simulatorStartupTimeout': 300000, 'appium:newCommandTimeout': 600, 'appium:webviewConnectTimeout': 300000, 'appium:showSafariConsoleLog': true }, firstMatch: [{}] } });
note({ capabilities });
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const S = `/session/${sessionId}`;
// A slow Mac sometimes loses an answer, and a busy page gives none: ask again.
async function js(script, ...args) {
  for (let i = 0; ; i += 1) {
    try { return await call('POST', `${S}/execute/sync`, { script, args }, 45000); } catch (e) {
      if (e.message !== 'no answer' || i === (only ? 1 : 5)) throw e;
      note({ noAnswer: script.trim().slice(0, 40), at: new Date().toISOString() });
    }
  }
}
/** The first one on screen that matches, by its words when given. */
const find = (css, text) => js(`
  const all = [...document.querySelectorAll(arguments[0])].filter((n) => n.getClientRects().length && (!arguments[1] || new RegExp(arguments[1], 'i').test(n.textContent + ' ' + (n.getAttribute('aria-label') || ''))));
  // One that can be tapped where it is, before one that is off screen or covered.
  return all.find((n) => { const r = n.getBoundingClientRect(); return n.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }) ?? all[0];`, css, text ?? null);
const touch = (id, ...actions) => ({ type: 'pointer', id, parameters: { pointerType: 'touch' }, actions });
const at = (x, y, duration = 0) => ({ type: 'pointerMove', duration, x: Math.round(x), y: Math.round(y) });
const down = { type: 'pointerDown', button: 0 };
const up = { type: 'pointerUp', button: 0 };
const hold = (duration) => ({ type: 'pause', duration });
const context = (name) => call('POST', `${S}/context`, { name });
let page = await call('GET', `${S}/context`);
if (!page.startsWith('WEBVIEW')) { page = (await call('GET', `${S}/contexts`)).find((c) => c.startsWith('WEBVIEW')); await context(page); }
/** On the phone itself, outside the page: touches, Safari's buttons, the phone's questions. */
async function native(what) { await context('NATIVE_APP'); try { return await what(); } finally { await context(page); } }
const act = (...fingers) => native(() => call('POST', `${S}/actions`, { actions: fingers }));
/** Taps one of the phone's own buttons; false when there is none. Only inside native(). */
async function press(label, ms = 6000) {
  for (const end = Date.now() + ms; ;) {
    const [el] = await call('POST', `${S}/elements`, { using: '-ios predicate string', value: `label LIKE[c] "${label}" AND visible == 1` });
    if (el) { await call('POST', `${S}/element/${el[ELEMENT]}/click`); await wait(1500); return true; }
    if (Date.now() > end) return false;
    await wait(500);
  }
}
/** Answers the phone's own question when it comes, and says what it asked. */
async function answer(buttons, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(1000)) {
    const has = await call('POST', `${S}/execute/sync`, { script: 'mobile: alert', args: [{ action: 'getButtons' }] }).catch(() => null);
    if (!has) continue;
    note({ asked: await call('GET', `${S}/alert/text`).catch(() => ''), has });
    await photo('question');
    const buttonLabel = buttons.find((x) => has.includes(x)) ?? has[0];
    await call('POST', `${S}/execute/sync`, { script: 'mobile: alert', args: [{ action: 'accept', buttonLabel }] });
    await wait(1500);
    return true;
  }
  return false;
}
let top = 47; // where the page starts on the glass
/** Learns that from one real touch, which the page reports back. */
async function measure() {
  await js(`window.__at = null; addEventListener('touchstart', (e) => { window.__at = [e.touches[0].clientX, e.touches[0].clientY]; }, { once: true, capture: true })`);
  await act(touch('a', at(195, 130), down, hold(60), up));
  const got = await js('return window.__at');
  if (got) top = 130 - got[1];
  note({ pageStartsAt: top, touched: got });
}
async function tap(css, text) {
  const el = await find(css, text);
  if (!el) throw new Error(`nothing on screen for ${css} ${text ?? ''}`);
  const [x, y] = await js(`
    const n = arguments[0]; let r = n.getBoundingClientRect();
    if (r.top < 130 || r.bottom > innerHeight - 100) { if (!n.closest('.dock, .topbar, .leaflet-container')) n.scrollIntoView({ block: 'center' }); r = n.getBoundingClientRect(); }
    const k = visualViewport.scale; return [(r.left + r.width / 2) * k, (r.top + r.height / 2) * k];`, el);
  await wait(300);
  await act(touch('a', at(x, y + top), down, hold(70), up));
  await wait(1200);
}
async function type(css, words) {
  const el = await find(css);
  await call('POST', `${S}/element/${el[ELEMENT]}/value`, { text: words });
  await wait(2500);
}
const drag = (x, y, x2, y2, ms = 300) => act(touch('a', at(x, y), down, at(x2, y2, ms), up));
const pinch = (x, y, from, to, ms = 400) => act(touch('a', at(x - from, y), down, at(x - to, y, ms), up), touch('b', at(x + from, y), down, at(x + to, y, ms), up));

const look = () => js(`
  const vv = window.visualViewport;
  const shown = (n) => n.getClientRects().length > 0;
  const small = [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), textarea, select')].filter((n) => shown(n) && parseFloat(getComputedStyle(n).fontSize) < 16).map((n) => (n.id || n.className || n.name) + ' ' + getComputedStyle(n).fontSize);
  const wide = [...document.querySelectorAll('main *, dialog *, .help *, #welcome *')].filter((n) => { const r = n.getBoundingClientRect(); if (!r.width || r.right <= innerWidth + 1) return false; for (let p = n.parentElement; p; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX) && p.id !== 'sheet') return false; return true; }).slice(0, 5).map((n) => n.tagName + '.' + n.className);
  return { inner: [innerWidth, innerHeight], screen: [screen.width, screen.height], scale: vv.scale, offset: [vv.offsetLeft, vv.offsetTop, vv.height], pageX: scrollX, docWide: document.documentElement.scrollWidth, small, wide, view: document.body.dataset.view, hash: location.hash, errors: window.__seen || [], gaps: (window.__gaps || []).splice(0) };`);
let n = 0;
async function photo(name) {
  n += 1;
  try { execFileSync('xcrun', ['simctl', 'io', sim, 'screenshot', `${out}/${String(n).padStart(2, '0')}-${name}.png`], { stdio: 'ignore' }); } catch (e) { note({ noPicture: name, why: e.message }); }
}
async function shot(name) {
  await photo(name);
  try { note({ shot: `${n}-${name}`, ...(await look()) }); } catch (e) { note({ shot: name, noLook: e.message }); }
}
/** One thing a person would do. A failure is noted and the rest goes on. */
async function step(name, what, settle = 800) {
  const from = Date.now();
  try { await what(); } catch (e) { note({ failed: name, why: e.message }); }
  await wait(settle);
  await shot(name);
  note({ step: name, ms: Date.now() - from });
}
const listen = () => js(`
  if (window.__seen) return; window.__seen = []; window.__gaps = [];
  let beat = performance.now(); // how long the page could answer nobody
  setInterval(() => { const now = performance.now(); if (now - beat > 700) window.__gaps.push([new Date(Date.now() - (now - beat)).toISOString().slice(11, 19), Math.round(now - beat)]); beat = now; }, 50);
  const add = (t) => window.__seen.push(String(t).slice(0, 300));
  addEventListener('error', (e) => add('error ' + (e.message || e.target?.src || e.target?.href)), true);
  addEventListener('unhandledrejection', (e) => add('rejection ' + (e.reason?.message || e.reason)));
  for (const k of ['error', 'warn']) { const was = console[k]; console[k] = (...a) => { add(k + ' ' + a.map((x) => x?.message || x).join(' ')); was.apply(console, a); }; }`);
async function openPage(address) {
  const from = Date.now();
  await call('POST', `${S}/url`, { url: address });
  for (let i = 0; i < 40; i += 1) { try { if (await js('return location.protocol !== "about:"')) { await listen(); break; } } catch { /* not there yet */ } await wait(100); }
  for (let i = 0; i < 180; i += 1) { if (await js('return document.body?.dataset.ready === "true"').catch(() => false)) break; await wait(500); }
  note({ ready: await js('return document.body?.dataset.ready ?? null'), ms: Date.now() - from });
}
/** Stops the part of Safari that draws, as iOS does when it is short of room. Then keeps what the page is busy with. */
const lose = () => {
  try { execFileSync('pkill', ['-f', 'com.apple.WebKit.GPU']); note({ stopped: new Date().toISOString() }); } catch { note({ missed: 'nothing to stop' }); return; }
  spawn('bash', ['-c', `sleep 14; for p in $(pgrep -f com.apple.WebKit.WebContent); do sample $p 3 -file ${out}/sample-lost-$(date -u +%H%M%S)-$p.txt; done`], { stdio: 'ignore' });
};
/** What canvases do once that has happened: how long each thing takes, and what comes of it. */
async function lab(address) {
  await call('POST', `${S}/url`, { url: address });
  await wait(5000);
  await js(`
    const L = window.__lab = [];
    const make = (w, o) => { const c = document.createElement('canvas'); c.width = c.height = w; const g = c.getContext('2d', o); for (const e of ['contextlost', 'contextrestored']) c.addEventListener(e, () => L.push([e, w])); return g; };
    const read = (g) => [...g.getImageData(0, 0, 1, 1).data].join();
    const look = (from) => { const g = make(1, { willReadFrequently: true }); g.drawImage(from, 0, 0, 1, 1, 0, 0, 1, 1); return read(g); };
    const A = make(300, { alpha: false }); A.fillStyle = '#0a0'; A.fillRect(0, 0, 300, 300); document.body.append(A.canvas);
    const P = make(2, { willReadFrequently: true }); P.fillStyle = '#a00'; P.fillRect(0, 0, 2, 2); read(P);
    const w = new Worker(URL.createObjectURL(new Blob([\`
      const c = new OffscreenCanvas(512, 512); const g = c.getContext('2d', { willReadFrequently: true });
      onmessage = ({ data }) => { const t = Date.now(); try { const G = data === 'new' ? new OffscreenCanvas(512, 512).getContext('2d', { willReadFrequently: true }) : g; if (data === 'reset') G.reset(); G.fillStyle = '#00a'; G.fillRect(0, 0, 512, 512); const p = G.canvas.transferToImageBitmap(); postMessage({ p, ms: Date.now() - t }, p ? [p] : []); } catch (e) { postMessage({ why: e.message, ms: Date.now() - t }); } };\`])));
    const ask = (what) => new Promise((r) => { w.onmessage = ({ data }) => r(data); w.postMessage(what); });
    window.__before = async () => { const { p } = await ask('old'); window.__old = p; L.push(['before', look(p), look(A.canvas)]); };
    window.__after = async () => {
      const time = async (name, f) => { const t = performance.now(); let got; try { got = await f(); } catch (e) { got = 'failed: ' + e.message; } L.push([name, got, Math.round(performance.now() - t)]); await new Promise((r) => setTimeout(r, 300)); };
      await time('a new canvas', () => { const g = make(3, { willReadFrequently: true }); g.fillStyle = '#123456'; g.fillRect(0, 0, 3, 3); return read(g); });
      await time('an old picture, on a new canvas', () => look(window.__old));
      await time('worker, old canvas', async () => { const d = await ask('old'); return d.p ? look(d.p) + ' ' + d.ms : JSON.stringify(d); });
      await time('worker, old canvas again', async () => { const d = await ask('old'); return d.p ? look(d.p) + ' ' + d.ms : JSON.stringify(d); });
      await time('worker, old canvas reset', async () => { const d = await ask('reset'); return d.p ? look(d.p) + ' ' + d.ms : JSON.stringify(d); });
      await time('worker, new canvas', async () => { const d = await ask('new'); return d.p ? look(d.p) + ' ' + d.ms : JSON.stringify(d); });
      await time('page canvas, only filled again', () => { A.fillStyle = '#0a0'; A.fillRect(0, 0, 300, 300); return 'ok'; });
      await time('page canvas, read', () => look(A.canvas));
      await time('page canvas, sized anew', () => { A.canvas.width = 301; A.fillStyle = '#0a0'; A.fillRect(0, 0, 301, 300); return look(A.canvas); });
      await time('old small canvas, read', () => read(P));
      L.push(['done']);
    };
    window.__before();`);
  await wait(4000);
  lose();
  await wait(5000);
  await js('window.__after()  && 0');
  for (let i = 0; i < 24; i += 1) { await wait(10000); if (await js('return window.__lab.some((x) => x[0] === "done")').catch(() => false)) break; }
  note({ lab: await js('return window.__lab').catch((e) => e.message) });
}
/** The map with its pictures lost under a spot, then while it is looked at: opened afresh for each. */
async function graphics(address, who) {
  const open = async () => {
    await openPage(address);
    await wait(10000);
    if (await find('#welcome input')) { await tap('#welcome input'); await type('#welcome input', 'Katoomba'); await tap('#welcome button', 'Katoomba, New'); }
    await wait(20000);
  };
  await step(`${who}-open`, open);
  await step(`${who}-lost-under-a-spot`, async () => { await tap('.hf-spot', '^\\s*[1-9]'); await wait(12000); await photo(`${who}-spot`); lose(); }, 40000);
  await step(`${who}-back-to-map`, () => js('history.back()'), 25000);
  await step(`${who}-zoomed`, () => pinch(195, 330, 130, 40, 250), 20000);
  note({ who, seen: await js('return window.__seen').catch((e) => e.message) });
  await step(`${who}-open-again`, open);
  await step(`${who}-lost-no-touch`, async () => lose(), 40000);
  await step(`${who}-panned`, () => drag(200, 420, 120, 330), 8000);
  await step(`${who}-zoomed`, () => pinch(195, 330, 130, 40, 250), 20000);
  note({ who, seen: await js('return window.__seen').catch((e) => e.message) });
}
const tab = (name) => tap(`.dock [data-tab="${name}"]`);

try {
  if (only === 'graphics') {
    if (url.includes('localhost')) await lab(new URL('lab.html', url).href).catch((e) => note({ failed: 'lab', why: e.message }));
    await graphics(url, 'map').catch((e) => note({ failed: 'graphics', why: e.message }));
    throw new Error('done');
  }
  await openPage(url);
  await native(() => press('Close', 2000)); // Safari's own tip
  await shot('welcome');
  await measure();
  note({ has: await js(`return { ua: navigator.userAgent, worker: 'serviceWorker' in navigator, offscreen: typeof OffscreenCanvas, wake: 'wakeLock' in navigator, share: typeof navigator.share, unzip: typeof DecompressionStream, geo: 'geolocation' in navigator, watcher: typeof CloseWatcher, idle: typeof requestIdleCallback, insets: getComputedStyle(document.body, '::before').height }`) });
  await wait(20000);
  await shot('welcome-settled');
  await step('welcome-typing', async () => { await tap('#welcome input'); await type('#welcome input', 'Katoomba'); });
  await step('welcome-picked', async () => {
    await tap('#welcome button', 'Katoomba, New');
    if (await find('#welcome')) { note({ missed: 'the suburb' }); await js(`document.querySelector('#welcome .place-results button').click()`); }
  }, 8000);
  note({ start: await js('return document.getElementById("place-btn").textContent') });
  await step('map-spot', () => tap('.hf-spot', '^\\s*[1-9]'), 6000);
  for (const i of [1, 2, 3]) await step(`spot-down-${i}`, async () => { await drag(190, 620, 190, 480, 250); await drag(190, 620, 190, 200, 250); }, 1500);
  await step('back-from-spot', () => js('history.back()'), 3000);
  await step('map-panned', async () => { await drag(200, 420, 120, 330); await drag(200, 330, 260, 280, 120); }, 3000);
  await step('map-zoomed-in', async () => { for (let i = 0; i < 3; i += 1) { await pinch(195, 330, 40, 130); await wait(600); } }, 6000);
  await step('map-zoomed-out', async () => { for (let i = 0; i < 3; i += 1) { await pinch(195, 330, 130, 40, 250); await wait(400); } }, 6000);
  await step('today', () => tab('tonight'), 4000);
  await step('today-scrolled', () => drag(190, 560, 190, 160), 1500);
  await step('today-spot', async () => { await tap('#tab-tonight .spot-list summary, #tab-tonight .spot-list .name'); await tap('#tab-tonight .q-open'); }, 5000);
  await step('plan', () => tab('plan'), 5000);
  await step('explore', () => tab('explore'), 5000);
  await step('explore-region', () => tap('#tab-explore .ex-card'), 5000);
  await step('me', () => tab('me'), 2000);
  await step('me-log', () => tap('[data-me-pane="walks"]'), 2000);
  await step('me-settings', () => tap('#tab-me button, #tab-log button', 'settings'), 2000);
  await step('intel', () => tab('intel'), 2500);
  await step('intel-typing', async () => { await tap('#tab-intel .in-search'); await type('#tab-intel .in-search', 'python'); });
  await step('intel-species', () => tap('#tab-intel li button, #tab-intel li a, #tab-intel a', 'python'), 4000);
  await step('search', async () => { await tab('tonight'); await tap('#search-btn'); await type('.find-top input', 'Blackheath'); }, 1500);
  await step('search-shut', () => tap('.find-top button'), 1000);
  await step('place', () => tap('#place-btn'), 1500);
  await step('place-gps', () => tap('[data-start="gps"]'), 1000);
  await step('place-gps-answered', () => native(async () => { while (await answer(['Allow While Using App', 'Allow'], 40000)); }), 5000);
  note({ start: await js('return document.getElementById("place-btn").textContent') });
  await step('help', () => tap('#help-btn'), 1000);
  await step('help-shut', () => tap('#help .help-x'), 800);
  await step('offline', () => tap('#offline-btn'), 4000);
  await step('offline-shut', () => tap('#offline-page .help-x'), 800);
  await step('another-app-and-back', async () => {
    execFileSync('xcrun', ['simctl', 'launch', sim, 'com.apple.Preferences']); await wait(15000);
    execFileSync('xcrun', ['simctl', 'launch', sim, 'com.apple.mobilesafari']); await wait(3000);
  });
  await step('opened-again', () => openPage(url), 6000);
  await step('map-again', () => tab('map'), 5000);
  // Kept on the home screen, as someone would.
  await step('home-share', () => native(async () => { await press('More') || await press('Page Menu') || await press('*more*'); await press('Share'); }), 2000);
  await step('home-more', () => native(async () => { if (!await press('View More', 8000)) await call('POST', `${S}/actions`, { actions: [touch('a', at(323, 749), down, hold(70), up)] }); }), 4000);
  writeFileSync(`${out}/share.xml`, await native(() => call('GET', `${S}/source`)));
  await step('home-add', () => native(() => press('Add to Home Screen', 20000)), 4000);
  await step('home-added', () => native(() => press('Add', 15000)), 3000);
  await native(async () => { await call('POST', `${S}/execute/sync`, { script: 'mobile: activateApp', args: [{ bundleId: 'com.apple.springboard' }] }); await wait(2000); await press('Herp Finder'); });
  await wait(40000);
  await photo('home-opened'); // a page of its own: only its picture can be had
} catch (e) { if (e.message !== 'done') throw e; } finally {
  writeFileSync(`${out}/console.json`, JSON.stringify(await call('POST', `${S}/se/log`, { type: 'safariConsole' }).catch((e) => e.message), null, 1));
  await call('DELETE', S).catch(() => {});
}
