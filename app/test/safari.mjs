// Goes through the site in Safari on the simulated iPhone, with real touches,
// and keeps a picture and a few measurements of each screen. It judges little:
// look at the pictures. Usage: node app/test/safari.mjs <address> <simulator id> <folder>
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';

const [url, sim, out] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const note = (o) => { console.log(JSON.stringify(o)); appendFileSync(`${out}/notes.jsonl`, `${JSON.stringify(o)}\n`); };
async function call(method, path, body) {
  const res = await fetch(`http://localhost:5555${path}`, { method, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined, signal: AbortSignal.timeout(120000) });
  const { value } = await res.json();
  if (!res.ok) throw new Error(`${value?.error}: ${value?.message}`);
  return value;
}
const start = () => call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'Safari', platformName: 'iOS', pageLoadStrategy: 'none', 'safari:useSimulator': true, 'safari:deviceUDID': sim } } });
let made;
for (let i = 0; !made; i += 1) try { made = await start(); } catch (e) { note({ session: e.message }); if (i === 4) throw e; await wait(20000); }
const { sessionId, capabilities } = made;
note({ capabilities });
const S = `/session/${sessionId}`;
const js = (script, ...args) => call('POST', `${S}/execute/sync`, { script, args });
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
/** The first one on screen that matches, by its words when given. */
const find = (css, text) => js(`return [...document.querySelectorAll(arguments[0])].find((n) => n.getClientRects().length && (!arguments[1] || new RegExp(arguments[1], 'i').test(n.textContent + ' ' + (n.getAttribute('aria-label') || ''))))`, css, text ?? null);
const touch = (id, ...actions) => ({ type: 'pointer', id, parameters: { pointerType: 'touch' }, actions });
const at = (x, y, duration = 0) => ({ type: 'pointerMove', duration, x: Math.round(x), y: Math.round(y) });
const down = { type: 'pointerDown', button: 0 };
const up = { type: 'pointerUp', button: 0 };
const act = (...fingers) => call('POST', `${S}/actions`, { actions: fingers });
async function tap(css, text) {
  const el = await find(css, text);
  if (!el) throw new Error(`nothing on screen for ${css} ${text ?? ''}`);
  await js(`arguments[0].scrollIntoView({ block: 'center' })`, el);
  await wait(300);
  await call('POST', `${S}/element/${el[ELEMENT]}/click`);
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
  return { inner: [innerWidth, innerHeight], screen: [screen.width, screen.height], scale: vv.scale, offset: [vv.offsetLeft, vv.offsetTop, vv.height], pageX: scrollX, docWide: document.documentElement.scrollWidth, small, wide, view: document.body.dataset.view, hash: location.hash, errors: window.__seen || [] };`);
let n = 0;
async function shot(name) {
  n += 1;
  const file = `${out}/${String(n).padStart(2, '0')}-${name}.png`;
  try { execFileSync('xcrun', ['simctl', 'io', sim, 'screenshot', file], { stdio: 'ignore' }); } catch (e) { note({ noPicture: name, why: e.message }); }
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
  if (window.__seen) return; window.__seen = [];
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
const tab = (name) => tap(`.dock [data-tab="${name}"]`);

try {
  await openPage(url);
  await shot('welcome');
  note({ has: await js(`return { ua: navigator.userAgent, worker: 'serviceWorker' in navigator, offscreen: typeof OffscreenCanvas, wake: 'wakeLock' in navigator, share: typeof navigator.share, unzip: typeof DecompressionStream, geo: 'geolocation' in navigator, watcher: typeof CloseWatcher, idle: typeof requestIdleCallback, insets: getComputedStyle(document.body, '::before').height }`) });
  await step('welcome-typing', async () => { await tap('#welcome input'); await type('#welcome input', 'Katoomba'); });
  await step('welcome-picked', () => tap('#welcome button', 'Katoomba'), 6000);
  await step('today', () => tab('tonight'), 8000);
  await step('today-scrolled', () => drag(190, 560, 190, 160), 1500);
  await step('map', () => tab('map'), 8000);
  await step('map-panned', async () => { await drag(200, 500, 120, 330); await drag(200, 500, 260, 380, 120); }, 3000);
  await step('map-zoomed-in', async () => { await pinch(195, 420, 40, 140); await wait(800); await pinch(195, 420, 40, 140); await wait(800); await pinch(195, 420, 40, 140); }, 6000);
  await step('map-zoomed-out', async () => { for (let i = 0; i < 4; i += 1) { await pinch(195, 420, 150, 40, 250); await wait(300); } }, 6000);
  await step('map-spot', () => tap('.leaflet-marker-icon', '^\\s*1\\b'), 2000);
  await step('spot', async () => { await tab('tonight'); await tap('#tab-tonight button, #tab-tonight a', 'open spot').catch(async () => { await tap('#tab-tonight .spot-list li button, #tab-tonight .spot-list .name'); await tap('button, a', 'open spot'); }); }, 6000);
  for (const i of [1, 2, 3, 4]) await step(`spot-down-${i}`, async () => { await drag(190, 640, 190, 140, 250); await drag(190, 640, 190, 140, 250); }, 1200);
  await step('back-from-spot', () => js('history.back()'), 2500);
  await step('plan', () => tab('plan'), 5000);
  await step('explore', () => tab('explore'), 5000);
  await step('explore-region', () => tap('#tab-explore a, #tab-explore button.ex-card, #tab-explore [data-region]'), 4000);
  await step('me', () => tab('me'), 2000);
  await step('me-log', () => tap('[data-me-pane="walks"]'), 2000);
  await step('me-settings', () => tap('[data-me-pane="settings"], #tab-me button', 'settings'), 2000);
  await step('intel', () => tab('intel'), 2500);
  await step('intel-typing', async () => { await tap('#tab-intel .in-search'); await type('#tab-intel .in-search', 'python'); });
  await step('intel-species', () => tap('#tab-intel a, #tab-intel li button', 'python'), 4000);
  await step('search', async () => { await tab('tonight'); await tap('#search-btn'); await type('.find-top input', 'Blackheath'); }, 1500);
  await step('search-shut', () => tap('.find-top button'), 1000);
  await step('place', () => tap('#place-btn'), 1500);
  await step('place-gps', () => tap('[data-start="gps"], [data-start]', 'gps'), 6000);
  await step('help', () => tap('#help-btn'), 1000);
  await step('help-shut', () => tap('#help .help-x'), 800);
  await step('offline', () => tap('#offline-btn, .topbar button[aria-label*="ffline"], .topbar button[aria-label*="ownload"]'), 3000);
  await step('offline-shut', () => tap('#offline-page .help-x'), 800);
  await step('another-app-and-back', async () => {
    execFileSync('xcrun', ['simctl', 'launch', sim, 'com.apple.Preferences']); await wait(15000);
    execFileSync('xcrun', ['simctl', 'launch', sim, 'com.apple.mobilesafari']); await wait(3000);
  });
  await step('opened-again', () => openPage(url), 6000);
  await step('map-again', () => tab('map'), 5000);
} finally {
  writeFileSync(`${out}/last.html`, await js('return document.documentElement.outerHTML').catch(() => ''));
  await call('DELETE', S).catch(() => {});
}
