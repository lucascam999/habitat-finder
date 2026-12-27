// What goes into a shared walk and what is let out of one. No network and no
// DOM, so Node tests can run it.
//
// Sharing copies a walk into its own record. The copy leaves out anything
// that is only the owner's business: their notes, their lessons, and their
// saved scores, which hold how far they live from the spot. Whoever joins
// works out the weather, habitat and scores again on their own phone.
import { prints } from './backup-core.js';
import { readStore } from './log-core.js';

export const JOINED_KEY = 'hf.joinedWalks.v1';
export const NAME_KEY = 'hf.shareName.v1';
export const LINK_DAYS = 7;
const CODE = /^[0-9a-f]{32}$/;

export const cleanName = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 40);
export const joinedId = (sid) => `joined-${sid}`;
export const joinUrl = (base, code) => `${base}#join=${code}`;
/** The secret from a join link's #part, or null. It never reaches a web server. */
export function codeFrom(hash) {
  const code = /^#join=(.+)$/.exec(hash || '')?.[1];
  return CODE.test(code || '') ? code : null;
}

const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));

/** The copy of a walk that members get. @param {{ by: string, title: string, people: string[], photos: string[] }} o */
export function toShared(log, { by, title, people = [], photos = [] }) {
  return defined({
    date: log.date, spotId: log.spotId, title, place: log.place && { name: log.place.name, lat: log.place.lat, lng: log.place.lng },
    hours: log.hours, method: log.method, startedAt: log.startedAt, endedAt: log.endedAt, km: log.km,
    found: (log.found || []).map((f) => defined({ speciesId: f.speciesId, how: f.how, guess: f.guess === true || undefined, count: f.count, at: f.at, pts: f.pts, tags: f.tags })),
    otherFinds: log.otherFinds, weatherNote: log.weatherNote, track: log.track, drawn: log.drawn?.map((r) => ({ mode: r.mode, path: r.path })),
    by, people, photos
  });
}
export const sharedPrint = (copy) => prints(copy).hash;

// ---- Reading someone else's copy: keep only what fits, drop the rest ----

const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : undefined);
const num = (v, lo, hi) => (typeof v === 'number' && v >= lo && v <= hi ? v : undefined);
const iso = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : undefined);
const id = (v) => (typeof v === 'string' && /^[a-z0-9-]{1,120}$/.test(v) ? v : undefined);
const list = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
const points = (v) => list(v, 20000).filter((p) => Array.isArray(p) && num(p[0], -90, 90) !== undefined && num(p[1], -180, 180) !== undefined)
  .map((p) => p.slice(0, 5).map((x) => (typeof x === 'number' || x === null ? x : text(x, 40) ?? null)));
const tags = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).slice(0, 20).map(([k, x]) => [text(k, 30), Array.isArray(x) ? x.slice(0, 20).map((y) => text(y, 40)).filter(Boolean) : text(x, 40)]).filter(([, x]) => x)) : undefined);

/** @returns {object|null} a walk the Log can show, or null when it is not one */
export function fromShared(sid, raw) {
  const date = /^\d{4}-\d\d-\d\d$/.test(raw?.date) && Number.isFinite(Date.parse(raw.date)) ? raw.date : null;
  if (!date || !id(raw.spotId)) return null;
  const place = raw.place && num(raw.place.lat, -90, 90) !== undefined && num(raw.place.lng, -180, 180) !== undefined
    ? { name: text(raw.place.name, 80) || 'Their place', lat: raw.place.lat, lng: raw.place.lng } : undefined;
  const drawn = list(raw.drawn, 200).map((r) => ({ mode: r?.mode === 'drive' ? 'drive' : 'walk', path: points(r?.path) })).filter((r) => r.path.length > 1);
  const track = points(raw.track);
  return defined({
    id: joinedId(sid), date, spotId: raw.spotId, place, hours: num(raw.hours, 0, 24) ?? 2, method: raw.method === 'cruise' ? 'cruise' : 'walk',
    startedAt: iso(raw.startedAt), endedAt: iso(raw.endedAt), km: num(raw.km, 0, 1000),
    found: list(raw.found, 200).filter((f) => id(f?.speciesId) && ['seen', 'heard'].includes(f.how))
      .map((f) => defined({ speciesId: f.speciesId, how: f.how, guess: f.guess === true || undefined, count: num(f.count, 1, 999), at: iso(f.at), pts: f.pts ? points(f.pts) : undefined, tags: tags(f.tags) })),
    otherFinds: text(raw.otherFinds, 500), weatherNote: text(raw.weatherNote, 300),
    track: track.length > 1 ? track : undefined, drawn: drawn.length ? drawn : undefined, targets: [], modelVersion: 'none',
    joined: { sid, title: text(raw.title, 200) || 'Shared walk', by: cleanName(raw.by) || 'Someone', people: list(raw.people, 30).map(cleanName).filter(Boolean), photos: list(raw.photos, 100).filter((p) => /^[\w-]{1,200}$/.test(p)) }
  });
}

/** Walks this person joined, as kept on the phone. */
export const readJoined = (store = globalThis.localStorage) => {
  const v = readStore(store, JOINED_KEY, []);
  return Array.isArray(v) ? v : [];
};
export const names = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
