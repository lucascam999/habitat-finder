// Pure helpers for the candidate finder (no network). Unit tested in
// tests/unit/candidates-finder.test.js.

const R = 6371;

/** Straight-line distance in km between two {lat, lng} points. */
export function km(a, b) {
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Grid cells (cellKm square, as lng/lat boxes) that touch the ring between innerKm and outerKm. */
export function ringCells(home, innerKm, outerKm, cellKm = 4) {
  const dLat = cellKm / 110.574;
  const dLng = cellKm / (111.32 * Math.cos((home.lat * Math.PI) / 180));
  const n = Math.ceil(outerKm / cellKm);
  const cells = [];
  for (let i = -n; i < n; i++) {
    for (let j = -n; j < n; j++) {
      const box = { west: home.lng + j * dLng, south: home.lat + i * dLat, east: home.lng + (j + 1) * dLng, north: home.lat + (i + 1) * dLat };
      const corners = [[box.south, box.west], [box.south, box.east], [box.north, box.west], [box.north, box.east]].map(([lat, lng]) => km(home, { lat, lng }));
      const near = km(home, { lat: Math.min(Math.max(home.lat, box.south), box.north), lng: Math.min(Math.max(home.lng, box.west), box.east) });
      if (near <= outerKm && Math.max(...corners) > innerKm) cells.push(box);
    }
  }
  return cells;
}

/** Length of a path of [lng, lat] points in metres. */
export function pathM(path) {
  let m = 0;
  for (let i = 1; i < path.length; i++) m += km({ lat: path[i - 1][1], lng: path[i - 1][0] }, { lat: path[i][1], lng: path[i][0] }) * 1000;
  return m;
}

/** Points every stepM metres along each path, as {lat, lng}. */
export function samplePaths(paths, stepM = 200) {
  const out = [];
  for (const p of paths) {
    let carry = 0;
    out.push({ lat: p[0][1], lng: p[0][0] });
    for (let i = 1; i < p.length; i++) {
      const a = { lat: p[i - 1][1], lng: p[i - 1][0] };
      const b = { lat: p[i][1], lng: p[i][0] };
      const seg = km(a, b) * 1000;
      let at = stepM - carry;
      while (at <= seg) {
        const f = at / seg;
        out.push({ lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f });
        at += stepM;
      }
      carry = (carry + seg) % stepM;
    }
  }
  return out;
}

/**
 * Group track segments into trails: same name and type, and chained within
 * joinKm of each other, so two trails that share a name far apart stay apart.
 * @param {{name: string, type: string, fh: number, paths: number[][][]}[]} segs
 */
export function groupTrails(segs, joinKm = 0.05) {
  const byName = new Map();
  for (const s of segs) {
    if (!s.name) continue;
    const key = `${s.name}|${s.type || ''}`;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(s);
  }
  const trails = [];
  for (const [key, list] of byName) {
    const paths = list.flatMap((s) => s.paths);
    const ends = paths.map((p) => [p[0], p[p.length - 1]].map(([lng, lat]) => ({ lat, lng })));
    const parent = paths.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let i = 0; i < paths.length; i++) {
      for (let j = i + 1; j < paths.length; j++) {
        if (ends[i].some((a) => ends[j].some((b) => km(a, b) <= joinKm))) parent[find(i)] = find(j);
      }
    }
    const groups = new Map();
    paths.forEach((p, i) => {
      const r = find(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(p);
    });
    const [name, type] = key.split('|');
    const fh = list[0].fh;
    for (const g of groups.values()) trails.push({ name, type, fh, paths: g, lengthM: Math.round(g.reduce((m, p) => m + pathM(p), 0)) });
  }
  return trails;
}

/** Ends of a trail that are not joined to another of its own paths (the trailheads to test). */
export function looseEnds(paths, joinKm = 0.03) {
  const ends = paths.flatMap((p) => [p[0], p[p.length - 1]]).map(([lng, lat]) => ({ lat, lng }));
  return ends.filter((e, i) => !ends.some((o, j) => j !== i && km(e, o) <= joinKm));
}

/** The sample nearest the middle of the samples' bounding box. */
export function middle(samples) {
  const lat = samples.reduce((s, p) => s + p.lat, 0) / samples.length;
  const lng = samples.reduce((s, p) => s + p.lng, 0) / samples.length;
  return samples.reduce((best, p) => (km(p, { lat, lng }) < km(best, { lat, lng }) ? p : best), samples[0]);
}

/** Point in polygon (GeoJSON rings of [lng, lat]), even-odd rule with holes. */
export function inPolygon(pt, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > pt.lat) !== (yj > pt.lat) && pt.lng < ((xj - xi) * (pt.lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export function inGeometry(pt, geom) {
  if (!geom) return false;
  if (geom.type === 'Polygon') return inPolygon(pt, geom.coordinates);
  if (geom.type === 'MultiPolygon') return geom.coordinates.some((rings) => inPolygon(pt, rings));
  return false;
}

/** Slippy-map tile at zoom z holding a point, as "x_y". */
export function tileOf(pt, z = 12) {
  const n = 2 ** z;
  const x = Math.floor(((pt.lng + 180) / 360) * n);
  const r = (pt.lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return `${x}_${y}`;
}

/** Habitat value of each zone for herps (judgement call, see README in scripts/candidates). */
export const ZONE_WEIGHT = { 'heath-rock': 1, 'wet-forest-gully': 1, 'wetland-creek': 0.9, 'woodland-ridge': 0.6, none: 0 };

/** Percent of samples in each zone. */
export function habitatMix(zones) {
  const mix = {};
  for (const z of zones) mix[z] = (mix[z] || 0) + 1;
  for (const z of Object.keys(mix)) mix[z] = Math.round((mix[z] / zones.length) * 100);
  return mix;
}

/**
 * Habitat-led score out of 10. Habitat is most of it (6), then records as
 * support (2 all time on a log scale, 1 recent), then a legal street trailhead (1).
 * Record density is observer bias, so it can never carry a poor-habitat track.
 */
export function score({ mix, allTime, last90Days, trailhead }) {
  const hab = Object.entries(mix).reduce((s, [z, pct]) => s + (ZONE_WEIGHT[z] ?? 0) * pct, 0) / 100;
  const rec = Math.min(1, Math.log10(1 + allTime) / 2);
  const recent = Math.min(1, last90Days / 3);
  const total = 6 * hab + 2 * rec * Math.max(hab, 0.25) + recent * Math.max(hab, 0.25) + (trailhead ? 1 : 0);
  return Math.round(total * 10) / 10;
}

export function slug(s) {
  return s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '');
}

export function titleCase(s) {
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Keep the best candidates that sit at least minKm from each other and from taken points. */
export function pickSpread(cands, taken, minKm = 1.2, max = 40) {
  const out = [];
  const used = [...taken];
  for (const c of [...cands].sort((a, b) => b.score - a.score)) {
    if (out.length >= max) break;
    if (used.some((t) => km(t, c.location) < minKm)) continue;
    out.push(c);
    used.push(c.location);
  }
  return out;
}

/**
 * Points beside a path: for each sample every stepM metres, one point offsetM
 * to the left and one to the right, square to the path. Used to ask whether a
 * road has good habitat on both sides.
 */
export function sideSamples(paths, stepM = 200, offsetM = 80) {
  const out = [];
  for (const p of paths) {
    const pts = samplePaths([p], stepM);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const kx = 111.32 * Math.cos((pts[i].lat * Math.PI) / 180);
      const dx = (b.lng - a.lng) * kx;
      const dy = (b.lat - a.lat) * 110.574;
      const len = Math.hypot(dx, dy);
      if (!len) continue;
      const nx = (-dy / len) * (offsetM / 1000);
      const ny = (dx / len) * (offsetM / 1000);
      out.push({
        centre: pts[i],
        left: { lat: pts[i].lat + ny / 110.574, lng: pts[i].lng + nx / kx },
        right: { lat: pts[i].lat - ny / 110.574, lng: pts[i].lng - nx / kx }
      });
    }
  }
  return out;
}

/**
 * Cruise road score out of 10 (judgement calls, written down in
 * scripts/candidates/README.md): bush on both sides is most of it (5), a long
 * unbroken bush stretch (1), creeks, gullies and soaks along it (1), then
 * records as support (up to 2, scaled by habitat) and a quiet road class (1).
 */
export function roadScore({ bothSidesPct, longestKm, wetPct, allTime, last90Days, quiet }) {
  const hab = bothSidesPct / 100;
  const run = Math.min(1, longestKm / 4);
  const wet = Math.min(1, wetPct / 20);
  const rec = Math.min(1, Math.log10(1 + allTime) / 2.5);
  const recent = Math.min(1, last90Days / 5);
  const total = 5 * hab + run + wet + (1.4 * rec + 0.6 * recent) * Math.max(hab, 0.25) + (quiet ? 1 : 0);
  return Math.round(Math.min(10, total) * 10) / 10;
}

/** Longest run of consecutive true values, in steps. */
export function longestRun(flags) {
  let best = 0;
  let cur = 0;
  for (const f of flags) {
    cur = f ? cur + 1 : 0;
    best = Math.max(best, cur);
  }
  return best;
}
