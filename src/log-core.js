// Walk log logic with no DOM, so Node tests can run it.
//
// Walks logged in the app are kept on the phone (localStorage). Each record
// follows data/walk-logs.json (schemas/walk-logs.schema.json) plus a few
// app-only fields (times of finds, the weather snapshot), which the
// calibration export strips so the file drops straight into data/.

export const LOGS_KEY = 'hf.walkLogs.v1';
export const ACTIVE_KEY = 'hf.activeWalk.v1';

/** Tap cycle for a species tile: not found, heard, seen, back to not found. */
export function nextHow(how) {
  return { undefined: 'heard', heard: 'seen', seen: undefined }[how];
}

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

/** Short plain weather line from nightInputs() output. */
export function weatherLine(w) {
  if (!w) return '';
  const parts = [];
  if (w.tempWindow !== null && w.tempWindow !== undefined) parts.push(`${Math.round(w.tempWindow)}°`);
  if (w.rhWindow !== null && w.rhWindow !== undefined) parts.push(`${Math.round(w.rhWindow)}% humidity`);
  if (w.rain24 !== null && w.rain24 !== undefined) parts.push(w.rain24 > 0 ? `${w.rain24} mm rain in 24 h` : 'dry 24 h');
  if (w.gustMax !== null && w.gustMax !== undefined) parts.push(`gusts ${Math.round(w.gustMax)} km/h`);
  if (w.moonlight !== null && w.moonlight !== undefined) parts.push(`moonlight ${Math.round(w.moonlight * 100)}%`);
  return parts.join(', ');
}

/** Record in the exact data/walk-logs.json shape (app-only fields removed). */
export function toSchemaRecord(log) {
  const out = {
    id: log.id,
    date: log.date,
    spotId: log.spotId,
    hours: log.hours,
    method: log.method,
    found: log.found.map((f) => ({ speciesId: f.speciesId, how: f.how, ...(f.count ? { count: f.count } : {}) })),
    targets: log.targets || [],
    modelVersion: log.modelVersion || 'none',
    source: log.source || 'Logged in the Habitat Finder app'
  };
  if (log.otherFinds) out.otherFinds = log.otherFinds;
  const weather = log.weatherNote || weatherLine(log.weather);
  if (weather) out.weatherNote = weather;
  if (log.notes) out.notes = log.notes;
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
    const fmt = (how) => log.found.filter((f) => f.how === how).map((f) => `${speciesName(f.speciesId)}${f.count > 1 ? ` x${f.count}` : ''}`).join('; ');
    const blanks = targetsFor(log).filter((id) => !found.has(id)).map(speciesName).join('; ');
    return [log.date, spotName(log.spotId), log.method, log.hours, fmt('seen'), fmt('heard'), blanks, log.otherFinds, log.weatherNote || weatherLine(log.weather), log.notes, log.source];
  });
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

/** Read a JSON value from storage, falling back if it is missing or broken. */
export function readStore(storage, key, fallback) {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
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
