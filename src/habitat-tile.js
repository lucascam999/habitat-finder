import { unzipped } from './packed.js';
import { unpackGeo } from './unpack-geo.js';

/**
 * One habitat tile. The live site keeps its tiles packed and gzipped (index.gz,
 * written by scripts/habitat/pack.sh) so the whole country fits in what GitHub
 * Pages allows.
 */
export async function fetchTile(url, gz) {
  const res = await fetch(gz ? `${url}.gz` : url);
  if (!res.ok) throw new Error(`${res.url || url}: HTTP ${res.status}`);
  if (!gz) return res.json();
  return readTile(new Uint8Array(await unzipped(await res.arrayBuffer())));
}

/** A packed tile has its own list after 4 bytes of length; plain GeoJSON starts straight away. */
export const isPacked = (bytes) => new TextDecoder().decode(bytes.subarray(4, 9)) === '{"q":';

/** A tile's bytes, packed or plain GeoJSON. */
export function readTile(bytes) {
  return isPacked(bytes) ? unpackGeo(bytes) : JSON.parse(new TextDecoder().decode(bytes));
}
