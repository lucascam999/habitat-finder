// One small file per record, so two people adding spots never touch the same
// file. The app and the scripts still read the joined files (data/spots.json
// and the others below). Those are made here and are not in git.
//
//   records/<set>/<id>.json   one record
//   records/<set>/_file.json  the joined file with its list left empty
//   records/<set>/_order.json the order from before the split. It is never
//                             added to: newer records follow it, sorted by id.
//
// Usage: node scripts/records/sync.mjs [--take records|joined]
//        node scripts/records/sync.mjs --add <set> <file.json>
//
// Works both ways. If the record files changed (git pull, or edited by hand)
// the joined file is made again. If a joined file changed (edited, or written
// by a script) only the records that differ are saved. If both changed it
// stops, and --take says which one to keep. Tests, the server, the build and
// every script that reads these files run it by themselves. --add saves the
// records in a file with the same layout as the joined one, such as what
// scripts/routes/build.py writes, and leaves every other record alone.
// data/routes-light.json is made from the routes as well (slim-routes.mjs), and
// data/park-species.json and data/known-here.json from data/published-records.json
// (park-species.mjs).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { knownHere, parkSpecies } from './park-species.mjs';
import { slimRoutes } from './slim-routes.mjs';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** pad: spaces before each record, or null for one record a line. skip: a header field that changes on every rebuild and is not worth saving. */
export const SETS = {
  spots: { file: 'data/spots.json', key: 'spots', pad: 4 },
  routes: { file: 'data/routes.json', key: 'routes', pad: null, line: '', skip: /"built":"[\d-]*"/ },
  access: { file: 'data/access.json', key: 'access', pad: 4 },
  subareas: { file: 'data/subareas.json', key: 'subareas', pad: 4 },
  feasibility: { file: 'data/feasibility.json', key: 'checks', pad: null, line: '\n' },
  'spot-habitat': { file: 'data/spot-habitat.json', key: 'checks', pad: null, line: '\n' },
  'local-records': { file: 'data/local-records.json', key: 'spots', pad: 4 },
  recipes: { file: 'scripts/routes/recipes.json', key: 'routes', pad: 2, id: 'spotId' }
};
/** Also made here, from data/routes.json: what the app loads at the start. Never edited, so it is only ever written. */
export const LIGHT_ROUTES = 'data/routes-light.json';
/** Made from PUBLISHED, for the spot page. Never edited either. */
export const PARK_SPECIES = 'data/park-species.json';
/** Threatened animals published as living in each spot's park, for the scores. Made from PUBLISHED too. */
export const KNOWN_HERE = 'data/known-here.json';
const PUBLISHED = 'data/published-records.json';
const ID = /^[a-z0-9][a-z0-9-]*$/;

/** The text of each item in the list called key, and the file with that list emptied. Text, not values, so numbers like 3.0 stay as written. */
export function cut(text, key) {
  JSON.parse(text); // a broken file stops here
  let depth = 0;
  let start = -1;
  let from = -1;
  const items = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const open = i;
      for (i++; text[i] !== '"'; i++) if (text[i] === '\\') i++;
      if (from < 0 && depth === 1 && text.slice(open + 1, i) === key) {
        const m = /^\s*:\s*\[/.exec(text.slice(i + 1, i + 50));
        if (m) { from = i + 1 + m[0].length; i = from - 1; depth = 2; }
      }
    } else if (c === '{' || c === '[') {
      if (from >= 0 && depth === 2) start = i;
      depth++;
    } else if (c === '}' || c === ']') {
      depth--;
      if (from >= 0 && depth === 2) items.push(text.slice(start, i + 1));
      if (from >= 0 && depth === 1) return { items, frame: `${text.slice(0, from)}${text.slice(i)}` };
    }
  }
  throw new Error(`no list called "${key}"`);
}

const compact = (text) => (text.includes('\n') ? JSON.stringify(JSON.parse(text)) : text);
/** A record as its own file holds it. */
export function toPart(set, raw) {
  if (set.pad === null) return `${compact(raw)}\n`;
  const pad = ' '.repeat(set.pad);
  const lines = raw.split('\n');
  const neat = lines.length > 1 && lines.slice(1).every((l) => l.startsWith(pad));
  return `${neat ? lines.map((l, i) => (i ? l.slice(set.pad) : l)).join('\n') : JSON.stringify(JSON.parse(raw), null, set.pad / 2)}\n`;
}

const dirOf = (root, name) => `${root}records/${name}/`;
const idsIn = (dir) => readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_')).map((f) => f.slice(0, -5));

/** The joined file, from the record files. */
export function joined(name, root = ROOT) {
  const set = SETS[name];
  const dir = dirOf(root, name);
  const here = new Set(idsIn(dir));
  const old = JSON.parse(readFileSync(`${dir}_order.json`, 'utf8')).filter((id) => here.has(id));
  for (const id of old) here.delete(id);
  const items = [...old, ...[...here].sort()].map((id) => {
    const text = readFileSync(`${dir}${id}.json`, 'utf8').trim();
    let own;
    try { own = JSON.parse(text)[set.id || 'id']; } catch (err) { throw new Error(`records/${name}/${id}.json: ${err.message}`); }
    if (own !== id) throw new Error(`records/${name}/${id}.json holds "${own}": the file name must be the id`);
    return set.pad === null ? compact(text) : text.split('\n').join(`\n${' '.repeat(set.pad)}`);
  });
  const [open, between, close] = set.pad === null
    ? [set.line, `,${set.line}`, set.line]
    : [`\n${' '.repeat(set.pad)}`, `,\n${' '.repeat(set.pad)}`, `\n${' '.repeat(set.pad / 2)}`];
  const frame = readFileSync(`${dir}_file.json`, 'utf8');
  const at = new RegExp(`"${set.key}"\\s*:\\s*\\[`).exec(frame);
  const cutAt = at.index + at[0].length;
  return frame.slice(0, cutAt) + (items.length ? open + items.join(between) + close : '') + frame.slice(frame.indexOf(']', cutAt));
}

/** Save the records of a joined file that differ. With only, records it doesn't have are left alone. */
function save(name, text, root, only = false) {
  const set = SETS[name];
  const dir = dirOf(root, name);
  const { items, frame } = cut(text, set.key);
  const parts = new Map();
  for (const raw of items) {
    const id = JSON.parse(raw)[set.id || 'id'];
    if (!ID.test(id || '')) throw new Error(`${set.file}: "${id}" can't be a file name`);
    if (parts.has(id)) throw new Error(`${set.file}: "${id}" is there twice`);
    parts.set(id, toPart(set, raw));
  }
  const changed = [];
  for (const [id, part] of parts) {
    const f = `${dir}${id}.json`;
    if (existsSync(f) && readFileSync(f, 'utf8') === part) continue;
    writeFileSync(f, part);
    changed.push(id);
  }
  if (only) return changed;
  for (const id of idsIn(dir)) if (!parts.has(id)) { rmSync(`${dir}${id}.json`); changed.push(`${id} (removed)`); }
  const plain = (s) => (set.skip ? s.replace(set.skip, '') : s);
  const empty = frame.replace(new RegExp(`("${set.key}"\\s*:\\s*\\[)\\s*\\]`), '$1]');
  if (plain(empty) !== plain(readFileSync(`${dir}_file.json`, 'utf8'))) { writeFileSync(`${dir}_file.json`, empty); changed.push('_file'); }
  return changed;
}

/** Save the records in a file laid out like the joined one, and nothing else. */
export function add(name, file, { root = ROOT } = {}) {
  if (!SETS[name]) throw new Error(`no set called "${name}": ${Object.keys(SETS).join(', ')}`);
  sync({ root });
  const changed = locked(root, () => save(name, readFileSync(file, 'utf8'), root, true));
  sync({ root });
  return changed;
}

const hash = (text) => createHash('sha1').update(text).digest('hex');
const readOr = (f, or) => { try { return readFileSync(f, 'utf8'); } catch { return or; } };
const lightText = (root) => slimRoutes(readFileSync(root + SETS.routes.file, 'utf8'));
/** Null where there are no published records (a test folder). */
const parkText = (root) => { const all = readOr(root + PUBLISHED, null); return all === null ? null : parkSpecies(all); };
/** Null where any of the three is missing (a test folder). */
const knownText = (root) => {
  const [all, spots, species] = [PUBLISHED, SETS.spots.file, 'data/species.json'].map((f) => readOr(root + f, null));
  return all === null || spots === null || species === null ? null : knownHere(all, JSON.parse(spots).spots, JSON.parse(species).species);
};
function putKnown(root) {
  const known = knownText(root);
  if (known !== null && readOr(root + KNOWN_HERE, null) !== known) put(root + KNOWN_HERE, known);
}
function put(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

// Tests run side by side: one at a time in here.
function locked(root, work) {
  const lock = `${root}records/.lock`;
  for (let i = 0; ; i++) {
    try { mkdirSync(lock); break; } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      let age = 0;
      try { age = Date.now() - statSync(lock).mtimeMs; } catch { continue; }
      if (age > 30000) rmSync(lock, { recursive: true, force: true }); // left by a run that was killed
      else if (i > 1200) throw new Error('another sync is stuck: delete records/.lock');
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try { return work(); } finally { rmSync(lock, { recursive: true, force: true }); }
}

/** Bring the record files and the joined files into line. Returns what was done, by set. */
export function sync({ root = ROOT, take = null, names = Object.keys(SETS) } = {}) {
  const park = parkText(root);
  if (park !== null && readOr(root + PARK_SPECIES, null) !== park) put(root + PARK_SPECIES, park);
  // Nearly always there is nothing to do, and then nobody has to wait.
  const known = JSON.parse(readOr(`${root}records/.sync.json`, '{}'));
  if (names.every((name) => { const now = readOr(root + SETS[name].file, null); return now !== null && known[name] === hash(now) && now === joined(name, root); })
    && (!names.includes('routes') || readOr(root + LIGHT_ROUTES, null) === lightText(root))) { putKnown(root); return {}; }
  return locked(root, () => {
    const stateFile = `${root}records/.sync.json`;
    const state = JSON.parse(readOr(stateFile, '{}'));
    const done = {};
    for (const name of names) {
      const file = root + SETS[name].file;
      let want = joined(name, root);
      const now = readOr(file, null);
      if (now !== want) {
        const joinedChanged = now !== null && hash(now) !== state[name];
        const recordsChanged = hash(want) !== state[name];
        if (joinedChanged && recordsChanged && !take) {
          throw new Error(`${SETS[name].file} and records/${name}/ both changed. Keep one: node scripts/records/sync.mjs --take joined (or records)`);
        }
        if (now !== null && (take ? take === 'joined' : joinedChanged)) {
          done[name] = save(name, now, root);
          want = joined(name, root);
        } else done[name] = ['joined'];
        if (want !== now) put(file, want);
      }
      state[name] = hash(want);
    }
    if (names.includes('routes')) {
      const light = lightText(root);
      if (readOr(root + LIGHT_ROUTES, null) !== light) put(root + LIGHT_ROUTES, light);
    }
    putKnown(root);
    const next = JSON.stringify(state);
    if (next !== readOr(stateFile, '')) put(stateFile, next);
    return done;
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [flag, a, b] = process.argv.slice(2);
  const good = flag === undefined || (flag === '--take' && ['records', 'joined'].includes(a)) || (flag === '--add' && a && b);
  if (!good) { console.error('Usage: sync.mjs [--take records|joined] or [--add <set> <file.json>]'); process.exit(2); }
  try {
    const done = flag === '--add' ? { [a]: add(a, b) } : sync({ take: a });
    for (const [name, what] of Object.entries(done)) {
      if (what[0] !== 'joined') console.error(`records/${name}: saved ${what.slice(0, 12).join(', ')}${what.length > 12 ? ` and ${what.length - 12} more` : ''}`);
    }
  } catch (err) { console.error(err.message); process.exit(1); }
}
