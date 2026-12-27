/**
 * One habitat tile. The live site keeps its tiles gzipped (index.gz, written by
 * scripts/habitat/pack.sh) so the whole state fits in what GitHub Pages allows.
 * The two first bytes say if it still needs unpacking: a server may do it itself.
 */
export async function fetchTile(url, gz) {
  const res = await fetch(gz ? `${url}.gz` : url);
  if (!res.ok) throw new Error(`${res.url || url}: HTTP ${res.status}`);
  if (!gz) return res.json();
  const buf = await res.arrayBuffer();
  const [a, b] = new Uint8Array(buf, 0, 2);
  const body = a === 0x1f && b === 0x8b ? new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip')) : buf;
  return new Response(body).json();
}
