// Snap a rough hand-drawn line to the trails it follows (Lucas, 24 Dec 2026).
// Runs on the phone from map lines that ship with the app (data/trails/, made
// by scripts/routes/trail-lines.py), so a route is never sent anywhere.
//
// The line is walked in short steps. Each step can sit on any trail nearby or
// stay where it was drawn, and the cheapest whole sequence wins: close to the
// drawing, moving along joined-up trails about as far as the finger moved. That
// is what stops it hopping between parallel tracks. The distances and costs
// below are judgement calls, tried on made-up wobbly lines over real trails.
import { metresBetween } from './log-core.js';
import { pathMetres } from './walk-core.js';
import { tilesFor } from './tiles.js';

const STEP_M = 15;
const MAX_STEPS = 700;
/** Further than this from every trail, a stretch stays as drawn. A line drawn zoomed out can ask for more. */
export const REACH_M = 45;
const SPREAD = 0.4; // how far off a trail a finger usually is, as a share of the reach
const OFF = 2.2; // cost of a step off the trails
const SWITCH = 4; // cost of leaving or joining a trail
const DETOUR_M = 15; // metres of extra or missing distance worth one point
const CELL_M = 150;
const KM = 111195;

/** Tile rows to [{ kind: 0 path | 1 vehicle track | 2 street, path }]. */
export function readLines(rows) {
  return rows.map(([kind, lat, lng, ...steps]) => {
    const path = [[lat / 1e5, lng / 1e5]];
    for (let i = 0; i < steps.length; i += 2) {
      lat += steps[i];
      lng += steps[i + 1];
      path.push([lat / 1e5, lng / 1e5]);
    }
    return { kind, path };
  });
}

function resample(path, step) {
  const out = [path[0]];
  let left = step;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const len = metresBetween(a, b);
    let at = left;
    for (; at < len; at += step) out.push([a[0] + ((b[0] - a[0]) * at) / len, a[1] + ((b[1] - a[1]) * at) / len]);
    left = at - len;
  }
  out.push(path[path.length - 1]);
  return out;
}

/** The trails near the drawing, as joined-up points and the pieces between them. */
function network(steps, lines, mode, kx) {
  const cell = (lat, lng) => [Math.floor((lat * KM) / CELL_M), Math.floor((lng * kx) / CELL_M)];
  const near = new Set();
  for (const p of steps) {
    const [y, x] = cell(...p);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) near.add(`${y + i},${x + j}`);
  }
  const ids = new Map();
  const nodes = [];
  const joins = [];
  const node = (p) => {
    const k = `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)}`;
    if (!ids.has(k)) { ids.set(k, nodes.length); nodes.push(p); joins.push([]); }
    return ids.get(k);
  };
  const pieces = [];
  const cells = new Map();
  const seen = new Set();
  for (const { kind, path } of lines) {
    if (mode === 'drive' && kind === 0) continue;
    for (let i = 1; i < path.length; i++) {
      const [y1, x1] = cell(...path[i - 1]);
      const [y2, x2] = cell(...path[i]);
      const over = [];
      for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) over.push(`${y},${x}`);
      if (!over.some((k) => near.has(k))) continue;
      const [a, b] = [node(path[i - 1]), node(path[i])];
      const id = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (a === b || seen.has(id)) continue;
      seen.add(id);
      const m = metresBetween(path[i - 1], path[i]);
      const piece = { a, b, m, extra: mode === 'walk' ? (kind === 2 ? 0.5 : 0) : (kind === 1 ? 0.5 : 0) };
      pieces.push(piece);
      joins[a].push([b, m]);
      joins[b].push([a, m]);
      for (const k of over) { if (!cells.has(k)) cells.set(k, []); cells.get(k).push(piece); }
    }
  }
  return { nodes, joins, cells, cell };
}

/** Up to 8 places on nearby trails for one step of the drawing. */
function placesFor(p, net, kx, reachM) {
  const [y, x] = net.cell(...p);
  const pieces = new Set();
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const s of net.cells.get(`${y + i},${x + j}`) || []) pieces.add(s);
  const all = [];
  for (const s of pieces) {
    const [a, b] = [net.nodes[s.a], net.nodes[s.b]];
    const [ax, ay] = [(a[1] - p[1]) * kx, (a[0] - p[0]) * KM];
    const [dx, dy] = [(b[1] - a[1]) * kx, (b[0] - a[0]) * KM];
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d <= reachM) all.push({ s, t, d, at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], cost: (d / (reachM * SPREAD)) ** 2 / 2 + s.extra });
  }
  all.sort((m, n) => m.cost - n.cost);
  const out = [];
  for (const c of all) if (out.length < 8 && !out.some((o) => metresBetween(o.at, c.at) < 2)) out.push(c);
  return out;
}

/** Shortest way along the trails from one place to all within `limit` metres. */
function reach(from, net, limit) {
  const best = new Map();
  const queue = [[from.s.a, from.t * from.s.m, null], [from.s.b, (1 - from.t) * from.s.m, null]];
  while (queue.length) {
    let k = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i][1] < queue[k][1]) k = i;
    const [[n, m, prev]] = queue.splice(k, 1);
    if (m > limit || best.has(n)) continue;
    best.set(n, { m, prev });
    for (const [to, len] of net.joins[n]) if (!best.has(to)) queue.push([to, m + len, n]);
  }
  return best;
}
function along(from, to, best) {
  let pick = from.s === to.s ? { m: Math.abs(from.t - to.t) * from.s.m, via: null } : null;
  for (const [n, rest] of [[to.s.a, to.t * to.s.m], [to.s.b, (1 - to.t) * to.s.m]]) {
    const b = best.get(n);
    if (b && (!pick || b.m + rest < pick.m)) pick = { m: b.m + rest, via: n };
  }
  return pick;
}

/** Drop tiny there-and-back spikes left where the drawing wobbled at a corner. */
function tidy(path) {
  const out = [];
  for (let i = 0; i < path.length; i++) {
    const last = out[out.length - 1];
    if (last && metresBetween(last, path[i]) < 0.5) continue;
    if (out.length && i + 1 < path.length && metresBetween(last, path[i + 1]) < 2 && metresBetween(last, path[i]) < 12) { i += 1; continue; }
    out.push(path[i]);
  }
  return out;
}

/**
 * @param {[number, number][]} rough  The line as drawn.
 * @param {object[]} lines  readLines() result for the area.
 * @param {string} mode  'walk' or 'drive' (never on footpaths).
 * @param {number} reachM  How far a trail may be from the line, up to 90.
 * @returns {{ path: [number, number][], share: number }|null}  share of the
 *   line now on a trail, or null when there is no trail near any of it.
 */
export function snapPath(rough, lines, mode = 'walk', reachM = REACH_M) {
  if (rough.length < 2) return null;
  const step = Math.max(STEP_M, pathMetres(rough) / MAX_STEPS);
  const steps = resample(rough, step);
  const kx = KM * Math.cos((rough[0][0] * Math.PI) / 180);
  const net = network(steps, lines, mode, kx);
  const cols = steps.map((p) => [...placesFor(p, net, kx, reachM), { off: true, at: p, cost: OFF }]);
  for (const c of cols[0]) c.sum = c.cost;
  for (let i = 1; i < cols.length; i++) {
    const moved = metresBetween(steps[i - 1], steps[i]);
    for (const c of cols[i]) c.sum = Infinity;
    for (const from of cols[i - 1]) {
      const best = from.off ? null : reach(from, net, moved * 4 + 100);
      for (const to of cols[i]) {
        let cost = from.off && to.off ? 0 : SWITCH;
        let via = null;
        if (!from.off && !to.off) {
          const way = along(from, to, best);
          if (!way || way.m > moved * 4 + 100) continue;
          cost = Math.abs(way.m - moved) / DETOUR_M;
          if (way.via !== null) { via = []; for (let n = way.via; n !== null; n = best.get(n).prev) via.unshift(net.nodes[n]); }
        }
        const sum = from.sum + cost + to.cost;
        if (sum < to.sum) Object.assign(to, { sum, from, via });
      }
    }
  }
  const chain = [];
  for (let c = cols[cols.length - 1].reduce((a, b) => (b.sum < a.sum ? b : a)); c; c = c.from) chain.unshift(c);
  const on = chain.filter((c) => !c.off).length;
  if (!on) return null;
  const path = tidy(chain.flatMap((c) => [...(c.via || []), c.at])).map(([a, b]) => [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5]);
  return path.length > 1 ? { path, share: on / chain.length } : null;
}

/**
 * Loads the map lines around a path. Tiles are kept, and a failed one is
 * asked for again next time. Null when the app has no trail map there.
 */
export function createTrails(dir = 'data/trails') {
  const kept = new Map();
  const get = (name) => {
    if (!kept.has(name)) {
      kept.set(name, fetch(`${dir}/${name}.json`).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
        .then((x) => (Array.isArray(x) ? readLines(x) : x)).catch((err) => { kept.delete(name); throw err; }));
    }
    return kept.get(name);
  };
  return async function linesNear(path, pad = 0.002) {
    const [lats, lngs] = [path.map((p) => p[0]), path.map((p) => p[1])];
    const box = { west: Math.min(...lngs) - pad, east: Math.max(...lngs) + pad, south: Math.min(...lats) - pad, north: Math.max(...lats) + pad };
    const have = new Set((await get('index')).tiles);
    const want = tilesFor(box).filter((k) => have.has(k));
    if (!want.length) return null;
    const lines = (await Promise.all(want.map(get))).flat();
    return lines.filter((l) => l.path.some(([a, b]) => a > box.south && a < box.north && b > box.west && b < box.east));
  };
}
