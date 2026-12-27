// Browser side: fetch schemas and data files, then check them.
import { DATASETS, buildSchema, checkAll } from './data.js';
import { lightSchema } from './route-lines.js';

export async function fetchJson(url, signal) {
  const res = await fetch(url, { cache: 'no-cache', signal });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

/**
 * Data folder. Tests point this at fixtures with ?data=tests/fixtures/<name>.
 * Only plain relative folder names are accepted.
 */
export function dataDir(search = location.search) {
  const value = new URLSearchParams(search).get('data');
  if (value && /^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/.test(value)) return value;
  return 'data';
}

export async function loadAll(dir = dataDir()) {
  const issues = [];
  const common = fetchJson('schemas/common.json');
  const schemas = {};
  const files = {};
  // The app's own routes come light, lines later (src/route-lines.js). Fixtures are small and come whole.
  const light = dir === 'data';
  let routesSchema = null;
  await Promise.all(DATASETS.map(async (name) => {
    // Rules and data side by side: waiting for one before asking for the next costs a phone a second.
    await Promise.all([
      Promise.all([fetchJson(`schemas/${name}.schema.json`), common]).then(([own, shared]) => {
        schemas[name] = buildSchema(own, shared);
        if (name === 'routes') { routesSchema = schemas[name]; if (light) schemas[name] = lightSchema(routesSchema); }
      }),
      fetchJson(`${dir}/${name === 'routes' && light ? 'routes-light' : name}.json`).then((file) => { files[name] = file; }, (err) => {
        files[name] = null;
        issues.push({ dataset: name, path: '$', message: `could not load: ${err.message}` });
      })
    ]);
  }));
  const result = checkAll(files, schemas);
  // A file that failed to load is already reported above, so skip the
  // duplicate "not a JSON object" issue for it.
  const rest = result.issues.filter((i) => !(files[i.dataset] === null && i.path === '$'));
  // How fresh the park closures are: the date of the newest data the source
  // vouches for (top-level "dataAsOf"), not just when the job last ran, so a
  // feed that stops updating shows its real age.
  const alertsChecked = files['park-alerts']?.dataAsOf ?? files['park-alerts']?.checked;
  // Same for the daily sightings feed.
  const sightingsChecked = files.sightings?.checked;
  return {
    data: result.data,
    issues: issues.concat(rest),
    routesSchema,
    // Outside NSW: which parks each state's notices cover, and when they were read.
    alertStates: files['state-alerts']?.states ?? {},
    alertsChecked: typeof alertsChecked === 'string' ? alertsChecked : null,
    sightingsChecked: typeof sightingsChecked === 'string' ? sightingsChecked : null
  };
}
