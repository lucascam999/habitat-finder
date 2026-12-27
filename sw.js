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
const SIX_TOPO = 'https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_Topo_Map/MapServer/tile/';
// The shared forecast (src/scoring/forecast.js SHARED_URL): kept like Open-Meteo's for offline.
const SHARED_FORECAST = 'https://raw.githubusercontent.com/lucascam999/habitat-finder/forecast/';
// Newest sightings (src/sightings.js NEW_URL), kept the same way.
const TRIP_PLANS = 'https://raw.githubusercontent.com/lucascam999/habitat-finder/trips/';
const NEW_SIGHTINGS = 'https://raw.githubusercontent.com/lucascam999/habitat-finder/sightings/';
// Weak signal can hang a request for a minute: give up and use the saved copy.
const STALL_MS = 7000;
// After one request hangs, read the saved copy first for a while. Files are asked
// for in turn (page, script, its imports, data), so waiting for each would add up.
const WEAK_MS = 30000;
let weakUntil = 0;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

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

async function sameOrigin(req) {
  const own = await self.hfPack.respond(req).catch(() => null);
  if (own) return own;
  if (Date.now() < weakUntil) {
    const hit = await savedAnswer(req);
    if (hit) return hit;
  }
  try {
    return await withTimeout(fetch(req), STALL_MS);
  } catch (err) {
    if (err.message === 'stalled') weakUntil = Date.now() + WEAK_MS;
    const hit = await savedAnswer(req);
    if (hit) return hit;
    throw err;
  }
}

/** What the phone has for one of the app's own files, or null. */
async function savedAnswer(req) {
  const page = async (path) => fromSaved(new URL(path, self.registration.scope).href, { ignoreSearch: true });
  return (await self.hfPack.lastResort(req).catch(() => null)) || (await fromSaved(req))
    || (req.mode === 'navigate' ? (await page('./')) || (await page('index.html')) : null) || null;
}

// Saved NSW topo tiles first (they change rarely), then the network.
async function topoTile(req) {
  return (await fromSaved(req)) || fetch(req);
}

// OpenStreetMap's tiles may not be stored for offline use (OSMF tile policy),
// so with no signal show the saved NSW topo tile for the same place instead.
async function osmTile(req) {
  try {
    return await withTimeout(fetch(req), STALL_MS);
  } catch (err) {
    const m = new URL(req.url).pathname.match(/^\/(\d+)\/(\d+)\/(\d+)\.png$/);
    const hit = m ? await fromSaved(`${SIX_TOPO}${m[1]}/${m[3]}/${m[2]}`) : null;
    if (hit) return hit;
    throw err;
  }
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

self.addEventListener('message', (e) => { if (e.data === 'hf-pack-changed') self.hfPack.changed(); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) e.respondWith(sameOrigin(req));
  else if (req.url.startsWith(SIX_TOPO)) e.respondWith(topoTile(req));
  else if (url.hostname === 'inaturalist-open-data.s3.amazonaws.com') e.respondWith(photo(req));
  else if (url.hostname === 'tile.openstreetmap.org') e.respondWith(osmTile(req));
  else if (url.hostname === 'api.open-meteo.com' || req.url.startsWith(SHARED_FORECAST) || req.url.startsWith(NEW_SIGHTINGS) || req.url.startsWith(TRIP_PLANS)) e.respondWith(forecast(req));
});
