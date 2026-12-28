// Route lines on demand. The app starts with a light copy of every route
// (data/routes-light.json: names, lengths, habitat, a box round each line). The
// line itself, its height profile, stops and sources come from the spot's own
// file, records/routes/<id>.json, when the spot is opened. With no signal they
// come from the whole routes file kept in the saved copy (src/offline.js).

import { validate } from './validate.js';

export const ALL_ROUTES = 'data/routes.json';
const WAIT_MS = 4000; // weak signal: look in the saved copy after this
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
 * @param {(url: string, signal?: AbortSignal) => Promise<object>} o.get
 * @param {() => Promise<object|null>} o.savedFile  The whole routes file from the saved copy, or null.
 * @param {(route: object) => object} [o.finish]    Last touch before a route is used (walk stops on cruises).
 * @param {() => boolean} [o.online]
 * @param {(id: string) => object|null} [o.lightOf]  The short copy of a spot whose area is not here (spot-index.js), or null.
 */
export function createRouteLines({ routes, schema, get, savedFile, finish = (r) => r, online = () => globalThis.navigator?.onLine !== false, lightOf = () => null }) {
  const loading = new Map();
  let saved = null; // the saved file by spot id, read once it is needed
  const savedRoutes = () => {
    saved ??= savedFile().then((file) => file && new Map(file.routes.map((r) => [r.id, r]))).catch(() => null)
      .then((found) => { if (!found) saved = null; return found; }); // none yet: look again next time
    return saved;
  };
  const here = (id) => (routes.has(id) ? hasLines(routes.get(id)) : !lightOf(id));

  /** A whole record that matches the light one on screen, if there is one, or null. */
  function good(record, id) {
    if (record?.id !== id || validate(record, schema.$defs.record, schema).length) return null;
    const ids = (r) => r.options.map((x) => x.id).join();
    return !routes.has(id) || ids(record) === ids(routes.get(id)) ? record : null;
  }
  const fromNet = async (id, signal) => { try { return good(await get(`records/routes/${id}.json`, signal), id); } catch { return null; } };
  const fromSaved = async (id) => good((await savedRoutes())?.get(id), id);

  async function fetchOne(id) {
    const live = online();
    const record = (live && await fromNet(id, AbortSignal.timeout(WAIT_MS))) || await fromSaved(id) || (live && await fromNet(id));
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
