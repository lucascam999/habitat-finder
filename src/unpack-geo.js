/**
 * Bytes of a packed tile (scripts/packs/format.mjs) back to GeoJSON, exactly as it was.
 * sw-pack.js has the same function: a service worker cannot load this file.
 * tests/unit/packs.test.js fails if the two differ.
 */
export function unpackGeo(bytes) {
  const size = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
  const { q, props } = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + size)));
  let at = 4 + size;
  const whole = () => {
    let n = 0;
    let unit = 1;
    for (;;) {
      const b = bytes[at++];
      n += (b & 127) * unit;
      if (b < 128) return n;
      unit *= 128;
    }
  };
  const step = () => { const n = whole(); return n % 2 ? -(n + 1) / 2 : n / 2; };
  let x = 0;
  let y = 0;
  const many = (n, one) => { const out = new Array(n); for (let i = 0; i < n; i++) out[i] = one(); return out; };
  const point = () => { x += step(); y += step(); return [x / q, y / q]; };
  const ring = () => many(whole(), point);
  const polygon = () => many(whole(), ring);
  const features = props.map((properties) => {
    const multi = whole() === 1;
    const polygons = many(whole(), polygon);
    return { type: 'Feature', properties, geometry: { type: multi ? 'MultiPolygon' : 'Polygon', coordinates: multi ? polygons : polygons[0] } };
  });
  return { type: 'FeatureCollection', features };
}
