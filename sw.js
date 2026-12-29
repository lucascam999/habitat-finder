// Offline mode (Lucas, 20 Dec). Network first for everything, so with signal
// the app is always the newest deploy and never a stale copy. Only when the
// network fails (or stalls in the bush) does it fall back to what
// src/offline.js saved for tonight. Nothing here caches on its own, except the
// last forecast, so tonight's scores still work with no signal.
//
// With a state downloaded (sw-pack.js), the app and its data are read from the
// phone and only what changed on the live site is fetched.

importScripts('sw-pack.js');

const SAVED = 'hf-offline-v1';
// Put in last by src/offline.js: a copy without it was cancelled or cut off.
const DONE = 'https://saved.invalid/done';
const FORECAST = 'hf-forecast-v1';
// The shared forecast (src/scoring/forecast.js SHARED_URL): kept like Open-Meteo's for offline.
const SHARED_FORECAST = 'https://raw.githubusercontent.com/lucascam999/habitat-finder/forecast/';
// Newest sightings (src/sightings.js NEW_URL), kept the same way.
const TRIP_PLANS = 'https://raw.githubusercontent.com/lucascam999/habitat-finder/trips/';
// What the last nights were like (src/recently.js), kept the same way.
const RECENTLY = 'https://raw.githubusercontent.com/lucascam999/habitat-finder/recently/';
const NEW_SIGHTINGS = 'https://raw.githubusercontent.com/lucascam999/habitat-finder/sightings/';
// Weak signal can hang a request for a minute: give up and use the saved copy.
const STALL_MS = 7000;
// After one request hangs, read the saved copy first for a while. Files are asked
// for in turn (page, script, its imports, data), so waiting for each would add up.
const WEAK_MS = 30000;
// The website refuses for a while after a lot of requests (HTTP 429), or is down: with
// nothing saved to show instead, ask again after these.
const REFUSED_MS = [1500, 4000];
// Every file of the site waits together after a refusal, longer each time, so a refused phone goes quiet
// and is let back in, rather than asking on and on. Never a wait for what the phone holds.
const QUIET_MS = 2000;
const QUIET_MOST_MS = 300000;
let quietUntil = 0;
let quiet = 0;
// Explore's pictures, once seen (a region's own files, not in a downloaded state).
const SEEN = 'hf-explore-v1';
const SEEN_MOST = 160;
let weakUntil = 0;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); e.waitUntil(self.hfPack.settle().catch(() => {})); });

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('stalled')), ms);
    promise.then((r) => { clearTimeout(t); resolve(r); }, (err) => { clearTimeout(t); reject(err); });
  });
}

async function fromSaved(req, opts) {
  const names = (await caches.keys()).filter((k) => k.startsWith(SAVED)).sort().reverse();
  for (const k of names) {
    const c = await caches.open(k);
    // Plain SAVED is a finished copy from before copies were marked.
    if (k === SAVED || await c.match(DONE)) return c.match(req, opts);
  }
  return undefined;
}

/** Asks the website, and remembers when it refuses. */
function ask(req) {
  const at = Date.now();
  const asked = fetch(req);
  asked.then((res) => {
    if (res.status === 429 || res.status >= 500) {
      if (at < quietUntil) return; // on its way when another was refused: the same refusal
      quiet = Math.min(QUIET_MOST_MS, Math.max(Number(res.headers.get('retry-after')) * 1000 || 0, quiet ? quiet * 2 : QUIET_MS));
      quietUntil = Date.now() + quiet;
    } else if (at >= quietUntil) quiet = 0;
  }, () => {});
  return asked;
}
const refused = () => new Response('', { status: 429, headers: { 'Retry-After': String(Math.ceil(Math.max(1000, quietUntil - Date.now()) / 1000)) } });

/** Keeps a picture of Explore for next time. */
async function keepSeen(req, res) {
  const c = await caches.open(SEEN);
  await c.put(req, res);
  const all = await c.keys();
  for (const old of all.slice(0, Math.max(0, all.length - SEEN_MOST))) await c.delete(old);
}
const isExplore = (req) => /\/data\/explore\/[^/]+$/.test(new URL(req.url).pathname);

async function sameOrigin(req) {
  const own = (isExplore(req) && await (await caches.open(SEEN)).match(req).catch(() => null)) || await self.hfPack.respond(req).catch(() => null);
  if (own) return own;
  if (req.cache === 'only-if-cached') return (await savedAnswer(req)) || fetch(req).catch(() => new Response('', { status: 504 }));
  if (Date.now() < weakUntil) {
    const hit = await savedAnswer(req);
    if (hit) return hit;
  }
  let asked;
  try {
    for (const wait of [...REFUSED_MS, 0]) {
      if (Date.now() < quietUntil) {
        const hit = await savedAnswer(req);
        // A picture asks again by itself (src/photo-credit.js); the app can't start without the rest.
        if (hit || req.destination === 'image') return hit || refused();
        await new Promise((r) => { setTimeout(r, Math.min(quietUntil - Date.now(), 4000)); });
      }
      asked = ask(req);
      const res = await withTimeout(asked, STALL_MS);
      if (res.ok && isExplore(req)) keepSeen(req, res.clone()).catch(() => {});
      if (res.status !== 429 && res.status < 500) return res;
      const hit = await savedAnswer(req);
      if (hit || !wait) return hit || res;
      await new Promise((r) => { setTimeout(r, wait); });
    }
  } catch (err) {
    if (err.message === 'stalled') weakUntil = Date.now() + WEAK_MS;
    const hit = await savedAnswer(req);
    if (hit) return hit;
    if (req.mode === 'navigate' && self.location.search === '?app') return noSignalPage();
    // A slow photo with no copy here: let it finish. Giving up left a broken picture on the page.
    if (err.message === 'stalled' && req.destination === 'image') return asked;
    throw err;
  }
}

/**
 * The Android and iPhone app only (src/offline.js asks for sw.js?app there): with this worker running, the app never gets
 * to show its own No signal page (app/web/index.html) and Android's bare error
 * came up instead. A browser has its own page for this.
 */
function noSignalPage() {
  return new Response(`<!doctype html><html lang="en-AU"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Herp Finder</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-content:center;gap:12px;padding:24px;box-sizing:border-box;background:#1b2723;color:#eef4f1;font:17px/1.45 system-ui,sans-serif}h1{font-size:1.4rem;margin:0}p{margin:0;max-width:34ch}button{justify-self:start;border:0;border-radius:14px;padding:14px 22px;font:inherit;font-weight:600;background:#8fd0bb;color:#12201b}</style>
<h1>No signal</h1><p id="walk" hidden>Your walk is safe on this phone. If GPS was on, it is still recording.</p>
<p>Herp Finder isn't saved on this phone yet, so it needs signal to open.</p><button type="button">Try again</button>
<script>const go=()=>location.reload();document.querySelector('button').onclick=go;addEventListener('online',go);
try{const w=localStorage.getItem('hf.activeWalk.v1');document.getElementById('walk').hidden=!w||w==='null'}catch{}</script>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

/** What the phone has for one of the app's own files, or null. */
async function savedAnswer(req) {
  const page = async (path) => fromSaved(new URL(path, self.registration.scope).href, { ignoreSearch: true });
  return (await self.hfPack.lastResort(req).catch(() => null)) || (await fromSaved(req))
    || (req.mode === 'navigate' ? (await page('./')) || (await page('index.html')) : null) || null;
}

async function forecast(req) {
  const c = await caches.open(FORECAST);
  try {
    const res = await withTimeout(fetch(req), STALL_MS);
    if (res.ok) c.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await c.match(req);
    if (hit) return hit;
    throw err;
  }
}

// Species photos: a downloaded state brings its own small copies.
async function photo(req) {
  return (await self.hfPack.respond(req).catch(() => null)) || fetch(req);
}

// A file shared to the website on an Android home screen (share_target in
// manifest.webmanifest). Kept on the phone until src/open-file.js picks it up.
async function keepShared(req) {
  const file = (await req.formData()).get('file');
  if (file instanceof Blob) await (await caches.open('hf-opened-v1')).put('https://saved.invalid/opened', new Response(file));
  return Response.redirect(new URL('./#opened', self.registration.scope).href, 303);
}

self.addEventListener('message', (e) => { if (e.data === 'hf-pack-changed') self.hfPack.changed(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.href === new URL('open-file', self.registration.scope).href) { e.respondWith(keepShared(req)); return; }
  if (req.method !== 'GET') return;
  // Parts of downloads and of the background map: no copy to fall back on here, and a slow one says nothing about the signal.
  if (url.origin === self.location.origin && /\/packs\/\w+\.bin$/.test(url.pathname)) return;
  if (url.origin === self.location.origin) e.respondWith(sameOrigin(req));
  else if (url.hostname === 'inaturalist-open-data.s3.amazonaws.com') e.respondWith(photo(req));
  else if (url.hostname === 'api.open-meteo.com' || req.url.startsWith(SHARED_FORECAST) || req.url.startsWith(NEW_SIGHTINGS) || req.url.startsWith(TRIP_PLANS) || req.url.startsWith(RECENTLY)) e.respondWith(forecast(req));
});
