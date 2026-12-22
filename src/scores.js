// Live scores for the spots the map and Tonight need: tonight's weather and
// local records, scored by src/scoring. Each spot is scored once per date and
// page load, a few at a time. Display stays elsewhere: this only returns rows.
import { scoreSpotLive, localDate, fetchInputs } from './scoring/live.js';
import { calibrate, trialsFromLogs } from './scoring/calibrate.js';
import { rankSpots } from './scoring/model.js';
import { siteScore } from './scoring/site.js';
import { excludeSpecies, configureGo, nightOf, setCurrentNight, setSpotTables } from './scoring/go.js';
import { kmBetween } from './data.js';

const CONCURRENCY = 4;

/** Wrap fetch so identical URLs share one request. */
function sharedFetch(fetcher) {
  const cache = new Map();
  return (url, init) => {
    if (!cache.has(url)) cache.set(url, fetcher(url, init).then((r) => r.json()).then((body) => body, () => null));
    return cache.get(url).then((body) => ({ ok: body !== null, json: async () => body }));
  };
}

/**
 * @param {object} data   Loaded datasets (needs scoring-model, activity-profiles, walk-logs, species).
 * @param {object} [opts] { fetcher, date }
 */
export function createScorer(data, opts = {}) {
  const date = opts.date || localDate();
  const fetcher = sharedFetch(opts.fetcher || ((u, i) => fetch(u, i)));
  const groupModels = new Map((data['scoring-model'] || []).map((g) => [g.id, g]));
  const profiles = new Map((data['activity-profiles'] || []).map((p) => [p.id, p]));
  let calibration = null;
  try {
    calibration = calibrate(trialsFromLogs(data['walk-logs'] || []));
  } catch (err) {
    console.warn('[habitat-finder] calibration skipped', err);
  }
  const taxonOf = new Map((data.species || []).map((s) => [s.id, s.taxon]));
  const speciesById = new Map((data.species || []).map((s) => [s.id, s]));
  configureGo({ bands: data['night-bands'] || [], profiles, species: data.species || [] });

  /** Site score (out of 10, see src/scoring/site.js) for a scored spot. */
  function site(spotId, km = null) {
    const row = rows.get(spotId);
    if (!row) return null;
    return { ...siteScore(row.score, { spot: row.spot, speciesById, profiles, km }), night: row.score.night };
  }
  const rows = new Map(); // spot id -> { spot, score }, with Unseen only applied
  const raw = new Map(); // spot id -> { spot, score } as scored
  const pending = new Map(); // spot id -> promise
  let drop = new Set(); // species left out (Unseen only: the life list)
  // Each shown score carries where its night sits among past nights (go colours).
  const shown = (row) => { const score = drop.size ? excludeSpecies(row.score, drop) : row.score; return { ...row, score: { ...score, night: nightOf(score) } }; };
  const refresh = () => {
    setCurrentNight([...rows.values()].map((r) => r.score.night));
    // Spot tables: each spot's best-night potential, for the spot half of a colour.
    const t = { site: [], groups: {}, species: {} };
    for (const [id, r] of rows) {
      const place = site(id)?.parts?.place;
      if (place !== undefined) t.site.push(place);
      for (const [gid, g] of Object.entries(r.score.groups)) {
        (t.groups[gid] ??= []).push(g.bestDay);
        for (const s of g.species) (t.species[s.speciesId] ??= []).push(s.bestDay);
      }
    }
    setSpotTables(t);
  };

  /** Leave these species out of every score (empty set: show all). */
  function setExclude(ids) {
    drop = new Set(ids);
    for (const [id, row] of raw) rows.set(id, shown(row));
    for (const [key, row] of weekRaw) weekRows.set(key, shown(row));
    refresh();
  }

  function scoreOne(spot) {
    if (rows.has(spot.id)) return Promise.resolve(rows.get(spot.id));
    if (!pending.has(spot.id)) {
      pending.set(spot.id, scoreSpotLive({ spot, data, groupModels, profiles, date, calibration, fetcher })
        .then((score) => {
          raw.set(spot.id, { spot, score });
          const row = shown({ spot, score });
          rows.set(spot.id, row);
          refresh();
          return row;
        })
        .catch((err) => {
          console.warn('[habitat-finder] score failed', spot.id, err);
          return null;
        })
        .finally(() => pending.delete(spot.id)));
    }
    return pending.get(spot.id);
  }

  /** Score these spots (a few at a time). Resolves to their rows. */
  async function scoreAll(spots) {
    const queue = [...spots];
    const out = [];
    const worker = async () => {
      while (queue.length) {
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
  function values(spots, filter) {
    if (!spots.every((s) => rows.has(s.id))) return null;
    const taxon = { snakes: 'snake', frogs: 'frog' }[filter.group];
    if (taxon && !filter.speciesId) {
      // Snakes or Frogs only: chance of any of that taxon's species in tonight's (or dusk's) groups.
      const groups = filter.time === 'dusk' ? ['dusk'] : ['frogs', 'snakes', 'geckos'];
      return new Map(spots.map((s) => {
        const sp = groups.flatMap((g) => rows.get(s.id).score.groups[g]?.species || []).filter((x) => taxonOf.get(x.speciesId) === taxon);
        return [s.id, 1 - sp.reduce((miss, x) => miss * (1 - x.today), 1)];
      }));
    }
    if (!filter.speciesId && filter.time !== 'dusk') {
      // Overall: the site score, so travel, track and Lucas's targets count.
      return new Map(spots.map((s) => [s.id, site(s.id, filter.origin ? kmBetween(filter.origin, s.location) : null).value]));
    }
    const ranked = rankSpots(spots.map((s) => rows.get(s.id)), {
      speciesId: filter.speciesId || undefined,
      kind: filter.time === 'dusk' ? 'dusk' : 'night',
      limit: Infinity
    });
    return new Map(ranked.map((r) => [r.spot.id, r.value]));
  }

  // Planner: the next nights for a set of spots. Weather comes from the same
  // 7-day forecast URL as tonight and records from today's lookups, so a week
  // costs no more requests than tonight does.
  const weekRows = new Map(); // `${spotId}|${date}` -> { spot, date, score }, Unseen only applied
  const weekRaw = new Map();
  const weekPending = new Map();
  const weatherByDate = new Map(); // date -> frogs/snakes inputs at the first spot

  /** The next `n` local dates starting today. */
  function nextDates(n = 7) {
    const t0 = Date.parse(`${date}T00:00:00Z`);
    return Array.from({ length: n }, (_, i) => new Date(t0 + i * 86400000).toISOString().slice(0, 10));
  }

  function scoreDay(spot, day) {
    const key = `${spot.id}|${day}`;
    if (weekRows.has(key)) return Promise.resolve(weekRows.get(key));
    if (!weekPending.has(key)) {
      weekPending.set(key, scoreSpotLive({ spot, data, groupModels, profiles, date: day, recordsDate: date, calibration, fetcher })
        .then((score) => { weekRaw.set(key, { spot, date: day, score }); const row = shown({ spot, date: day, score }); weekRows.set(key, row); return row; })
        .catch((err) => { console.warn('[habitat-finder] planner score failed', spot.id, day, err); return null; })
        .finally(() => weekPending.delete(key)));
    }
    return weekPending.get(key);
  }

  /** Score `spots` on each of `dates`. Resolves to [{ spot, date, score }]. */
  async function scoreWeek(spots, dates = nextDates()) {
    const jobs = spots.flatMap((s) => dates.map((d) => [s, d]));
    const out = [];
    const worker = async () => {
      while (jobs.length) {
        const [s, d] = jobs.shift();
        const row = await scoreDay(s, d);
        if (row) out.push(row);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
    if (spots[0]) {
      for (const d of dates) {
        if (weatherByDate.has(d)) continue;
        const inputs = await fetchInputs({ lat: spots[0].location.lat, lng: spots[0].location.lng, date: d, groupModels, fetcher });
        weatherByDate.set(d, inputs?.frogs || null);
      }
    }
    return out;
  }

  /** Site score for a week row. */
  function siteFor(row, km = null) {
    return { ...siteScore(row.score, { spot: row.spot, speciesById, profiles, km }), night: row.score.night };
  }

  return { date, rows, setExclude, scoreAll, values, site, groupModels, profiles, calibration, nextDates, scoreWeek, weekRows, weatherByDate, siteFor };
}
