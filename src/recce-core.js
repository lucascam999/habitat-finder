// Recce mode logic with no DOM, so Node tests and scripts/recce-ingest.mjs
// share it. A recce note is something Lucas adds himself (parking, a road, a
// gate or sign, a note). It is never checked by us, so it stays apart from the
// checked data and never touches access rules, gate times or scores.
//
// Notes are saved on the phone first (localStorage). "Send" opens a filled-in
// GitHub issue: the app holds no password, and nothing is public until Lucas
// taps Submit there. A workflow then puts it into data/recce.json.

import { kmBetween } from './data.js';

export const RECCE_KEY = 'hf.recce.v1';
export const REPO_URL = 'https://github.com/lucascam999/habitat-finder';
export const ISSUE_PREFIX = 'Spot details:';
// Forms opened from an app copy saved before the rename.
export const OLD_ISSUE_PREFIX = 'Recce:';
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
// GitHub refuses very long links (about 8,000 characters).
const MAX_URL = 7500;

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

// ---- Phone store ----------------------------------------------------------

export function loadRecce(storage) {
  try {
    const s = JSON.parse(storage.getItem(RECCE_KEY));
    return { records: Array.isArray(s?.records) ? s.records : [], removed: Array.isArray(s?.removed) ? s.removed : [] };
  } catch {
    return { records: [], removed: [] };
  }
}

/** Returns false when the phone would not save it. */
export function saveRecce(storage, store) {
  try { storage.setItem(RECCE_KEY, JSON.stringify(store)); return true; } catch { return false; }
}

const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/**
 * What to show: live notes with this phone's changes on top. Each comes back
 * as { rec, state } where state is 'live' or 'phone' (not live yet).
 */
export function mergeRecce(live, store) {
  const phone = new Map(store.records.map((r) => [r.id, r]));
  const removed = new Set(store.removed);
  const out = [];
  for (const rec of live) {
    if (removed.has(rec.id)) continue;
    const mine = phone.get(rec.id);
    phone.delete(rec.id);
    out.push(mine && !same(mine, rec) ? { rec: mine, state: 'phone' } : { rec, state: 'live' });
  }
  for (const rec of phone.values()) out.push({ rec, state: 'phone' });
  return out;
}

/** Drop phone copies that are now live, and removals that have gone through. */
export function tidyStore(live, store) {
  const byId = new Map(live.map((r) => [r.id, r]));
  return {
    records: store.records.filter((r) => !(byId.has(r.id) && same(byId.get(r.id), r))),
    removed: store.removed.filter((id) => byId.has(id))
  };
}

// ---- Sending --------------------------------------------------------------

/** The GitHub form link. Takes as many changes as fit; the rest go next time. */
export function issueLink(records, removed = []) {
  let add = [...records];
  const build = () => {
    const n = add.length + removed.length;
    const body = `Spot details from the Habitat Finder app. Tap Submit to send them. Anyone can see this page.\n\n\`\`\`json\n${JSON.stringify({ add, remove: removed })}\n\`\`\`\n`;
    return `${REPO_URL}/issues/new?${new URLSearchParams({ title: `${ISSUE_PREFIX} ${n} change${n === 1 ? '' : 's'}`, body })}`;
  };
  let url = build();
  while (url.length > MAX_URL && add.length > 1) { add = add.slice(0, -1); url = build(); }
  return { url, sent: add.map((r) => r.id), left: records.length - add.length };
}

/** Read the changes back out of an issue body. Throws on anything unexpected. */
export function parseIssue(body) {
  const m = /```json\s*([\s\S]*?)```/.exec(body || '');
  if (!m) throw new Error('no spot details found in the form');
  const d = JSON.parse(m[1]);
  if (!Array.isArray(d?.add) || !Array.isArray(d?.remove)) throw new Error('the spot details have the wrong shape');
  if (!d.remove.every((x) => typeof x === 'string')) throw new Error('the spot details have the wrong shape');
  return { add: d.add, remove: d.remove };
}

/** Apply changes to the live list: same id replaces, removed ids go. */
export function applyChanges(live, { add, remove }) {
  const gone = new Set([...remove, ...add.map((r) => r.id)]);
  return [...live.filter((r) => !gone.has(r.id)), ...add];
}
