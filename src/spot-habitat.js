// What the ground and water at a spot are really like, from
// data/spot-habitat.json (measured by scripts/spot-habitat/check.py) and
// data/water-tests.json (published water tests). Pure functions: used by the
// spot page, the scores and tests/unit/spot-habitat.test.js, which stops a
// spot going live when it breaks a limit. See docs/research/spot-habitat.md.

/**
 * Frogs shown to need clean water. Red-crowned Toadlet: never recorded breeding
 * in even mildly polluted water, or outside pH 5.5 to 6.5 (bionet-red-crowned-toadlet).
 * Giant Burrowing Frog: needs clear, unpolluted, naturally acidic water
 * (northern-beaches-giant-burrowing-frog). Other local frogs are left alone on
 * purpose: stormwater creeks in the Blue Mountains held more frog species than
 * clean ones nearby (lane-burgin-2008).
 */
export const CLEAN_WATER_FROGS = new Set(['red-crowned-toadlet', 'giant-burrowing-frog']);

/** Frogs shown to breed in brackish water (same evidence as model.js). */
const SALT_OK = new Set(['common-eastern-froglet', 'green-and-golden-bell-frog']);

/** Least share of a walk counted for a water species: soaks, seeps and pools too small for any map (judgement call). */
export const WATER_FLOOR = 0.25;

/**
 * How close to fresh water each species lives: 'near' (within 100 m), 'wide'
 * (within 300 m) or null when water does not decide where it is. From the
 * profile's needs.water, sourced; frogs without one count as near, since they
 * breed in fresh water, except SALT_OK frogs, which breed in brackish water
 * too (26 Dec, Lucas: frogs = actual water, every species by its own needs).
 * @returns {(speciesId: string) => 'near'|'wide'|null}
 */
export function waterNeed(profiles = [], groupOf = () => null) {
  const own = new Map(profiles.filter((p) => p.needs?.water).map((p) => [p.id, p.needs.water]));
  return (id) => own.get(id) ?? (groupOf(id) === 'frogs' && !SALT_OK.has(id) ? 'near' : null);
}

/**
 * Share of a spot's main walk worth searching for a species tied to fresh
 * water: the share within 100 m (near) or 300 m (wide) of a mapped fresh
 * creek of any size, lake, pond, dam, swamp or freshwater wetland, measured
 * by scripts/spot-habitat/water.py. Tidal water does not count. Never below
 * WATER_FLOOR (unmapped soaks: unknown, never no frogs); 1 where the walk
 * was never measured or the species does not follow water.
 * @returns {(spotId: string) => (speciesId: string) => number}
 */
export function waterShare(checks = [], routes = [], need = () => null) {
  const main = new Map(routes.map((r) => [r.id, (r.options || []).find((o) => o.pick === 'main')?.id]));
  const pct = new Map();
  for (const c of checks) {
    const o = c.options.find((x) => x.id === main.get(c.id)) ?? c.options[0];
    if (o && o.freshNearPct != null) pct.set(c.id, { near: o.freshNearPct, wide: o.freshWidePct ?? o.freshNearPct });
  }
  return (spotId) => {
    const p = pct.get(spotId);
    return (id) => {
      const n = p && need(id);
      return n ? Math.max(p[n] / 100, WATER_FLOOR) : 1;
    };
  };
}

export const LIMITS = {
  cleanPct: 5, // built-up share of a catchment that still reads as clean (Tippler et al. 2012)
  tidalM: 100, // this much tidal creek beside the walk...
  freshM: 100, // ...and less fresh creek than this: frogs cannot be listed as if on fresh water
  sandstonePct: 30, // rock habitat without mapped heath needs sandstone under the route
  habitatPct: 1, // share of ground within 100 m that has to be mapped as the habitat a zone claims
  recordKm: 5 // a listed species needs a record here or at a spot this close
};

/**
 * True when every small creek within 300 m of every route option drains built-up
 * or cleared land. The clean-water frogs breed in small creeks and soaks, so
 * the state of the big creek does not decide it. False when no small creek is
 * mapped: nothing is known, so nothing changes.
 */
export function noCleanHeadwater(check) {
  const h = (check?.options ?? []).map((o) => o.headwaters);
  return h.some((x) => x.wide > 0) && h.every((x) => x.wideClean === 0);
}

/** Ids of the spots where clean-water frogs are held back. */
export const runoffSpots = (checks = []) => new Set(checks.filter(noCleanHeadwater).map((c) => c.id));

const builtText = (pct) => (pct < 1 ? 'almost no built-up land drains into it' : `about ${pct}% of the land draining into it is built up`);

/**
 * The spot page's water card for one route option.
 * @returns {{kind: string, headline: string, creeks: {name: string, text: string}[], frogs: string|null, tests: object[]}|null}
 */
export function waterView(check, optionId, tests = []) {
  const o = check?.options.find((x) => x.id === optionId) ?? check?.options[0];
  if (!o) return null;
  const fresh = o.freshM > 0;
  const tidal = o.tidalM > 0;
  const runoff = fresh && o.builtPct >= LIMITS.cleanPct;
  const kind = !fresh && !tidal ? 'none' : !fresh ? 'tidal' : runoff ? 'runoff' : 'clean';
  const headline = {
    none: 'No mapped creek within 100 m of this route. Any water is in soaks and ditches after rain.',
    tidal: 'Tidal and brackish. No fresh creek is mapped within 100 m.',
    runoff: `Fresh, but takes street runoff${tidal ? '. Tidal and brackish at the lower end' : ''}.`,
    clean: `Fresh, mostly from bush${tidal ? '. Tidal and brackish at the lower end' : ''}.`
  }[kind];
  const creeks = o.creeks.map((c) => ({
    name: `${c.name} Creek`,
    text: `${c.fresh && c.tidal ? 'fresh, then tidal' : c.tidal ? 'tidal' : 'fresh'}, ${builtText(c.builtPct)}`
  }));
  const dirty = noCleanHeadwater(check);
  const frogs = dirty
    ? 'Every small creek near here drains streets or cleared land, so Red-crowned Toadlets and Giant Burrowing Frogs are held to occasional at most. Common frogs cope with this water and are not marked down.'
    : runoff ? 'At least one small side creek still drains clean bush. That is where Red-crowned Toadlets and Giant Burrowing Frogs could be, not the main creek.' : null;
  return { kind, headline, creeks, frogs, tests: tests.filter((t) => t.spots.includes(check.id)) };
}

/**
 * Every limit a spot breaks: [{ issue, item, text }].
 * @param {object} spot
 * @param {object} check  its record in data/spot-habitat.json
 * @param {object} ctx    { species: Map, records: Map spot id to local record, spots, profileZones: Map, km }
 */
export function problems(spot, check, { species, records, spots, profileZones, km }, limits = LIMITS) {
  const out = [];
  const add = (issue, item, text) => out.push({ issue, item, text });
  const best = (f) => Math.max(...check.options.map(f));
  const mapped = (h) => best((o) => o.habitatNear[h] ?? 0);
  const tidalOnly = check.options.every((o) => o.tidalM >= limits.tidalM && o.freshM < limits.freshM);
  const dirty = noCleanHeadwater(check);
  const here = new Set(spot.zones.map((z) => z.habitat));
  const seen = new Set();
  // Creeks and rock walls are often too small for the vegetation map, so a
  // mapped creek within 300 m or sandstone under the route also counts.
  // Grassy woodland split off woodland-ridge on 26 Dec 2026 (SVTM Grassy
  // Woodlands): a zone researched as woodland where the map now says grassy
  // woodland is still woodland.
  const present = (h) => mapped(h) >= limits.habitatPct
    || (h === 'woodland-ridge' && mapped('woodland-ridge') + mapped('grassy-woodland') >= limits.habitatPct)
    || (h === 'wetland-creek' && best((o) => o.freshM + o.tidalM + o.headwaters.wide) > 0)
    || (h === 'heath-rock' && best((o) => o.sandstonePct) >= limits.sandstonePct);
  for (const z of spot.zones) {
    const supported = present(z.habitat);
    if (!supported) add('zone-not-there', z.name, `"${z.name}" is listed as ${z.habitat}, but none is mapped within 100 m`);
    for (const t of z.targets) {
      const id = t.speciesId;
      if (tidalOnly && t.group === 'frogs' && !z.tidal && !SALT_OK.has(id) && z.habitat !== 'heath-rock' && z.habitat !== 'woodland-ridge') add('tidal-frogs', z.name, `"${z.name}" lists ${id} as if on fresh water, but the only creek there is tidal: mark the zone tidal`);
      if (dirty && CLEAN_WATER_FROGS.has(id) && t.likelihood !== 'occasional') add('clean-water-frog', id, `${id} is ${t.likelihood}, but every small creek nearby takes runoff`);
      if (seen.has(id)) continue;
      seen.add(id);
      const has = (s) => (records.get(s.id)?.species ?? []).some((r) => r.id === id && r.allTime > 0);
      const fits = profileZones.get(id) ?? [];
      if (!has(spot) && fits.length && !fits.some((h) => here.has(h) || present(h))) add('wrong-habitat', id, `${id} uses ${fits.join(', ')}, and none of it is here`);
      if (!species.get(id)?.threatened && !has(spot) && !spots.some((s) => s.id !== spot.id && has(s) && km(s.location, spot.location) <= limits.recordKm)) add('no-records', id, `${id} has no record here or at any spot within ${limits.recordKm} km`);
    }
  }
  return out;
}

/** Problems with no written reason. */
export const unsettled = (found, reviewed = []) => found.filter((p) => !reviewed.some((r) => r.issue === p.issue && (!r.item || r.item === p.item)));
