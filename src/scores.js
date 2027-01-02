// Scores for the spots the map and Tonight need, scored by src/scoring.
// Same conditions give the same answer on every load (Lucas, 22 Dec):
// - weather: one shared forecast snapshot for all spots (scoring/forecast.js),
//   kept on the phone (scoring/forecast.js), labelled with its time;
// - local records: data/local-records.json, built once a day by a GitHub
//   Action; a spot missing from it is looked up live once;
// - a spot with no forecast or no records is NOT scored (never scored as a
//   perfect night or as zero records), and says why.
// Display stays elsewhere: this only returns rows.
import { breather } from './breathe.js';
import { localDate } from './scoring/live.js';
import { stormLevel } from './scoring/storms.js';
import { nightInputs, timeIndex, windowHours, roughLines } from './scoring/weather.js';
import { DAY_GROUP, groupInputs, hhmm, onlyParts, partChance, partsOf } from './scoring/day.js';
import { sunsetUtc } from './scoring/astro.js';
import { fetchEarly, getSnapshot, gridKey, joinFeeds, keepSnapshot, liveSharedUrl } from './scoring/forecast.js';
import { forecastStore } from './forecast-store.js';
import { localUrls, parseLocal, since90 } from './scoring/local.js';
import { learnFromWalks, mergeLogs, spotMix } from './scoring/learn.js';
import { rankSpots, scoreSpot, spotSpecies } from './scoring/model.js';
import { withoutVeto } from './planner.js';
import { pct } from './scoring/view.js';
import { evening } from './scoring/times.js';
import { siteScore, siteRank, gateWalkInKm } from './scoring/site.js';
import { makeScale, tenOf } from './scoring/scale.js';
import { regionalPriors, regionsOf, notFieldTargets, profileZones, profileNeeds } from './scoring/habitat-prior.js';
import { regionFor, regionalContext } from './scoring/regions.js';
import { excludeSpecies, configureGo, nightOf, setCurrentNight, setScale, setSpotTables, summarise } from './scoring/go.js';
import { kmBetween } from './data.js';
import { visitLift } from './scoring/fidelity.js';
import { runoffSpots, waterShare, waterNeed, habitatShare, landShare, fireShare, coverShare, bigBush, waterAfterVisits } from './spot-habitat.js';
import { searchedShare } from './feasibility.js';
import { timeLeft } from './gate-hours.js';
import { onLocalClock } from './scoring/local-clock.js';
import { stateOf } from './states.js';
import { recentFinds, recentAt } from './scoring/recent.js';
import { kindChance, kindOf } from './animals.js';
import { localRecords } from './frogid-records.js';
import { isLight } from './areas.js';
import { pastWeather } from './recently.js';

const CONCURRENCY = 4;
const DAY_TAXA = ['snake', 'lizard', 'turtle'];

/** The same score with every species at its best-night chance. */
const bestNight = (score) => ({
  ...score,
  today: score.bestDay,
  groups: Object.fromEntries(Object.entries(score.groups).map(([id, g]) => [id, { ...g, today: g.bestDay, species: g.species.map((s) => ({ ...s, today: s.bestDay })) }]))
});

/** Local records from the daily file, as scoreSpot() wants them. */
export function recordsFromFile(rec) {
  if (!rec) return null;
  return { local: Object.fromEntries(rec.species.map((x) => [x.id, { allTime: x.allTime, last90: x.last90, visits: x.visits ?? 0 }])), herpTotal: rec.herpTotal, asOf: rec.asOf };
}

/**
 * @param {object} data   Loaded datasets (needs scoring-model, activity-profiles, walk-logs, species).
 * @param {object} [opts] { bring: (spots) -> loads their areas and calls grow() (src/areas.js), fetcher, date, walks: walks logged on this phone, repoWalks: which of the app's own walks count here (all by default), learn: false to leave walks out }
 */
export function createScorer(data, opts = {}) {
  const date = opts.date || localDate();
  const fetcher = opts.fetcher || ((u, i) => (i ? fetch(u, i) : fetchEarly(u)));
  const storage = 'storage' in opts ? opts.storage : forecastStore;
  const now = opts.now || (() => Date.now());
  // The shared forecast on the live app (tests and local runs ask Open-Meteo, or pass one in).
  const sharedUrl = 'sharedUrl' in opts ? opts.sharedUrl : liveSharedUrl();
  const groupModels = new Map((data['scoring-model'] || []).map((g) => [g.id, g]));
  const profiles = new Map((data['activity-profiles'] || []).map((p) => [p.id, p]));
  // Learnt once when the app opens, so scores hold still while it is in use.
  const walkLogs = opts.learn === false ? [] : mergeLogs(opts.repoWalks ?? data['walk-logs'] ?? [], opts.walks);
  const learn = (skip = null) => learnFromWalks(walkLogs, { baseP2: (id) => profiles.get(id)?.p2 ?? null, skip });
  let calibration = null;
  try {
    calibration = learn();
  } catch (err) {
    console.warn('[habitat-finder] calibration skipped', err);
  }
  const taxonOf = new Map((data.species || []).map((s) => [s.id, s.taxon]));
  const speciesById = new Map((data.species || []).map((s) => [s.id, s]));
  const threatened = new Set((data.species || []).filter((s) => s.threatened).map((s) => s.id));
  // Spots whose area is loaded (src/areas.js); grow() takes in more. Without areas, all of them.
  const everySpot = data.spots || [];
  const loaded = () => everySpot.filter((s) => !isLight(s));
  let allSpots = loaded();
  // Read from the lists again each time areas join.
  let fileRecords, habitatFor, runoff, fresh, besideHouses, waterAt, ownAt, fireAt, landAt, coverAt, bushAt, accessById, routesById, region, scale;
  const regions = data['regional-profiles'] || [];
  const speciesGroup = new Map((data.species || []).map((s) => [s.id, s.group]));
  const lift = visitLift(data.species || [], data['species-profiles'] || []);
  const waterOf = waterNeed(data['species-profiles'] || [], (id) => speciesGroup.get(id));
  const ephemeral = new Set((data['species-profiles'] || []).filter((p) => p.needs?.ephemeral).map((p) => p.id));
  const brackish = new Set((data['species-profiles'] || []).filter((p) => p.needs?.brackish).map((p) => p.id));
  /** What the scores ask of the lists, for these spots. */
  function readLists(spots) {
    fileRecords = localRecords(data);
    // What similar habitat nearby supports (23 Dec): science first, records refine.
    habitatFor = regionalPriors(spots, new Map([...fileRecords].map(([id, r]) => [id, recordsFromFile(r)])), data.species || [], { exclude: notFieldTargets(data['species-profiles'] || []), zones: profileZones(data['species-profiles'] || []), routes: data.routes || [], hidden: threatened, known: data['known-here'] || [], regions: data['regional-profiles'] || [], ranges: data['species-ranges'] || [], checks: data['spot-habitat'] || [], needs: profileNeeds(data['species-profiles'] || []), everywhere: data.everySpot?.everywhere });
    runoff = runoffSpots(data['spot-habitat'] || []);
    // Finds beside a walk in the last month or two (scoring/recent.js).
    fresh = recentFinds(data.sightings || [], threatened);
    besideHouses = searchedShare(data.feasibility || [], data.routes || [], data['species-profiles'] || []);
    waterAt = waterShare(data['spot-habitat'] || [], data.routes || [], waterOf, (id) => speciesGroup.get(id), ephemeral, brackish);
    ownAt = habitatShare(data['spot-habitat'] || [], data.routes || [], data['species-profiles'] || [], waterOf);
    const year = Number(String(date ?? '').slice(0, 4)) || new Date().getFullYear();
    fireAt = fireShare(data['spot-habitat'] || [], data.routes || [], data['species-profiles'] || [], year, data.everySpot?.usualFire[year]);
    landAt = landShare(data['spot-habitat'] || [], data.routes || [], data['species-profiles'] || [], waterOf, data.everySpot?.usualLand);
    coverAt = coverShare(data['spot-habitat'] || [], data.routes || [], data['species-profiles'] || []);
    bushAt = bigBush(data['spot-habitat'] || [], data.routes || []);
    accessById = new Map((data.access || []).map((a) => [a.id, a]));
    routesById = new Map((data.routes || []).map((r) => [r.id, r]));
    region = regionsOf(spots, regions);
    // What 100 means in each region: its best real nights (src/scoring/scale.js).
    scale = makeScale(data['score-scale'] || [], regions.find((r) => r.reference)?.id ?? 'sydney', regions, data.everySpot?.bestAnywhere);
  }
  readLists(allSpots);
  // Share of the walk worth searching for a species: away from houses, for
  // species tied to fresh water within reach of it, in its own habitat and on
  // the shape of land its sources name (26 Dec), and with enough bush around
  // the walk for species whose records follow bush (27 Dec).
  // Water beside a walk is read from maps, which miss roadside drains, soaks
  // and seeps. Separate visits that found a water species within 300 m of
  // this walk show there is water it uses there, so the water cut never goes
  // below 1 - (1 - lift)^visits, the same lift per visit as presence
  // (fidelity.js). Two visits at least (waterAfterVisits in spot-habitat.js).
  // Other cuts stay, so busy walks are not lifted by their records (27 Dec,
  // after Lucas found a Wallum Rocket Frog on West Head Rd, where the map
  // shows no water beside the road and the frog was held to 5%).
  const searchedAt = (spotId, inputs = {}, local = {}) => {
    const bush = besideHouses(spotId);
    const water = waterAt(spotId, inputs?.frogs?.rain72 ?? 0);
    const own = ownAt(spotId);
    const land = landAt(spotId);
    const burnt = fireAt(spotId);
    const around = coverAt(spotId);
    return (id) => {
      const visits = local?.[id]?.visits ?? 0;
      const wet = waterAfterVisits(water(id), visits, lift(id));
      return bush(id) * wet * own(id) * land(id) * burnt(id) * around(id);
    };
  };
  const unscored = new Map(); // spot id -> reason it could not be scored
  // Fair in any climate: each spot's own region gives its rarity, best months
  // and how cool a night its animals are used to (scoring/regions.js).
  const regional = regionalContext(data['regional-profiles'] || [], profiles, groupModels);
  const regionCache = new Map();
  const regionAt = (spot) => {
    if (!regionCache.has(spot.id)) regionCache.set(spot.id, regional.regionOf(spot.location));
    return regionCache.get(spot.id);
  };
  const profilesAt = (spot) => regional.profilesFor(regionAt(spot));
  const modelsAt = (spot, day) => regional.modelsFor(regionAt(spot), day);

  // One forecast snapshot for every spot, fetched once per scorer.
  let snapshotP = null;
  const forecastOf = (spots, store) => getSnapshot({
    places: spots.map((s) => s.location), fetcher, storage: store, now, sharedUrl,
    areas: data.everySpot ? [...new Set(spots.map((s) => region.get(s.id)))] : null
  });
  const snapshot = () => (snapshotP ??= forecastOf(allSpots, storage));
  /** Add the forecast for spots that have just come in to the one in hand. */
  async function widen(was, spots) {
    if (!was) return forecastOf(loaded(), storage);
    const more = await forecastOf(spots, null);
    if (!more) return was;
    const all = { ...joinFeeds([was, more]), stale: was.stale || more.stale };
    if (!all.stale) await keepSnapshot(storage, all);
    return all;
  }
  let snap = null;

  // Records: the daily file, else one live lookup; null when neither works.
  const liveRecords = new Map();
  function recordsFor(spot) {
    const rec = fileRecords.get(spot.id);
    if (rec) return Promise.resolve(recordsFromFile(rec));
    if (!liveRecords.has(spot.id)) {
      const urls = localUrls(spot, since90(date));
      const get = (u) => fetcher(u).then((r) => (r.ok ? r.json() : null), () => null);
      liveRecords.set(spot.id, Promise.all([get(urls.allTime), get(urls.recent), get(urls.total)]).then(([allTime, recent, total]) =>
        (allTime && recent && total ? { ...parseLocal({ allTime, recent, total }, data.species || [], spot.location.lat, spot.location.lng), asOf: date } : null)));
    }
    return liveRecords.get(spot.id);
  }

  /** A snapshot's forecast at a spot, on the spot's own clock; undefined without one. */
  const forecastAt = (from, spot) => onLocalClock(from?.byKey[gridKey(spot.location.lat, spot.location.lng)], stateOf(spot).timeZone);
  const listed = new Map(); // spot id -> its species, the same on every date
  /** Score a spot on a date from the snapshot, or { reason } when it cannot be. */
  async function scoreFor(spot, day) {
    const [s, rec] = await Promise.all([snapshot(), recordsFor(spot)]);
    snap = s;
    if (!s) return { reason: 'No forecast: the weather service did not answer' };
    if (!rec) return { reason: 'No sighting records for this spot yet' };
    const om = forecastAt(s, spot);
    if (!om) return { reason: 'New here, so its forecast is still on the way' };
    const inputs = {};
    try {
      // The night groups share a search window, so its weather is read once.
      const read = new Map();
      for (const gm of groupModels.values()) {
        const key = gm.window.best ? gm.id : `${gm.window.start}|${gm.window.end}`;
        if (!read.has(key)) read.set(key, inputsAt(om, day, gm, spot));
        inputs[gm.id] = read.get(key);
      }
    } catch {
      return { reason: `No forecast for ${day}` };
    }
    return { score: scoreOn(spot, day, inputs, rec) };
  }
  function listedAt(spot, rec) {
    if (!listed.has(spot.id)) listed.set(spot.id, spotSpecies({ spot, profiles: profilesAt(spot), local: rec.local, herpTotal: rec.herpTotal, threatened, habitat: habitatFor(spot), speciesGroup, runoff: runoff.has(spot.id), lift }));
    return listed.get(spot.id);
  }
  /** The species a spot is scored on, whatever the day: [{speciesId, likelihood}], or null without records. */
  function suitedAt(spot) {
    const rec = recordsFromFile(fileRecords.get(spot.id));
    return rec ? listedAt(spot, rec).map(({ t }) => t).filter((t) => groupModels.has(t.group)) : null;
  }
  /** A spot's score on a date, from weather inputs and records already in hand. */
  function scoreOn(spot, day, inputs, rec) {
    const score = scoreSpot({ listed: listedAt(spot, rec), spot, groupModels: modelsAt(spot, day), profiles: profilesAt(spot), inputs, date: day, local: rec.local, herpTotal: rec.herpTotal, calibration, threatened, habitat: habitatFor(spot), speciesGroup, mix: mixFor(spot), runoff: runoff.has(spot.id), searched: searchedAt(spot.id, inputs, rec.local), recent: recentAt(fresh, spot.id, day, (id) => speciesGroup.get(id)), lift });
    return { ...score, region: regionAt(spot)?.id ?? null };
  }
  /**
   * The same, for the trip planner (scripts/trips), which brings its own
   * weather: a region's forecast, or nights from past years. Null without records.
   */
  function scoreGiven(spot, day, inputs) {
    const rec = recordsFromFile(fileRecords.get(spot.id));
    return rec ? scoreOn(spot, day, inputs, rec) : null;
  }
  configureGo({ bands: data['night-bands'] || [], profiles, species: data.species || [], profilesFor: (id) => regional.profilesFor((data['regional-profiles'] || []).find((r) => r.id === id) ?? null) });

  /**
   * Tonight's weather inputs for a group at the spot nearest `place`, from the
   * forecast already loaded (null before it has loaded). Used by Intel's chart.
   */
  function inputsNear(place, group) {
    const gm = groupModels.get(group);
    if (!snap || !gm || !place) return null;
    let best = null;
    let bd = Infinity;
    for (const s of allSpots) {
      const d = (s.location.lat - place.lat) ** 2 + (s.location.lng - place.lng) ** 2;
      if (d < bd && forecastAt(snap, s)) { bd = d; best = s; }
    }
    if (!best) return null;
    try { return groupInputs(forecastAt(snap, best), date, gm, best.location); } catch { return null; }
  }

  /** The forecast at one spot on a date, for night and day (`dusk`) animals; null when there is none. */
  function weatherAt(spot, day = date) {
    const om = forecastAt(snap, spot);
    const at = (id) => { try { return inputsAt(om, day, groupModels.get(id), spot); } catch { return null; } };
    return om ? { night: at('snakes'), dusk: at('dusk') } : null;
  }

  /** The weather a past night or day had at a spot, while the forecast in hand still reaches back to it (src/recently.js). */
  const pastWeatherAt = (spot, day, part) => pastWeather(forecastAt(snap, spot), day, part);

  /** Today at a scored spot, half hour by half hour (scoring/times.js), for a Day / Night / All choice; null without a score. */
  function eveningAt(spot, time = 'night') {
    const row = rows.get(spot.id);
    const om = forecastAt(snap, spot);
    return row && om ? evening(row.score, { om, date, place: spot.location, groupModels: modelsAt(spot, date), profiles: profilesAt(spot), parts: partsOf(time) }) : null;
  }

  /**
   * Hours from 6am to midnight today (3pm on for a night out) when storms are
   * likely or only possible at any spot (scoring/storms.js), even outside the
   * search window, so one before or after it is never hidden. Our forecast,
   * not a warning.
   * @returns {{ likely: number[], possible: number[] }}
   */
  function stormHours(day = date, from = 15) {
    const level = new Map();
    if (!snap) return { likely: [], possible: [] };
    // One clock for the whole line, the one most spots here keep: the border has two.
    const near = allSpots.filter(inArea);
    const clocks = new Map();
    for (const s of near) clocks.set(stateOf(s).timeZone, (clocks.get(stateOf(s).timeZone) ?? 0) + 1);
    const zone = [...clocks].sort((a, b) => b[1] - a[1])[0]?.[0];
    for (const om of new Set(near.map((s) => onLocalClock(snap.byKey[gridKey(s.location.lat, s.location.lng)], zone)).filter(Boolean))) {
      for (let h = from; h < 24; h++) {
        const i = timeIndex(om.hourly.time, `${day}T${String(h).padStart(2, '0')}:00`);
        if (i >= 0) level.set(h, Math.max(level.get(h) ?? 0, stormLevel(om, i)));
      }
    }
    const at = (n) => [...level].filter(([, l]) => l === n).map(([h]) => h).sort((a, b) => a - b);
    return { likely: at(2), possible: at(1) };
  }

  /**
   * The shared forecast at a spot for a walk in the last day or so, on Sydney's
   * clock like the web service's, or null. It is the average of three and read
   * closer to real stations than one alone (docs/research/forecast-check.md).
   */
  async function recentForecast(spot, day) {
    const s = await snapshot();
    const om = s?.byKey[gridKey(spot.location.lat, spot.location.lng)];
    const from = new Date(Date.parse(day) - 3 * 86400000).toISOString().slice(0, 10);
    return om && om.hourly.time[0].slice(0, 10) <= from && om.hourly.time.at(-1).slice(0, 10) > day && om.daily.time.includes(day) ? om : null;
  }

  /** What is forecast tonight across these spots, in plain lines (rough weather box). */
  function roughWeather(spots, group = 'snakes') {
    const gm = groupModels.get(group);
    if (!snap || !gm) return [];
    const hours = spots.map((s) => {
      const om = forecastAt(snap, s);
      try { return om ? windowHours(om, date, gm.window.best ? groupInputs(om, date, gm, s.location).window : gm.window) : []; } catch { return []; }
    }).filter((h) => h.length);
    return roughLines(hours, gm.vetoes.find((v) => v.input === 'gustMax')?.above ?? null);
  }

  const mixFor = (spot) => spotMix(spot, routesById.get(spot.id));
  const gateWalks = new Map();
  const gateWalk = (spot) => { if (!gateWalks.has(spot.id)) gateWalks.set(spot.id, gateWalkInKm(spot, everySpot, routesById.get(spot.id))); return gateWalks.get(spot.id); };

  let sunset = null; // asked for every score shown, and the same all day
  /**
   * Is there too little daylight left for a day outing (its best hours in a
   * row) on the day being scored? Then All means tonight only. Day, picked on
   * its own, still shows the day.
   */
  const dayOver = (day = date) => day === date && everySpot.length > 0
    && now() > (sunset ??= sunsetUtc(date, everySpot[0].location.lat, everySpot[0].location.lng)) - (groupModels.get(DAY_GROUP)?.window.best ?? 0) * 3600000;
  /** The outings a Day / Night / All choice still covers. */
  const partsNow = (time, day = date) => (time === 'all' && dayOver(day) ? ['night'] : partsOf(time));
  /** Late in the day, what is left for a road behind a gate; null when it is not late, not such a road, or one drive no longer fits. */
  const gateLeft = (spot, day = date) => (spot.openHoursOnly && dayOver(day) ? timeLeft(spot, accessById.get(spot.accessId), routesById.get(spot.id), new Date(now())) : null);
  /** The outings a choice still covers at one spot: under All, a road behind a gate keeps its day until one drive no longer fits (Lucas: spots do not disappear). */
  const partsFor = (spot, time, day = date) => (time === 'all' && gateLeft(spot, day) ? ['day'] : partsNow(time, day));
  /** The weather a group is judged on at a spot: what is left before the gate shuts, late in the day, else its usual window. */
  const inputsAt = (om, day, gm, spot) => {
    const left = gm.window.best ? gateLeft(spot, day) : null;
    return left ? nightInputs(om, day, { start: hhmm(left.startMin), end: hhmm(left.endMin) }, spot.location) : groupInputs(om, day, gm, spot.location);
  };

  /**
   * Site score of a score at a spot, for a Day / Night / All choice. All is the
   * better of the two outings, never the sum: one trip is one or the other.
   */
  function siteOf(spot, full, km, time, given = null) {
    const outings = given ?? partsNow(time, full.date); // what its colour is compared with
    const parts = given ?? partsFor(spot, time, full.date);
    // The map, the lists and the colours all ask for the same one.
    if (!siteScores.has(full)) siteScores.set(full, new Map());
    const done = siteScores.get(full);
    const key = `${km} ${time} ${outings} ${parts}`;
    if (!done.has(key)) done.set(key, siteScoreOf(spot, full, km, time, outings, parts));
    return done.get(key);
  }
  // On the balanced scale (national references fitted) the best is already out of 10.
  const bestsFor = (spot, part) => {
    const r = region.get(spot.id);
    const national = scale.national(r);
    return national
      ? { national, best: scale.spotBestTen(r, spot.id, part), kindBest: scale.spotBestKinds(r, spot.id, part) }
      : { best: scale.spotBest(r, spot.id, part) };
  };
  const siteScores = new WeakMap(); // score -> its site scores so far
  function siteScoreOf(spot, full, km, time, outings, parts, set = keepSet) {
    // A road that is only open by day has no night out.
    const score = time === 'all' && spot.openHoursOnly ? onlyParts(full, 'day') : full;
    const one = (part) => {
      const of = (sc) => siteScore(sc, { spot, speciesById, profiles: profilesAt(spot), km, gateWalkKm: gateWalk(spot), part, bush: bushAt(spot.id).factor, ref: scale.site(region.get(spot.id), part), ...bestsFor(spot, part), set: set && { ids: set.ids, refOf: (id) => scale.chance(region.get(spot.id), { speciesId: id }) } });
      const s = of(score);
      // Over a safety limit the score is still the weather's real effect (Lucas, 29 Dec 2026), so nothing to ease to.
      return { ...s, night: score.night, date: full.date, outings, ifCalm: null };
    };
    const r = (x) => (x.ten ?? 0) + (x.value ?? 0) * 1e-3;
    return parts.map(one).reduce((a, b) => (r(b) > r(a) || (r(b) === r(a) && r(b.ifCalm ?? b) >= r(a.ifCalm ?? a)) ? b : a));
  }

  /** Site score (out of 10, see src/scoring/site.js) for a scored spot. */
  function site(spotId, km = null, time = 'night') {
    const row = rows.get(spotId);
    return row ? siteOf(row.spot, row.score, km, time) : null;
  }
  /** How good the weather gets on the best real nights of the spot's region, for a group's (or group/guild's) conditions. */
  const weatherBest = (spot, key) => scale.weatherBest(region.get(spot.id), key);
  /** A chance as a score out of 10 against the best real nights for it in the spot's region (null: no reference). */
  const chanceTen = (spot, chance, { group = null, speciesId = null } = {}) => {
    const ref = scale.chance(region.get(spot.id), { group: group ?? (speciesId ? speciesGroup.get(speciesId) : null), speciesId });
    return ref ? tenOf(chance, ref) : null;
  };
  let area = null; // region compared, null: every spot
  const inArea = (spot) => area === null || region.get(spot.id) === area;
  // Spots that set the colours. A road behind a gate is scored on what is left of its day, so it
  // is coloured against the others but never moves their colours as the afternoon goes on.
  const inScale = (r) => inArea(r.spot) && !r.spot.openHoursOnly;
  const rows = new Map(); // spot id -> { spot, score }, with Unseen only applied
  const raw = new Map(); // spot id -> { spot, score } as scored
  const pending = new Map(); // spot id -> promise
  let drop = new Set(); // species left out (Unseen only: the life list)
  let keepSet = null; // Targets only or Unseen only: score the set against its own best
  // Each shown score carries where its night sits among past nights (go colours).
  const shown = (row) => { const score = drop.size ? excludeSpecies(row.score, drop) : row.score; return { ...row, score: { ...score, night: nightOf(score) } }; };
  // Counted first: this is asked after every spot, and only the last one passes.
  const resolved = () => rows.size + unscored.size >= allSpots.length && allSpots.every((s) => rows.has(s.id) || unscored.has(s.id));
  // Night verdict and spot tables use every spot, and only once all are
  // scored, so colours never depend on which spots happened to load first.
  // Only spots in the start point's own region count: a Blue Mountains night
  // is often nothing like a Sydney one.
  const refresh = () => {
    if (growing || !resolved()) return;
    setCurrentNight([...rows.values()].filter(inScale).map((r) => r.score.night));
    // Spot tables: each spot's best-night potential, for the spot half of a colour.
    const t = { site: [], siteDay: [], groups: {}, species: {} };
    for (const [id, r] of rows) {
      if (!inArea(r.spot)) continue;
      t.site.push(site(id).parts.place);
      t.siteDay.push(site(id, null, 'day').parts.place);
      for (const x of DAY_TAXA) (t.groups[`day-${x}`] ??= []).push(partChance(r.score, 'day', (sid) => taxonOf.get(sid) === x, 'bestDay'));
      for (const [gid, g] of Object.entries(r.score.groups)) {
        (t.groups[gid] ??= []).push(g.bestDay);
        for (const s of g.species) (t.species[s.speciesId] ??= []).push(s.bestDay);
      }
    }
    setSpotTables(t);
    recolour();
  };

  // What the go colours compare on a date (go.js): the rating of the day, and
  // every spot in the region as its number is shown on screen.
  let rating = null; // (date, parts) -> day-rating.js result, from main.js
  let from = null; // the start point, for the trip part of a score
  const scales = new Map();
  const recolour = () => scales.clear();
  const setRating = (fn) => { rating = fn; recolour(); };
  function goScale(day) {
    if (scales.has(day)) return scales.get(day);
    if (!resolved()) return null;
    const list = (day === date ? [...rows.values()] : allSpots.map((s) => weekRows.get(`${s.id}|${day}`)).filter(Boolean)).filter(inScale);
    const memo = new Map();
    const once = (key, make) => { if (!memo.has(key)) memo.set(key, make()); return memo.get(key); };
    const sorted = (xs) => xs.sort((a, b) => a - b);
    // Chance of missing each species at each spot, worked out in one pass: a list on screen asks for dozens of species.
    const missedOf = () => once('missed', () => new Map(list.map((r) => {
      const missed = {};
      for (const g of Object.values(r.score.groups)) for (const s of g.species) missed[s.speciesId] = (missed[s.speciesId] ?? 1) * (1 - s.today);
      return [r, missed];
    })));
    const night = () => once('night', () => summarise(list.map((r) => r.score.night), { safeOnly: true }));
    const scale = !list.length ? null : {
      night: ({ group, speciesId }) => (speciesId ? night().species[speciesId] : night().groups[group]),
      chances: ({ speciesId, table }) => once(speciesId ?? table, () => sorted(list.flatMap((r) => {
        const kind = /^day-(.*)/.exec(table ?? '')?.[1];
        if (!speciesId && kind) return [pct(partChance(r.score, 'day', (id) => taxonOf.get(id) === kind))];
        if (!speciesId) return r.score.groups[table] ? [pct(r.score.groups[table].today)] : [];
        const missed = missedOf().get(r)[speciesId];
        return missed === undefined ? [] : [pct(1 - missed)];
      }))),
      site: (outings = ['night']) => once(`site ${outings.join()}`, () => ({
        cap: rating?.(day, outings)?.go ?? null,
        tens: sorted(list.map((r) => siteOf(r.spot, r.score, from ? Math.round(kmBetween(from, r.spot.location) * 10) / 10 : null, outings.length > 1 ? 'all' : outings[0], outings).ten))
      }))
    };
    scales.set(day, scale);
    return scale;
  }
  setScale(goScale);

  /** Compare nights and spots within the region nearest this start point. */
  function setPlace(place) {
    from = place;
    recolour();
    // The start point's own fixed region, never the nearest spot's chain.
    const next = regions.length ? (regionFor(place, regions)?.id ?? null) : null;
    if (next === area) return;
    area = next;
    refresh();
  }

  /** Leave these species out of every score (empty set: show all). */
  /**
   * @param {string[]} ids  species left out of every score
   * @param {{ids: string[]|null}|null} [set]  Targets only (ids) or Unseen only (null ids: each spot's own list): the site score is then that set against its own best
   */
  function setExclude(ids, set = null) {
    drop = new Set(ids);
    keepSet = set;
    for (const [id, row] of raw) rows.set(id, shown(row));
    for (const [key, row] of weekRaw) weekRows.set(key, shown(row));
    refresh();
  }

  // Areas joining (src/areas.js). The new spots are scored before they count, so
  // nothing on screen is ever compared with half a region.
  let growing = null;
  /** Take in the spots loaded since. Resolves once they are scored; the scores already there never change. */
  function grow() {
    growing = (growing ?? Promise.resolve()).then(async () => {
      const spots = loaded();
      const had = new Set(allSpots);
      const added = spots.filter((s) => !had.has(s));
      if (!added.length) return;
      readLists(spots);
      for (const s of added) unscored.delete(s.id);
      const was = snapshot();
      snapshotP = was.then((s) => widen(s, added), () => widen(null, added));
      await scoreAll(added);
      allSpots = spots;
    });
    const mine = growing;
    return mine.finally(() => { if (growing === mine) { growing = null; refresh(); } });
  }

  // Score every spot up front (one shared forecast, records from a file, so
  // this is quick) so comparisons always cover the same set.
  const whenAll = () => scoreAll(allSpots);

  function scoreOne(spot) {
    if (rows.has(spot.id)) return Promise.resolve(rows.get(spot.id));
    if (unscored.has(spot.id)) return Promise.resolve(null);
    if (!pending.has(spot.id)) {
      pending.set(spot.id, scoreFor(spot, date)
        .then((r) => {
          if (!r.score) { unscored.set(spot.id, r.reason); refresh(); return null; }
          raw.set(spot.id, { spot, score: r.score });
          const row = shown({ spot, score: r.score });
          rows.set(spot.id, row);
          refresh();
          return row;
        })
        .catch((err) => {
          console.warn('[habitat-finder] score failed', spot.id, err);
          unscored.set(spot.id, 'Scoring failed');
          refresh();
          return null;
        })
        .finally(() => pending.delete(spot.id)));
    }
    return pending.get(spot.id);
  }

  /** Load these spots' areas if they are not in yet. Without signal they stay out, and say why. */
  async function haveAreas(spots) {
    const out = () => spots.filter((s) => !region.has(s.id));
    if (!out().length) return;
    await opts.bring?.(out());
    for (const s of out()) unscored.set(s.id, 'It has not loaded yet: that needs signal');
  }

  /** Score these spots (a few at a time). Resolves to their rows. */
  async function scoreAll(spots) {
    await haveAreas(spots);
    const queue = [...spots];
    const out = [];
    const breathe = breather();
    const worker = async () => {
      while (queue.length) {
        await breathe();
        if (!queue.length) break;
        const row = await scoreOne(queue.shift());
        if (row) out.push(row);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    return out;
  }

  /**
   * Ranking value per spot id for a map filter, from the scoring engine.
   * Returns null until every given spot has a score.
   */
  function values(spots, filter, scoreOf = (s) => rows.get(s.id).score, siteValue = siteRank) {
    if (!resolved() || !spots.every((s) => rows.has(s.id) || unscored.has(s.id))) return null;
    if (spots.length && !spots.some((s) => rows.has(s.id))) return null;
    spots = spots.filter((s) => rows.has(s.id));
    const kind = kindOf(filter.group);
    if (kind && !filter.speciesId) {
      // One kind of animal: the chance of any of its species, by day or by night.
      return new Map(spots.map((s) => [s.id, kindChance(scoreOf(s), kind, partsFor(s, filter.time), (id) => taxonOf.get(id))?.chance ?? 0]));
    }
    if (!filter.speciesId) {
      // Overall: the site score, so travel, track and Lucas's targets count.
      return new Map(spots.map((s) => [s.id, siteValue(site(s.id, filter.origin ? kmBetween(filter.origin, s.location) : null, filter.time))]));
    }
    const ranked = rankSpots(spots.map((s) => ({ ...rows.get(s.id), score: scoreOf(s) })), { speciesId: filter.speciesId, limit: Infinity });
    return new Map(ranked.map((r) => [r.spot.id, r.value]));
  }

  /**
   * Order for spots that score 0 tonight, so the best of a bad night still
   * show (Lucas, 24 Dec): what each would score without the safety limit,
   * else (out of season) far below that, its best night. A spot that could not
   * be scored comes last. Null when values() is null.
   */
  function backups(spots, filter) {
    const calm = values(spots, filter, (s) => withoutVeto(rows.get(s.id).score), (st) => siteRank(st.ifCalm ?? st));
    if (!calm) return null;
    const best = values(spots, filter, (s) => bestNight(rows.get(s.id).score), (st) => st.parts.place);
    return new Map(spots.map((s) => [s.id, rows.has(s.id) ? calm.get(s.id) || (best.get(s.id) ?? 0) * 1e-3 : 1e-9]));
  }

  // Planner: the next nights for a set of spots. Weather comes from the same
  // 7-day forecast URL as tonight and records from today's lookups, so a week
  // costs no more requests than tonight does.
  const weekRows = new Map(); // `${spotId}|${date}` -> { spot, date, score }, Unseen only applied
  const weekRaw = new Map();
  const weekPending = new Map();

  /** The next `n` local dates starting today. */
  function nextDates(n = 7) {
    const t0 = Date.parse(`${date}T00:00:00Z`);
    return Array.from({ length: n }, (_, i) => new Date(t0 + i * 86400000).toISOString().slice(0, 10));
  }

  function scoreDay(spot, day) {
    const key = `${spot.id}|${day}`;
    if (weekRows.has(key)) return Promise.resolve(weekRows.get(key));
    if (!weekPending.has(key)) {
      // Today's score is already worked out for the Today tab, the same way.
      const today = day === date ? raw.get(spot.id) : null;
      weekPending.set(key, (today ? Promise.resolve(today) : scoreFor(spot, day))
        .then((r) => { if (!r.score) return null; const score = r.score; weekRaw.set(key, { spot, date: day, score }); const row = shown({ spot, date: day, score }); weekRows.set(key, row); return row; })
        .catch((err) => { console.warn('[habitat-finder] planner score failed', spot.id, day, err); return null; })
        .finally(() => weekPending.delete(key)));
    }
    return weekPending.get(key);
  }

  /** Score `spots` on each of `dates`, in the background if `quiet`. Resolves to [{ spot, date, score }]. */
  async function scoreWeek(spots, dates = nextDates(), { quiet = false } = {}) {
    spots = spots.filter((s) => region.has(s.id));
    const jobs = spots.flatMap((s) => dates.map((d) => [s, d]));
    const out = [];
    const breathe = quiet ? breather(20, { quiet }) : breather();
    const worker = async () => {
      while (jobs.length) {
        await breathe();
        if (!jobs.length) break;
        const [s, d] = jobs.shift();
        const row = await scoreDay(s, d);
        if (row) out.push(row);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
    recolour();
    return out;
  }

  /** Site score for a week row, or any score at a spot. */
  const siteFor = (row, km = null, time = 'night', parts = undefined) => siteOf(row.spot, row.score, km, time, parts);

  /** A night of the week with every animal counted, whatever Targets only or Unseen only leave out on screen. Null until scoreWeek has done it. */
  function wholeNight(spot, day) {
    const row = weekRaw.get(`${spot.id}|${day}`);
    if (!row) return null;
    const score = { ...row.score, night: nightOf(row.score) };
    return { score, ten: siteScoreOf(spot, score, null, 'night', ['night'], ['night'], null).ten };
  }

  /**
   * Score a night that has been, from the weather as it turned out (night
   * review). `standard` is the usual 2-hour score, so it compares with the one
   * shown before the walk; `own` covers only the hours he was out. Records are
   * today's, so label the result as worked out afterwards. Null when the
   * records or the weather are missing: never a guess.
   * @param {object} o { spot, om, date, windows, km }  windows from walkWindows(), or null; km from home; walkId of the walk being judged
   */
  async function scorePast({ spot, om, date: day, windows = null, km = null, walkId = null }) {
    await haveAreas([spot]);
    const rec = region.has(spot.id) && await recordsFor(spot);
    if (!rec) return null;
    // Judged by what the other walks taught, never by its own finds.
    let others = calibration;
    if (walkId && calibration) try { others = learn(walkId); } catch { others = null; }
    const run = (inputs, hours) => ({ ...scoreSpot({ spot, groupModels: new Map([...modelsAt(spot, day)].filter(([id]) => inputs[id])), profiles: profilesAt(spot), inputs, date: day, hours, local: rec.local, herpTotal: rec.herpTotal, calibration: others, threatened, habitat: habitatFor(spot), speciesGroup, mix: mixFor(spot), runoff: runoff.has(spot.id), searched: searchedAt(spot.id, inputs, rec.local), recent: recentAt(fresh, spot.id, day, (id) => speciesGroup.get(id)), lift }), region: regionAt(spot)?.id ?? null });
    const usual = {};
    for (const gm of groupModels.values()) usual[gm.id] = groupInputs(om, day, gm, spot.location);
    const standard = run(usual);
    let own = null;
    if (windows) {
      const at = (win) => nightInputs(om, day, { start: win.start, end: win.end }, spot.location);
      const night = windows.night && run(Object.fromEntries([...groupModels.keys()].filter((id) => id !== 'dusk').map((id) => [id, at(windows.night)])), windows.night.hours);
      const dusk = windows.dusk && groupModels.has('dusk') && run({ dusk: at(windows.dusk) }, windows.dusk.hours);
      if (night || dusk) own = { ...(night || dusk), groups: { ...(night?.groups), ...(dusk?.groups) } };
    }
    return { standard, own, ten: siteFor({ spot, score: standard }, km, windows?.dusk && !windows.night ? 'day' : 'night').ten, weather: usual.frogs ?? null };
  }

  /** When the forecast was fetched (ISO), whether it is an older fallback, and the records date. */
  const status = () => ({ forecastAsOf: snap?.newsAt ?? snap?.asOf ?? null, forecastSource: snap?.source ?? 'Open-Meteo', forecastNote: snap?.note ?? null, forecastStale: Boolean(snap?.stale), recordsAsOf: [...fileRecords.values()].map((r) => r.asOf).sort().pop() ?? null });

  /** A spot's own best chance for a group table (frogs, snakes, day-lizard and so on) on its own best nights, null until fitted. */
  const bestChance = (spot, table) => scale.spotBest(region.get(spot.id), spot.id, table);
  return { recentForecast, bushAt: (id) => bushAt(id), bestChance, chanceTen, weatherBest, date, rows, unscored, profilesAt, status, whenAll, grow, resolved, setExclude, setPlace, setRating, recolour, scoreAll, values, backups, site, groupModels, profiles, calibration, nextDates, scoreWeek, weekRows, wholeNight, dayOver, partsNow, partsFor, siteFor, scorePast, scoreGiven, suitedAt, modelsAt, inputsNear, weatherAt, pastWeatherAt, eveningAt, roughWeather, stormHours };
}
