// The red heatmap shown when one species is the target (Lucas, 27 Dec 2026):
// where it is reported, from data/heat/<species>.json (scripts/heatmap.py).
// It informs only: nothing here ranks or scores a spot.

/** Red fades as you zoom in, so streets, tracks and habitat stay readable. */
export function heatOpacity(zoom) {
  const t = Math.min(1, Math.max(0, (zoom - 8) / 5));
  return Math.round((0.8 - 0.6 * t) * 100) / 100;
}

const mercator = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const latOf = (m) => (Math.atan(Math.exp(m)) * 360) / Math.PI - 90;

/** The corners of a grid: [[south, west], [north, east]]. */
export const heatBounds = (g) => [[g.south, g.west], [g.south + g.rows.length * g.cell, g.west + g.across * g.cell]];

/**
 * The grid as an image, north up, with rows spaced the way the web map is, so
 * stretching it over heatBounds puts every square where it belongs.
 * low and high are [r, g, b]. Returns { width, height, data } (RGBA).
 */
export function heatPixels(g, low, high) {
  const { rows } = g;
  const width = g.across;
  const height = rows.length;
  const data = new Uint8ClampedArray(width * height * 4);
  const top = mercator(g.south + height * g.cell);
  const bottom = mercator(g.south);
  const at = (y, x) => { const c = rows[Math.min(height - 1, Math.max(0, y))][x]; return c ? parseInt(c, 36) / 35 : 0; };
  for (let y = 0; y < height; y++) {
    const from = (latOf(top + ((bottom - top) * (y + 0.5)) / height) - g.south) / g.cell - 0.5;
    const lo = Math.floor(from);
    for (let x = 0; x < width; x++) {
      const v = at(lo, x) * (1 - from + lo) + at(lo + 1, x) * (from - lo);
      const i = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = low[k] + (high[k] - low[k]) * v;
      data[i + 3] = 255 * Math.min(1, v * 1.25);
    }
  }
  return { width, height, data };
}
