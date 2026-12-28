// Our own background map: how its files are laid out, and reading them. No
// Leaflet and no page here, so Node tests and scripts/own-map/bundle.mjs use it too.
//
// The map is cut into the usual web map tiles, at these zooms only. Closer in, zoom 12 is
// enlarged: it is accurate to about 2 m. Tiles travel in slices of up to 16 beside
// each other, and slices in parts of up to 16, so a phone asks for few files.
// data/map/index.json names every part and where each slice is inside it:
//   { format, built, bounds: [west, south, east, north], parts: [[kind + zoom, X, Y, hash, size, start, [n, length, ...]]] }
// X, Y is the part's square; n (0 to 15) is the slice's place in it, row by row.
export const FORMAT = 1;
export const LEVELS = [4, 6, 8, 10, 12];
/**
 * What each kind holds: m the map, s hill shading (every zoom from 8 to 12), c height lines (12 only),
 * t the tracks and creeks that m has from 12, for further out (10 only).
 */
export const KINDS = ['m', 's', 'c', 't'];
/** The zoom of the hill shading drawn at a zoom of the map, or null too far out for any. */
export const hillLevel = (zoom) => (zoom < 8 ? null : Math.min(12, Math.floor(zoom)));

/** The tile zoom drawn at a map zoom. */
export const levelFor = (zoom) => (zoom >= 11.75 ? 12 : zoom >= 9.75 ? 10 : zoom >= 7.75 ? 8 : zoom >= 5.75 ? 6 : 4);
/** How many zooms up from a tile its slice is: the whole country is one slice at the far zooms. */
export const sliceUp = (level) => (level <= 6 ? level : 2);
const partUp = (level) => (level <= 6 ? 0 : 2);
export const sliceOf = (level, x, y) => [x >> sliceUp(level), y >> sliceUp(level)];
/** The part a slice is in, and its place there. */
export const partOf = (level, sx, sy) => { const u = partUp(level); return [sx >> u, sy >> u, u ? (sy & 3) * 4 + (sx & 3) : 0]; };
/** A slice's name inside a downloaded state (scripts/packs/). */
export const slicePath = (kind, level, sx, sy) => `map/${kind}${level}/${sx}_${sy}`;

/** Whether a tile is wholly inside some bounds. */
export function insideMap([west, south, east, north], level, x, y) {
  const n = 2 ** level;
  const lat = (row) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return (x / n) * 360 - 180 >= west && ((x + 1) / n) * 360 - 180 <= east && lat(y + 1) >= south && lat(y) <= north;
}

/** The list as a lookup: get(kind, level, sx, sy) gives { hash, size, start, length } or null. */
export function readIndex(list) {
  const slices = new Map();
  if (list?.format === FORMAT) {
    for (const [name, X, Y, hash, size, from, places] of list.parts) {
      const u = partUp(Number(name.slice(1)));
      let start = from;
      for (let i = 0; i < places.length; i += 2) {
        const [n, length] = [places[i], places[i + 1]];
        slices.set(`${name}/${(X << u) + (n & 3)}_${(Y << u) + (n >> 2)}`, { hash, size, start, length });
        start += length;
      }
    }
  }
  return { empty: !slices.size, bounds: list?.bounds ?? null, get: (kind, level, sx, sy) => slices.get(`${kind}${level}/${sx}_${sy}`) ?? null };
}

/** The tiles in a slice, unzipped: "x_y" -> bytes. */
export function readSlice(bytes) {
  const size = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
  const out = new Map();
  let at = 4 + size;
  for (const [x, y, length] of JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + size)))) {
    out.set(`${x}_${y}`, bytes.subarray(at, at + length));
    at += length;
  }
  return out;
}

/** The other way round. */
export function writeSlice(tiles) {
  const head = new TextEncoder().encode(JSON.stringify(tiles.map(([x, y, b]) => [x, y, b.length])));
  const out = new Uint8Array(4 + head.length + tiles.reduce((n, t) => n + t[2].length, 0));
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  let at = 4 + head.length;
  for (const [, , b] of tiles) { out.set(b, at); at += b.length; }
  return out;
}

/**
 * A Mapbox vector tile (https://github.com/mapbox/vector-tile-spec) as
 * { layer: { extent, features: [{ type, props, rings: [[x, y, x, y, ...]] }] } }.
 * type is 1 points, 2 lines, 3 areas.
 */
export function readTile(b) {
  const text = new TextDecoder();
  const view = new DataView(b.buffer, b.byteOffset, b.length);
  let p = 0;
  const whole = () => { let n = 0; let unit = 1; for (;;) { const c = b[p++]; n += (c & 127) * unit; if (c < 128) return n; unit *= 128; } };
  const words = () => { const n = whole(); p += n; return text.decode(b.subarray(p - n, p)); };
  const step = () => { const n = whole(); return n % 2 ? -(n + 1) / 2 : n / 2; };
  const skip = (wire) => { if (wire === 0) whole(); else if (wire === 2) { const n = whole(); p += n; } else p += wire === 1 ? 8 : 4; };
  /** Runs `each(tag)` over the fields of a message that is `n` bytes long. */
  const fields = (n, each) => { const end = p + n; while (p < end) { const tag = whole(); if (!each(tag)) skip(tag & 7); } };

  function value() {
    let v = null;
    fields(whole(), (tag) => {
      if (tag === 10) v = words();
      else if (tag === 21) { v = view.getFloat32(p, true); p += 4; } else if (tag === 25) { v = view.getFloat64(p, true); p += 8; }
      else if (tag === 48) v = step();
      else if (tag === 32 || tag === 40 || tag === 56) v = whole();
      else return false;
      return true;
    });
    return v;
  }
  function shape(end) {
    const rings = [];
    let [x, y, ring] = [0, 0, null];
    while (p < end) {
      const c = whole();
      if ((c & 7) === 7) { ring.push(ring[0], ring[1]); continue; }
      for (let i = c >> 3; i > 0; i--) {
        x += step();
        y += step();
        if ((c & 7) === 1) rings.push(ring = [x, y]); else ring.push(x, y);
      }
    }
    return rings;
  }

  const out = {};
  fields(b.length, (outer) => {
    if (outer !== 26) return false;
    const [keys, values, places] = [[], [], []];
    let [name, extent] = ['', 4096];
    fields(whole(), (tag) => {
      if (tag === 10) name = words();
      else if (tag === 26) keys.push(words());
      else if (tag === 34) values.push(value());
      else if (tag === 40) extent = whole();
      else if (tag === 18) { const n = whole(); places.push([p, n]); p += n; }
      else return false;
      return true;
    });
    const end = p;
    const features = places.map(([from, n]) => {
      const f = { type: 0, props: {}, rings: [] };
      p = from;
      fields(n, (tag) => {
        if (tag === 18) { const last = whole() + p; while (p < last) { const k = whole(); f.props[keys[k]] = values[whole()]; } }
        else if (tag === 24) f.type = whole();
        else if (tag === 34) { const last = whole() + p; f.rings = shape(last); }
        else return false;
        return true;
      });
      return f;
    });
    p = end;
    out[name] = { extent, features };
    return true;
  });
  return out;
}

/** A tile with one layer of lines, each { props, rings }. Props are words or whole numbers from 0. */
export function writeLines(name, extent, lines) {
  const enc = new TextEncoder();
  const num = (out, n) => { while (n > 127) { out.push((n % 128) | 128); n = Math.floor(n / 128); } out.push(n); };
  const step = (out, n) => num(out, n < 0 ? -n * 2 - 1 : n * 2);
  const put = (out, tag, body) => { out.push(tag); num(out, body.length); for (const x of body) out.push(x); };
  const keys = [...new Set(lines.flatMap((l) => Object.keys(l.props)))];
  const values = [...new Set(lines.flatMap((l) => Object.values(l.props)))];
  const layer = [];
  put(layer, 10, enc.encode(name));
  for (const l of lines) {
    const shape = [];
    let [x, y] = [0, 0];
    for (const r of l.rings) {
      num(shape, 9);
      step(shape, r[0] - x);
      step(shape, r[1] - y);
      num(shape, ((r.length / 2 - 1) << 3) | 2);
      for (let i = 2; i < r.length; i += 2) { step(shape, r[i] - r[i - 2]); step(shape, r[i + 1] - r[i - 1]); }
      [x, y] = r.slice(-2);
    }
    const f = [];
    const tags = [];
    for (const [k, v] of Object.entries(l.props)) { num(tags, keys.indexOf(k)); num(tags, values.indexOf(v)); }
    put(f, 18, tags);
    f.push(24, 2);
    put(f, 34, shape);
    put(layer, 18, f);
  }
  for (const k of keys) put(layer, 26, enc.encode(k));
  for (const v of values) {
    const body = [];
    if (typeof v === 'string') put(body, 10, enc.encode(v)); else { body.push(40); num(body, v); }
    put(layer, 34, body);
  }
  layer.push(40);
  num(layer, extent);
  layer.push(120, 2);
  const out = [];
  put(out, 26, layer);
  return Uint8Array.from(out);
}
