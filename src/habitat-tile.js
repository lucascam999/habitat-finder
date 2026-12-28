import { unpackGeo } from './unpack-geo.js';

/**
 * One habitat tile. The live site keeps its tiles packed and gzipped (index.gz,
 * written by scripts/habitat/pack.sh) so the whole country fits in what GitHub
 * Pages allows. The first two bytes say if it still needs unzipping: a server or
 * a downloaded state may have done it already.
 */
export async function fetchTile(url, gz) {
  const res = await fetch(gz ? `${url}.gz` : url);
  if (!res.ok) throw new Error(`${res.url || url}: HTTP ${res.status}`);
  if (!gz) return res.json();
  const buf = await res.arrayBuffer();
  const [a, b] = new Uint8Array(buf, 0, 2);
  const plain = a === 0x1f && b === 0x8b ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : buf;
  return readTile(new Uint8Array(plain));
}

/** A packed tile has its own list after 4 bytes of length; plain GeoJSON starts straight away. */
export const isPacked = (bytes) => new TextDecoder().decode(bytes.subarray(4, 9)) === '{"q":';

/** A tile's bytes, packed or plain GeoJSON. */
export function readTile(bytes) {
  return isPacked(bytes) ? unpackGeo(bytes) : JSON.parse(new TextDecoder().decode(bytes));
}
