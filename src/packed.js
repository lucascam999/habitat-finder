// The live site keeps its many small data files zipped (scripts/slim.mjs), so
// thousands of spots fit in what GitHub Pages allows. They are asked for as
// <file>.json.gz there, and as plain <file>.json everywhere else.
const zipped = () => globalThis.document?.documentElement.dataset.packed === 'gz';

/** The name a file has on this site. */
export const packedName = (url) => (zipped() ? `${url}.gz` : url);

/** Bytes as they were before zipping. A server or a downloaded state may have unzipped them already: the first two say. */
export async function unzipped(buf) {
  const [a, b] = new Uint8Array(buf, 0, 2);
  return a === 0x1f && b === 0x8b ? new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : buf;
}

/** One of those files, read. Throws like any fetch. */
export async function readPacked(url, options, fetcher = fetch) {
  const gz = zipped();
  const res = await fetcher(gz ? `${url}.gz` : url, options);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return gz ? JSON.parse(new TextDecoder().decode(await unzipped(await res.arrayBuffer()))) : res.json();
}
