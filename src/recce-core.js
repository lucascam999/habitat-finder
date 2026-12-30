// Edit spot details: the logic, with no DOM or network, so Node tests can run
// it. (Called "recce" in the code, its first name.) An edit is something a
// person adds to a spot: parking, a road, a gate or sign, a note, or "confirm
// spot". Edits are never checked by us, so they stay apart from the checked
// data and never touch access rules, gate times, warnings or scores.
//
// Each person's edits are saved with their account and show to them at once.
// Everyone else sees one only after Lucas approves it (his choice, 26 Dec
// 2026). src/spot-edits.js does the sending; the rules that enforce it are in
// scripts/backup/firestore.rules.

import { kmBetween } from './data.js';

export const RECCE_KEY = 'hf.recce.v1';
export const KINDS = {
  parking: { label: 'Parking', pin: 'P?', hint: 'Side of the road, room for 2 cars' },
  road: { label: 'Road', pin: '', hint: 'Sealed, good heath both sides' },
  gate: { label: 'Gate or sign', pin: 'G?', hint: 'Gate shut, sign says 8:30pm' },
  note: { label: 'Note', pin: 'i?', hint: 'Track is overgrown past the bend' }
};
export const SIGNS = {
  'not-checked': 'Signs not checked',
  'none-seen': 'No signs seen',
  'parking-ok': 'Signs allow parking',
  'no-parking': 'No parking signs'
};
/** How far from the spot a note may be, in km. Catches a map dragged far away. */
export const MAX_KM = 15;
const MAX_POINTS = 60;

const r5 = (n) => Math.round(n * 1e5) / 1e5;
export const pointOf = (rec) => (rec.path ? { lat: rec.path[0][0], lng: rec.path[0][1] } : { lat: rec.lat, lng: rec.lng });

/** Length of a [lat, lng] path in km, one decimal. */
export function pathKm(path = []) {
  let km = 0;
  for (let i = 1; i < path.length; i++) km += kmBetween({ lat: path[i - 1][0], lng: path[i - 1][1] }, { lat: path[i][0], lng: path[i][1] });
  return Math.round(km * 10) / 10;
}

/** Thin a recorded path to at most `max` points, keeping the bends (Douglas-Peucker). */
export function simplify(path, max = MAX_POINTS) {
  if (path.length <= 2) return path;
  const k = Math.cos((path[0][0] * Math.PI) / 180);
  const off = (p, a, b) => {
    const [ax, ay, bx, by, px, py] = [a[1] * k, a[0], b[1] * k, b[0], p[1] * k, p[0]];
    const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / len2)) : 0;
    return Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay));
  };
  const run = (tol) => {
    const keep = new Set([0, path.length - 1]);
    const stack = [[0, path.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      let best = -1;
      let d = tol;
      for (let i = a + 1; i < b; i++) { const o = off(path[i], path[a], path[b]); if (o > d) { d = o; best = i; } }
      if (best > 0) { keep.add(best); stack.push([a, best], [best, b]); }
    }
    return path.filter((_, i) => keep.has(i));
  };
  let tol = 0.00004; // about 4 m
  let out = run(tol);
  while (out.length > max) { tol *= 1.5; out = run(tol); }
  return out;
}

/** Build a clean record from the recce panel. */
export function makeRecord({ id, spotId, kind, name, at, path, signs, via, seenOn }) {
  const rec = { id, spotId, kind, name: name.replace(/\s+/g, ' ').trim().slice(0, 80) || 'No description' };
  if (kind === 'road') rec.path = simplify(path).map(([a, b]) => [r5(a), r5(b)]);
  else { rec.lat = r5(at.lat); rec.lng = r5(at.lng); }
  if (kind === 'parking') rec.signs = signs || 'not-checked';
  rec.seenOn = seenOn;
  rec.via = via === 'gps' ? 'gps' : 'map';
  return rec;
}

export function newId(kind, seenOn, now = Date.now()) {
  return `${kind}-${seenOn}-${now.toString(36).slice(-6)}`;
}

/** Problems a schema cannot catch: right shape for its kind, and near its spot. */
export function recordProblems(rec, spot) {
  const out = [];
  if (!spot) return [`spot "${rec.spotId}" not found`];
  if (rec.kind === 'road' ? !rec.path || rec.lat !== undefined || rec.lng !== undefined : rec.path || rec.lat === undefined || rec.lng === undefined) {
    out.push(rec.kind === 'road' ? 'a road needs a path and no single point' : `a ${rec.kind} needs lat and lng and no path`);
    return out;
  }
  if (rec.signs && rec.kind !== 'parking') out.push('signs is for parking only');
  const pts = rec.path ? rec.path.map(([lat, lng]) => ({ lat, lng })) : [rec];
  const far = Math.max(...pts.map((p) => kmBetween(p, spot.location)));
  if (!(far <= MAX_KM)) out.push(`is ${far.toFixed(1)} km from the spot (limit ${MAX_KM} km)`);
  return out;
}

/**
 * Threatened species named in a note. Notes are public once sent, and
 * threatened species stay at area level, so these are never sent.
 */
export function threatenedNamed(text, species) {
  const norm = (s) => ` ${s.toLowerCase().replace(/['\u2019]/g, '').replace(/[^a-z]+/g, ' ').trim()} `;
  const words = norm(text);
  return species.filter((s) => s.threatened)
    .filter((s) => [s.commonName, s.scientificName].filter(Boolean).some((n) => words.includes(norm(n))))
    .map((s) => s.commonName);
}

/** "Confirm spot": one checklist per person per spot, renewed each time they do it. */
export const CORRECT = 'correct';
/** What can be ticked as right (Lucas, 26 Dec 2026). Left out means not checked. */
export const CHECKS = { parking: 'Parking', gate: 'Gate and signs', track: 'Track matches the map', night: 'Fine to walk at night', habitat: 'Habitat' };
const cleanTicks = (raw) => Object.keys(CHECKS).filter((k) => Array.isArray(raw) && raw.includes(k));

/** "Something's wrong here" (Lucas, 30 Dec 2026): a lead to check, never a change to the spot. */
export const REPORT = 'report';
export const REPORTS = {
  gate: 'Gate is locked',
  closed: 'Track or road is closed',
  blocked: 'Can\u2019t get through',
  parking: 'Parking is gone or not allowed',
  details: 'The map or details are wrong',
  other: 'Something else'
};
export const REPORT_MAX = 140;

/** A clean report. No place, name or account goes in it. Null when it says nothing. */
export function makeReport({ id, spotId, what, name, seenOn }) {
  const note = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, REPORT_MAX) : '';
  if (!Object.hasOwn(REPORTS, what) || (what === 'other' && !note)) return null;
  return { id, spotId, kind: REPORT, what, ...(note ? { name: note } : {}), seenOn };
}

/**
 * Rebuild an edit from outside, keeping only what an edit may hold. Null when
 * it is not usable. Used before showing or approving anything someone sent.
 */
export function cleanEdit(raw, id, spots) {
  const spot = spots.get(raw?.spotId);
  if (!spot || !/^[a-z0-9-]{1,80}$/.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(raw.seenOn || '')) return null;
  if (raw.kind === CORRECT) {
    const right = cleanTicks(raw.right);
    return right.length ? { id, spotId: spot.id, kind: CORRECT, seenOn: raw.seenOn, right } : null;
  }
  if (raw.kind === REPORT) return makeReport({ id, spotId: spot.id, what: raw.what, name: raw.name, seenOn: raw.seenOn });
  if (!Object.hasOwn(KINDS, raw.kind) || typeof raw.name !== 'string') return null;
  const num = (x) => typeof x === 'number' && Number.isFinite(x);
  const road = raw.kind === 'road';
  if (road ? !(Array.isArray(raw.path) && raw.path.length >= 2 && raw.path.length <= 500 && raw.path.every((p) => Array.isArray(p) && num(p[0]) && num(p[1]))) : !(num(raw.lat) && num(raw.lng))) return null;
  const rec = makeRecord({ id, spotId: spot.id, kind: raw.kind, name: raw.name, at: raw, path: raw.path, signs: Object.hasOwn(SIGNS, raw.signs) ? raw.signs : undefined, via: raw.via, seenOn: raw.seenOn });
  return recordProblems(rec, spot).length ? null : rec;
}

export const same = (a, b) => JSON.stringify(Object.entries(a || {}).sort()) === JSON.stringify(Object.entries(b || {}).sort());

// ---- What everyone sees ---------------------------------------------------
// One small online record, so opening the app costs one read:
// { edits: [edit], correct: { spotId: { editId: { on: date, right: [item] } } } }

export function readShared(text, spots) {
  let d;
  try { d = JSON.parse(text); } catch { d = null; }
  const edits = (Array.isArray(d?.edits) ? d.edits : []).map((r) => cleanEdit(r, r?.id || '', spots)).filter((r) => r && r.kind !== CORRECT);
  const correct = {};
  for (const [spotId, by] of Object.entries(d?.correct || {})) {
    const good = Object.entries(by || {}).map(([id, x]) => [id, { on: x?.on, right: cleanTicks(x?.right) }])
      .filter(([, x]) => /^\d{4}-\d{2}-\d{2}$/.test(x.on) && x.right.length);
    if (good.length) correct[spotId] = Object.fromEntries(good);
  }
  return { edits, correct };
}

/** Approve and take down: a new shared record. The same id replaces. */
export function applyShared(shared, { add = [], remove = [] }) {
  const gone = new Set([...remove, ...add.map((r) => r.id)]);
  const correct = Object.fromEntries(Object.entries(shared.correct).map(([s, by]) => [s, Object.fromEntries(Object.entries(by).filter(([id]) => !gone.has(id)))]));
  for (const r of add) if (r.kind === CORRECT) correct[r.spotId] = { ...correct[r.spotId], [r.id]: { on: r.seenOn, right: r.right } };
  return {
    edits: [...shared.edits.filter((r) => !gone.has(r.id)), ...add.filter((r) => r.kind !== CORRECT)],
    correct: Object.fromEntries(Object.entries(correct).filter(([, by]) => Object.keys(by).length))
  };
}
export const sharedHas = (shared, rec) => (rec.kind === CORRECT ? shared.correct[rec.spotId]?.[rec.id]?.on === rec.seenOn && same(shared.correct[rec.spotId][rec.id].right, rec.right) : shared.edits.some((r) => same(r, rec)));
export const sharedHasId = (shared, id) => shared.edits.some((r) => r.id === id) || Object.values(shared.correct).some((by) => id in by);

/** How a spot has been confirmed, with this person's own on top. right counts people per item. */
export function correctFor(shared, records, spotId) {
  const by = { ...shared.correct[spotId] };
  const mine = records.find((r) => r.kind === CORRECT && r.spotId === spotId && r.right) || null;
  if (mine) by[mine.id] = { on: mine.seenOn, right: mine.right };
  const all = Object.values(by);
  const right = Object.fromEntries(Object.keys(CHECKS).map((k) => [k, all.filter((x) => x.right.includes(k)).length]).filter(([, n]) => n));
  return { n: all.length, last: all.map((x) => x.on).sort().at(-1) || null, right, mine };
}

// ---- This person's own edits ----------------------------------------------
// records: theirs. removed: ids to take back online. sent: what was last sent
// for approval, by id. refused: ids Lucas did not approve or took down.

export function loadRecce(storage) {
  let s;
  try { s = JSON.parse(storage.getItem(RECCE_KEY)); } catch { s = null; }
  const list = (x) => (Array.isArray(x) ? x : []);
  return { records: list(s?.records), removed: list(s?.removed), sent: s?.sent && typeof s.sent === 'object' ? s.sent : {}, refused: list(s?.refused) };
}

/** Returns false when the phone would not save it. */
export function saveRecce(storage, store) {
  try { storage.setItem(RECCE_KEY, JSON.stringify(store)); return true; } catch { return false; }
}

/** Two phones changed them at once: keep everything, the first one's where they clash. */
export function mergeStores(a, b) {
  const removed = [...new Set([...(a.removed || []), ...(b.removed || [])])];
  const records = [...new Map([...(b.records || []), ...(a.records || [])].map((x) => [x.id, x])).values()].filter((r) => !removed.includes(r.id));
  return { records, removed, sent: { ...b.sent, ...a.sent }, refused: [...new Set([...(a.refused || []), ...(b.refused || [])])] };
}
