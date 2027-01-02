// Spots by area (Lucas, 28 Dec 2026: thousands of spots, the whole country). The
// app starts with a short list of every spot (spot-index.js) and brings in whole
// areas as they are needed: those within the search distance, starred spots', and
// that of a spot being opened. An area is a scoring region, so every score is the
// same as if all of Australia were loaded. scripts/records/areas.mjs makes the files.
//
// A spot is one object from start to finish: when its area arrives, the rest of it
// is added to the short copy, so nothing that already holds it has to look again.
import { SCHEMA_VERSION, checkCrossRules, checkDataset, kmBetween } from './data.js';
import { learnLines } from './route-lines.js';
import { regionFor } from './scoring/regions.js';
import { FORMAT, unpackSpots } from './spot-index.js';

export const INDEX = 'data/spot-index.json';
export const areaFile = (id) => `data/areas/${id}.json`;
/** The lists that come by area. */
export const AREA_SETS = ['spots', 'routes', 'access', 'subareas', 'feasibility', 'spot-habitat', 'local-records', 'frogid-records', 'atlas-records', 'known-here', 'sightings', 'regional-profiles', 'score-scale'];
/** Areas of the last visit, fetched beside the short list so opening the app waits for neither. */
export const LAST_KEY = 'hf.areas.v1';
/** With no signal, an area is asked for again after this. */
const AGAIN_MS = 20000;

/** Is only the short copy of this spot here? */
export const isLight = (spot) => Boolean(spot?.light);

/** The lists as the app starts with them: short copies of everything, nothing heavy. */
export function startLists(index) {
  if (index?.format !== FORMAT) throw new Error(`${INDEX}: format ${index?.format}, not ${FORMAT}`);
  const named = (list) => list.map(([id, name]) => ({ id, name, light: true }));
  const { profile, scale } = index.reference;
  return {
    ...Object.fromEntries(AREA_SETS.map((s) => [s, []])),
    spots: unpackSpots(index), access: named(index.access), subareas: named(index.subareas),
    'regional-profiles': index.regions.map((r) => (r.id === profile.id ? profile : { ...r, light: true })),
    'score-scale': scale ? [scale] : [],
    // What a scorer needs from every spot in the app (scripts/records/areas.mjs).
    everySpot: index.everySpot,
    // How many species could be at each spot and in each Explore region.
    speciesCounts: index.speciesCounts && { spots: new Map(index.spots.map((s, i) => [s[0], index.speciesCounts.spots[i]])), regions: new Map(Object.entries(index.speciesCounts.regions)) }
  };
}

export function lastAreas(store = globalThis.localStorage) {
  try { const got = JSON.parse(store.getItem(LAST_KEY)); return Array.isArray(got) ? got.filter((id) => /^[a-z0-9-]+$/.test(id)).slice(0, 12) : []; } catch { return []; }
}

/**
 * @param {object} o
 * @param {object} o.data     The app's data, with startLists() in it. Areas are added to it in place.
 * @param {object} o.schemas  Built schemas by dataset.
 * @param {(url: string) => Promise<object>} o.get
 * @param {Map<string, Promise<object>>} [o.early]  Area files already on their way.
 * @param {(issues: object[]) => void} [o.onIssues]
 */
export function createAreas({ data, schemas, get, early = new Map(), onIssues = () => {}, now = () => Date.now() }) {
  const regions = data['regional-profiles'];
  const areaOf = new Map(data.spots.map((s) => [s.id, s.light.area]));
  const spotById = new Map(data.spots.map((s) => [s.id, s]));
  const here = new Set();
  const coming = new Map(); // area id -> promise of whether it arrived
  const failed = new Map(); // area id -> when
  const joiners = [];

  function join(area) {
    const issues = [];
    const got = {};
    for (const set of AREA_SETS) {
      const schema = schemas[set];
      const r = checkDataset(set, { schemaVersion: SCHEMA_VERSION, [schema.file.key]: area[set] ?? [] }, schema);
      got[set] = r.records;
      issues.push(...r.issues);
    }
    const cross = checkCrossRules({ species: data.species, access: got.access, subareas: got.subareas, spots: got.spots, routes: got.routes, everySpot: data.spots });
    issues.push(...cross.issues);
    Object.assign(got, { spots: cross.data.spots, routes: cross.data.routes });
    for (const set of AREA_SETS) {
      const list = data[set];
      const at = new Map(list.map((x) => [x.id, x]));
      for (const record of got[set]) {
        const old = at.get(record.id);
        if (!old) list.push(record);
        else if (old.light) { delete old.light; Object.assign(old, record); }
      }
    }
    // A record that broke a rule is left out, as it always was, never shown half there.
    for (let i = data.spots.length - 1; i >= 0; i--) if (data.spots[i].light?.area === area.id) { spotById.delete(data.spots[i].id); data.spots.splice(i, 1); }
    here.add(area.id);
    learnLines(area);
    if (issues.length) onIssues(issues);
    const spots = got.spots.map((s) => spotById.get(s.id));
    for (const fn of joiners) fn({ ...got, id: area.id, spots });
  }

  function bringOne(id) {
    if (here.has(id)) return Promise.resolve(true);
    if (!coming.has(id)) {
      const file = early.get(id) ?? get(areaFile(id));
      early.delete(id);
      coming.set(id, file.then((area) => {
        if (area?.id !== id || area.format !== FORMAT) throw new Error('not the area asked for');
        join(area);
        failed.delete(id);
        return true;
      }).catch((err) => {
        console.info(`[habitat-finder] area ${id} did not load:`, err.message);
        failed.set(id, now());
        return false;
      }).finally(() => coming.delete(id)));
    }
    return coming.get(id);
  }
  const lost = (id) => failed.has(id) && now() - failed.get(id) < AGAIN_MS;

  /**
   * The areas a search needs: every one with a spot in reach, the start point's
   * own (its nights set the colours) and that of the spot nearest to it (its
   * weather stands for the start point's).
   */
  function needed({ origin, radiusKm }) {
    const want = new Set();
    let nearest = null;
    for (const s of data.spots) {
      const km = kmBetween(origin, s.location);
      if (km <= radiusKm) want.add(areaOf.get(s.id));
      const apart = (s.location.lat - origin.lat) ** 2 + (s.location.lng - origin.lng) ** 2; // as scores.js picks it
      if (!nearest || apart < nearest.apart) nearest = { apart, id: s.id };
    }
    if (nearest) want.add(areaOf.get(nearest.id));
    const own = regionFor(origin, regions)?.id;
    if (own) want.add(own);
    return [...want];
  }

  return {
    here, needed,
    areasOf: (ids) => [...new Set(ids.map((id) => areaOf.get(id)).filter(Boolean))],
    /** Which of these areas are still worth waiting for: not here, and not just tried without luck. */
    waiting: (ids) => ids.filter((id) => !here.has(id) && !lost(id)),
    /** Those that could not be reached. */
    lost: (ids) => ids.filter((id) => !here.has(id) && lost(id)),
    /** Bring areas in. Resolves to those that are here. */
    async bring(ids) {
      await Promise.all(ids.map(bringOne));
      return ids.filter((id) => here.has(id));
    },
    /** Signal is back: try again at once. */
    forget: () => failed.clear(),
    /** fn({ id, spots, routes, ... }) for each area as it joins, before anyone waiting on bring() goes on. */
    onJoin: (fn) => joiners.push(fn),
    /** Areas to have ready when the app next opens. */
    remember(ids, store = globalThis.localStorage) { try { store.setItem(LAST_KEY, JSON.stringify(ids)); } catch { /* private mode */ } }
  };
}
