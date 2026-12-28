// Paints our own background map: tiles in, pictures out. No page and no Leaflet
// here, because it runs in a worker (src/own-map-worker.js), so a big city never
// holds up a finger on the screen. Without workers src/own-map.js runs it itself.
import { fetchTile } from './habitat-tile.js';
import { insideMap, levelFor, readTile, sliceOf } from './own-map-tile.js';
import { styleFor } from './own-map-style.js';

const KEEP = 200; // tiles held ready to draw
const LINE_HEIGHT = 1.12;
const NEXT = { 4: 6, 6: 8, 8: 10, 10: 12 }; // the tiles wanted next when zooming in

const makeCanvas = (width, height) => (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height }));

const keyOf = (layer, q) => {
  if (layer === 'road') return `road.${q.k}${q.a && (q.k === 'track' || q.k === 'path') ? '.private' : ''}`;
  if (layer === 'stream') return `stream.${q.k}${q.i ? '.dry' : ''}`;
  if (layer === 'contour') return q.h % 100 ? 'contour' : 'contour.bold';
  if (layer === 'sea') return 'water';
  return layer === 'water' && q.k === 'dry' ? 'water.dry' : layer;
};

/** One ready shape per kind of line, so a redraw is a handful of strokes. */
function prepare(bytes) {
  const [shapes, names, points] = [new Map(), [], []];
  for (const [layer, { extent, features }] of Object.entries(readTile(bytes))) {
    for (const { type, props: q, rings } of features) {
      if (type === 1) {
        for (const [x, y] of rings) if (x >= 0 && y >= 0 && x < extent && y < extent) points.push({ kind: `${layer}.${q.k}`, name: q.n, x: x / extent, y: y / extent });
        continue;
      }
      const key = keyOf(layer, q);
      if (!shapes.has(key)) shapes.set(key, { extent, path: new Path2D() });
      const { path } = shapes.get(key);
      for (const r of rings) {
        path.moveTo(r[0], r[1]);
        for (let i = 2; i < r.length; i += 2) path.lineTo(r[i], r[i + 1]);
      }
      const name = key === 'contour.bold' ? String(q.h) : q.n || q.r;
      if (name && !/water|sea/.test(layer)) names.push({ kind: layer === 'contour' ? 'contour.h' : `${layer}.${q.k}`, name, rings, extent });
    }
  }
  return { shapes, names, points };
}

/** Grey shading (160 is flat ground) as see-through black and white. */
async function readShade(bytes) {
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }));
  const canvas = makeCanvas(256, 256);
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  const all = g.getImageData(0, 0, 256, 256);
  const a = all.data;
  for (let i = 0; i < a.length; i += 4) {
    const v = a[i] - 160;
    a[i] = a[i + 1] = a[i + 2] = v < 0 ? 0 : 255;
    a[i + 3] = Math.min(255, Math.abs(v) * (v < 0 ? 1.15 : 1.4));
  }
  g.putImageData(all, 0, 0);
  return canvas;
}

/** Zoomed in on another country, where only its coast is ours: not one corner of the picture is in the map's bounds. */
function outside([west, south, east, north], { origin: [left, top], w, tall, zoom }) {
  if (levelFor(zoom) <= 6) return false;
  const n = 256 * 2 ** zoom;
  const lng = (x) => (x / n) * 360 - 180;
  const lat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return lng(left) > east || lng(left + w) < west || lat(top) < south || lat(top + tall) > north;
}

const WORLD_UNITS = 2 ** 20; // a path in shares of the world would be rounded away
const KEEP_BUSH = 24;
export const SOFT = 40; // dots over which hills and lines fade out at the edge of a picture
/** Longitude and latitude as shares of the web map's square world, from its top left. */
const toWorld = ([lng, lat]) => [(lng + 180) / 360, (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2];

/**
 * @param {object} store  From openStore().
 * @param {() => void} onMore  Tiles that a picture had to go without have come.
 */
export function painter(store, onMore = () => {}) {
  const held = new Map(); // "m12/x_y" -> { ready, value }, the latest used last
  const latest = {}; // the newest job of each sort: an older one still waiting for tiles is dropped

  /** A tile ready to draw. value: undefined still coming, null not in our map. */
  function tile(kind, level, x, y) {
    const key = `${kind}${level}/${x}_${y}`;
    let t = held.get(key);
    held.delete(key);
    if (!t || t.failed) {
      t = { value: undefined };
      t.ready = store.slice(kind, level, ...sliceOf(level, x, y)).then(async (slice) => {
        const bytes = slice?.get(`${x}_${y}`);
        t.value = !bytes ? null : kind === 's' ? await readShade(bytes) : prepare(bytes);
      }).catch(() => { t.failed = true; }); // no signal: asked for again on the next move
    }
    held.set(key, t);
    if (held.size > KEEP) held.delete(held.keys().next().value);
    return t;
  }

  /** The far zooms, about 1 MB for the country, so a quick zoom out never waits for them. */
  let farOut = false;
  async function outward({ origin, w, tall, zoom }) {
    if (!farOut) {
      farOut = true;
      for (const level of [6, 4]) await store.slice('m', level, 0, 0).catch(() => { farOut = false; });
    }
    for (const level of [10, 8].filter((l) => l < levelFor(zoom))) { // around here only
      const s = 1024 * 2 ** (zoom - level);
      await store.slice('m', level, Math.floor((origin[0] + w / 2) / s), Math.floor((origin[1] + tall / 2) / s)).catch(() => {});
    }
  }
  const bush = new Map(); // address of a coarse habitat tile -> its shapes, the latest used last
  function bushTile(url, gz) {
    const t = bush.get(url) ?? fetchTile(url, gz).then((fc) => {
      const by = new Map(); // zone -> one path, in degrees across and Mercator up, both 0 to 1 for the world
      for (const { geometry, properties: { s, z } } of fc.features) {
        if (s || !geometry) continue;
        if (!by.has(z)) by.set(z, new Path2D());
        for (const poly of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
          for (const ring of poly) {
            ring.forEach((p, i) => by.get(z)[i ? 'lineTo' : 'moveTo'](...toWorld(p).map((v) => v * WORLD_UNITS)));
            by.get(z).closePath();
          }
        }
      }
      return by;
    });
    bush.delete(url);
    bush.set(url, t);
    t.catch(() => bush.delete(url)); // asked for again next time
    if (bush.size > KEEP_BUSH) bush.delete(bush.keys().next().value);
    return t;
  }
  /** The coarse habitat colours, kept inside the search ring like the real ones. Solid: the page makes them see-through. */
  async function habitat({ origin: [left, top], w, tall, zoom, habitat: { dir, tiles, level, gz, colours, ring } }) {
    const n = 256 * 2 ** zoom;
    let [x0, y0, x1, y1] = [left / n, top / n, (left + w) / n, (top + tall) / n];
    let circle = null;
    if (ring) {
      const [x, y] = toWorld([ring.lng, ring.lat]);
      const r = y - toWorld([ring.lng, ring.lat + (ring.km * 1000) / 111320])[1];
      circle = [x * n - left, y * n - top, r * n];
      [x0, y0, x1, y1] = [Math.max(x0, x - r), Math.max(y0, y - r), Math.min(x1, x + r), Math.min(y1, y + r)];
    }
    const across = 2 ** level;
    const wanted = tiles.filter((key) => { const [x, y] = key.split('_').map(Number); return (x + 1) / across > x0 && x / across < x1 && (y + 1) / across > y0 && y / across < y1; });
    if (!wanted.length || wanted.length > KEEP_BUSH) return null;
    const shapes = (await Promise.all(wanted.map((key) => bushTile(`${dir}/${key}.json`, gz).catch(() => null)))).filter(Boolean);
    const g = makeCanvas(Math.round(w), Math.round(tall)).getContext('2d');
    if (circle) { g.beginPath(); g.arc(...circle, 0, Math.PI * 2); g.clip(); }
    const k = n / WORLD_UNITS;
    g.setTransform(k, 0, 0, k, -left, -top);
    g.lineWidth = 0.8 / k; // closes the cuts between tiles
    for (const by of shapes) for (const [zone, path] of by) { g.fillStyle = g.strokeStyle = colours[zone]; g.fill(path, 'evenodd'); g.stroke(path); }
    return g;
  }
  /** Fetch what zooming in to the middle of the screen will need. */
  async function ahead({ origin, w, tall, zoom }) {
    const level = NEXT[levelFor(zoom)];
    if (!level || globalThis.navigator?.connection?.saveData) return;
    const s = 1024 * 2 ** (zoom - level); // a slice is four tiles across
    const [x, y] = [origin[0] + w / 2, origin[1] + tall / 2];
    for (let sx = Math.floor((x - w / 5) / s); sx <= Math.floor((x + w / 5) / s); sx++) {
      for (let sy = Math.floor((y - tall / 7) / s); sy <= Math.floor((y + tall / 7) / s); sy++) {
        await (level <= 6 ? store.slice('m', level, 0, 0) : store.slice('m', level, sx, sy)).catch(() => {});
      }
    }
  }

  /**
   * @param {object} job { sort: 'view', 'far', 'wide', 'near' or 'world', origin: [x, y] of its corner in map dots at `zoom`, w, tall, zoom,
   *   inks, on: from readLayers(), ratio: dots to a pixel for each picture asked for, pins: [[x0, y0, x1, y1]] to
   *   keep names clear of, patience: ms to wait before going without a tile, habitat: { dir, tiles, level, gz, colours,
   *   ring: { lat, lng, km } or null } for a picture of the habitat colours too }
   * @returns {Promise<object | null>} { pictures, level, gaps, parts, noHills }, or null when a newer job took over.
   */
  async function paint(job) {
    const { sort, origin: [left, top], w, tall, zoom, on, ratio, patience } = job;
    latest[sort] = job;
    const look = styleFor((name) => job.inks[name], on);
    const level = levelFor(zoom);
    const s = 256 * 2 ** (zoom - level);
    const at = [];
    for (let x = Math.floor(left / s); x <= Math.floor((left + w) / s); x++) for (let y = Math.max(0, Math.floor(top / s)); y <= Math.min(2 ** level - 1, Math.floor((top + tall) / s)); y++) at.push([x, y]);
    const round = 2 ** level; // the world starts again past 180 degrees
    const want = (kind, wanted) => (wanted ? at.map(([x, y]) => tile(kind, level, ((x % round) + round) % round, y)) : []);
    // Past the detailed map the far zooms carry on, enlarged: the coast of the whole world, in the same style.
    const beyond = at.map(([x, y]) => (store.bounds && level > 6 && !insideMap(store.bounds, level, x, y) ? [6, 4].map((l) => ({ level: l, t: tile('m', l, x >> (level - l), y >> (level - l)) })) : null));
    const [m, c, h] = [want('m', true), want('c', look.lines && level === 12), want('s', look.shade && level === 12)];
    const all = [...m, ...c, ...h, ...beyond.flatMap((b) => b?.map(({ t }) => t) ?? [])];
    const whole = Promise.all(all.map((t) => t.ready));
    if (all.some((t) => t.value === undefined)) await Promise.race([whole, new Promise((r) => { setTimeout(r, patience); })]);
    await new Promise((r) => { setTimeout(r); }); // lets a newer job in first: a dragged slider asks for dozens
    if (latest[sort] !== job) return null;
    const waiting = all.some((t) => t.value === undefined && !t.failed);
    whole.then(() => { if (latest[sort] !== job) return; if (waiting) onMore(sort); else if (sort === 'view') outward(job).then(() => ahead(job)); });

    const g = {};
    for (const [name, dots] of Object.entries(ratio)) {
      g[name] = makeCanvas(Math.round(w * dots), Math.round(tall * dots)).getContext('2d');
      g[name].scale(dots, dots);
    }
    const place = ([x, y]) => [x * s - left, y * s - top];
    const bushAt = job.habitat ? await habitat(job) : null;
    if (latest[sort] !== job) return null;

    /** Runs the style's rules over some tiles, each kept inside its own square. */
    function draw(ctx, tiles, rules, under = false) {
      const dpr = ctx.getTransform().a;
      for (const r of rules) {
        if (zoom < (r.min ?? 0) || zoom >= (r.max ?? 99)) continue;
        ctx.globalAlpha = r.alpha ?? 1;
        if (r.fill) ctx.fillStyle = r.fill;
        const wide = typeof r.w === 'function' ? r.w(zoom) : r.w;
        // Round corners don't show on a hairline, and a city has thousands of them.
        if (r.line) { ctx.strokeStyle = r.line; ctx.lineJoin = wide < 2 ? 'bevel' : 'round'; ctx.lineCap = r.dash || wide < 2 ? 'butt' : 'round'; }
        tiles.forEach((t, i) => {
          const shapes = r.keys.map((k) => t?.value?.shapes.get(k)).filter(Boolean);
          if (!shapes.length) return;
          let [ox, oy] = place(at[i]);
          ctx.save();
          ctx.beginPath();
          ctx.rect(ox, oy, s, s);
          ctx.clip();
          let side = s;
          if (under) { // a small corner of a far tile: the whole tile starts further up and left
            const up = level - t.level;
            side = s * 2 ** up;
            [ox, oy] = place([(at[i][0] >> up) << up, (at[i][1] >> up) << up]);
          }
          for (const { extent, path } of shapes) {
            const k = side / extent;
            ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * ox, dpr * oy);
            if (r.fill) ctx.fill(path);
            else {
              ctx.lineWidth = wide / k;
              ctx.setLineDash((r.dash || []).map((d) => d / k));
              ctx.stroke(path);
            }
          }
          ctx.restore();
        });
      }
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
    }

    g.ground.fillStyle = look.land;
    g.ground.fillRect(0, 0, w, tall);
    draw(g.ground, m, look.ground);
    const past = beyond.map((b, i) => { const f = !m[i].value && b?.find(({ t }) => t.value); return f ? { level: f.level, value: f.t.value } : null; });
    draw(g.ground, past, look.ground, true);
    // A hole where a tile has not come yet, for the rough picture underneath, and where there
    // is no map of ours at all, for the plain online map to show through.
    const overseas = store.bounds ? outside(store.bounds, job) : m.some((t) => t.value === null);
    m.forEach((t, i) => { if (t.value === undefined || (t.value === null && overseas)) { const [x, y] = place(at[i]); g.ground.clearRect(Math.floor(x), Math.floor(y), Math.ceil(s) + 1, Math.ceil(s) + 1); } });

    if (h.length && g.shade) {
      // Joined first, then enlarged once, so the edges of tiles never show.
      const [x0, y0] = at[0];
      const [x1, y1] = at.at(-1);
      const joined = makeCanvas((x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256);
      const j = joined.getContext('2d');
      h.forEach((t, i) => { if (t.value) j.drawImage(t.value, (at[i][0] - x0) * 256, (at[i][1] - y0) * 256); });
      g.shade.globalAlpha = look.shade(zoom);
      g.shade.imageSmoothingQuality = 'high';
      g.shade.drawImage(joined, ...place(at[0]), (joined.width * s) / 256, (joined.height * s) / 256);
    }
    if (bushAt) g.bush = bushAt;
    const lines = g.detail ?? g.ground; // the rough picture is all one
    if (look.lines) draw(lines, c, look.lines);
    draw(lines, m, look.detail);
    if (g.detail && (look.names || Object.values(look.points).some((p) => p.icon))) label(g.detail, look, zoom, [...m, ...c].map((t, i) => [t.value, place(at[i % at.length])]), s, w, tall, job.pins ?? []);
    for (const ctx of [g.shade, g.detail]) if (ctx) soften(ctx, w, tall);
    return {
      pictures: Object.fromEntries(Object.entries(g).map(([name, { canvas }]) => [name, canvas.transferToImageBitmap?.() ?? canvas])),
      level,
      gaps: overseas,
      parts: [c.some((t) => t.value) && 'lines', h.some((t) => t.value) && 'shade'].filter(Boolean).join(' '),
      noHills: [...c, ...h].some((t) => t.failed)
    };
  }
  return { paint };
}

/** Fades a picture out towards its edges, so if one is ever seen it is no hard line. */
function soften(ctx, w, tall) {
  ctx.globalCompositeOperation = 'destination-out';
  for (const [x0, y0, x1, y1] of [[0, 0, SOFT, 0], [w, 0, w - SOFT, 0], [0, 0, 0, SOFT], [0, tall, 0, tall - SOFT]]) {
    const fade = ctx.createLinearGradient(x0, y0, x1, y1);
    fade.addColorStop(0, '#000');
    fade.addColorStop(1, 'transparent');
    ctx.fillStyle = fade;
    ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), x0 === x1 ? w : SOFT, y0 === y1 ? tall : SOFT);
  }
  ctx.globalCompositeOperation = 'source-over';
}

/** Icons and names, the most useful first, never on top of each other. */
function label(ctx, look, zoom, tiles, s, w, tall, pins) {
  const taken = [];
  const over = (r) => (t) => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1];
  const hits = (r) => taken.some(over(r)) || pins.some(over(r));
  const room = look.room(zoom); // clear space kept around a place name
  const inView = (q) => q && zoom >= q.min && zoom < (q.max ?? 99);
  const write = (text, x, y) => { ctx.strokeText(text, x, y); ctx.fillText(text, x, y); };
  Object.assign(ctx, { textAlign: 'center', textBaseline: 'middle', lineJoin: 'round', strokeStyle: look.halo });

  const points = tiles.flatMap(([t, [ox, oy]]) => (t?.points || []).map((p) => ({ q: look.points[p.kind], name: p.name, x: ox + p.x * s, y: oy + p.y * s })))
    .filter((p) => inView(p.q) && p.x > -20 && p.y > -20 && p.x < w + 20 && p.y < tall + 20)
    .sort((a, b) => a.q.rank - b.q.rank);
  const seen = [];
  for (const { q, name, x, y } of points) {
    if (name && seen.some((a) => a.name === name && Math.hypot(a.x - x, a.y - y) < 260)) continue;
    const r = q.icon?.r ?? 0;
    const spot = [x - r, y - r, x + r, y + r];
    if (q.icon && hits(spot)) continue;
    let lines = [];
    let area = null;
    if (look.names && name && q.px && zoom >= (q.textMin ?? 0)) {
      ctx.font = q.font;
      for (const word of String(name).split(' ')) {
        const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
        if (lines.length && ctx.measureText(longer).width <= q.px * 8.5) lines[lines.length - 1] = longer; else lines.push(word);
      }
      const half = Math.max(...lines.map((t) => ctx.measureText(t).width)) / 2 + 3;
      const deep = lines.length * q.px * LINE_HEIGHT;
      const at = (top) => [x - half, top, x + half, top + deep];
      const middle = y - deep / 2;
      // A name under one of the numbered pins moves just above or below it.
      const tops = q.icon ? [y + r + 2] : pins.some(over(at(middle))) ? [middle, y - deep - 15, y + 15] : [middle];
      const top = tops.find((t) => !hits(at(t)) && (q.icon || !taken.some(over([x - half - room, t - room, x + half + room, t + deep + room]))));
      if (top === undefined) lines = []; else area = at(top);
    }
    if (!q.icon && !lines.length) continue;
    if (q.icon) { taken.push(spot); q.icon.draw(ctx, x, y); }
    if (lines.length) {
      taken.push(area);
      Object.assign(ctx, { font: q.font, strokeStyle: look.halo, lineWidth: 2.4, fillStyle: q.color });
      lines.forEach((t, i) => write(t, x, area[1] + (i + 0.5) * q.px * LINE_HEIGHT));
    }
    seen.push({ name, x, y });
  }
  if (!look.names) return;

  // Names along creeks, tracks and roads.
  const runs = tiles.flatMap(([t, corner]) => (t?.names || []).filter((n) => inView(look.along[n.kind])).flatMap((n) => n.rings.map((ring) => ({ q: look.along[n.kind], name: n.name, ring, k: s / n.extent, corner }))))
    .sort((a, b) => a.q.rank - b.q.rank || b.ring.length - a.ring.length);
  const placed = [];
  for (const { q, name, ring, k, corner: [ox, oy] } of runs) {
    ctx.font = q.font;
    const wide = ctx.measureText(name).width + 8;
    const path = [];
    const far = [0]; // distance along the line at each point
    for (let i = 0; i < ring.length; i += 2) {
      path.push([ox + ring[i] * k, oy + ring[i + 1] * k]);
      if (i) far.push(far.at(-1) + Math.hypot(path.at(-1)[0] - path.at(-2)[0], path.at(-1)[1] - path.at(-2)[1]));
    }
    const total = far.at(-1);
    if (total < wide) continue;
    const along = (d) => {
      let i = 1;
      while (i < far.length - 1 && far[i] < d) i++;
      const t = (d - far[i - 1]) / ((far[i] - far[i - 1]) || 1);
      return [path[i - 1][0] + (path[i][0] - path[i - 1][0]) * t, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * t];
    };
    // The middle first, then further out to each side in turn.
    for (let n = 0; n < 14; n++) {
      const from = (total - wide) / 2 + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * wide * 0.45;
      if (from < 0 || from + wide > total) continue;
      const mid = along(from + wide / 2);
      if (mid[0] < 0 || mid[1] < 0 || mid[0] > w || mid[1] > tall) continue;
      if (placed.some((a) => a.name === name && Math.hypot(a.mid[0] - mid[0], a.mid[1] - mid[1]) < (q.every ?? 300))) break;
      const [a, b] = [along(from), along(from + wide)];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < wide * 0.86) continue; // too bendy to read
      const boxes = [];
      for (let d = 0; d <= wide; d += 9) { const [x, y] = along(from + d); boxes.push([x - 6, y - 6, x + 6, y + 6]); }
      if (boxes.some(hits)) continue;
      const back = b[0] < a[0]; // never upside down
      let d = from + 4;
      const letters = [...name].map((ch) => {
        const cw = ctx.measureText(ch).width;
        const u = back ? 2 * from + wide - (d + cw / 2) : d + cw / 2;
        d += cw;
        const [e, f] = [along(Math.min(total, u + 4)), along(Math.max(0, u - 4))];
        return [ch, along(u), Math.atan2(e[1] - f[1], e[0] - f[0]) + (back ? Math.PI : 0)];
      });
      Object.assign(ctx, { fillStyle: q.color, strokeStyle: look.halo, lineWidth: 2.2 });
      for (const draw of ['strokeText', 'fillText']) {
        for (const [ch, [x, y], angle] of letters) {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(angle);
          ctx[draw](ch, 0, 0);
          ctx.restore();
        }
      }
      taken.push(...boxes);
      placed.push({ name, mid });
      break;
    }
  }
}
