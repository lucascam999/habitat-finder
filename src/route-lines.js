// Route lines on demand. The app starts with a light copy of every route
// (data/routes-light.json: names, lengths, habitat, a box round each line). The
// line itself, its height profile, stops and sources come from the spot's own
// file, records/routes/<id>.json, when the spot is opened. With no signal the
// service worker answers from what the phone keeps (src/packs.js, src/offline.js).

import { validate } from './validate.js';

export const routeFile = (id) => `records/routes/${id}.json`;
const WAIT_MS = 4000; // weak signal: ask once more after this, when the worker looks on the phone first
const LIVE_WAIT_MS = 8000;
const AT_ONCE = 4;

/** Whether a route has its lines, not only the light part. */
export const hasLines = (route) => Boolean(route?.sources);

/** The schema for the light file: the routes schema, with the heavy parts not needed. */
export function lightSchema(schema) {
  const s = structuredClone(schema);
  const { record, option, stop } = s.$defs;
  const spare = (d, ...names) => { d.required = d.required.filter((n) => !names.includes(n)); };
  spare(record, 'sources');
  spare(record.properties.afterGate, 'path');
  spare(option, 'path', 'profile');
  spare(option.properties.accessLeg, 'path');
  stop.required = ['kind'];
  option.properties.box = { type: 'array', minItems: 4, maxItems: 4, items: { type: 'number' } };
  return s;
}

/** [[south, west], [north, east]] of an option's line, or null. The box stands in until the line is here. */
export function optionBounds(o) {
  if (o?.box) return [[o.box[0], o.box[1]], [o.box[2], o.box[3]]];
  if (!o?.path?.length) return null;
  const lats = o.path.map((p) => p[0]);
  const lngs = o.path.map((p) => p[1]);
  return [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]];
}

/**
 * @param {object} o
 * @param {Map<string, object>} o.routes  Routes by spot id. A light one is swapped for the whole one when it arrives.
 * @param {object} o.schema     The full routes schema.
 * @param {(url: string, signal?: AbortSignal, live?: boolean) => Promise<object>} o.get  `live`: from the website, not the phone's copy.
 * @param {(route: object) => object} [o.finish]    Last touch before a route is used (walk stops on cruises).
 * @param {(id: string) => object|null} [o.lightOf]  The short copy of a spot whose area is not here (spot-index.js), or null.
 */
export function createRouteLines({ routes, schema, get, finish = (r) => r, lightOf = () => null }) {
  const loading = new Map();
  const here = (id) => (routes.has(id) ? hasLines(routes.get(id)) : !lightOf(id));

  /** A whole record that matches the light one on screen, if there is one, or null. */
  function good(record, id) {
    if (record?.id !== id || validate(record, schema.$defs.record, schema).length) return null;
    const ids = (r) => r.options.map((x) => x.id).join();
    return !routes.has(id) || ids(record) === ids(routes.get(id)) ? record : null;
  }
  /** Has the walk been changed since this record was made? A downloaded state can hold an older one than the light copy on screen. */
  function outdated(record) {
    const marks = (r) => JSON.stringify(r.options.map((o) => [o.lengthKm, optionBounds(o), o.stops?.length ?? 0]));
    return routes.has(record.id) && marks(record) !== marks(routes.get(record.id));
  }
  /** { record: usable or null, came: whether anything answered }. */
  const ask = async (id, signal, live) => { try { return { record: good(await get(routeFile(id), signal, live), id), came: true }; } catch { return { record: null, came: false }; } };

  async function fetchOne(id) {
    let got = await ask(id, AbortSignal.timeout(WAIT_MS));
    if (!got.came) got = await ask(id);
    let { record } = got;
    // The phone's copy is from before the walk changed: the website has the one that fits.
    if (got.came && (!record || outdated(record))) record = (await ask(id, AbortSignal.timeout(LIVE_WAIT_MS), true)).record || record;
    if (!record) return false;
    routes.set(id, finish(record));
    return true;
  }
  /** Bring one spot's lines in. Resolves true once they are here, false if they could not be reached. */
  function load(id) {
    if (here(id)) return Promise.resolve(true);
    if (!loading.has(id)) loading.set(id, fetchOne(id).finally(() => loading.delete(id)));
    return loading.get(id);
  }
  /** Several spots, a few at a time. Resolves when all are done or given up on. */
  async function loadAll(ids) {
    const todo = [...new Set(ids)].filter((id) => !here(id));
    const work = async () => { while (todo.length) await load(todo.shift()); };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
  }
  return {
    has: here, load, loadAll,
    /** The route once its lines are here, else null. */
    whole: (id) => (hasLines(routes.get(id)) ? routes.get(id) : null),
    /** Bounds of each of a spot's lines, known from the start. */
    bounds: (id) => (routes.has(id) ? routes.get(id).options.map(optionBounds).filter(Boolean) : (lightOf(id)?.boxes || []).map((box) => optionBounds({ box })))
  };
}
