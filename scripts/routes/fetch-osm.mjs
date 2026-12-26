// Fetch walkable OpenStreetMap ways around every spot from the Overpass API.
// Run by hand: node scripts/routes/fetch-osm.mjs [spotId ...]. On 19 Dec 2026
// the Claude cloud container's proxy could not hold a connection to Overpass,
// so routes were built from NSW data only. Output: scripts/routes/cache/osm/<spotId>.json, a
// compact list of ways with their tags and geometry, used by build.py.
// OpenStreetMap data (c) OpenStreetMap contributors, ODbL 1.0.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { sync } from '../records/sync.mjs';

sync();

const PAD = 0.02; // degrees around parking and spot, about 2 km
const ENDPOINTS = ['https://overpass-api.de/api/interpreter'];
const spots = JSON.parse(await readFile('data/spots.json', 'utf8')).spots;
const only = process.argv.slice(2);
await mkdir('scripts/routes/cache/osm', { recursive: true });

async function overpass(q) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const url = ENDPOINTS[attempt % ENDPOINTS.length];
    try {
      const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'User-Agent': 'habitat-finder route builder' } });
      if (r.ok) return await r.json();
      console.warn(url, r.status);
    } catch (e) { console.warn(url, e.message); }
    await new Promise((res) => setTimeout(res, 5000 * (attempt + 1)));
  }
  throw new Error('Overpass failed');
}

for (const s of spots) {
  if (only.length && !only.includes(s.id)) continue;
  const lats = [s.location.lat, s.parking.lat], lngs = [s.location.lng, s.parking.lng];
  const bbox = [Math.min(...lats) - PAD, Math.min(...lngs) - PAD, Math.max(...lats) + PAD, Math.max(...lngs) + PAD].map((v) => v.toFixed(4));
  const q = `[out:json][timeout:90];way["highway"~"^(path|footway|track|steps|bridleway|cycleway|pedestrian|service|residential|unclassified|tertiary|secondary|primary|living_street)$"](${bbox.join(',')});out tags geom;`;
  const d = await overpass(q);
  const keep = ['highway', 'name', 'access', 'foot', 'motor_vehicle', 'surface', 'sac_scale', 'trail_visibility', 'informal', 'operator', 'bridge', 'ford', 'incline', 'lit'];
  const ways = d.elements.filter((e) => e.type === 'way' && e.geometry).map((e) => ({
    id: e.id,
    tags: Object.fromEntries(keep.filter((k) => e.tags?.[k]).map((k) => [k, e.tags[k]])),
    coords: e.geometry.map((p) => [Number(p.lon.toFixed(6)), Number(p.lat.toFixed(6))])
  }));
  await writeFile(`scripts/routes/cache/osm/${s.id}.json`, JSON.stringify({ spotId: s.id, bbox, fetched: new Date().toISOString().slice(0, 10), osmBase: d.osm3s?.timestamp_osm_base, licence: 'OpenStreetMap contributors, ODbL 1.0', ways }));
  console.log(s.id, ways.length, 'ways');
  await new Promise((res) => setTimeout(res, 3000));
}
