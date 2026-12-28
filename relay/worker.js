// Lets the Herp Finder website read a person's own public FrogID profile.
// FrogID does not let other websites ask it directly, so this small Cloudflare
// Worker asks for them (relay/README.md). It answers only our site, asks only
// for one FrogID page by user number, and keeps and logs nothing.
const SITE = 'https://lucascam999.github.io';
const CAPTURES = 'https://www.frogid.net.au/api/user/captures/embed/user/';
const FROGS = 'https://d2pifd398unoeq.cloudfront.net/frogs.json.gz'; // the public list of frog names that page uses
const EACH_MIN = 6; // times a minute for one user number
const ALL_MIN = 60; // and for everyone, so FrogID is never hammered

// Counts for the current minute only, in memory.
let minute = 0;
let all = 0;
let each = new Map();
function tooOften(id) {
  const now = Math.floor(Date.now() / 60000);
  if (now !== minute) { minute = now; all = 0; each = new Map(); }
  if (all >= ALL_MIN || (each.get(id) || 0) >= EACH_MIN) return true;
  all += 1;
  each.set(id, (each.get(id) || 0) + 1);
  return false;
}

const say = (status, body) => Response.json(body, { status, headers: { 'access-control-allow-origin': SITE, 'cache-control': 'no-store', vary: 'origin' } });
const ask = (url, options) => fetch(url, { headers: { accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(15000), ...options });

/** That list is a zipped file. It normally arrives opened, but not on every route. */
async function unzipped(res) {
  const file = await res.blob();
  const [a, b] = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const text = a === 0x1f && b === 0x8b ? new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))) : new Response(file);
  return text.json();
}

export default {
  async fetch(request) {
    if (request.method === 'GET') return new Response('This works. Copy the address of this page and paste it into the chat.\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    if (request.method !== 'POST' || request.headers.get('origin') !== SITE) return new Response('Not allowed\n', { status: 403 });
    // The number comes in the body, not the address, so no log of addresses can hold it.
    if (Number(request.headers.get('content-length') || 0) > 20) return say(400, { error: 'number' });
    const id = (await request.text()).trim();
    if (!/^\d{1,10}$/.test(id)) return say(400, { error: 'number' });
    if (tooOften(id)) return say(429, { error: 'busy' });
    try {
      const page = await ask(CAPTURES + id, { cache: 'no-store' });
      if (!page.ok) return say(page.status >= 400 && page.status < 500 && page.status !== 429 ? 404 : 502, { error: 'frogid' });
      const captures = await page.json();
      if (!Array.isArray(captures)) return say(502, { error: 'changed' });
      const used = new Set(captures.flatMap((c) => c?.validated_frog_ids || []));
      let frogs = {};
      if (used.size) {
        const names = await ask(FROGS, { cf: { cacheTtl: 86400, cacheEverything: true } });
        if (!names.ok) return say(502, { error: 'names' });
        frogs = Object.fromEntries((await unzipped(names)).filter((f) => used.has(f.id)).map((f) => [f.id, f.latin_name]));
      }
      return say(200, { captures, frogs });
    } catch {
      return say(502, { error: 'frogid' });
    }
  }
};
