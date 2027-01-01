// What similar habitat nearby supports (Lucas, 23 Dec: decent bush scored near
// zero because few people had logged anything there). Record counts measure
// where people look as much as what lives there (project rule: record density
// is observer bias, not abundance). So a spot's species list and presence lean
// on how often each species turns up near well-surveyed spots with the same
// habitat, across the whole region. A spot's own sightings barely move it
// (Lucas, 25 Dec; see presence() in model.js).
//
// Well-surveyed: at least WELL_SURVEYED herp records in the spot's radius. The
// rate is shrunk towards 0 with a Beta(0.5, 1.5) prior so a species seen at one
// of two spots does not read as 50%. These are estimates and are labelled so.
import { regionFor } from './regions.js';
import { kmBetween } from '../data.js';


/** Herp records in a spot's radius for its blanks to count as surveyed (judgement call). */
export const WELL_SURVEYED = 100;
/** Share of a spot's main route in a mapped habitat for that habitat to count at the spot. */
export const ROUTE_SHARE = 10;
/**
 * A record at another spot this close says the species lives in this bush. It
 * no longer sets how likely it is (25 Dec: sightings follow people, so habitat
 * decides). Threatened species are left out: their public iNaturalist
 * positions are shifted, so a nearby record means little.
 */
export const NEAR_KM = 5;
/** Habitat rate a species needs before it is added to a spot that lacks it. */
export const ADD_FROM = 0.3;
/** How many spots' worth a habitat's rate counts for when read on one kind of ground (judgement call). */
export const GROUND_PRIOR = 4;
/** Beta prior on the rate: a pseudo-presences, b pseudo-absences. */
const PRIOR = { a: 0.5, b: 1.5 };

/**
 * Rate per habitat and species from well-surveyed spots.
 * @param {object[]} spots           data/spots.json spots.
 * @param {Map<string, {local: object, herpTotal: number}>} records  Spot id to records.
 * @param {object[]} species         data/species.json species.
 * @param {{skip?: Set<string>, exclude?: Set<string>, zones?: Map<string, string[]>, routes?: object[], hidden?: Set<string>}} [opts]
 *   routes: data/routes.json routes (mapped habitat along each main route). hidden: threatened species (obscured records).
 *    skip: spot ids to leave out (validation).
 *   exclude: species that are not field targets. zones: species id to the habitat zones its profile
 *   says it uses (species-profiles where.zones): the science gate, so a species is only expected in its own habitat.
 *   inRange: (spot, species id) => whether its known range reaches a spot. Given, a blank counts only at spots it could
 *   live at (r), so a rate for the whole country is not diluted by places the species has never lived.
 *   counted: { n, k, r } counted before, from every spot, when only some of them are here (src/areas.js).
 * @returns {{rate: (habitat: string, speciesId: string) => number|null, pool: (habitat: string) => {speciesId: string, group: string, rate: number}[], n: Record<string, number>}}
 */
export function buildHabitatPrior(spots, records, species, { skip = new Set(), exclude = new Set(), zones = null, routes = null, hidden = new Set(), groundOf = null, counted = null, inRange = null } = {}) {
  // A spot's habitats: its researched zones plus what the vegetation map shows
  // along its main route (the map misses soaks and rock; the zones can miss
  // whole ridges, as at Long Trail).
  const mapped = new Map();
  for (const r of routes ?? []) {
    const o = r.options?.find((x) => x.pick === 'main') ?? r.options?.[0];
    mapped.set(r.id, Object.entries(o?.habitatMix ?? {}).filter(([h, pct]) => h !== 'none' && pct >= ROUTE_SHARE).map(([h]) => h));
  }
  // Tidal zones are left out: salt water is not the habitat their type names
  // (Sydney Metro vegetation map leaves Saline Wetlands out of the zones).
  const habitatsOf = (spot) => [...new Set([...spot.zones.filter((z) => !z.tidal).map((z) => z.habitat), ...(mapped.get(spot.id) ?? [])])];
  const usable = new Map(species.filter((s) => !s.escapee && !exclude.has(s.id)).map((s) => [s.id, s]));
  // A key is a habitat, or a habitat on one kind of ground ("woodland-ridge|clay").
  const fits = (id, key) => !zones || (zones.get(id) ?? []).includes(key.split('|')[0]);
  const n = counted?.n ?? {};
  const k = counted?.k ?? {};
  const r = counted?.r ?? (inRange ? {} : null);
  const surveyed = [];
  for (const spot of counted ? [] : spots) {
    if (skip.has(spot.id)) continue;
    const rec = records.get(spot.id);
    if (!rec || rec.herpTotal < WELL_SURVEYED) continue;
    const g = groundOf?.(spot);
    const habitats = new Set(habitatsOf(spot).flatMap((h) => (g ? [h, `${h}|${g}`] : [h])));
    for (const h of habitats) {
      n[h] = (n[h] ?? 0) + 1;
      k[h] ??= {};
      for (const [id, x] of Object.entries(rec.local)) if (usable.has(id) && fits(id, h) && (x.allTime ?? 0) > 0) k[h][id] = (k[h][id] ?? 0) + 1;
    }
    surveyed.push([spot, habitats, rec]);
  }
  for (const [spot, habitats, rec] of inRange ? surveyed : []) {
    const here = new Map(); // species id -> recorded here or in range here
    for (const h of habitats) {
      r[h] ??= {};
      for (const id of Object.keys(k[h])) {
        if (!here.has(id)) here.set(id, (rec.local[id]?.allTime ?? 0) > 0 || inRange(spot, id));
        if (here.get(id)) r[h][id] = (r[h][id] ?? 0) + 1;
      }
    }
  }
  /** Well-surveyed spots behind a rate: those in the species' range, where that is known. */
  const of = (key, id) => r?.[key]?.[id] ?? n[key];
  const plain = (h, id) => (n[h] && fits(id, h) ? ((k[h]?.[id] ?? 0) + PRIOR.a) / (of(h, id) + PRIOR.a + PRIOR.b) : null);
  // On one kind of ground the habitat's own rate is the prior, worth
  // GROUND_PRIOR spots, so a few clay spots (often side by side, sharing
  // records) shift it rather than replace it.
  const rate = (key, id) => {
    const [h, g] = key.split('|');
    if (!g) return plain(h, id);
    const base = plain(h, id);
    return base === null || !n[key] ? base : ((k[key]?.[id] ?? 0) + GROUND_PRIOR * base) / (of(key, id) + GROUND_PRIOR);
  };
  const pools = {};
  for (const h of Object.keys(n)) {
    pools[h] = [...new Set([...Object.keys(k[h]), ...Object.keys(k[h.split('|')[0]] ?? {})])].map((id) => ({ speciesId: id, group: usable.get(id).group, rate: rate(h, id) }))
      .filter((x) => x.rate >= ADD_FROM)
      .sort((a, b) => b.rate - a.rate);
  }
  // What is recorded at each spot (not threatened species), and per spot what
  // is recorded at the others near it: worked out once, as every day scored asks.
  const at = spots.filter((s) => s.location && !skip.has(s.id))
    .map((s) => ({ spot: s, ids: Object.entries(records.get(s.id)?.local ?? {}).filter(([id, r]) => !hidden.has(id) && (r.allTime ?? 0) > 0).map(([id]) => id) }));
  const nearby = new Map();
  const near = (spot, id) => {
    if (!spot.location) return false;
    if (!nearby.has(spot.id)) {
      nearby.set(spot.id, new Set(at
        // A degree of latitude is over 110 km, so most spots are ruled out without the full distance.
        .filter(({ spot: o }) => o.id !== spot.id && Math.abs(o.location.lat - spot.location.lat) * 110 <= NEAR_KM
          && kmBetween(o.location, spot.location) <= NEAR_KM)
        .flatMap((x) => x.ids)));
    }
    return nearby.get(spot.id).has(id);
  };
  return { rate, pool: (h) => pools[h] ?? [], n, k, r, habitatsOf, uses: (h, id) => usable.has(id) && fits(id, h), near, seen: (h, id) => (k[h]?.[id] ?? 0) > 0 };
}

/**
 * Each spot's region from fixed circles (data/regional-profiles.json), so
 * what Sydney records say about a habitat is never carried up to the Blue
 * Mountains or back, and a spot's region never depends on which other spots
 * exist. Without regions every spot shares one.
 * @returns {Map<string, string|null>} spot id to region id
 */
export function regionsOf(spots, regions = []) {
  return new Map(spots.map((s) => [s.id, regionFor(s.location, regions)?.id ?? null]));
}

/**
 * Well-surveyed spots of a habitat a region needs before its own rates are
 * used (judgement call). Thinly recorded country (the far west, Capertee,
 * Bathurst) has none, and few records there mean unknown, never nothing here.
 */
export const MIN_SURVEYED = 3;
/** A species counts as in range when one of its 20 km squares is centred this close (judgement call). */
export const RANGE_KM = 20;
/**
 * Quiet country has gaps in its records, not in its animals: German Creek Road
 * near Moruya had no Diamond Python because the nearest square with one is 23 km
 * off (Lucas, 1 Jan 2027). So a species recorded a little further out still
 * counts, for less: [up to km, share]. Measured: of species without a square
 * within 20 km before 2013, the share recorded there since, against those with
 * one (docs/research/scoring-model.md, "Quiet country").
 */
export const FAR_RANGE = Object.freeze([[RANGE_KM, 1], [30, 0.5], [40, 0.3]]);
/**
 * Rates carried from other regions ran too high at the top: a habitat rate above
 * ADD_FROM keeps this share of what is over it. Fitted leaving each region out.
 */
export const CARRIED = 0.75;
const carried = (rate) => (rate > ADD_FROM ? ADD_FROM + CARRIED * (rate - ADD_FROM) : rate);
const SQUARE = 0.2; // degrees, as in scripts/species-ranges.py

/** (place, species id) => km from a place to the middle of the nearest square the species is recorded in, up to FAR_RANGE; Infinity beyond. */
export function rangeKm(ranges) {
  const key = (a, b) => a * 10000 + b;
  const squares = new Map(ranges.map((r) => [r.id, new Set(r.squares.map(([lat, lng]) => key(Math.round(lat / SQUARE), Math.round(lng / SQUARE))))]));
  const around = new Map(); // place -> the squares near it, nearest first
  const reach = FAR_RANGE.at(-1)[0];
  return (at, id) => {
    const where = `${at.lat},${at.lng}`;
    if (!around.has(where)) {
      const [a, b] = [Math.floor(at.lat / SQUARE), Math.floor(at.lng / SQUARE)];
      const list = [];
      for (let i = -3; i <= 3; i++) for (let j = -4; j <= 4; j++) {
        const km = kmBetween(at, { lat: (a + i + 0.5) * SQUARE, lng: (b + j + 0.5) * SQUARE });
        if (km <= reach) list.push([key(a + i, b + j), km]);
      }
      around.set(where, list.sort((x, y) => x[1] - y[1]));
    }
    const own = squares.get(id);
    return own ? around.get(where).find(([k]) => own.has(k))?.[1] ?? Infinity : Infinity;
  };
}

/**
 * The ground a spot stands on, from NSW Seamless Geology within 100 m of its
 * routes (spot-habitat ground): the largest of sandstone, other hard rock,
 * coastal sand and clay. Null when not measured.
 */
export function groundClass(check) {
  const g = check?.ground;
  if (!g) return null;
  return [['sandstone', g.sandstonePct], ['rock', g.rockPct], ['sand', g.sandPct], ['clay', g.clayPct]].sort((a, b) => b[1] - a[1])[0][0];
}

/** Share of the ground near a spot a need takes to be met (judgement call, as ROUTE_SHARE). */
export const NEED_SHARE = 10;

/**
 * Whether a spot has what a species needs (species-profiles needs: sandstone,
 * hard rock, not clay, running water), from the spot's measured ground and
 * creeks. Unmeasured counts as met: unknown, never nothing here.
 */
export function needsMet(need, check) {
  if (!need || !check) return true;
  const g = check.ground;
  if (g && need.ground === 'sandstone' && g.sandstonePct < NEED_SHARE) return false;
  if (g && need.ground === 'rock' && g.sandstonePct + g.rockPct < NEED_SHARE) return false;
  if (g && need.ground === 'not-clay' && g.clayPct > 100 - NEED_SHARE) return false;
  // A mapped creek within 100 m of the route, or a small one within 300 m.
  if (need.stream && !check.options.some((o) => o.freshM > 0 || o.headwaters.wide > 0)) return false;
  return true;
}

/** Species id to its profile's needs. */
export const profileNeeds = (profiles = []) => new Map(profiles.filter((p) => p.needs).map((p) => [p.id, p.needs]));

/**
 * One habitat prior per region, then per spot:
 * - Ground: where a region has well-surveyed spots of a habitat on the
 *   spot's kind of ground, rates lean on those (GROUND_PRIOR), so woodland on
 *   Cumberland clay is not read from woodland on Hawkesbury sandstone (26 Dec,
 *   after Mr Corns Trail at Windsor Downs was credited sandstone frogs and geckos).
 * - Needs: a species whose profile says it needs sandstone, rock, sandy ground
 *   or running water is never estimated where the spot's geology and creek
 *   data show it lacks them (lacks()).
 * - Thin country: where a region has too few well-surveyed spots of a habitat,
 *   that habitat's rates come from the same habitat across every region, but
 *   only for species whose known range (data/species-ranges.json: museum,
 *   survey and citizen science records in the Atlas of Living Australia)
 *   reaches the spot. Blanks count only at spots in that range, and a species
 *   recorded 20 to 40 km off is added for less (FAR_RANGE).
 * All of these are labelled estimates, like every habitat inference.
 * @param {{known?: object[], checks?: object[], needs?: Map<string, object>, ranges?: object[], regions?: object[], everywhere?: {n: object, k: object, r: object}}} [opts]
 *   known: data/known-here.json, threatened species published as living in each spot's park.
 *   everywhere: the counts over every spot in the app, when `spots` holds only those of the areas loaded.
 * @returns {((spot: object) => ReturnType<typeof buildHabitatPrior> & {lacks: (id: string) => boolean}) & {everywhere: object|null}}
 */
export function regionalPriors(spots, records, species, opts = {}) {
  const region = regionsOf(spots, opts.regions);
  const checks = new Map((opts.checks ?? []).map((c) => [c.id, c]));
  const groundOf = (spot) => groundClass(checks.get(spot.id));
  const needs = opts.needs ?? new Map();
  const known = new Map((opts.known ?? []).map((r) => [r.id, new Map(r.species.map((x) => [x.id, x.chance]))]));
  const o = { ...opts, groundOf };
  const priors = new Map();
  const inRegion = new Map(); // each region's own spots and routes, sorted out once
  const file = (x, list) => { const n = region.get(x.id); if (n) { if (!inRegion.has(n)) inRegion.set(n, { spots: [], routes: [] }); inRegion.get(n)[list].push(x); } };
  for (const s of spots) file(s, 'spots');
  for (const r of opts.routes ?? []) file(r, 'routes');
  for (const [n, own] of inRegion) priors.set(n, buildHabitatPrior(own.spots, records, species, { ...o, routes: own.routes }));
  const empty = buildHabitatPrior([], records, species, o);
  const kmTo = opts.ranges?.length ? rangeKm(opts.ranges) : null;
  const everywhere = kmTo ? buildHabitatPrior(spots, records, species, { ...o, counted: opts.everywhere ?? null, inRange: (s, id) => kmTo(s.location, id) <= RANGE_KM }) : null;
  const cache = new Map();
  const priorOf = (spot) => {
    if (cache.has(spot.id)) return cache.get(spot.id);
    const own = priors.get(region.get(spot.id)) ?? empty;
    const g = groundOf(spot);
    const check = checks.get(spot.id);
    const lacks = (id) => !needsMet(needs.get(id), check);
    const thin = (h) => Boolean(everywhere && spot.location) && (own.n[h] ?? 0) < MIN_SURVEYED;
    // How much a species counts here for how near it is recorded: 1 in range, less a little further out, 0 beyond.
    // One tied to a kind of ground nobody has measured here is not guessed at from further out.
    const reach = new Map();
    const reaches = (id) => {
      if (!reach.has(id)) {
        const km = kmTo(spot.location, id);
        const share = FAR_RANGE.find(([to]) => km <= to)?.[1] ?? 0;
        reach.set(id, share < 1 && needs.get(id)?.ground && !check?.ground ? 0 : share);
      }
      return reach.get(id);
    };
    // The habitat on this ground when enough spots show it, else the habitat.
    const key = (p, h) => (g && p.n[`${h}|${g}`] ? `${h}|${g}` : h);
    // A species the wider pool never saw in this habitat (one found only out here) keeps its own label.
    // `added`: for a species this estimate itself put on the spot's list. One listed by hand keeps its label unless it is in range.
    const rate = (h, id, added = false) => {
      if (lacks(id)) return null;
      if (!thin(h)) return own.rate(key(own, h), id);
      const k = key(everywhere, h);
      const share = reaches(id);
      return (added ? share > 0 : share === 1) && everywhere.seen(k, id) ? share * carried(everywhere.rate(k, id)) : null;
    };
    const pool = (h) => (thin(h) ? everywhere.pool(key(everywhere, h)).filter((x) => reaches(x.speciesId) > 0) : own.pool(key(own, h))).filter((x) => !lacks(x.speciesId));
    const prior = { ...own, rate, pool, lacks, ground: g, known: known.get(spot.id) ?? new Map() };
    cache.set(spot.id, prior);
    return prior;
  };
  return Object.assign(priorOf, { everywhere: everywhere && { n: everywhere.n, k: everywhere.k, r: everywhere.r } });
}

/** Species that are not field targets (strays, pets, marine), from species-profiles. */
export const notFieldTargets = (profiles = []) => new Set(profiles.filter((p) => (p.how?.methods || []).includes('not-a-field-target')).map((p) => p.id));

/** Species id to the habitat zones its profile says it uses. */
export const profileZones = (profiles = []) => new Map(profiles.map((p) => [p.id, p.where?.zones ?? []]));
