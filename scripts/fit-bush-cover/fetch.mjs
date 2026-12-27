// Every research-grade reptile and frog record from 2010 within each spot's
// sightings radius, for scripts/fit-bush-cover/fit.py. Usage:
//   NODE_USE_ENV_PROXY=1 node scripts/fit-bush-cover/fetch.mjs <cache.json>
// Resumes: spots already in the cache are skipped. About 1 s per request.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const spots = JSON.parse(readFileSync(new URL('../../data/spots.json', import.meta.url))).spots;
const out = existsSync(process.argv[2]) ? JSON.parse(readFileSync(process.argv[2])) : {};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (const s of spots) {
  if (out[s.id]) continue;
  const r = s.sightings?.radiusKm ?? 2;
  let page = 1, rows = [], ok = true;
  while (true) {
    const u = `https://api.inaturalist.org/v1/observations?lat=${s.location.lat}&lng=${s.location.lng}&radius=${r}&taxon_id=20978,26036&quality_grade=research&verifiable=true&d1=2010-01-01&per_page=200&page=${page}&order_by=id&order=asc`;
    let j = null;
    for (let a = 0; a < 4 && !j; a++) { try { const res = await fetch(u, { headers: { 'User-Agent': 'habitat-finder-data/0.1' } }); if (res.ok) j = await res.json(); else await wait(3000 * (a + 1)); } catch { await wait(3000); } }
    await wait(1100);
    if (!j) { ok = false; break; }
    rows.push(...j.results.map((o) => ({ t: o.taxon?.id, anc: o.taxon?.ancestor_ids, u: o.user?.id, d: o.observed_on, loc: o.location, acc: o.positional_accuracy, obs: o.obscured, gp: o.geoprivacy, tgp: o.taxon_geoprivacy })));
    if (j.results.length < 200 || page >= 10) break;
    page++;
  }
  if (ok) { out[s.id] = rows; writeFileSync(process.argv[2], JSON.stringify(out)); }
  console.log(s.id, ok ? rows.length : 'FAIL');
}
