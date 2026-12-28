// Draws our own background map on a Leaflet map, from the small tiles in
// src/own-map-tile.js. Three canvases, because the habitat colours would hide
// tracks and creeks: the ground goes under them, hill shape and detail over them.
import * as L from '../vendor/leaflet/leaflet.esm.js';
import { levelFor, readTile, sliceOf } from './own-map-tile.js';

// Name, height among the map's layers, and the sharpest it is ever drawn: only lines and names need every dot.
const PANES = [['ground', 210, 2], ['shade', 385, 1], ['detail', 390, 3]];
const PAD = 0.3; // drawn past each edge, as a share of the screen, so a small move shows no blank
const KEEP = 160; // tiles held ready to draw
const PATIENCE_MS = 350; // then what has arrived is drawn, and the rest when it comes
const LINE_HEIGHT = 1.12;

const keyOf = (layer, q) => {
  if (layer === 'road') return `road.${q.k}${q.a && (q.k === 'track' || q.k === 'path') ? '.private' : ''}`;
  if (layer === 'stream') return `stream.${q.k}${q.i ? '.dry' : ''}`;
  if (layer === 'contour') return q.h % 100 ? 'contour' : 'contour.bold';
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
      if (name && layer !== 'water') names.push({ kind: layer === 'contour' ? 'contour.h' : `${layer}.${q.k}`, name, rings, extent });
    }
  }
  return { shapes, names, points };
}

/** Grey shading (160 is flat ground) as see-through black and white. */
async function readShade(bytes) {
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }));
  const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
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

/**
 * @param {L.Map} map
 * @param {object} o { store: from openStore(), style: () => styleFor(...), onGaps(there): called when the view
 *   starts or stops reaching past the country our map covers, onNoHills(): hill shape or height lines
 *   are wanted but could not be fetched }
 */
export function ownMap(map, { store, style, onGaps = () => {}, onNoHills = () => {} }) {
  const canvas = {};
  for (const [name, z] of PANES) {
    const pane = map.getPane(`own-${name}`) || map.createPane(`own-${name}`);
    pane.style.zIndex = z;
    pane.style.pointerEvents = 'none';
    canvas[name] = L.DomUtil.create('canvas', 'leaflet-zoom-animated own-map', pane);
  }
  const box = map.getContainer();
  const held = new Map(); // "m12/x_y" -> { ready, value }, the latest used last
  let drawn = null; // { origin, zoom } of what is on the canvases
  let turn = 0;
  let gone = false;

  /** A tile ready to draw. value: undefined still coming, null not in our map. */
  function tile(kind, level, x, y) {
    const key = `${kind}${level}/${x}_${y}`;
    let t = held.get(key);
    held.delete(key);
    if (!t) {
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

  let asked = null;
  const redraw = () => { cancelAnimationFrame(asked); asked = requestAnimationFrame(() => { for (const [key, t] of held) if (t.failed) held.delete(key); draw(); }); };

  async function draw() {
    if (gone || !map._loaded) return;
    const mine = ++turn;
    const zoom = map.getZoom();
    const level = levelFor(zoom);
    const s = 256 * 2 ** (zoom - level);
    const size = map.getSize();
    const pad = size.multiplyBy(PAD).round();
    const spread = () => { const b = map.getPixelBounds(); return [b.min.subtract(pad), b.max.add(pad)]; };
    const look = style();
    const [min, max] = spread();
    const at = [];
    for (let x = Math.floor(min.x / s); x <= Math.floor(max.x / s); x++) for (let y = Math.max(0, Math.floor(min.y / s)); y <= Math.min(2 ** level - 1, Math.floor(max.y / s)); y++) at.push([x, y]);
    const want = (kind, on) => (on ? at.map(([x, y]) => tile(kind, level, x, y)) : []);
    const [m, c, h] = [want('m', true), want('c', look.lines && level === 12), want('s', look.shade && level === 12)];
    const all = [...m, ...c, ...h];
    const whole = Promise.all(all.map((t) => t.ready));
    if (all.some((t) => t.value === undefined)) await Promise.race([whole, new Promise((r) => { setTimeout(r, PATIENCE_MS); })]);
    if (gone || mine !== turn || map.getZoom() !== zoom) return;
    if (all.some((t) => t.value === undefined && !t.failed)) whole.then(() => { if (mine === turn) draw(); });

    if ([...c, ...h].some((t) => t.failed)) onNoHills();
    const origin = spread()[0]; // the map may have moved while tiles came
    drawn = { origin, zoom };
    const [w, tall] = [size.x + pad.x * 2, size.y + pad.y * 2];
    const g = {};
    for (const [name, , sharpest] of PANES) {
      const el = canvas[name];
      const dpr = Math.min(sharpest, window.devicePixelRatio || 1);
      Object.assign(el, { width: Math.round(w * dpr), height: Math.round(tall * dpr) });
      Object.assign(el.style, { width: `${w}px`, height: `${tall}px` });
      L.DomUtil.setPosition(el, map.containerPointToLayerPoint([-pad.x, -pad.y]));
      g[name] = el.getContext('2d');
      g[name].scale(dpr, dpr);
    }
    const place = ([x, y]) => [x * s - origin.x, y * s - origin.y];

    /** Runs the style's rules over some tiles, each kept inside its own square. */
    function paint(ctx, tiles, rules) {
      const dpr = ctx.getTransform().a;
      for (const r of rules) {
        if (zoom < (r.min ?? 0) || zoom >= (r.max ?? 99)) continue;
        ctx.globalAlpha = r.alpha ?? 1;
        if (r.fill) ctx.fillStyle = r.fill;
        const wide = typeof r.w === 'function' ? r.w(zoom) : r.w;
        // Round corners don't show on a hairline, and a city has thousands of them.
        if (r.line) { ctx.strokeStyle = r.line; ctx.lineJoin = wide < 2 ? 'bevel' : 'round'; ctx.lineCap = r.dash || wide < 2 ? 'butt' : 'round'; }
        tiles.forEach((t, i) => {
          const shapes = r.keys.map((k) => t.value?.shapes.get(k)).filter(Boolean);
          if (!shapes.length) return;
          const [ox, oy] = place(at[i]);
          ctx.save();
          ctx.beginPath();
          ctx.rect(ox, oy, s, s);
          ctx.clip();
          for (const { extent, path } of shapes) {
            const k = s / extent;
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
    // Past the country our map covers: a hole, for the plain online map to show through.
    const holes = m.map((t, i) => (t.value === null ? place(at[i]) : null)).filter(Boolean);
    for (const [x, y] of holes) g.ground.clearRect(Math.floor(x), Math.floor(y), Math.ceil(s) + 1, Math.ceil(s) + 1);
    onGaps(holes.length > 0);
    paint(g.ground, m, look.ground);

    if (h.length) {
      // Joined first, then enlarged once, so the edges of tiles never show.
      const [x0, y0] = at[0];
      const [x1, y1] = at.at(-1);
      const joined = Object.assign(document.createElement('canvas'), { width: (x1 - x0 + 1) * 256, height: (y1 - y0 + 1) * 256 });
      const j = joined.getContext('2d');
      h.forEach((t, i) => { if (t.value) j.drawImage(t.value, (at[i][0] - x0) * 256, (at[i][1] - y0) * 256); });
      g.shade.globalAlpha = look.shade(zoom);
      g.shade.imageSmoothingQuality = 'high';
      g.shade.drawImage(joined, ...place(at[0]), (joined.width * s) / 256, (joined.height * s) / 256);
    }
    if (look.lines) paint(g.detail, c, look.lines);
    paint(g.detail, m, look.detail);
    if (look.names || Object.values(look.points).some((p) => p.icon)) label(g.detail, look, zoom, [...m, ...c].map((t, i) => [t.value, place(at[i % at.length])]), s, w, tall);
    box.dataset.ownMap = `${level}`;
    box.dataset.ownMapParts = [c.some((t) => t.value) && 'lines', h.some((t) => t.value) && 'shade'].filter(Boolean).join(' ');
  }

  function animate(e) {
    if (!drawn) return;
    const scale = map.getZoomScale(e.zoom, drawn.zoom);
    const to = map._latLngToNewLayerPoint(map.unproject(drawn.origin, drawn.zoom), e.zoom, e.center);
    for (const [name] of PANES) L.DomUtil.setTransform(canvas[name], to, scale);
  }
  map.on('zoomanim', animate);
  map.on('moveend zoomend viewreset resize', redraw);
  window.addEventListener('online', redraw);
  document.fonts?.ready.then(redraw);
  redraw();
  return {
    redraw,
    remove() {
      gone = true;
      cancelAnimationFrame(asked);
      map.off('zoomanim', animate);
      map.off('moveend zoomend viewreset resize', redraw);
      window.removeEventListener('online', redraw);
      for (const [name] of PANES) canvas[name].remove();
      delete box.dataset.ownMap;
      delete box.dataset.ownMapParts;
    }
  };
}

/** Icons and names, the most useful first, never on top of each other. */
function label(ctx, look, zoom, tiles, s, w, tall) {
  const taken = [];
  const hits = (r) => taken.some((t) => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1]);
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
      const top = q.icon ? y + r + 2 : y - deep / 2;
      area = [x - half, top, x + half, top + deep];
      if (hits(area)) lines = [];
    }
    if (!q.icon && !lines.length) continue;
    if (q.icon) { taken.push(spot); q.icon.draw(ctx, x, y); }
    if (lines.length) {
      taken.push(area);
      Object.assign(ctx, { font: q.font, strokeStyle: look.halo, lineWidth: 3.2, fillStyle: q.color });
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
      Object.assign(ctx, { fillStyle: q.color, strokeStyle: look.halo, lineWidth: 3 });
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
