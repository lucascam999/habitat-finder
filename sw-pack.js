// Downloaded packs: answers the app's own requests from the phone. Part of the
// service worker (sw.js loads it). src/packs.js downloads and removes packs,
// scripts/packs/ makes them.
//
// The live site has a small list, packs/index.json, that names every part by
// its contents. When the app opens, that list is asked for first:
//   - the parts of the app and its lists that changed are fetched, and once ALL of
//     them are here the phone moves to that version, in one step
//   - refused, no signal, or too slow: the app opens as the newest version it has
//     had. It used to drop back to the one from the last whole download, a day old,
//     and mix old and new (Lucas, 29 Dec 2026)
//   - what a state brought (habitat, map, photos) is always read from the phone. A
//     newer copy comes with the state's next update, never piece by piece
// So a refusal by the website changes nothing on the screen.
//
// With no pack on the phone, nothing here does anything.
(function () {
  const CACHE = 'hf-pack-v1';
  const FORMAT = 1;
  // A page can load this file too, where no service worker runs (a wrapped app).
  const SCOPE = self.registration?.scope ?? new URL('./', self.location.href).href;
  const INSTALLED = 'https://pack.invalid/installed';
  const keyOf = (hash) => `https://pack.invalid/part/${hash}`;
  const NEWEST = 'https://pack.invalid/newest'; // the newest version of the app that is here whole: { v, where, areas }
  const OPEN_WAIT_MS = 5000; // opening waits this long for a new version. It carries on arriving, for the next time
  const AT_ONCE = 6;
  const LIST_WAIT_MS = 4000; // weak signal: use the phone's copy after this
  const PART_WAIT_MS = 20000;
  const REFUSED_MS = 15000; // the website said to slow down: no part is asked for in this time
  const TYPES = {
    html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8',
    svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json', woff2: 'font/woff2'
  };
  const PHOTO = /^https:\/\/inaturalist-open-data\.s3\.amazonaws\.com\/photos\/(\d+)\/(square|small|medium|large)\./;

  let installed; // undefined until read; null when there is no pack
  let refusedUntil = 0;
  let newest; // the same, for NEWEST
  let using = null; // the version the app was last opened as
  const parts = new Map(); // hash -> Promise<{ blob, files }>, the parts used so far

  // --- Reading a part -------------------------------------------------------

  /** Bytes of a packed tile back to GeoJSON, exactly as it was. */
  function unpackGeo(bytes) {
    const size = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
    const { q, props } = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + size)));
    let at = 4 + size;
    const whole = () => {
      let n = 0;
      let unit = 1;
      for (;;) {
        const b = bytes[at++];
        n += (b & 127) * unit;
        if (b < 128) return n;
        unit *= 128;
      }
    };
    const step = () => { const n = whole(); return n % 2 ? -(n + 1) / 2 : n / 2; };
    let x = 0;
    let y = 0;
    const many = (n, one) => { const out = new Array(n); for (let i = 0; i < n; i++) out[i] = one(); return out; };
    const point = () => { x += step(); y += step(); return [x / q, y / q]; };
    const ring = () => many(whole(), point);
    const polygon = () => many(whole(), ring);
    const features = props.map((properties) => {
      const multi = whole() === 1;
      const polygons = many(whole(), polygon);
      return { type: 'Feature', properties, geometry: { type: multi ? 'MultiPolygon' : 'Polygon', coordinates: multi ? polygons : polygons[0] } };
    });
    return { type: 'FeatureCollection', features };
  }

  /** The files in a part: path -> [start, bytes, how]. */
  async function filesIn(blob) {
    const size = new DataView(await blob.slice(0, 4).arrayBuffer()).getUint32(0, true);
    const list = JSON.parse(await blob.slice(4, 4 + size).text());
    const files = new Map();
    let at = 4 + size;
    for (const [path, how, bytes] of list) { files.set(path, [at, bytes, how]); at += bytes; }
    return files;
  }

  const unzip = (blob) => blob.stream().pipeThrough(new DecompressionStream('gzip'));

  async function photoType(blob) {
    const [a, b] = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
    return a === 0xff && b === 0xd8 ? 'image/jpeg' : a === 0x89 ? 'image/png' : 'image/webp';
  }

  async function answer(blob, path, [start, bytes, how]) {
    const body = blob.slice(start, start + bytes);
    const ok = (content, type) => new Response(content, { headers: { 'content-type': type, 'x-from-pack': '1' } });
    if (how === 'raw') return ok(body, await photoType(body));
    const type = TYPES[path.split('.').pop()] || 'application/octet-stream';
    if (how === 'gz') return ok(unzip(body), type);
    const raw = new Uint8Array(await new Response(unzip(body)).arrayBuffer());
    return ok(JSON.stringify(unpackGeo(raw)), type);
  }

  // --- What the phone holds and what is live --------------------------------

  async function readInstalled() {
    if (!(await caches.has(CACHE))) return null;
    const hit = await (await caches.open(CACHE)).match(INSTALLED);
    const got = hit ? await hit.json() : null;
    return got?.format === FORMAT ? got : null;
  }

  function within(promise, ms) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('stalled')), ms);
      promise.then((r) => { clearTimeout(t); resolve(r); }, (err) => { clearTimeout(t); reject(err); });
    });
  }

  async function readNewest() {
    const hit = await (await caches.open(CACHE)).match(NEWEST);
    return hit ? hit.json() : null;
  }
  async function askList() {
    try {
      const got = await within(fetch(new URL('packs/index.json', SCOPE).href, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)), LIST_WAIT_MS);
      if (got?.format !== FORMAT) return null;
      const where = {};
      for (const p of got.app) for (const f of p.files) where[f] = p.hash;
      // An area's spots change daily: its new part, for a phone that keeps that area.
      const areas = Object.fromEntries((got.areas ?? []).map((a) => [`data/areas/${a.id}.json`, a.parts[0].hash]));
      return { v: got.v, where, areas };
    } catch { return null; }
  }

  /** The live version, once every part of the app is on this phone. Null when it can't be had now. */
  async function bringNewest() {
    const list = await askList();
    if (!list) return null;
    const cache = await caches.open(CACHE);
    const here = (hash) => cache.match(keyOf(hash));
    const queue = [...new Set(Object.values(list.where))];
    let whole = true;
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      while (whole && queue.length) {
        const hash = queue.shift();
        // Looked for again after: a full phone can't keep it.
        if (!(await here(hash)) && !(await part(hash, true).catch(() => null) && await here(hash))) whole = false;
      }
    }));
    if (!whole) return null;
    if (list.v !== newest?.v) {
      // Parts only the version before last needed can go. A state's next update clears the rest.
      const used = new Set([...Object.values(list.where), ...Object.values(installed?.where ?? {})]);
      for (const hash of newest?.drop ?? []) if (!used.has(hash)) await cache.delete(keyOf(hash));
      list.drop = [...new Set(Object.values(newest?.where ?? {}))].filter((hash) => !used.has(hash));
      await cache.put(NEWEST, new Response(JSON.stringify(list)));
      newest = list;
    }
    return newest;
  }

  /** A part from the phone, else (with `get`) from the site, kept for next time. */
  async function part(hash, get) {
    if (!parts.has(hash)) {
      const job = (async () => {
        const cache = await caches.open(CACHE);
        let hit = await cache.match(keyOf(hash));
        if (!hit) {
          if (!get || Date.now() < refusedUntil) return null;
          const res = await within(fetch(new URL(`packs/${hash}.bin`, SCOPE).href), PART_WAIT_MS);
          if (res.status === 429) refusedUntil = Date.now() + REFUSED_MS;
          if (!res.ok) return null;
          const blob = await within(res.blob(), PART_WAIT_MS);
          const files = await filesIn(blob);
          await cache.put(keyOf(hash), new Response(blob)).catch(() => {}); // a full phone still gets its answer
          return { blob, files };
        }
        const blob = await hit.blob();
        return { blob, files: await filesIn(blob) };
      })();
      parts.set(hash, job);
      job.then((got) => { if (!got) parts.delete(hash); }, () => parts.delete(hash));
    }
    return parts.get(hash);
  }

  async function fromPart(hash, path, get = false) {
    try {
      const p = await part(hash, get);
      const file = p?.files.get(path);
      return file ? await answer(p.blob, path, file) : null;
    } catch { return null; }
  }

  // --- Answering ------------------------------------------------------------

  /** The path a request asks for, as packs name it, or null when packs have no say. */
  function pathOf(req, url) {
    if (!url.href.startsWith(SCOPE)) return null;
    // The check for a newer version of the app must see the live site.
    if (req.cache === 'no-store') return null;
    const path = decodeURIComponent(url.href.split(/[?#]/)[0].slice(SCOPE.length));
    if (path.startsWith('packs/')) return null;
    if (req.mode === 'navigate') return path === '' || path === 'index.html' ? 'index.html' : null;
    if (url.search && !/^\?v=[\w.-]*$/.test(url.search)) return null;
    // Many files are asked for zipped on the live site (src/packed.js); the app takes either.
    return path.replace(/\.json\.gz$/, '.json') || 'index.html';
  }

  /** An answer from the phone's packs, or null to carry on as if there were none. */
  async function respond(req) {
    const url = new URL(req.url);
    const photo = PHOTO.exec(req.url);
    const path = photo ? `photo/${photo[1]}` : pathOf(req, url);
    if (path === null) return null;
    if (installed === undefined || req.mode === 'navigate') installed = await readInstalled();
    if (!installed) return null;
    const mine = installed.where[path];
    if (photo) {
      // Full screen is worth the bigger picture when there is signal.
      if (photo[2] === 'large') {
        try {
          const res = await within(fetch(req), LIST_WAIT_MS);
          if (res.ok || res.type === 'opaque') return res;
        } catch { /* no signal: the small one */ }
      }
      return mine ? fromPart(mine, path) : null;
    }
    if (req.mode === 'navigate') {
      newest = await readNewest();
      using = await within(bringNewest(), OPEN_WAIT_MS).catch(() => null) ?? newest ?? installed;
    }
    return fromVersion(path, url, true);
  }

  /** A file as the version in use has it, else as the last whole download had it. */
  async function fromVersion(path, url, get) {
    if (newest === undefined) newest = await readNewest(); // this worker was put to sleep and started again
    const now = using ?? newest ?? installed;
    const mine = installed.where[path];
    // Scripts say which version of the app they belong to. Never mix two.
    const v = url.searchParams.get('v');
    if (v !== null && path !== 'index.html') {
      const own = [now, newest, installed].find((x) => x?.v === v)?.where[path];
      return own ? fromPart(own, path, get) : null;
    }
    const hash = now.where[path] ?? (mine && now.areas?.[path]);
    return (hash && await fromPart(hash, path, get)) || (mine && mine !== hash ? fromPart(mine, path) : null);
  }

  /** The same with nothing asked of the website: for when it has refused or the signal has gone. */
  async function lastResort(req) {
    const url = new URL(req.url);
    const path = pathOf(req, url);
    return path !== null && installed ? fromVersion(path, url, false) : null;
  }

  /** The page downloaded, updated or removed a pack. */
  function changed() {
    installed = undefined;
    newest = undefined;
    using = null;
    parts.clear();
  }

  /** This worker has just taken over from an older one: note the version of the app that is here, so the phone never goes back past it. */
  async function settle() {
    installed = await readInstalled();
    if (!installed) return;
    newest = await readNewest();
    await bringNewest();
  }

  self.hfPack = { settle, respond, lastResort, changed, unpackGeo, filesIn };
}());
