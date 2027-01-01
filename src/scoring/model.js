// Herp Finder scoring model: the chance of finding each species tonight.
// Pure functions, no DOM and no network. See docs/research/scoring-model.md.
//
// For species s at a spot on a night:
//
//   P(find s) = presence x (1 - (1 - p2) ^ (activity x detection x hours / 2))
//
//   presence   chance s lives in the habitat the walk covers (occupancy,
//              MacKenzie et al. 2002), from how well that habitat suits s
//              across the region. Sightings only say s lives in the area.
//   p2         chance of finding s in 2 hours of searching on a perfect night
//              where it lives (base detection, per species, learnt over time).
//   activity   season x weather multipliers, each 0 to 1 (log-link model,
//              as in Lardner et al. 2016), from data/scoring-model.json.
//   detection  conditions that hide animals without changing activity
//              (wind, heavy rain, bright moon).
//   hours      search effort. Exposure adds up, so 4 hours on a half-good
//              night equals 2 hours on a perfect one (Royle & Nichols 2003).
//
// Because activity and detection never exceed 1, tonight can never beat the
// spot's best-day chance (Lucas's rule: a good night cannot lift a spot above
// its habitat).
import { afterVisits } from './fidelity.js';
import { walkRate } from './learn.js';
import { CLEAN_WATER_FROGS } from '../spot-habitat.js';

export const HABITAT_USE = { likely: 0.9, possible: 0.6, occasional: 0.3 };
/** The word for a presence, cut midway between the values above. */
export const labelFor = (psi) => (psi >= 0.75 ? 'likely' : psi >= 0.45 ? 'possible' : 'occasional');
export const NIGHT_GROUPS = ['frogs', 'snakes', 'geckos'];
export const DEFAULT_HOURS = 2;
/** Smallest presence a species added from habitat needs to be listed (judgement call). */
export const MIN_ESTIMATE = 0.05;

/** Piecewise straight-line curve, flat beyond the ends. */
export function curve(points, x) {
  if (x === null || x === undefined || Number.isNaN(x)) return null;
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x0, y0] = points[i - 1];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return points[points.length - 1][1];
}

let seasonDay = { date: null, i0: 0, f: 0 }; // the last date worked out: a night asks for every species
/**
 * Season multiplier for a date from 12 monthly values (each centred mid-month),
 * interpolated around the year so 31 Dec and 1 Jan sit together.
 */
export function seasonOn(months, date) {
  if (seasonDay.date !== date) seasonDay = { date, ...monthsAt(date) };
  const { i0, f } = seasonDay;
  const a = months[((i0 % 12) + 12) % 12];
  const b = months[(((i0 + 1) % 12) + 12) % 12];
  return a + (b - a) * f;
}
/** Where a date sits between two mid-months: the month before it and how far past. */
function monthsAt(date) {
  const d = new Date(`${date}T12:00:00Z`);
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  const len = (Date.UTC(d.getUTCFullYear() + 1, 0, 1) - start) / 86400000;
  const pos = (((d - start) / 86400000 + 0.5) / len) * 12 - 0.5; // 0 = mid Jan
  const i0 = Math.floor(pos);
  return { i0, f: pos - i0 };
}

/**
 * How tonight's weather sits for one group.
 * @returns {{activity: number, detection: number, factors: object[], vetoes: object[]}}
 */
export function groupConditions(groupModel, inputs) {
  let activity = 1;
  let detection = 1;
  const factors = groupModel.factors.map((f) => {
    const value = inputs[f.input];
    const raw = curve(f.points, value);
    // Missing weather never scores as perfect: it is shown as unknown and
    // costs nothing, so the score leans on season and habitat.
    const mult = raw === null ? 1 : raw;
    if (f.affects === 'detection') detection *= mult;
    else activity *= mult;
    return { key: f.key, label: f.label, input: f.input, value: value ?? null, multiplier: round2(mult), low: Math.min(...f.points.map((p) => p[1])), missing: raw === null, points: f.points, affects: f.affects, judgementCall: f.judgementCall, evidence: f.evidence, why: f.why };
  });
  const vetoes = groupModel.vetoes
    .filter((v) => inputs[v.input] !== null && inputs[v.input] !== undefined && inputs[v.input] > v.above)
    .map((v) => ({ id: v.id, label: v.label, value: inputs[v.input], why: v.why }));
  return { activity, detection, factors, vetoes };
}

/**
 * How good the weather is for a group, as one number: activity x detection,
 * less 1 when over a safety limit. For comparing many hours without the working.
 */
export function weatherFit(groupModel, inputs) {
  let activity = 1;
  let detection = 1;
  for (const f of groupModel.factors) {
    const mult = curve(f.points, inputs[f.input]) ?? 1;
    if (f.affects === 'detection') detection *= mult;
    else activity *= mult;
  }
  const over = groupModel.vetoes.some((v) => inputs[v.input] !== null && inputs[v.input] !== undefined && inputs[v.input] > v.above);
  return activity * detection - (over ? 1 : 0);
}

/** The guild a species belongs to within its group, or null. */
export function guildOf(groupModel, speciesId) {
  return (groupModel.guilds ?? []).find((g) => g.species.includes(speciesId)) ?? null;
}

/**
 * A group model with a guild's factors swapped in: a guild factor replaces the
 * group factor with the same key, or is added. Group vetoes still apply.
 */
export function guildModel(groupModel, guild) {
  const own = new Map(guild.factors.map((f) => [f.key, f]));
  const factors = groupModel.factors.map((f) => own.get(f.key) ?? f);
  for (const f of guild.factors) if (!groupModel.factors.some((x) => x.key === f.key)) factors.push(f);
  return { ...groupModel, factors };
}

/** A spot searched only from the car. */
export const cruiseOnly = (spot) => Boolean(spot.methods?.length) && spot.methods.every((m) => m === 'road-cruise');

/**
 * How readily a species is found per hour from a slow car, against on foot
 * (1 = the same). From the group's `cruise` block in data/scoring-model.json;
 * 1 for a walk or a group without one.
 */
export function cruiseRate(groupModel, speciesId, spot) {
  if (!groupModel?.cruise || !cruiseOnly(spot)) return 1;
  return (groupModel.cruise.species.find((x) => x.ids.includes(speciesId)) ?? groupModel.cruise).rate;
}

/**
 * Frogs shown to breed in brackish water, so tidal edges are not held against
 * them. Common Eastern Froglet: eggs laid in brackish water, tadpoles reach
 * metamorphosis at up to 5 ppt (Hopkins et al. 2020). Green and Golden Bell
 * Frog: tadpoles survive 16% seawater (Kearney et al. 2012). Seawater is about
 * 35 ppt, so open mangrove creeks are still poor even for these.
 */
// Striped Marsh Frog: in a pond beside a coastal lagoon at about 6 ppt (Hopkins 2020, Table 1, read in full; research thread 29 Dec 2026).
export const SALT_TOLERANT = new Set(['common-eastern-froglet', 'green-and-golden-bell-frog', 'striped-marsh-frog']);

/** Lowest presence for a species someone has recorded in this bush (within 5 km). Judgement call. */
export const IN_AREA = 0.35;
/** The most that searching nearby and finding nothing may cut the odds by. Judgement call. */
export const BLANK_FLOOR = 0.5;

/**
 * Chance the species uses the habitat this spot's walk covers.
 *
 * Habitat decides (Lucas, 25 Dec 2026): sightings gather around houses, roads
 * and trails, and one find says little about finding an animal on the same spot
 * again. So the base is how well the habitat suits the species across the whole
 * region, the same for every spot with that habitat. Sightings near a spot only
 * say the species lives in this bush. How many there are, how recent, and
 * whether they fall in the spot's own circle or a neighbour's never matters.
 *
 * @param {string} likelihood  Best zone likelihood for the species at the spot. Used
 *                             only when the region has no habitat rate: most labels
 *                             were set from record counts.
 * @param {{allTime?: number}} local  Local research-grade records of the species.
 * @param {number} herpTotal   All herp records in the same radius (search effort).
 * @param {number} share       The species' share of herp records region-wide.
 * @param {boolean} [obscured] Threatened species: iNaturalist hides their exact
 *                             places, so a blank nearby proves nothing.
 * @param {number|null} [rate] Habitat rate across the region (habitat-prior.js).
 * @param {boolean} [near]     Recorded at another spot within 5 km.
 * @param {number} [known]     Threatened species: how likely published surveys of this park make it (park-species.mjs knownHere()).
 */
export function presence(likelihood, local = {}, herpTotal = 0, share = 0, obscured = false, rate = null, near = false, known = 0) {
  const h = HABITAT_USE[likelihood] ?? 0;
  if (obscured) {
    // Threatened: iNaturalist shifts their public positions by up to tens of
    // km, so counts in a 1 to 2 km circle are not local and neither lift nor
    // lower them (23 Dec). The researched label or the habitat rate decides,
    // the same for neighbouring spots of the same habitat, unless surveys of
    // this very park say more.
    const psi = Math.max(h, rate ?? 0);
    return known > psi ? { psi: known, landscape: 1, habitat: h, basis: 'published' } : { psi, landscape: 1, habitat: h, basis: 'obscured' };
  }
  const prior = rate ?? h;
  if ((local.allTime ?? 0) > 0 || near) {
    return { psi: Math.max(prior, rate === null ? 0 : IN_AREA), landscape: 1, habitat: h, basis: (local.allTime ?? 0) > 0 ? 'record' : 'near' };
  }
  // Nobody has logged it in this bush. Each herp record nearby was a chance to
  // (target-group effort, Phillips et al. 2009), but people search the edges,
  // not the bush, so a blank at most halves the odds.
  const missed = Math.max(BLANK_FLOOR, Math.pow(1 - Math.min(0.5, share), herpTotal));
  const psi = (prior * missed) / (prior * missed + (1 - prior));
  return { psi, landscape: prior ? psi / prior : 1, habitat: h, basis: herpTotal ? 'no-record' : 'unsurveyed' };
}

/** Chance of finding a species in `hours` of search with exposure `x` (0 to 1). */
export function findChance(psi, p2, exposure, hours = DEFAULT_HOURS) {
  const p = Math.min(0.999, Math.max(0, p2));
  return psi * (1 - Math.pow(1 - p, (exposure * hours) / 2));
}

/** Chance of at least one of several independent finds. */
export const anyOf = (ps) => 1 - ps.reduce((acc, p) => acc * (1 - p), 1);

/**
 * Score one spot for one night.
 * @param {object} args
 * @param {object} args.spot            Spot record from data/spots.json.
 * @param {Map<string, object>} args.groupModels  Group id to scoring-model record.
 * @param {Map<string, object>} args.profiles     Species id to activity profile.
 * @param {Record<string, object>} args.inputs    Group id to nightInputs() result (null: no forecast).
 * @param {string} args.date            Local date of the evening.
 * @param {Record<string, {allTime: number, last90: number}>} [args.local]  Local records per species.
 * @param {number} [args.herpTotal]     All local herp records (same radius).
 * @param {number} [args.hours]         Search hours.
 * @param {object} [args.calibration]   From learnFromWalks(): find rate multipliers from Lucas's own walks.
 * @param {object} [args.mix]            Habitat along the spot's route ({zone: percent}), for what his walks say about habitat.
 * @param {Set<string>} [args.threatened] Species ids whose iNaturalist records are obscured.
 * @param {object} [args.habitat]       buildHabitatPrior() result: what similar habitat nearby supports.
 * @param {boolean} [args.runoff]       Every small creek nearby takes street runoff (spot-habitat.js runoffSpots()).
 * @param {(speciesId: string) => number} [args.searched] Share of the walk worth searching for a species (feasibility.js searchedShare()).
 * @param {Map<string, string>} [args.speciesGroup]  Species id to group, for species added from habitat.
 * @param {(speciesId: string) => ({factor: number, daysAgo: number}|null)} [args.recent] Fresh finds beside the walk (recent.js recentAt()).
 * @param {object[]} [args.listed]       spotSpecies() for this spot, when it is already worked out.
 */
export function scoreSpot({ spot, groupModels, profiles, inputs, date, local = {}, herpTotal = 0, hours = DEFAULT_HOURS, calibration = null, threatened = new Set(), habitat = null, speciesGroup = null, mix = null, runoff = false, searched = null, recent = null, lift = null, listed = spotSpecies({ spot, profiles, local, herpTotal, threatened, habitat, speciesGroup, runoff, lift }) }) {
  const groups = {};
  for (const { t, pres } of listed) {
    const gm = groupModels.get(t.group);
    const prof = profiles.get(t.speciesId);
    if (!gm) continue;
    if (!groups[t.group]) {
      const cond = inputs?.[t.group] ? groupConditions(gm, inputs[t.group]) : null;
      groups[t.group] = { id: t.group, label: gm.label, conditions: cond, window: inputs?.[t.group]?.window ?? null, guilds: {}, species: [] };
    }
    const g = groups[t.group];
    // Species with their own weather response (a guild) use its curves.
    const guild = guildOf(gm, t.speciesId);
    let cond = g.conditions;
    if (guild && cond) {
      g.guilds[guild.id] ??= { id: guild.id, label: guild.label, conditions: groupConditions(guildModel(gm, guild), inputs[t.group]) };
      cond = g.guilds[guild.id].conditions;
    }
    const season = seasonOn(prof.season, date);
    const k = walkRate(calibration, t.group, t.speciesId, mix);
    // Base rates are for searching on foot; a drive finds some species less
    // readily and some more.
    const drive = cruiseRate(gm, t.speciesId, spot);
    // Time spent beside houses finds bush animals no faster than not searching.
    const share = searched ? searched(t.speciesId) : 1;
    // Someone found it beside this walk lately: searching finds it a little faster.
    const fresh = recent ? recent(t.speciesId) : null;
    const base = 1 - Math.pow(1 - prof.p2, drive * share * (fresh?.factor ?? 1));
    const p2 = 1 - Math.pow(1 - base, k);
    const vetoed = cond?.vetoes.length > 0;
    const weather = cond ? cond.activity * cond.detection : 1;
    // Past a safety limit the night still scores what the weather does to the
    // animals; the limit only warns (Lucas, 29 Dec 2026: "dont make them 0").
    const exposure = season * weather;
    g.species.push({
      speciesId: t.speciesId,
      likelihood: t.likelihood,
      zone: t.zone,
      guild: guild?.id ?? null,
      presence: round2(pres.psi),
      presenceBasis: t.inferred && pres.basis !== 'record' ? 'habitat-estimate' : pres.basis,
      inferred: Boolean(t.inferred),
      // Four decimals: a tree frog's rate from a car is small, and saved nights are rebuilt from this.
      p2: Math.round(p2 * 1e4) / 1e4,
      cruise: drive,
      // Shown as "from your walks": the find rate they set, and the chance without them.
      walkRate: round2(k),
      walkEvidence: calibration?.evidence?.[t.speciesId] ?? null,
      ...(fresh ? { recent: { daysAgo: fresh.daysAgo, factor: round2(fresh.factor) } } : {}),
      without: findChance(pres.psi, base, exposure, hours),
      season: round2(season),
      weather: round2(weather),
      today: findChance(pres.psi, p2, exposure, hours),
      bestDay: findChance(pres.psi, p2, 1, hours)
    });
  }

  for (const g of Object.values(groups)) {
    g.species.sort((a, b) => b.today - a.today);
    g.today = anyOf(g.species.map((s) => s.today));
    g.bestDay = anyOf(g.species.map((s) => s.bestDay));
    g.expected = g.species.reduce((a, s) => a + s.today, 0);
  }
  const night = NIGHT_GROUPS.filter((id) => groups[id]).map((id) => groups[id]);
  const all = night.flatMap((g) => g.species);
  return {
    spotId: spot.id,
    date,
    hours,
    groups,
    today: anyOf(all.map((s) => s.today)),
    bestDay: anyOf(all.map((s) => s.bestDay)),
    expected: all.reduce((a, s) => a + s.today, 0),
    // Safety vetoes from the night groups, or from the day for a day-only spot (audit, 22 Dec).
    // dayVetoes are the day's own.
    vetoes: [...new Map((night.length ? night : [groups.dusk].filter(Boolean)).flatMap((g) => g.conditions?.vetoes ?? []).map((v) => [v.id, v])).values()],
    dayVetoes: groups.dusk?.conditions?.vetoes ?? [],
    forecast: Boolean(inputs)
  };
}

/**
 * The species a spot can hold and how likely each is to live there: the half of
 * a score that no weather or date changes, so Plan works it out once per spot,
 * not once per day. Arguments as scoreSpot().
 * @returns {{ t: object, pres: ReturnType<typeof presence> }[]}
 */
export function spotSpecies({ spot, profiles, local = {}, herpTotal = 0, threatened = new Set(), habitat = null, speciesGroup = null, runoff = false, lift = null }) {
  // Best likelihood per species and group across the spot's zones.
  const targets = new Map();
  for (const zone of spot.zones) {
    for (let t of zone.targets) {
      // Tidal water: frogs need fresh water, so a frog listed on a tidal zone
      // counts as occasional at most, unless it is shown to breed in brackish
      // water (SALT_TOLERANT).
      if (zone.tidal && t.group === 'frogs' && !SALT_TOLERANT.has(t.speciesId) && HABITAT_USE[t.likelihood] > HABITAT_USE.occasional) t = { ...t, likelihood: 'occasional' };
      if (zone.tidal && t.group === 'frogs') t = { ...t, tidal: true };
      // Clean-water frogs where every small creek takes runoff: occasional at
      // most, and no habitat rate lifts them.
      if (runoff && CLEAN_WATER_FROGS.has(t.speciesId) && HABITAT_USE[t.likelihood] > HABITAT_USE.occasional) t = { ...t, likelihood: 'occasional' };
      // A species whose profile says it needs sandstone, rock, sandy ground or
      // running water, where the spot's geology and creek maps show none:
      // occasional at most, and no habitat rate lifts it (habitat-prior.js lacks()).
      if (habitat?.lacks?.(t.speciesId) && HABITAT_USE[t.likelihood] > HABITAT_USE.occasional) t = { ...t, likelihood: 'occasional' };
      // Cruise roads behind a gate that locks around dark are scored on the
      // dusk group alone, so they never rank for the night. Walks are scored
      // as normal (Lucas, 22 Dec).
      if (spot.openHoursOnly && t.group !== 'dusk') continue;
      const key = `${t.group}:${t.speciesId}`;
      const prev = targets.get(key);
      if (!prev || HABITAT_USE[t.likelihood] > HABITAT_USE[prev.likelihood]) targets.set(key, { ...t, zone: zone.name, habitat: zone.habitat });
    }
  }
  // Species that similar habitat supports but the spot's list lacks (its list
  // comes from its own few records): added as estimates, from its researched
  // zones and the habitat mapped along its route, then weighed down by however
  // much searching nearby found nothing.
  const habitats = habitat?.habitatsOf ? habitat.habitatsOf(spot) : spot.zones.map((z) => z.habitat);
  // Habitats a frog estimate can come from: every one except those that only
  // appear on tidal zones.
  const freshHabitats = new Set(habitats.filter((h) => !spot.zones.some((z) => z.habitat === h) || spot.zones.some((z) => z.habitat === h && !z.tidal)));
  if (habitat && speciesGroup) {
    for (const h of habitats) {
      const zone = spot.zones.find((z) => z.habitat === h)?.name ?? 'Mapped along the route';
      for (const x of habitat.pool(h)) {
        const group = speciesGroup.get(x.speciesId);
        if (!group || (spot.openHoursOnly && group !== 'dusk')) continue;
        if (group === 'frogs' && !freshHabitats.has(h)) continue;
        if (runoff && CLEAN_WATER_FROGS.has(x.speciesId)) continue;
        const key = `${group}:${x.speciesId}`;
        if (!targets.has(key)) targets.set(key, { speciesId: x.speciesId, group, likelihood: 'possible', zone, habitat: h, inferred: true });
      }
    }
  }
  // Found beside the walk (public records within 300 m, separate visits) but
  // missing from its list: it lives here whatever the zones say, so it is
  // listed as possible, from the record (27 Dec, the check of chances against
  // real finds found 35 such finds unlisted). Never threatened species: their
  // records are hidden and never counted as visits.
  if (speciesGroup) {
    for (const [id, rec] of Object.entries(local)) {
      if (!(rec?.visits > 0) || threatened.has(id)) continue;
      const group = speciesGroup.get(id);
      if (!group || (spot.openHoursOnly && group !== 'dusk')) continue;
      const key = `${group}:${id}`;
      const prev = targets.get(key);
      if (!prev) targets.set(key, { speciesId: id, group, likelihood: 'possible', zone: 'Found beside the walk', habitat: null, recorded: true });
      else if (prev.inferred) targets.set(key, { ...prev, inferred: false, recorded: true });
    }
  }
  // Threatened animals that published surveys place in this park, where the
  // walk has their habitat and ground (31 Dec 2026). Their iNaturalist places
  // are hidden, so nothing above can add them.
  const knownAt = (id, group) => {
    const chance = habitat?.known?.get(id) ?? 0;
    if (!chance || habitat.lacks?.(id) || (runoff && CLEAN_WATER_FROGS.has(id))) return 0;
    return habitats.some((h) => habitat.uses(h, id) && (group !== 'frogs' || freshHabitats.has(h))) ? chance : 0;
  };
  if (speciesGroup) {
    for (const id of habitat?.known?.keys() ?? []) {
      const group = speciesGroup.get(id);
      const key = `${group}:${id}`;
      if (!group || targets.has(key) || (spot.openHoursOnly && group !== 'dusk') || !knownAt(id, group)) continue;
      const h = habitats.find((x) => habitat.uses(x, id) && (group !== 'frogs' || freshHabitats.has(x)));
      targets.set(key, { speciesId: id, group, likelihood: 'occasional', zone: spot.zones.find((z) => z.habitat === h)?.name ?? 'Mapped along the route', habitat: h, published: true });
    }
  }
  // Prior for a target: the best habitat rate across the spot's habitats.
  const rateFor = (t) => {
    if (!habitat || (runoff && CLEAN_WATER_FROGS.has(t.speciesId))) return null;
    const rs = habitats.map((h) => habitat.rate(h, t.speciesId, Boolean(t.inferred))).filter((r) => r !== null);
    return rs.length ? Math.max(...rs) : null;
  };

  const listed = [];
  for (let t of targets.values()) {
    const prof = profiles.get(t.speciesId);
    if (!prof) continue;
    const r = rateFor(t);
    const secret = threatened.has(t.speciesId);
    const pres = presence(t.inferred || t.published ? null : t.likelihood, local[t.speciesId], herpTotal, prof.share, secret, r, !secret && Boolean(habitat?.near?.(spot, t.speciesId)), secret ? knownAt(t.speciesId, t.group) : 0);
    // Found again and again beside the walk, by different people or on
    // different days: animals that stay put are very likely still there
    // (fidelity.js). Never for hidden threatened records or tidal listings.
    const v = local[t.speciesId]?.visits ?? 0;
    if (v && !secret && !t.tidal && lift) pres.psi = afterVisits(pres.psi, v, lift(t.speciesId));
    // Listed only on salt water: never above its (capped) label.
    if (t.tidal) pres.psi = Math.min(pres.psi, HABITAT_USE[t.likelihood]);
    // The label shown follows the habitat, not the count of records behind it.
    if ((!secret && !t.tidal && r !== null) || pres.basis === 'published') {
      const word = labelFor(pres.psi);
      if (word !== t.likelihood) t = { ...t, likelihood: word };
    }
    // A habitat estimate too faint to matter is left off the list.
    if (t.inferred && pres.basis !== 'record' && pres.psi < MIN_ESTIMATE) continue;
    listed.push({ t, pres });
  }
  return listed;
}

/** A 0 to 10 display score with one decimal: 10 only for a certain find. */
export const toTen = (p) => Math.floor(p * 100) / 10;

const round2 = (x) => Math.round(x * 100) / 100;

/**
 * Rank scored spots for the map and Tonight list.
 * @param {object[]} rows   [{spot, score}] where score is from scoreSpot().
 * @param {object} [opts]
 * @param {'night'|'dusk'|'frogs'|'snakes'|'geckos'} [opts.kind]  What to rank on.
 * @param {'walk'|'cruise'} [opts.method]
 * @param {'easy'|'moderate'|'hard'} [opts.difficulty]  Keep spots at or below this level.
 * @param {string} [opts.speciesId]  Rank on one target species.
 * @param {number} [opts.limit]
 */
export function rankSpots(rows, opts = {}) {
  const levels = ['easy', 'moderate', 'hard'];
  const value = ({ score }) => {
    if (opts.speciesId) {
      const s = Object.values(score.groups).flatMap((g) => g.species).filter((x) => x.speciesId === opts.speciesId);
      return s.length ? Math.max(...s.map((x) => x.today)) : 0;
    }
    if (!opts.kind || opts.kind === 'night') return score.today;
    return score.groups[opts.kind]?.today ?? 0;
  };
  return rows
    .filter(({ spot }) => {
      if (opts.method === 'cruise' && !spot.methods.includes('road-cruise')) return false;
      if (opts.method === 'walk' && spot.methods.every((m) => m === 'road-cruise')) return false;
      if (opts.difficulty && spot.difficulty && levels.indexOf(spot.difficulty.level) > levels.indexOf(opts.difficulty)) return false;
      return true;
    })
    .map((row) => ({ ...row, value: value(row) }))
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value || b.score.bestDay - a.score.bestDay)
    .slice(0, opts.limit ?? 25);
}
