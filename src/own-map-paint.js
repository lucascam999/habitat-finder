// Paints our own background map: tiles in, pictures out. No page and no Leaflet
// here, because it runs in a worker (src/own-map-worker.js), so a big city never
// holds up a finger on the screen. Without workers src/own-map.js runs it itself.
import { detailTile } from './habitat-detail.js';
import { hillLevel, insideMap, levelFor, readTile, sliceOf } from './own-map-tile.js';
import { styleFor } from './own-map-style.js';

const KEEP = 320; // tiles held ready to draw: a screen, its surroundings and the zooms around it, with every switch on
const LINE_HEIGHT = 1.12;
const NEXT = { 4: 6, 6: 8, 8: 10, 10: 12 }; // the tiles wanted next when zooming in

// Squares are painted by the processor. Left to the browser, the graphics chip painted every creek and track, and
// the screen it also has to move waited: a pinch with every layer on took twice the work (Lucas, 29 Dec 2026).
const OFF_CHIP = { willReadFrequently: true };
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
  const g = canvas.getContext('2d', OFF_CHIP);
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

/** Zoomed in on another country, where only its coast is ours: not one corner of the view is in the map's bounds. */
export function outside([west, south, east, north], { left, top, w, tall, zoom }) {
  if (levelFor(zoom) <= 6) return false;
  const n = 256 * 2 ** zoom;
  const lng = (x) => (x / n) * 360 - 180;
  const lat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return lng(left) > east || lng(left + w) < west || lat(top) < south || lat(top + tall) > north;
}

const HABITAT_UNITS = 4096; // across a habitat tile: its shapes are kept in these, from its own corner
const KEEP_HABITAT = 60;
const ROUGH_MS = 1200; // wait for habitat shapes this long before drawing rougher ones in their place
/** Side of the squares the map is painted in, in dots at their own zoom. */
export const SQUARE = 512;
/** Longitude and latitude as shares of the web map's square world, from its top left. */
const toWorld = ([lng, lat]) => [(lng + 180) / 360, (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2];

/** @param {object} store  From openStore(). */
export function painter(store) {
  const held = new Map(); // "m12/x_y" -> { ready, value }, the latest used last
  const spare = new Map(); // canvases used again for every square, by size
  let names = null; // the newest picture of names asked for: an older one still waiting is dropped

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
      }).catch(() => { t.failed = true; }); // no signal: src/own-map.js asks again
    }
    held.set(key, t);
    if (held.size > KEEP) held.delete(held.keys().next().value);
    return t;
  }

  let habitat = null; // { dir, index, colours } from the page
  const shapes = new Map(); // "zones/x_y" -> its shapes by zone, the latest used last
  function habitatTile(kind, level, key) {
    const name = `${kind}/${key}`;
    const [a, b] = key.split('_').map(Number);
    const at = ([x, y]) => [x * 2 ** level - a, y * 2 ** level - b];
    const t = shapes.get(name) ?? detailTile(habitat.dir, kind, key, habitat.index).then((fc) => {
      const by = new Map(); // zone, 'swamp', 'private' or 'check' -> one path
      for (const { geometry, properties: { s, z, m } } of fc.features) {
        if (!geometry) continue;
        const what = kind === 'private' ? (m ? 'check' : 'private') : s ? 'swamp' : z;
        if (!by.has(what)) by.set(what, new Path2D());
        const path = by.get(what);
        for (const poly of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
          for (const ring of poly) {
            ring.forEach((p, i) => { const [x, y] = at(toWorld(p)); path[i ? 'lineTo' : 'moveTo'](x * HABITAT_UNITS, y * HABITAT_UNITS); });
            path.closePath();
          }
        }
      }
      return by;
    });
    shapes.delete(name);
    shapes.set(name, t);
    t.catch(() => { if (shapes.get(name) === t) shapes.delete(name); }); // asked for again next time
    if (shapes.size > KEEP_HABITAT) shapes.delete(shapes.keys().next().value);
    return t;
  }

  function blank(side) {
    let g = spare.get(side);
    if (!g) spare.set(side, g = makeCanvas(side, side).getContext('2d', OFF_CHIP));
    g.reset?.(); // its colours too: an iPhone that lost the canvas took the last one as still set, and water came out black
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.clearRect(0, 0, side, side);
    return g;
  }
  function take(g) {
    const picture = g.canvas.transferToImageBitmap?.();
    if (picture) return picture;
    spare.delete(g.canvas.width);
    if (g.canvas.transferToImageBitmap) throw new Error('no picture from the phone'); // an iPhone short of room: painted again later
    return g.canvas;
  }

  /** The tiles the habitat colours of a zoom come from: the same three sets as Leaflet's own shapes (src/map.js), each from a little sooner. */
  function habitatFrom(zoom) {
    const { index } = habitat;
    if (zoom >= 13) return [['zones', index.tileZoom ?? 12, index.tiles], ['private', index.tileZoom ?? 12, index.privateTiles]];
    return zoom >= 10 && index.overviewTiles ? [['overview', index.overviewZoom, index.overviewTiles]] : [['bushland', index.bushlandZoom, index.bushlandTiles]];
  }
  /** A tile that has not come, from the rougher shapes there are for the same ground: never a small picture stretched over the gap (Lucas, 28 Dec 2026). */
  async function rougher({ kind, level, a, b }) {
    const { index } = habitat;
    if (kind === 'private') return null; // a faint hatch: nothing stands in for it
    for (const [next, there, z] of [['overview', index.overviewTiles, index.overviewZoom], ['bushland', index.bushlandTiles, index.bushlandZoom]]) {
      if (!there || z >= level) continue;
      const at = { kind: next, level: z, a: a >> (level - z), b: b >> (level - z) };
      const key = `${at.a}_${at.b}`;
      if (!there.has(key)) continue;
      const by = await soonOr(habitatTile(next, z, key));
      if (by) return { ...at, by, only: { level, a, b } };
    }
    return undefined;
  }
  /** What a promise gives, or null when it fails or takes longer than a person should look at a gap. */
  const soonOr = (promise) => new Promise((resolve) => {
    const t = setTimeout(resolve, ROUGH_MS, null);
    promise.then(resolve, () => resolve(null)).finally(() => clearTimeout(t));
  });
  /** The habitat colours of one square. Solid: the page makes them see-through. No picture while part of it is missing. */
  async function habitatSquare({ zoom, x, y, ratio }) {
    if (!habitat) return { pictures: {} };
    const wide = SQUARE / (256 * 2 ** zoom); // of the world
    const wanted = habitatFrom(zoom).flatMap(([kind, level, there]) => {
      const s = 2 ** -level;
      const out = [];
      for (let a = Math.floor((x * wide) / s); a * s < (x + 1) * wide; a++) for (let b = Math.floor((y * wide) / s); b * s < (y + 1) * wide; b++) if (there?.has(`${a}_${b}`)) out.push({ kind, level, a, b, key: `${a}_${b}` });
      return out;
    });
    if (!wanted.length) return { pictures: {} };
    let late = false;
    const got = await Promise.all(wanted.map(async (at) => {
      const by = await soonOr(habitatTile(at.kind, at.level, at.key));
      if (by) return { ...at, by };
      late = true;
      return rougher(at);
    }));
    if (got.includes(undefined)) return { pictures: {}, late };
    const { colours } = habitat;
    const g = blank(Math.round(SQUARE * ratio));
    const each = (draw) => got.forEach((one) => {
      if (!one) return;
      const { level, a, b, by, only } = one;
      g.save();
      if (only) { // just the ground of the missing tile
        const wide = 256 * 2 ** (zoom - only.level);
        const [left, top, right, foot] = [only.a * wide - x * SQUARE, only.b * wide - y * SQUARE, (only.a + 1) * wide - x * SQUARE, (only.b + 1) * wide - y * SQUARE].map((v) => Math.round(v * ratio));
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.beginPath();
        g.rect(left, top, right - left, foot - top);
        g.clip();
      }
      const side = 256 * 2 ** (zoom - level);
      const k = (side / HABITAT_UNITS) * ratio;
      for (const [what, path] of by) {
        g.setTransform(k, 0, 0, k, (a * side - x * SQUARE) * ratio, (b * side - y * SQUARE) * ratio);
        draw(what, path, ratio / k);
      }
      g.restore();
    });
    each((what, path, dot) => {
      if (what === 'swamp') return;
      if (what === 'private' || what === 'check') { // a faint hatch or dots, the same size at every zoom
        g.save();
        g.clip(path, 'evenodd');
        g.setTransform(ratio, 0, 0, ratio, 0, 0);
        g.fillStyle = what === 'check' ? dots(colours.check) : hatch(colours.private);
        g.fillRect(0, 0, SQUARE, SQUARE);
        g.restore();
        return;
      }
      g.fillStyle = g.strokeStyle = colours[what];
      g.lineWidth = 0.8 * dot; // closes the cuts between tiles
      g.fill(path, 'evenodd');
      g.stroke(path);
    });
    each((what, path, dot) => {
      if (what !== 'swamp') return;
      g.strokeStyle = colours.swamp;
      g.lineWidth = 1.6 * dot;
      g.setLineDash([4 * dot, 3 * dot]);
      g.stroke(path);
      g.setLineDash([]);
    });
    return { pictures: { bush: take(g) }, late };
  }
  function dots(colour) {
    const c = makeCanvas(8, 8);
    const g = c.getContext('2d');
    g.fillStyle = colour;
    for (const [x, y] of [[2, 2], [6, 6]]) { g.beginPath(); g.arc(x, y, 1, 0, 7); g.fill(); }
    return g.createPattern(c, 'repeat');
  }
  function hatch(colour) {
    const c = makeCanvas(8, 8);
    const g = c.getContext('2d');
    g.strokeStyle = colour;
    g.lineWidth = 1.2;
    g.beginPath();
    for (const [x0, y0, x1, y1] of [[0, 8, 8, 0], [-2, 2, 2, -2], [6, 10, 10, 6]]) { g.moveTo(x0, y0); g.lineTo(x1, y1); }
    g.stroke();
    return g.createPattern(c, 'repeat');
  }

  /** The tiles under a piece of the map, `edge` dots past it too. */
  function under({ left, top, w, tall, zoom }, edge = 0, level = levelFor(zoom)) {
    const s = 256 * 2 ** (zoom - level);
    const past = (edge * s) / 256;
    const at = [];
    for (let x = Math.floor((left - past) / s); x < (left + w + past) / s; x++) for (let y = Math.max(0, Math.floor((top - past) / s)); y <= 2 ** level - 1 && y < (top + tall + past) / s; y++) at.push([x, y]);
    const round = 2 ** level; // the world starts again past 180 degrees
    return { level, s, at, want: (kind) => at.map(([x, y]) => tile(kind, level, ((x % round) + round) % round, y)) };
  }
  const inTime = (tiles, patience) => (tiles.some((t) => t.value === undefined && !t.failed)
    ? Promise.race([Promise.all(tiles.map((t) => t.ready)), new Promise((r) => { setTimeout(r, patience); })]) : null);

  /**
   * One square of the map: the ground, and what goes over the habitat colours.
   * @param {object} job { zoom, x, y: the square, at a whole zoom, inks, on: from readLayers(), ratio: { under, over } dots to a pixel, patience: ms }
   * @returns {Promise<object>} { pictures: { under, over } (none while the ground has not come, `over` only with something on it),
   *   late: something is still missing, parts, noHills }
   */
  async function square({ zoom, x, y, inks, on, ratio, patience }) {
    const look = styleFor((name) => inks[name], on);
    const [left, top] = [x * SQUARE, y * SQUARE];
    const area = { left, top, w: SQUARE, tall: SQUARE, zoom };
    const { level, s, at, want } = under(area);
    const hillsAt = store.far ? hillLevel(zoom) : level === 12 ? 12 : null;
    const hills = look.shade && hillsAt ? under(area, 2, hillsAt) : null; // the ones beside it too, or an edge would show where the shading is enlarged
    // Past the detailed map the far zooms carry on, enlarged: the coast of the whole world, in the same style.
    const beyond = at.map(([a, b]) => (store.bounds && level > 6 && !insideMap(store.bounds, level, a, b) ? [6, 4].map((l) => ({ level: l, t: tile('m', l, a >> (level - l), b >> (level - l)) })) : null));
    const [m, c, h, f] = [want('m'), look.lines && level === 12 ? want('c') : [], hills ? hills.want('s') : [], store.far && level === 10 && look.far.length ? want('t') : []];
    const ground = [...m, ...beyond.flatMap((b) => b?.map(({ t }) => t) ?? [])];
    await inTime([...ground, ...c, ...h, ...f], patience);
    const missing = (tiles) => tiles.some((t) => t.value === undefined);
    if (missing(ground)) return { pictures: {}, late: true };

    const paper = (dots) => { const g = blank(Math.round(SQUARE * dots)); g.scale(dots, dots); return g; };
    const place = ([a, b]) => [a * s - left, b * s - top];
    let marks = 0;
    /** Runs the style's rules over some tiles, each kept inside its own square. */
    function draw(ctx, dots, tiles, rules, far = false) {
      for (const r of rules) {
        if (zoom < (r.min ?? 0) || zoom >= (r.max ?? 99)) continue;
        ctx.globalAlpha = typeof r.alpha === 'function' ? r.alpha(zoom) : r.alpha ?? 1;
        if (r.fill) ctx.fillStyle = r.fill;
        const wide = typeof r.w === 'function' ? r.w(zoom) : r.w;
        // Round corners don't show on a hairline, and a city has thousands of them.
        if (r.line) { ctx.strokeStyle = r.line; ctx.lineJoin = wide < 2 ? 'bevel' : 'round'; ctx.lineCap = r.dash || wide < 2 ? 'butt' : 'round'; }
        tiles.forEach((t, i) => {
          const shapes = r.keys.map((k) => t?.value?.shapes.get(k)).filter(Boolean);
          if (!shapes.length) return;
          marks++;
          let [ox, oy] = place(at[i]);
          ctx.save();
          ctx.beginPath();
          ctx.rect(ox, oy, s, s);
          ctx.clip();
          let side = s;
          if (far) { // a small corner of a far tile: the whole tile starts further up and left
            const up = level - t.level;
            side = s * 2 ** up;
            [ox, oy] = place([(at[i][0] >> up) << up, (at[i][1] >> up) << up]);
          }
          for (const { extent, path } of shapes) {
            const k = side / extent;
            ctx.setTransform(dots * k, 0, 0, dots * k, dots * ox, dots * oy);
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

    const pictures = {};
    let g = paper(ratio.under);
    g.fillStyle = look.land;
    g.fillRect(0, 0, SQUARE, SQUARE);
    draw(g, ratio.under, m, look.ground);
    const past = beyond.map((b, i) => { const f = !m[i].value && b?.find(({ t }) => t.value); return f ? { level: f.level, value: f.t.value } : null; });
    draw(g, ratio.under, past, look.ground, true);
    pictures.under = take(g);

    marks = 0;
    g = paper(ratio.over);
    if (h.some((t) => t.value)) {
      // Joined first, then enlarged once, so the edges of tiles never show.
      const [x0, y0] = hills.at[0];
      const [x1, y1] = hills.at.at(-1);
      const joined = makeCanvas((x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256);
      const j = joined.getContext('2d', OFF_CHIP);
      h.forEach((t, i) => { if (t.value) j.drawImage(t.value, (hills.at[i][0] - x0) * 256, (hills.at[i][1] - y0) * 256); });
      g.globalAlpha = look.shade(zoom);
      g.imageSmoothingQuality = 'high';
      const [hx, hy] = hills.at[0];
      g.drawImage(joined, hx * hills.s - left, hy * hills.s - top, (joined.width * hills.s) / 256, (joined.height * hills.s) / 256);
      g.globalAlpha = 1;
      marks++;
    }
    if (look.lines) draw(g, ratio.over, c, look.lines);
    draw(g, ratio.over, f, look.far);
    draw(g, ratio.over, m, look.detail);
    if (look.roads.length) {
      // On a sheet of their own, so that built-up ground can fade all of them together: there they are only clutter.
      const over = g;
      const r = makeCanvas(over.canvas.width, over.canvas.height).getContext('2d', OFF_CHIP);
      r.scale(ratio.over, ratio.over);
      draw(r, ratio.over, m, look.roads);
      r.globalCompositeOperation = 'destination-out';
      draw(r, ratio.over, m, look.roadsFade);
      over.save();
      over.setTransform(1, 0, 0, 1, 0, 0);
      over.drawImage(r.canvas, 0, 0);
      over.restore();
    }
    draw(g, ratio.over, m, look.trails);
    if (marks) pictures.over = take(g);
    return {
      pictures,
      late: missing([...c, ...h, ...f]),
      parts: [c.some((t) => t.value) && 'lines', h.some((t) => t.value) && 'shade'].filter(Boolean),
      noHills: [...c, ...h].some((t) => t.failed)
    };
  }

  /**
   * Icons and names, over a whole view at once so none is cut or doubled. Each comes as a picture of its own, all on
   * one sheet: the page puts them on the map at their own size however far it is zoomed since (Lucas, 29 Dec 2026).
   * @param {object} job { left, top: its corner in map dots at `zoom`, w, tall, zoom, inks, on, ratio, patience, pins: [[x0, y0, x1, y1]] to keep names clear of }
   * @returns {Promise<object | null>} null when a newer one was asked for meanwhile. Else { pictures: { names: the sheet }, late, labels }, the most
   *   useful first: { x, y: the place it belongs to, from the view's corner, box: [x0, y0, x1, y1] round that place, sx, sy, sw, sh: where it is on the sheet }
   */
  async function lettering(job) {
    names = job;
    const { left, top, w, tall, zoom, inks, on, ratio, patience, pins } = job;
    const look = styleFor((name) => inks[name], on);
    const { level, s, at, want } = under(job);
    const all = [...want('m'), ...(look.lines && level === 12 ? want('c') : [])];
    await inTime(all, patience);
    if (names !== job) return null;
    const g = makeCanvas(1, 1).getContext('2d');
    const placed = label(g, look, zoom, all.map((t, i) => [t.value, [at[i % at.length][0] * s - left, at[i % at.length][1] * s - top]]), s, w, tall, pins);
    const { sheet, labels } = onSheet(placed, ratio);
    return { pictures: sheet ? { names: sheet } : {}, labels, late: all.some((t) => t.value === undefined) };
  }

  /** Fetch what zooming in to the middle of the screen will need. */
  async function ahead({ left, top, w, tall, zoom }) {
    const level = NEXT[levelFor(zoom)];
    if (!level || globalThis.navigator?.connection?.saveData) return null;
    const s = 1024 * 2 ** (zoom - level); // a slice is four tiles across
    const [x, y] = [left + w / 2, top + tall / 2];
    for (let sx = Math.floor((x - w / 5) / s); sx <= Math.floor((x + w / 5) / s); sx++) {
      for (let sy = Math.floor((y - tall / 7) / s); sy <= Math.floor((y + tall / 7) / s); sy++) {
        await (level <= 6 ? store.slice('m', level, 0, 0) : store.slice('m', level, sx, sy)).catch(() => {});
      }
    }
    return null;
  }

  const sorts = { square, bush: habitatSquare, names: lettering, ahead };
  /** @param {object} job { sort: 'square', 'bush' (the habitat colours), 'names' or 'ahead', and what that one takes } */
  return {
    paint: (job) => sorts[job.sort](job),
    /** @param {object | null} from { dir, index: data/habitat/index.json with its lists of tiles as Sets, colours by zone, 'swamp', 'private' and 'check' } */
    setHabitat(from) { if (from?.index.built !== habitat?.index.built || from?.dir !== habitat?.dir) shapes.clear(); habitat = from; }
  };
}

const SHEET = 1024; // how wide the sheet of names may be
/** Draws each name on one sheet, in rows. */
function onSheet(placed, ratio) {
  let [x, y, deep] = [0, 0, 0];
  const labels = placed.map(({ x: px, y: py, box }) => {
    const [sw, sh] = [Math.ceil((box[2] - box[0]) * ratio), Math.ceil((box[3] - box[1]) * ratio)];
    if (x + sw > SHEET && x) { x = 0; y += deep; deep = 0; }
    const at = { x: px, y: py, box: [box[0] - px, box[1] - py, box[2] - px, box[3] - py], sx: x, sy: y, sw, sh };
    x += sw + 1;
    deep = Math.max(deep, sh + 1);
    return at;
  });
  if (!labels.length) return { sheet: null, labels };
  const g = makeCanvas(Math.max(...labels.map((l) => l.sx + l.sw)), y + deep).getContext('2d', OFF_CHIP);
  Object.assign(g, { textAlign: 'center', textBaseline: 'middle', lineJoin: 'round' });
  placed.forEach(({ box, draw }, i) => {
    g.save();
    g.setTransform(ratio, 0, 0, ratio, labels[i].sx - box[0] * ratio, labels[i].sy - box[1] * ratio);
    draw(g);
    g.restore();
  });
  return { sheet: g.canvas.transferToImageBitmap?.() ?? g.canvas, labels };
}

/** Icons and names, the most useful first, never on top of each other: [{ x, y, box, draw(ctx) }]. `ctx` only measures. */
function label(ctx, look, zoom, tiles, s, w, tall, pins) {
  const out = [];
  const taken = [];
  const over = (r) => (t) => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1];
  const hits = (r) => taken.some(over(r)) || pins.some(over(r));
  const room = look.room(zoom); // clear space kept around a place name
  const inView = (q) => q && zoom >= q.min && zoom < (q.max ?? 99);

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
    if (q.icon) taken.push(spot);
    if (lines.length) taken.push(area);
    const both = [q.icon && spot, lines.length && area].filter(Boolean);
    out.push({ x, y, box: [0, 1, 2, 3].map((i) => (i < 2 ? Math.min(...both.map((b) => b[i])) - 2 : Math.max(...both.map((b) => b[i])) + 2)), draw(g) {
      q.icon?.draw(g, x, y);
      Object.assign(g, { font: q.font, strokeStyle: look.halo, lineWidth: 2.4, fillStyle: q.color });
      lines.forEach((t, i) => { const ty = area[1] + (i + 0.5) * q.px * LINE_HEIGHT; g.strokeText(t, x, ty); g.fillText(t, x, ty); });
    } });
    seen.push({ name, x, y });
  }
  if (!look.names) return out;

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
      const [xs, ys] = [0, 1].map((i) => letters.map(([, p]) => p[i]));
      const edge = q.px; // room for a letter at any slant
      out.push({ x: mid[0], y: mid[1], box: [Math.min(...xs) - edge, Math.min(...ys) - edge, Math.max(...xs) + edge, Math.max(...ys) + edge], draw(g) {
        Object.assign(g, { font: q.font, fillStyle: q.color, strokeStyle: look.halo, lineWidth: 2.2 });
        for (const draw of ['strokeText', 'fillText']) {
          for (const [ch, [x, y], angle] of letters) {
            g.save();
            g.translate(x, y);
            g.rotate(angle);
            g[draw](ch, 0, 0);
            g.restore();
          }
        }
      } });
      taken.push(...boxes);
      placed.push({ name, mid });
      break;
    }
  }
  return out;
}
