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
import { STATES } from './states.js';
export const CLEAN_WATER_FROGS = new Set(['red-crowned-toadlet', 'giant-burrowing-frog']);

/** Frogs that breed in water a little salty (model.js SALT_TOLERANT): a zone may list them beside a tidal creek. */
const SALT_OK = new Set(['common-eastern-froglet', 'green-and-golden-bell-frog', 'striped-marsh-frog']);

/** Least share of a walk counted for a water species: soaks, seeps and pools too small for any map (judgement call). */
export const WATER_FLOOR = 0.25;

/**
 * How close to fresh water each species lives: 'near' (within 100 m), 'wide'
 * (within 300 m) or null when water does not decide where it is. From the
 * profile's needs.water, sourced; frogs without one count as near, since they
 * breed in fresh water (26 Dec, Lucas: frogs = actual water, every species by
 * its own needs). That includes Common Eastern Froglet and Green and Golden
 * Bell Frog: they breed in water only a little salty (up to about 5 ppt,
 * model.js SALT_TOLERANT), while a tidal mangrove creek runs near seawater
 * (about 35 ppt), so tidal water beside a walk does not count for them either
 * (27 Dec, after Lucas saw Gibberagong still high for frogs). 'none' in the
 * profile is for frogs that nest on land and never need a creek or pond
 * (nursery frogs of the Wet Tropics): they are scored on habitat instead.
 * @returns {(speciesId: string) => 'near'|'wide'|null}
 */
export function waterNeed(profiles = [], groupOf = () => null) {
  const own = new Map(profiles.filter((p) => p.needs?.water).map((p) => [p.id, p.needs.water]));
  return (id) => {
    const w = own.get(id);
    if (w === 'none') return null;
    return w ?? (groupOf(id) === 'frogs' ? 'near' : null);
  };
}

/** Size weights for water species that are not frogs: they keep their own needs (rivers count in full for Water Dragon and turtles). */
const ANY = { near: 'nearAny', wide: 'wideAny' };
/** Species that use tidal creeks and estuaries too (profile needs.brackish) read water of every kind. */
const ALL = { near: 'nearAll', wide: 'wideAll' };
/** What a gully or dip beside the trail is worth, as a share of a trail beside mapped water (judgement calls; research thread, 26 Dec). */
export const GULLY = { frogs: 0.15, ephemeralDry: 0.3, ephemeralWet: 0.6, ephemeralSoaked: 1 };
/** Rain in the last 72 hours (mm) that wets gullies, and that floods them (NSW survey guide for threatened frogs: Giant Burrowing Frog within a week of 100 mm in 3 days). */
export const GULLY_RAIN = { wet: 20, soaked: 50 };

/** How much an unmapped gully beside the trail is worth tonight for a species, from rain in the last 72 hours. */
export function gullyWorth(id, group, ephemeral, rain72) {
  if (ephemeral.has(id)) return rain72 >= GULLY_RAIN.soaked ? GULLY.ephemeralSoaked : rain72 >= GULLY_RAIN.wet ? GULLY.ephemeralWet : GULLY.ephemeralDry;
  return group === 'frogs' ? GULLY.frogs : 0;
}

/**
 * Share of a spot's main walk worth searching for a species tied to fresh
 * water, from the trail itself (26 Dec, Lucas: he stays on the trail, small
 * streams beat rivers, gullies hold water after rain). Uses trailWater from
 * scripts/spot-habitat/trailwater.py: frogs read the size-weighted share
 * (small streams, soaks, ponds and swamps full, named creeks 0.7, rivers
 * 0.3), other water species any water in full. Unmapped gullies and dips add
 * by gullyWorth(): most for species that breed in temporary water
 * (needs.ephemeral), more after rain. Tidal water counts only for species
 * shown to use it (needs.brackish: Water Dragon, Eastern Water Skink). Falls back to
 * the 100 m share (freshNearPct) where the trail was not measured. Never
 * below WATER_FLOOR; 1 where nothing was measured or the species does not
 * follow water.
 * @returns {(spotId: string, rain72?: number) => (speciesId: string) => number}
 */
export function waterShare(checks = [], routes = [], need = () => null, groupOf = () => null, ephemeral = new Set(), brackish = new Set()) {
  const main = new Map(routes.map((r) => [r.id, (r.options || []).find((o) => o.pick === 'main')?.id]));
  const at = new Map();
  for (const c of checks) {
    const o = c.options.find((x) => x.id === main.get(c.id)) ?? c.options[0];
    if (o?.trailWater) at.set(c.id, { trail: o.trailWater });
    else if (o && o.freshNearPct != null) at.set(c.id, { old: { near: o.freshNearPct, wide: o.freshWidePct ?? o.freshNearPct } });
  }
  return (spotId, rain72 = 0) => {
    const p = at.get(spotId);
    return (id) => {
      const n = p && need(id);
      if (!n) return 1;
      if (p.old) return Math.max(p.old[n] / 100, WATER_FLOOR);
      const frog = groupOf(id) === 'frogs';
      const all = brackish.has(id) ? p.trail[ALL[n]] : null;
      const w = (all ?? p.trail[frog ? n : ANY[n]]) / 100;
      const g = ((p.trail.gully ?? 0) / 100) * gullyWorth(id, groupOf(id), ephemeral, rain72);
      return Math.max(Math.min(1, w + g), WATER_FLOOR);
    };
  };
}

/** Mapped share of a walk below which its habitat mix is not judged (judgement call): the rest is houses, cleared land or unmapped. */
export const MAPPED_MIN = 20;
// Zones that are woodland too, so they suit a species researched as living in woodland.
const DRY_WOODLAND = ['grassy-woodland', 'mallee-woodland'];
/** Least share of a walk counted for a species off its own habitat or ground: patches too small for the maps (judgement call). */
export const HABITAT_FLOOR = 0.25;

/**
 * Share of a spot's walk worth searching for a species by its own habitat
 * and ground (26 Dec, Lucas: every species by what its profile says it
 * needs). Habitat: the share of the main walk's mapped habitat (route
 * habitatMix, houses and cleared land left out, as besideHouses already
 * counts them) in the zones its profile names, grassy woodland counting as
 * woodland. Ground: the share of ground within 100 m that is what its
 * profile's needs.ground says (sandstone; sandstone or other hard rock; not
 * clay). Species tied to water are scored on water instead (waterShare), so
 * their habitat share is left at 1. Never below HABITAT_FLOOR; 1 where the
 * walk or ground was never mapped or the profile names no zones.
 * @returns {(spotId: string) => (speciesId: string) => number}
 */
export function habitatShare(checks = [], routes = [], profiles = [], water = () => null) {
  const zones = new Map(profiles.map((p) => [p.id, new Set(p.where?.zones ?? [])]));
  const ground = new Map(profiles.filter((p) => p.needs?.ground).map((p) => [p.id, p.needs.ground]));
  const mix = new Map();
  for (const r of routes) {
    const o = (r.options || []).find((x) => x.pick === 'main') ?? r.options?.[0];
    const m = o?.habitatMix;
    if (!m) continue;
    const mapped = Object.entries(m).filter(([k]) => k !== 'none').reduce((a, [, v]) => a + v, 0);
    if (mapped >= MAPPED_MIN) mix.set(r.id, { m, mapped });
  }
  const soil = new Map(checks.filter((c) => c.ground).map((c) => [c.id, c.ground]));
  return (spotId) => {
    const h = mix.get(spotId);
    const g = soil.get(spotId);
    return (id) => {
      let share = 1;
      const z = zones.get(id);
      if (h && z?.size && !water(id)) {
        const own = Object.entries(h.m).filter(([k]) => z.has(k) || (DRY_WOODLAND.includes(k) && z.has('woodland-ridge'))).reduce((a, [, v]) => a + v, 0);
        share *= own / h.mapped;
      }
      const need = ground.get(id);
      if (g && need) share *= need === 'sandstone' ? g.sandstonePct / 100 : need === 'rock' ? (g.sandstonePct + g.rockPct) / 100 : 1 - g.clayPct / 100;
      return share === 1 ? 1 : Math.max(Math.min(share, 1), HABITAT_FLOOR);
    };
  };
}

/**
 * The shape of the land beside the trail that a species' own sources tie it
 * to (profile land.likes and land.avoids: ridge, valley, rockFace, sunny,
 * flat; research thread, 26 Dec). Shares come from trailLand, measured from
 * the NSW 5 m ground model by scripts/spot-habitat/landform.py. A walk with
 * none of the liked land beside it keeps LAND.floor of its search time, rising
 * to full once LAND.full of the walk is beside it; avoided land cuts up to
 * LAND.avoid. That is then set against the species' median walk, so a walk
 * with more of its land than usual lifts (up to LAND.cap) and one with less
 * cuts. Species that follow water already score on the water beside the
 * trail, so their likes are not counted twice; their avoids still are.
 * Species with no land field, and walks never measured, stay at 1 (unknown,
 * never zero). All three numbers are judgement calls: the held-out check
 * (docs/research/spot-habitat.md) found records sit only somewhat more on
 * liked land (weighted AUC 0.6), so the effect is kept gentle.
 */
export const LAND = { floor: 0.6, full: 0.4, avoid: 0.4, cap: 1.5 };

/**
 * @param {Record<string, number>|null} [usual]  Each species' median walk, worked out before from every
 *   spot in the app, when only some of them are here (src/areas.js). usual() on the result gives it.
 * @returns {((spotId: string) => (speciesId: string) => number) & { usual: () => Record<string, number> }}
 */
export function landShare(checks = [], routes = [], profiles = [], water = () => null, usual = null) {
  const land = new Map(profiles.filter((p) => p.land && (p.land.likes?.length || p.land.avoids?.length)).map((p) => [p.id, p.land]));
  const main = new Map(routes.map((r) => [r.id, (r.options || []).find((o) => o.pick === 'main')?.id]));
  const at = new Map();
  for (const c of checks) {
    const o = c.options.find((x) => x.id === main.get(c.id)) ?? c.options[0];
    if (o?.trailLand) at.set(c.id, o.trailLand);
  }
  const raw = (t, l, id) => {
    let f = 1;
    if (l.likes?.length && !water(id)) {
      const liked = Math.max(...l.likes.map((k) => t[k] ?? 0)) / 100;
      f *= LAND.floor + (1 - LAND.floor) * Math.min(1, liked / LAND.full);
    }
    if (l.avoids?.length) f *= 1 - LAND.avoid * (Math.max(...l.avoids.map((k) => t[k] ?? 0)) / 100);
    return f;
  };
  // A typical walk keeps its chance: each species is scored against its median
  // walk, so better land lifts and poorer land cuts, and the chance shown stays
  // a real chance rather than drifting down everywhere (most walks have little
  // rock face, for example).
  const typical = new Map(Object.entries(usual ?? {}));
  const median = (id, l) => {
    if (!typical.has(id)) {
      const v = [...at.values()].map((t) => raw(t, l, id)).sort((a, b) => a - b);
      typical.set(id, v.length ? v[Math.floor(v.length / 2)] : 1);
    }
    return typical.get(id);
  };
  const share = (spotId) => {
    const t = at.get(spotId);
    return (id) => {
      const l = t && land.get(id);
      if (!l) return 1;
      return Math.min(raw(t, l, id) / median(id, l), LAND.cap);
    };
  };
  return Object.assign(share, { usual: () => Object.fromEntries([...land].map(([id, l]) => [id, median(id, l)])) });
}

/**
 * Fire, by species (27 Dec, Lucas: count it for species with a preference from
 * recently burnt to long unburnt). Profiles carry the sourced preference
 * (fire.prefers); the walk's history comes from scripts/spot-habitat/fire.py.
 * Only preferences that also held on records count (docs/research/spot-habitat.md,
 * "Fire history in the scores"): of the 12 tested, only these two did, in both
 * the walk test and the walk-by-year test. The rest stay in the data unscored.
 */
export const FIRE_TESTED = new Set(['copper-tailed-skink', 'eastern-banjo-frog']);
/** Years since a fire still counted as recent, and by when the walk counts as long unburnt; the least a walk keeps (judgement calls). */
export const FIRE = { recentYears: 5, longYears: 20, floor: 0.7, cap: 1.5 };

/**
 * @param {Record<string, number>|null} [usual]  As for landShare, by preference, for this year.
 * @returns {((spotId: string) => (speciesId: string) => number) & { usual: () => Record<string, number> }}
 */
export function fireShare(checks = [], routes = [], profiles = [], year = new Date().getFullYear(), usual = null) {
  const pref = new Map(profiles.filter((p) => FIRE_TESTED.has(p.id) && ['recent', 'long-unburnt'].includes(p.fire?.prefers)).map((p) => [p.id, p.fire.prefers]));
  const main = new Map(routes.map((r) => [r.id, (r.options || []).find((o) => o.pick === 'main')?.id]));
  const since = new Map();
  for (const c of checks) {
    const f = (c.options.find((x) => x.id === main.get(c.id)) ?? c.options[0])?.fire;
    if (!f) continue;
    // Outside parks, no fire on the map is unknown, never long unburnt.
    if (f.lastSeason) since.set(c.id, year - Number(f.lastSeason.slice(0, 4)));
    else if (f.parkPct >= 50) since.set(c.id, FIRE.longYears);
  }
  const ramp = (y) => Math.min(1, Math.max(0, (y - FIRE.recentYears) / (FIRE.longYears - FIRE.recentYears)));
  const raw = (y, p) => (p === 'recent' ? 1 - (1 - FIRE.floor) * ramp(y) : FIRE.floor + (1 - FIRE.floor) * ramp(y));
  const typical = new Map(Object.entries(usual ?? {}));
  const median = (p) => {
    if (!typical.has(p)) {
      const v = [...since.values()].map((y) => raw(y, p)).sort((a, b) => a - b);
      typical.set(p, v.length ? v[Math.floor(v.length / 2)] : 1);
    }
    return typical.get(p);
  };
  const share = (spotId) => {
    const y = since.get(spotId);
    return (id) => {
      const p = pref.get(id);
      if (!p || y === undefined) return 1;
      return Math.min(raw(y, p) / median(p), FIRE.cap);
    };
  };
  return Object.assign(share, { usual: () => Object.fromEntries([...new Set(pref.values())].map((p) => [p, median(p)])) });
}

/** Separate visits that show a water species is found at a walk whatever the map says about water there. */
export const WATER_VISITS = 2;

/**
 * The water share after the visits that found the species within 300 m of
 * the walk: never below 1 - (1 - lift)^visits once there are WATER_VISITS or
 * more (27 Dec). Maps miss roadside drains, soaks and seeps. Held out on
 * Sydney walks: frogs with 2 or more visits before 2021 were recorded again
 * from 2023 at 82% of walks with almost no mapped water and 87% of walks with
 * plenty; after 1 visit, 37% against 68%, so one find does not count.
 */
export const waterAfterVisits = (share, visits = 0, lift = 0) => (visits >= WATER_VISITS ? Math.max(share, 1 - Math.pow(1 - lift, visits)) : share);

/** Lowest bush factor (judgement call): a walk with almost no bush around it still gets some search time. */
export const BUSH_FLOOR = 0.1;

/**
 * Bush around the walk (27 Dec 2026, after Lucas saw Duck River, a strip of
 * park in the suburbs, top the day list). For a species whose profile carries
 * `bush` (fitted on Sydney walks with effort held constant, kept only where it
 * held up on later years: scripts/fit-bush-cover/fit.py), search time is
 * multiplied by exp(slope x (share - ref)), the share being bush within 1 km of
 * the main walk (spot-habitat bushCover.m1000, scripts/spot-habitat/cover.py)
 * and ref the median share where the species was recorded. Never above 1: a
 * species recorded more in built-up places is never lifted there, because those
 * records follow people. Never below BUSH_FLOOR. Unmeasured walks are unknown: 1.
 * @returns {(spotId: string) => (speciesId: string) => number}
 */
export function coverShare(checks = [], routes = [], profiles = []) {
  const fit = new Map(profiles.filter((p) => p.bush).map((p) => [p.id, p.bush]));
  const main = new Map(routes.map((r) => [r.id, (r.options || []).find((o) => o.pick === 'main')?.id]));
  const share = new Map();
  for (const c of checks) {
    const o = c.options.find((x) => x.id === main.get(c.id)) ?? c.options[0];
    if (o?.bushCover) share.set(c.id, o.bushCover.m1000 / 100);
  }
  return (spotId) => {
    const c = share.get(spotId);
    return (id) => {
      const f = fit.get(id);
      if (!f || c === undefined) return 1;
      return Math.min(1, Math.max(BUSH_FLOOR, Math.exp(f.slope * (c - f.ref))));
    };
  };
}

/**
 * Big bush first (Lucas, 1 Jan 2027: "big bush bias"). `power`: how hard the
 * score out of 100 falls as the natural land around a walk shrinks: score x share ^ power.
 * Studies of bush cut off inside towns find fewer kinds of animal in smaller
 * patches, above all snakes; across 207 sets of patches the middle figure was 0.22
 * for all and 0.27 for patches surrounded by town (Matthews et al. 2015, all
 * back-boned animals, not only reptiles and frogs). 0.4 is his pick from three
 * sizes, harder than that: a judgement call. `floor`: the least counted.
 */
export const BIG_BUSH = Object.freeze({ power: 0.4, floor: 0.02 });

/**
 * How much natural habitat is around a walk option: { share, natural, joined },
 * each 0 to 1 of the dry land within 3 km, or null when it was never measured.
 * Natural is any kind of potential habitat, open arid country too, never towns,
 * farmland or plantations (scripts/spot-habitat/cover.py). `joined` is the part
 * joined up with the walk; `share`, what the score uses, counts cut-off pieces
 * half. That mix at 3 km told finds near Sydney apart best of 500 m to 10 km.
 */
export function bushAround(option) {
  const c = option?.bushCover;
  if (c?.natural3000 === undefined || c.joined3000 === undefined) return null;
  return { share: (c.natural3000 + c.joined3000) / 200, natural: c.natural3000 / 100, joined: c.joined3000 / 100 };
}

const UNMEASURED = Object.freeze({ share: null, natural: null, joined: null });

/** What each spot's score out of 100 is multiplied by for the natural land around its main walk: bushAround's numbers and `factor`, 1 where it is unknown. */
export function bigBush(checks = [], routes = []) {
  const main = new Map(routes.map((r) => [r.id, (r.options || []).find((o) => o.pick === 'main')?.id]));
  const at = new Map(checks.map((c) => [c.id, bushAround(c.options.find((x) => x.id === main.get(c.id)) ?? c.options[0])]));
  return (spotId) => {
    const around = at.get(spotId) ?? UNMEASURED;
    return { ...around, factor: around.share === null ? 1 : Math.pow(Math.max(BIG_BUSH.floor, around.share), BIG_BUSH.power) };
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
 * or cleared land, or runs below a pollution source the EPA lists (27 Dec). The
 * clean-water frogs breed in small creeks and soaks, so the state of the big
 * creek does not decide it. False when no small creek is mapped: nothing is
 * known, so nothing changes. The two counts can overlap (a creek below a tip
 * that also takes street runoff), so a creek is only taken off the clean ones
 * once the sources reach more creeks than were already not clean.
 */
export function noCleanHeadwater(check) {
  const h = (check?.options ?? []).map((o) => ({ ...o.headwaters, hit: o.pollution?.smallHit ?? 0 }));
  const clean = (x) => x.wideClean - Math.max(0, x.hit - (x.wide - x.wideClean));
  return h.some((x) => x.wide > 0) && h.every((x) => clean(x) <= 0);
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

const an = (s) => (/^[aeiou]/i.test(s) ? `an ${s}` : `a ${s}`);

/**
 * Known pollution for one route option: what the state's authority lists beside the walk or
 * upstream of its creek (scripts/spot-habitat/pollution.py), and published
 * tests that found the creek affected. A listing is not a reading of the
 * water, and no listing is not a clean result, so the wording says neither.
 * PFAS sites are listed without a warning: at the ones near our walks the EPA
 * says the levels found need no care beyond its advice on eating fish.
 * @returns {{warning: string|null, items: {text: string, url: string, warn: boolean}[]}|null} null when it was never checked
 */
export function pollutionView(check, optionId, tests = [], state = STATES.NSW) {
  const o = check?.options.find((x) => x.id === optionId) ?? check?.options[0];
  if (!o?.pollution) return null;
  const words = state.pollution;
  const items = o.pollution.sources.map((s) => {
    const what = s.kind === 'pfas' ? `the PFAS investigation site ${s.place}` : `${an(s.kind === 'contaminated' ? `${words.contaminated} (${s.what})` : s.what)} at ${s.place}`;
    const text = s.besideM != null ? `This walk passes ${what}` : `${s.creek ?? 'A creek here'} runs below ${what}, about ${Math.max(s.km, 0.1)} km upstream`;
    return { text, warn: s.warn, url: s.url ?? (s.kind === 'contaminated' ? words.sites : words.licences) };
  });
  const bad = tests.filter((t) => t.result === 'affected' && t.spots.includes(check.id));
  const lines = [...items.filter((x) => x.warn).map((x) => x.text), ...bad.map((t) => `${t.creek} tested below natural quality (${t.when})`)];
  return { warning: lines.length ? `${lines.join('. ')}. Keep out of the water and wash your hands after.` : null, items, link: words.link,
    note: `${items.length ? 'A listing is not a reading of the water.' : o.pollution.unknown ? words.unknown ?? `No public list of pollution sources was found for ${state.name}, so this is unknown.` : words.none} ${words.gaps}` };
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
  // Worked out once per spot, latitude first: every spot is compared with every other.
  let near;
  const nearby = () => (near ??= spots.filter((s) => Math.abs(s.location.lat - spot.location.lat) * 110 <= limits.recordKm && s.id !== spot.id && km(s.location, spot.location) <= limits.recordKm));
  // Creeks and rock walls are often too small for the vegetation map, so a
  // mapped creek within 300 m or sandstone under the route also counts.
  // Grassy woodland split off woodland-ridge on 26 Dec 2026 (SVTM Grassy
  // Woodlands): a zone researched as woodland where the map now says grassy
  // woodland is still woodland. The same goes for mallee and dry inland
  // woodland (SVTM Semi-arid Woodlands), its own zone since 27 Dec 2026.
  const present = (h) => mapped(h) >= limits.habitatPct
    || (h === 'woodland-ridge' && mapped('woodland-ridge') + mapped('grassy-woodland') + mapped('mallee-woodland') >= limits.habitatPct)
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
      if (!species.get(id)?.threatened && !has(spot) && !nearby().some(has)) add('no-records', id, `${id} has no record here or at any spot within ${limits.recordKm} km`);
    }
  }
  return out;
}

/** Problems with no written reason. */
export const unsettled = (found, reviewed = []) => found.filter((p) => !reviewed.some((r) => r.issue === p.issue && (!r.item || r.item === p.item)));
