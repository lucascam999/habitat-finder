// Lie of the land at a point, read from NSW height contours (Elevation and
// Depth Theme). Pure, no DOM. Everything is measured, not modelled, but it is
// only as good as the position: see heightText().
const KY = 111195;
const CELL = 100; // metres, for looking up nearby contour points
const WALL_RISE = 12; // same rule as the route stops: 12 m of height within 25 m
const WALL_REACH = 25;
const AROUND = 250; // how far to look for the ridge and the gully floor

const SIDES = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/**
 * @param {{elevation: number, line: number[][]}[]} contours  lines of [lat, lng]
 * @returns {{ at(p: number[]): object|null, wallM(p: number[]): number|null, height(p: number[]): number|null }}
 */
export function terrain(contours) {
  const first = contours[0]?.line[0];
  if (!first) return { at: () => null, wallM: () => null, height: () => null };
  const kx = KY * Math.cos((first[0] * Math.PI) / 180);
  const xy = (p) => [p[1] * kx - first[1] * kx, p[0] * KY - first[0] * KY];
  const cells = new Map();
  const add = (x, y, z) => { const k = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`; if (!cells.has(k)) cells.set(k, []); cells.get(k).push([x, y, z]); };
  for (const { elevation, line } of contours) {
    const pts = line.map(xy);
    pts.forEach(([x, y], i) => {
      add(x, y, elevation);
      const next = pts[i + 1];
      if (!next) return;
      const n = Math.floor(Math.hypot(next[0] - x, next[1] - y) / 8); // a point every 8 m along straight parts
      for (let k = 1; k <= n; k++) add(x + ((next[0] - x) * k) / (n + 1), y + ((next[1] - y) * k) / (n + 1), elevation);
    });
  }
  const levels = [...new Set(contours.map((c) => c.elevation))].sort((a, b) => a - b);
  const step = Math.min(...levels.slice(1).map((z, i) => z - levels[i]), 10);

  function near(x, y, r) {
    const out = [];
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
      for (let j = Math.floor((y - r) / CELL); j <= Math.floor((y + r) / CELL); j++) {
        for (const q of cells.get(`${i},${j}`) || []) { const d = Math.hypot(q[0] - x, q[1] - y); if (d <= r) out.push([q[0] - x, q[1] - y, q[2], d]); }
      }
    }
    return out;
  }
  // Between the two nearest contour levels, by distance.
  function heightOf(pts) {
    const best = new Map();
    for (const p of pts) if (!(best.get(p[2]) <= p[3])) best.set(p[2], p[3]);
    const [a, b] = [...best].sort((p, q) => p[1] - q[1]);
    if (!a) return null;
    if (!b || Math.abs(a[0] - b[0]) > step * 1.5) return a[0];
    return a[1] + b[1] === 0 ? a[0] : (a[0] * b[1] + b[0] * a[1]) / (a[1] + b[1]);
  }
  // Best-fitting tilted plane through the contour points around here.
  function tilt(x, y) {
    for (const r of [30, 60, 100]) {
      const pts = near(x, y, r);
      if (pts.length < 6 || new Set(pts.map((p) => p[2])).size < 2) continue;
      const n = pts.length;
      const [mx, my, mz] = [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / n);
      let xx = 0, yy = 0, zz = 0, xz = 0, yz = 0;
      for (const [px, py, pz] of pts) { const [a, b, c] = [px - mx, py - my, pz - mz]; xx += a * a; yy += b * b; zz += a * b; xz += a * c; yz += b * c; }
      const det = xx * yy - zz * zz;
      if (det < 1e-3 * xx * yy) continue; // all in a line: no direction to read
      const gx = (xz * yy - yz * zz) / det;
      const gy = (yz * xx - xz * zz) / det;
      return { rise: Math.hypot(gx, gy), down: (Math.atan2(-gx, -gy) * 180) / Math.PI };
    }
    return null;
  }
  const isWall = (x, y) => { const z = near(x, y, WALL_REACH).map((p) => p[2]); return z.length > 0 && Math.max(...z) - Math.min(...z) >= WALL_RISE; };

  const height = (p) => heightOf(near(...xy(p), 150));
  return {
    height,
    /** { elevM, slope (degrees), faces, spot, position (0 low to 1 high), relief } */
    at(p) {
      const [x, y] = xy(p);
      const wide = near(x, y, AROUND);
      const z = heightOf(wide.filter((q) => q[3] <= 150));
      if (z === null) return null;
      const t = tilt(x, y);
      const slope = t ? Math.round((Math.atan(t.rise) * 180) / Math.PI) : 0;
      const low = wide.reduce((m, q) => Math.min(m, q[2]), z);
      const relief = wide.reduce((m, q) => Math.max(m, q[2]), z) - low;
      const position = relief ? (z - low) / relief : 0.5;
      return {
        elevM: Math.round(z), slope,
        faces: slope >= 4 ? SIDES[Math.round((((t.down % 360) + 360) % 360) / 45) % 8] : null,
        land: relief < 10 ? 'flat' : position < 0.15 ? 'gully' : position < 0.4 ? 'lower' : position < 0.65 ? 'mid' : position < 0.88 ? 'upper' : 'ridge',
        position: Math.round(position * 100) / 100, relief: Math.round(relief)
      };
    },
    /** Metres to the nearest cliff line or ledge: 0 beside one, null when none within 100 m or the contours are too coarse. */
    wallM(p) {
      if (step > 2) return null;
      const [x, y] = xy(p);
      for (const r of [0, 25, 50, 75, 100]) {
        const n = r ? 12 : 1;
        for (let k = 0; k < n; k++) { const a = (k / n) * 2 * Math.PI; if (isWall(x + r * Math.cos(a), y + r * Math.sin(a))) return r; }
      }
      return null;
    }
  };
}

export const LAND = { flat: 'Flat ground', gully: 'Gully floor', lower: 'Lower slope', mid: 'Mid slope', upper: 'Upper slope', ridge: 'Ridge top' };
/** How far a pin can be out: a guess at typical phone GPS under trees, and at a finger on a map. */
export const pinError = (via) => (via === 'gps' ? 15 : 40);
/** "about 84 m, give or take 5": a steep slope turns a small map error into height. */
export function heightText(t, via) {
  const off = Math.max(2, Math.ceil(Math.tan((t.slope * Math.PI) / 180) * pinError(via)));
  return `about ${t.elevM} m, give or take ${off}`;
}
