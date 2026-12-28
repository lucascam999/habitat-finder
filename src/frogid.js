// Frogs confirmed by FrogID, from the captures file FrogID emails its users
// (Lucas, 27 Dec 2026). Read on this phone with no AI and nothing sent to
// FrogID or anyone else. A newer file updates the same captures, by their id,
// so nothing is ever counted twice. Unconfirmed captures are left out. They
// belong to the person: put away on log out and kept with their account.
import { nightDate } from './sydney-time.js';

export const FROGID_KEY = 'hf.frogid.v1';
const MAX_BYTES = 20e6;

/** Rows of a CSV file. Quoted cells can hold commas, quotes and new lines. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => { endCell(); if (row.length > 1 || row[0]) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') endCell();
    else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  endRow();
  return rows;
}

/** "2026-12-01 21:30:00 +1100" to an ISO time, or null. */
export function frogidTime(s) {
  const m = String(s).match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)\S* ?([+-]\d\d):?(\d\d)$/);
  const t = m ? Date.parse(`${m[1]}T${m[2]}${m[3]}:${m[4]}`) : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/**
 * @param {string} text  the CSV in FrogID's captures export
 * @returns {{ user: string, captures: object[], total: number }}  every capture; `names` is empty until FrogID confirms a frog
 */
export function parseFrogid(text) {
  const rows = parseCsv(text.replace(/^\ufeff/, ''));
  // A note about the data sits above the headings.
  const at = rows.findIndex((r) => r.includes('validated_frog_names') && r.includes('capture_time_in_zone') && r.includes('id'));
  if (at < 0) throw new Error('not-frogid');
  const col = Object.fromEntries(rows[at].map((name, i) => [name, i]));
  const captures = [];
  for (const r of rows.slice(at + 1)) {
    const get = (name) => r[col[name]] ?? '';
    const time = frogidTime(get('capture_time_in_zone'));
    if (!get('id') || !time) continue;
    const confirmed = get('validated_type') === 'frogs' && !/^pending/.test(get('status'));
    const num = (name) => (get(name).trim() && Number.isFinite(Number(get(name))) ? Number(get(name)) : null);
    captures.push({
      id: get('id'), at: time, lat: num('lat'), lng: num('lng'), acc: num('location_accuracy'),
      changed: frogidTime(get('date_last_modified')) || time,
      names: confirmed ? [...get('validated_frog_names').matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] || m[2]) : []
    });
  }
  return { user: rows[at + 1]?.[col.user_id] || '', captures, total: captures.length };
}

/** The CSV text inside a FrogID file: the zip as emailed, or the CSV itself. */
export async function frogidText(file) {
  if (file.size > MAX_BYTES) throw new Error('not-frogid');
  const buf = await file.arrayBuffer();
  const v = new DataView(buf);
  if (buf.byteLength < 22 || v.getUint32(0, true) !== 0x04034b50) return new TextDecoder().decode(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('not-frogid');
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    const [method, packed, size] = [v.getUint16(p + 10, true), v.getUint32(p + 20, true), v.getUint32(p + 24, true)];
    const [nameLen, extra, comment, local] = [v.getUint16(p + 28, true), v.getUint16(p + 30, true), v.getUint16(p + 32, true), v.getUint32(p + 42, true)];
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLen));
    if (/\.csv$/i.test(name) && !name.startsWith('__MACOSX')) {
      if (size > MAX_BYTES) throw new Error('not-frogid');
      const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const body = new Blob([buf.slice(from, from + packed)]);
      if (method === 0) return body.text();
      if (method === 8) return new Response(body.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    p += 46 + nameLen + extra + comment;
  }
  throw new Error('not-frogid');
}

/** Saved captures: { [capture id]: { at, lat, lng, acc, changed, names, user, walk? } } */
export function readFrogid(store = globalThis.localStorage) {
  try { return JSON.parse(store?.getItem(FROGID_KEY) || 'null') || {}; } catch { return {}; }
}
export function writeFrogid(saved, store = globalThis.localStorage) {
  if (Object.keys(saved).length) store.setItem(FROGID_KEY, JSON.stringify(saved)); else store.removeItem(FROGID_KEY);
}

/** Put a file's captures over the saved ones. A different FrogID user's file replaces them. */
export function mergeFrogid(saved, { user, captures }) {
  const same = Object.values(saved).every((c) => c.user === user);
  const out = same ? { ...saved } : {};
  for (const { id, ...c } of captures) {
    const old = out[id];
    if (old && old.changed > c.changed) continue; // an older file loaded later
    // FrogID can change its answer. The old one stays until placeCaptures() has put the walk right.
    const was = old?.walk ? old.was || (String(old.names) === String(c.names) ? null : old.names) : null;
    if (c.names.length || was) out[id] = { ...c, user, ...(old?.walk ? { walk: old.walk } : {}), ...(was ? { was } : {}) };
    else delete out[id];
  }
  return out;
}

// "phyllochroa" and "phyllochrous" are one frog under two genera.
// Frogs FrogID still lists under an older genus, where the ending alone fits two of ours.
const OLD_NAMES = { 'litoria peronii': 'pengilleyia peronii', 'litoria tyleri': 'pengilleyia tyleri', 'litoria littlejohni': 'rawlinsonia littlejohni', 'lechriodus fletcheri': 'platyplectrum fletcheri', 'papurana daemeli': 'hylarana daemeli', 'neobatrachus sudellae': 'neobatrachus sudelli', 'limnodynastes dumerilii grayi': 'limnodynastes grayi' };
const cleanStem = (name) => (name.toLowerCase().split(' ')[1] || '').replace(/(?:ous|us|um|is|oa|a|e)$/, '');

/**
 * FrogID's name for a frog to our species. FrogID and we both follow current
 * names; when only the ending differs, one clear match is enough. The genus may
 * differ only for tree frogs FrogID still keeps in Litoria: elsewhere a shared
 * ending is another animal (Crinia tasmaniensis is not Limnodynastes tasmaniensis).
 */
export function frogMatcher(species) {
  const frogs = species.filter((s) => s.group === 'frogs');
  const exact = new Map(frogs.map((s) => [s.scientificName.toLowerCase(), s.id]));
  const byStem = new Map();
  const put = (k, id) => byStem.set(k, byStem.has(k) ? null : id);
  const genus = (name) => name.toLowerCase().split(' ')[0];
  for (const s of frogs) {
    const stem = cleanStem(s.scientificName);
    put(`${genus(s.scientificName)} ${stem}`, s.id);
    if (s.family === 'Pelodryadidae' && genus(s.scientificName) !== 'litoria') put(`litoria ${stem}`, s.id);
  }
  return (name) => exact.get(name.toLowerCase()) ?? exact.get(OLD_NAMES[name.toLowerCase()]) ?? byStem.get(`${genus(name)} ${cleanStem(name)}`) ?? null;
}

/**
 * Load a file as FrogID emails it, picked in Me or opened from another app.
 * @returns {Promise<string>}  what to tell the person
 */
export async function loadFrogid(file, store = globalThis.localStorage) {
  try {
    const got = parseFrogid(await frogidText(file));
    writeFrogid(mergeFrogid(readFrogid(store), got), store);
    const sure = got.captures.filter((c) => c.names.length);
    const kinds = new Set(sure.flatMap((c) => c.names)).size;
    return sure.length ? `Loaded. FrogID has confirmed ${kinds} kind${kinds === 1 ? '' : 's'} of frog in ${sure.length} of your ${got.total} recordings.` : `Nothing confirmed yet in ${got.total} recording${got.total === 1 ? '' : 's'}. Load a newer file later.`;
  } catch (err) {
    return err.name === 'QuotaExceededError' ? 'This phone is out of room, so it was not saved.' : 'That is not a FrogID captures file. Use the zip FrogID emailed you, or the CSV inside it.';
  }
}

/** Life list rows, one per frog. */
export function frogidRows(saved, match) {
  const rows = new Map();
  for (const c of Object.values(saved)) {
    for (const name of new Set(c.names)) {
      const id = match(name);
      const key = id || name;
      const on = nightDate(c.at);
      const cur = rows.get(key);
      if (!cur) rows.set(key, { id, name, first: on, count: 1 });
      else { cur.count += 1; if (on < cur.first) cur.first = on; }
    }
  }
  return [...rows.values()];
}

/**
 * Add confirmed frogs to the walks they were recorded on, each capture once,
 * so a frog he later takes off a walk stays off.
 * @param {object} saved  readFrogid()
 * @param {(capture: object) => string|null} walkFor  the walk's id, or null when none fits
 * @param {(id: string) => object[]} foundOn  a walk's finds
 * @returns {{ saved: object, walks: Map<string, object[]>, on: Map<string, number> }}  the new finds of each changed walk, and how many frogs were new or changed on each walk a capture was just placed on
 */
export function placeCaptures(saved, walkFor, foundOn, match) {
  const out = { ...saved };
  const walks = new Map();
  const on = new Map();
  for (const [key, c] of Object.entries(saved).sort((a, b) => a[1].at.localeCompare(b[1].at))) {
    if (c.walk && !c.was) continue;
    const walk = c.walk || walkFor(c);
    if (!walk) continue;
    const { was = [], ...now } = c;
    if (c.names.length) out[key] = { ...now, walk }; else delete out[key];
    const before = walks.get(walk) || foundOn(walk);
    if (!before) continue; // that walk has been deleted
    let found = before;
    let changed = walks.has(walk);
    let n = 0;
    const kinds = (names) => new Set(names.map(match).filter(Boolean));
    // Taken back by FrogID: off the walk, if this capture is what put it there and no other confirms it.
    for (const speciesId of kinds(was)) {
      if (kinds(c.names).has(speciesId) || Object.entries(saved).some(([k, x]) => k !== key && x.walk === walk && kinds(x.names).has(speciesId))) continue;
      const left = found.filter((f) => !(f.speciesId === speciesId && f.how === 'heard' && f.at === c.at));
      if (left.length !== found.length) { found = left; changed = true; n += 1; }
    }
    for (const speciesId of kinds(c.names)) {
      if (kinds(was).has(speciesId)) continue; // already dealt with, so one he took off stays off
      const old = found.find((f) => f.speciesId === speciesId);
      if (old && !old.guess) continue;
      changed = true;
      n += 1;
      if (old) found = found.map((f) => { if (f !== old) return f; const { guess, ...sure } = f; return sure; });
      else found = [...found, { speciesId, how: 'heard', at: c.at, ...(c.lat !== null && c.lng !== null && c.acc !== null && c.acc <= 50 ? { pts: [[c.lat, c.lng, c.at, 'gps']] } : {}) }];
    }
    if (changed) walks.set(walk, found);
    on.set(walk, (on.get(walk) || 0) + n);
  }
  return { saved: out, walks, on };
}
