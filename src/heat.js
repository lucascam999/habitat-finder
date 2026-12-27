// The red heatmap shown when one species is the target (Lucas, 27 Dec 2026):
// where it is reported, from data/heat/<species>.json (scripts/heatmap.py).
// It informs only: nothing here ranks or scores a spot.

/**
 * Strong at every zoom that shows a gradient (Lucas, 27 Dec 2026: he could not
 * find the first, fainter one on his phone), then thin from street level in,
 * where one square fills the screen and tracks and habitat matter more.
 */
export function heatOpacity(zoom) {
  const at = zoom <= 12 ? 0.8 - 0.05 * Math.max(0, zoom - 8) : 0.6 - 0.175 * Math.min(2, zoom - 12);
  return Math.round(at * 100) / 100;
}

const mercator = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const latOf = (m) => (Math.atan(Math.exp(m)) * 360) / Math.PI - 90;

/** The corners of a grid: [[south, west], [north, east]]. */
export const heatBounds = (g) => [[g.south, g.west], [g.south + g.rows.length * g.cell, g.west + g.across * g.cell]];

/**
 * The grid as an image, north up, with rows spaced the way the web map is, so
 * stretching it over heatBounds puts every square where it belongs.
 * Colour runs low, mid, high ([r, g, b] each). Returns { width, height, data } (RGBA).
 */
export function heatPixels(g, low, mid, high) {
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
      const [a, b, t] = v < 0.5 ? [low, mid, v * 2] : [mid, high, v * 2 - 1];
      for (let k = 0; k < 3; k++) data[i + k] = a[k] + (b[k] - a[k]) * t;
      // Soft at the very edge, then never fainter than a third.
      data[i + 3] = 255 * Math.min(1, v / 0.1) * Math.min(1, 0.3 + v * 1.1);
    }
  }
  return { width, height, data };
}
