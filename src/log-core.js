// Walk log logic with no DOM, so Node tests can run it.
//
// Walks logged in the app are kept on the phone (localStorage). Each record
// follows data/walk-logs.json (schemas/walk-logs.schema.json) plus a few
// app-only fields (times of finds, the weather snapshot), which the
// calibration export strips so the file drops straight into data/.

import { cleanConditions } from './after-walk.js';
import { spotsNow } from './saved.js';
import { localTime } from './sydney-time.js';

export const LOGS_KEY = 'hf.walkLogs.v1';
export const ACTIVE_KEY = 'hf.activeWalk.v1';

/** Only frogs are logged by ear: no "heard" for a snake, lizard or turtle (Lucas, 2 Jan 2027). */
export const canHear = (species) => species?.taxon === 'frog';

/** Tap cycle for a species tile: not found, heard (frogs only), seen, back to not found. */
export function nextHow(how, byEar = true) {
  if (!how && !byEar) return 'seen';
  return { undefined: 'heard', heard: 'seen', seen: undefined }[how];
}

/** How a find reads on screen. `guess` is one the phone made from a call, on 27 Dec 2026 only (docs/research/frog-sound.md). */
export const heardAs = (f) => (f.guess ? 'likely heard' : f.how);

/** Unique target species for a spot, with their best likelihood, in group order. */
export function spotTargets(spot) {
  const ORDER = { frogs: 0, snakes: 1, geckos: 2, dusk: 3 };
  const RANK = { likely: 0, possible: 1, occasional: 2 };
  const best = new Map();
  for (const zone of spot?.zones || []) {
    for (const t of zone.targets) {
      const prev = best.get(t.speciesId);
      if (!prev || RANK[t.likelihood] < RANK[prev.likelihood]) best.set(t.speciesId, { ...t });
    }
  }
  return [...best.values()].sort((a, b) => ORDER[a.group] - ORDER[b.group] || RANK[a.likelihood] - RANK[b.likelihood]);
}

/** Hours between two ISO times, rounded to a quarter hour, at least 0.25. */
export function hoursBetween(startIso, endIso) {
  const h = (Date.parse(endIso) - Date.parse(startIso)) / 3600000;
  return Math.min(12, Math.max(0.25, Math.round(h * 4) / 4));
}

/** Log id from date and spot, made unique against existing ids. */
export function logId(date, spotId, taken = new Set()) {
  const base = `${date}-${spotId}`;
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** Short plain weather line from nightInputs() output, with no moon for a day walk. */
export function weatherLine(w, day = false) {
  if (!w) return '';
  const parts = [];
  if (w.tempWindow !== null && w.tempWindow !== undefined) parts.push(`${Math.round(w.tempWindow)}°`);
  if (w.rhWindow !== null && w.rhWindow !== undefined) parts.push(`${Math.round(w.rhWindow)}% humidity`);
  if (w.rain24 !== null && w.rain24 !== undefined) parts.push(w.rain24 > 0 ? `${w.rain24} mm rain in 24 h` : 'dry 24 h');
  if (w.gustMax !== null && w.gustMax !== undefined) parts.push(`gusts ${Math.round(w.gustMax)} km/h`);
  if (!day && w.moonlight !== null && w.moonlight !== undefined) parts.push(`moonlight ${Math.round(w.moonlight * 100)}%`);
  return parts.join(', ');
}

/**
 * Record in the exact data/walk-logs.json shape (app-only fields removed).
 * The repo is public: tracks, drawn routes and find positions never go in. A
 * find keeps its habitat, and unless threatened its rough distance to a creek
 * and road. `micro(log, speciesId)` gives the microhabitat of each sighting with
 * nothing that points to a place (microExport in microhabitat.js).
 */
export function toSchemaRecord(log, { threatened = new Set(), micro = () => [] } = {}) {
  const place = (f) => {
    const w = (log.where?.finds || []).find((x) => x.speciesId === f.speciesId);
    if (!w) return {};
    const near = (m) => (typeof m === 'number' ? Math.round(m / 20) * 20 : undefined);
    const extra = { habitat: w.zone || undefined, ...(threatened.has(f.speciesId) ? {} : { creekM: near(w.creekM), roadM: near(w.roadM) }) };
    return Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined));
  };
  const out = {
    id: log.id,
    date: log.date,
    spotId: log.spotId,
    hours: log.hours,
    method: log.method,
    found: log.found.map((f) => ({ speciesId: f.speciesId, how: f.how, ...(f.guess ? { guess: true } : {}), ...(f.count ? { count: f.count } : {}), ...place(f), ...(micro(log, f.speciesId).length ? { micro: micro(log, f.speciesId) } : {}) })),
    targets: log.targets || [],
    modelVersion: log.modelVersion || 'none',
    source: log.source || 'Logged in the Herp Finder app'
  };
  if (Date.parse(log.startedAt) && Date.parse(log.endedAt)) { out.startTime = localTime(log.startedAt); out.endTime = localTime(log.endedAt); }
  if (log.where?.mix) out.habitatMix = log.where.mix;
  if (log.place) out.place = { name: log.place.name, lat: log.place.lat, lng: log.place.lng };
  if (log.otherFinds) out.otherFinds = log.otherFinds;
  const weather = log.weatherNote || weatherLine(log.weather);
  if (weather) out.weatherNote = weather;
  if (log.notes) out.notes = log.notes;
  const conditions = cleanConditions(log.conditions);
  if (conditions) out.conditions = conditions;
  return out;
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * CSV of walks, one row per walk. Blanks are the spot's targets that were
 * not found, so a night with no finds still says what was looked for.
 */
export function logsToCsv(logs, { spotName = (id) => id, speciesName = (id) => id, targetsFor = () => [] } = {}) {
  const head = ['date', 'spot', 'method', 'hours', 'seen', 'heard', 'blanks', 'other animals', 'weather', 'notes', 'source'];
  const rows = [...logs].sort((a, b) => a.date.localeCompare(b.date)).map((log) => {
    const found = new Set(log.found.map((f) => f.speciesId));
    const fmt = (how) => log.found.filter((f) => f.how === how).map((f) => `${speciesName(f.speciesId)}${f.guess ? ' (likely)' : ''}${f.count > 1 ? ` x${f.count}` : ''}`).join('; ');
    const blanks = targetsFor(log).filter((id) => !found.has(id)).map(speciesName).join('; ');
    return [log.date, log.place?.name || spotName(log.spotId), log.method, log.hours, fmt('seen'), fmt('heard'), blanks, log.otherFinds, log.weatherNote || weatherLine(log.weather), log.notes, log.source];
  });
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

/** Read a JSON value from storage, falling back if it is missing or broken. */
export function readStore(storage, key, fallback) {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(spotsNow(raw)) : fallback;
  } catch {
    return fallback;
  }
}

export function writeStore(storage, key, value) {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Metres between two [lat, lng] points (haversine). */
export function metresBetween(a, b) {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLng = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Track length in km, one decimal. Points are [lat, lng, isoTime]. */
export function trackKm(points = []) {
  let m = 0;
  // A point marked with a 4th value came after a GPS gap: that jump is not counted.
  for (let i = 1; i < points.length; i++) if (!points[i][3]) m += metresBetween(points[i - 1], points[i]);
  return Math.round(m / 100) / 10;
}

/**
 * Add a GPS fix to a track if it moved at least minMetres from the last
 * point and is accurate enough. Returns true when the point was kept.
 */
export function addFix(points, lat, lng, accuracy, when, minMetres = 10, maxAccuracy = 50) {
  if (accuracy > maxAccuracy) return false;
  const last = points[points.length - 1];
  if (last && metresBetween(last, [lat, lng]) < minMetres) return false;
  points.push([Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6, when]);
  return true;
}

const xml = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

/** GPX 1.1 file for a walk's track. */
export function toGpx(log, name) {
  const pts = (log.track || []).map(([lat, lng, t, gap], i) => `${gap && i ? '    </trkseg>\n    <trkseg>\n' : ''}      <trkpt lat="${lat}" lon="${lng}">${t ? `<time>${xml(t)}</time>` : ''}</trkpt>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Herp Finder" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${xml(name)} ${xml(log.date)}</name>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>
`;
}
