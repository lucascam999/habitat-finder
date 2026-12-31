// Browser side: fetch schemas and data files, then check them.
import { DATASETS, buildSchema, checkAll } from './data.js';
import { lightSchema } from './route-lines.js';
import { readPacked } from './packed.js';
import { AREA_SETS, INDEX, areaFile, createAreas, lastAreas, startLists } from './areas.js';

export async function fetchJson(url, signal) {
  const res = await fetch(url, { cache: 'no-cache', signal });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

/** One of the many small files (src/packed.js): an area, or a spot's route lines. `live` goes past a downloaded state's copy (sw-pack.js). */
export const fetchSmall = (url, signal, live = false) => readPacked(url, { cache: live ? 'no-store' : 'no-cache', signal });

/**
 * Data folder. Tests point this at fixtures with ?data=tests/fixtures/<name>.
 * Only plain relative folder names are accepted.
 */
export function dataDir(search = location.search) {
  const value = new URLSearchParams(search).get('data');
  if (value && /^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/.test(value)) return value;
  return 'data';
}

/**
 * @param {string} [dir]
 * @param {{ need?: (areas: object, data: object) => string[], onIssues?: (issues: object[]) => void }} [o]
 *   need: which areas to start with (src/areas.js). Test fixtures are small and come whole.
 */
export async function loadAll(dir = dataDir(), { need = () => [], onIssues } = {}) {
  const issues = [];
  const byArea = dir === 'data';
  const index = byArea ? fetchJson(INDEX) : null;
  index?.catch(() => {}); // dealt with below
  const early = new Map(byArea ? lastAreas().map((id) => [id, fetchSmall(areaFile(id))]) : []);
  for (const p of early.values()) p.catch(() => {});
  const common = fetchJson('schemas/common.json');
  const schemas = {};
  const files = {};
  // The app's own routes come light, lines later (src/route-lines.js).
  let routesSchema = null;
  await Promise.all(DATASETS.map(async (name) => {
    // Rules and data side by side: waiting for one before asking for the next costs a phone a second.
    await Promise.all([
      Promise.all([fetchJson(`schemas/${name}.schema.json`), common]).then(([own, shared]) => {
        schemas[name] = buildSchema(own, shared);
        if (name === 'routes') { routesSchema = schemas[name]; if (byArea) schemas[name] = lightSchema(routesSchema); }
      }),
      byArea && AREA_SETS.includes(name) ? null : fetchJson(`${dir}/${name}.json`).then((file) => { files[name] = file; }, (err) => {
        files[name] = null;
        issues.push({ dataset: name, path: '$', message: `could not load: ${err.message}` });
      })
    ]);
  }));
  let start = null;
  if (byArea) {
    try { start = startLists(await index); } catch (err) {
      start = Object.fromEntries(AREA_SETS.map((name) => [name, []]));
      issues.push({ dataset: 'spots', path: '$', message: `could not load: ${err.message}` });
    }
  }
  const result = checkAll(files, schemas, start);
  let areas = null;
  if (start?.everySpot) {
    let started = false;
    areas = createAreas({ data: result.data, schemas, get: fetchSmall, early, onIssues: (more) => (started ? onIssues?.(more) : issues.push(...more)) });
    await areas.bring(need(areas, result.data));
    started = true;
  }
  // A file that failed to load is already reported above, so skip the
  // duplicate "not a JSON object" issue for it.
  const rest = result.issues.filter((i) => !(files[i.dataset] === null && i.path === '$'));
  // How fresh the park closures are: the date of the newest data the source
  // vouches for (top-level "dataAsOf"), not just when the job last ran, so a
  // feed that stops updating shows its real age.
  const alertsChecked = files['park-alerts']?.dataAsOf ?? files['park-alerts']?.checked;
  // Same for the daily sightings feed.
  const sightingsChecked = byArea ? (await index.catch(() => null))?.sightingsChecked : files.sightings?.checked;
  return {
    data: result.data,
    areas,
    issues: issues.concat(rest),
    routesSchema,
    // Outside NSW: which parks each state's notices cover, and when they were read.
    alertStates: files['state-alerts']?.states ?? {},
    alertsChecked: typeof alertsChecked === 'string' ? alertsChecked : null,
    sightingsChecked: typeof sightingsChecked === 'string' ? sightingsChecked : null
  };
}
