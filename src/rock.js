// Rock type under a point or along a route, from data/geology/rock.json
// (NSW Seamless Geology sorted into 6 rock types by scripts/geology/build.py).
// No Leaflet here, so unit tests and the spot view can use it too.

export const ROCK_COLOURS = {
  sandstone: '#c9a24f',
  narrabeen: '#b0674a',
  shale: '#5f7da0',
  volcanic: '#a2508a',
  alluvium: '#d9cf9c',
  sand: '#efe6c8'
};

// Point in a GeoJSON Polygon or MultiPolygon (even-odd rule, holes included).
export function containsPoint(geom, x, y) {
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  return polys.some((rings) => {
    let inside = false;
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
    return inside;
  });
}

let cache = null;
/** Load the rock layer once. Resolves to a FeatureCollection, or null if it fails. */
export function loadRock(url = 'data/geology/rock.json') {
  if (!cache) {
    cache = fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  }
  return cache;
}

/** Rock type id (e.g. 'sandstone') under one point, or null. */
export function rockAt(fc, lng, lat) {
  const f = fc?.features?.find((ft) => containsPoint(ft.geometry, lng, lat));
  return f ? f.properties.rock : null;
}

/**
 * Share of each rock type along a list of [lat, lng] points (a route path), or
 * at one point. Returns [{ rock, share }] largest first, shares 0 to 1.
 */
export function rockMix(fc, points, maxSamples = 60) {
  if (!fc || !points?.length) return [];
  const step = Math.max(1, Math.floor(points.length / maxSamples));
  const counts = {};
  let n = 0;
  for (let i = 0; i < points.length; i += step) {
    const [lat, lng] = points[i];
    const rock = rockAt(fc, lng, lat);
    n++;
    if (rock) counts[rock] = (counts[rock] || 0) + 1;
  }
  return Object.entries(counts).map(([rock, c]) => ({ rock, share: c / n })).sort((a, b) => b.share - a.share);
}
