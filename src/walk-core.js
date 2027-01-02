// Walk tracking and night review logic with no DOM, so Node tests can run it
// (Lucas, 24 Dec 2026). Tracks, drawn routes and find positions live only on
// the phone: toSchemaRecord() in log-core.js never exports them.
import { metresBetween } from './log-core.js';
import { NIGHT_ENDS, addDays, clockText, hourText, localIso } from './sydney-time.js';

export { addDays, clockText, hourText, localIso, localTime, nightDate } from './sydney-time.js';
import { nightInputs } from './scoring/weather.js';
import { moonAltitude, moonIllumination } from './scoring/astro.js';

/**
 * Start and finish for a walk on the night of `date`, from two "HH:MM" times.
 * Times after midnight roll into the next day. Returns { startedAt, endedAt,
 * hours } or { error }.
 */
export function walkTimes(date, start, end, now = Date.now()) {
  if (!start && !end) return {};
  if (!start || !end) return { error: 'Add both a start and a finish time, or leave both empty.' };
  if (start === end) return { error: 'Start and finish are the same time.' };
  const day = Number(start.slice(0, 2)) < NIGHT_ENDS ? addDays(date, 1) : date;
  const startedAt = localIso(day, start);
  const endedAt = localIso(end > start ? day : addDays(day, 1), end);
  const h = (Date.parse(endedAt) - Date.parse(startedAt)) / 3600000;
  if (h > 12) return { error: 'That is more than 12 hours. Check the start and finish times.' };
  if (Date.parse(endedAt) > now) return { error: 'The finish time is still to come. Check the date and times.' };
  return { startedAt, endedAt, hours: Math.max(0.25, Math.round(h * 4) / 4) };
}

/** Minutes after midnight of `date`, past 1440 for the small hours. */
export const minutesInto = (date, iso) => Math.round((Date.parse(iso) - Date.parse(localIso(date, '00:00'))) / 60000);
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// ---- Track ----------------------------------------------------------------

/** GPS silent this long, and moved this far: the line between is a guess. */
const GAP_MS = 60000;
const GAP_M = 40;
/** Faster than this (216 km/h) is a GPS jump, not a car. */
const JUMP_MS = 60;
/** Good enough to draw a track and pin a find on. */
export const GOOD_M = 50;
/**
 * Under trees or in a gully a phone can sit between 50 and 100 m for a long
 * time (Lucas, 27 Dec 2026: two walks kept 6 and 5 points). A rough point beats
 * none, so one a minute is kept, and only when it moved further than it could be
 * wrong by. Both limits are judgement calls.
 */
export const ROUGH_M = 100;
const ROUGH_EVERY_MS = 60000;

/**
 * Add a GPS fix. Points are [lat, lng, iso] with a trailing 1 when the phone
 * lost GPS before this point (screen locked, app closed) or jumped. A rough
 * point (ROUGH_M) also ends with how many metres it is good to. `lastFix` is the
 * time of the last fix of any kind, kept or not, so standing still is no gap.
 */
export function addTrackFix(track, fix, when, lastFix = null, minMetres = 10) {
  if (!(fix.accuracy <= ROUGH_M)) return false;
  const rough = fix.accuracy > GOOD_M;
  const p = [Math.round(fix.lat * 1e6) / 1e6, Math.round(fix.lng * 1e6) / 1e6, when];
  const last = track[track.length - 1];
  if (last) {
    const m = metresBetween(last, p);
    if (m < (rough ? Math.max(minMetres, fix.accuracy) : minMetres)) return false;
    if (rough && Date.parse(when) - Date.parse(last[2]) < ROUGH_EVERY_MS) return false;
    const quiet = Date.parse(when) - Math.max(Date.parse(last[2]) || 0, Date.parse(lastFix) || 0);
    const secs = Math.max(0.5, (Date.parse(when) - Date.parse(last[2])) / 1000);
    if ((quiet > GAP_MS && m > GAP_M) || m / secs > JUMP_MS) p.push(1);
  }
  if (rough) { p[3] ??= 0; p.push(Math.round(fix.accuracy)); }
  track.push(p);
  return true;
}

/** The gap mark where part of a track was removed by hand in the route editor. */
export const CUT = 2;

/** Split a track where GPS dropped out. */
export function trackPieces(track = []) {
  const out = [];
  for (const p of track) {
    if (!out.length || p[3]) out.push([]);
    out[out.length - 1].push(p);
  }
  return out;
}
/** How often GPS dropped out. Where he rubbed some out (CUT) is no drop-out. */
export const gapCount = (track = []) => track.filter((p, i) => i && p[3] && p[3] !== CUT).length;

export function pathMetres(path = []) {
  let m = 0;
  for (let i = 1; i < path.length; i++) m += metresBetween(path[i - 1], path[i]);
  return m;
}

// Judgement call: steadily over 3.5 m/s (12.6 km/h) is a car, not a herper.
const DRIVE_MS = 3.5;
const MIN_RUN_MS = 60000;

/** Track pieces as [{ mode: 'walk' | 'drive', path }], split by GPS speed. */
export function trackRuns(track = []) {
  const out = [];
  for (const piece of trackPieces(track)) {
    if (piece.length < 2) continue;
    let runs = [];
    for (let i = 1; i < piece.length; i++) {
      const s = (Date.parse(piece[i][2]) - Date.parse(piece[i - 1][2])) / 1000;
      const mode = s > 0 && metresBetween(piece[i - 1], piece[i]) / s > DRIVE_MS ? 'drive' : 'walk';
      const r = runs[runs.length - 1];
      if (r?.mode === mode) r.to = i; else runs.push({ mode, from: i - 1, to: i });
    }
    // A short burst (a GPS jump, a pause at a gate) joins the longer run beside it.
    const span = (r) => Date.parse(piece[r.to][2]) - Date.parse(piece[r.from][2]);
    while (runs.length > 1) {
      const k = runs.reduce((b, r, i) => (span(r) < span(runs[b]) ? i : b), 0);
      if (span(runs[k]) >= MIN_RUN_MS) break;
      runs[k].mode = runs[k].mode === 'walk' ? 'drive' : 'walk';
      runs = runs.reduce((acc, r) => {
        const last = acc[acc.length - 1];
        if (last?.mode === r.mode) last.to = r.to; else acc.push({ ...r });
        return acc;
      }, []);
    }
    for (const r of runs) out.push({ mode: r.mode, path: piece.slice(r.from, r.to + 1) });
  }
  return out;
}

// ---- Removing part of a route (Lucas, 2 Jan 2027: the drive home was on it) ----

/** A point part way from a to b. A GPS point keeps its time. */
function partWay(a, b, f) {
  const p = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f].map((x) => Math.round(x * 1e6) / 1e6);
  if (a[2] && b[2]) p.push(new Date(Date.parse(a[2]) + (Date.parse(b[2]) - Date.parse(a[2])) * f).toISOString());
  return p;
}
function marked(p, mark) {
  const q = p.slice();
  if (mark) q[3] = mark; else if (q.length > 4) q[3] = 0; else q.length = Math.min(q.length, 3);
  return q;
}

/** What is left of a line after a finger went along `rub`: a list of pieces, or null when it was not touched. */
export function rubOut(path, rub, radiusM) {
  const clear = (p) => metresToPath(p, rub) > radiusM;
  let touched = !clear(path[0]);
  let piece = touched ? null : [path[0]];
  const out = piece ? [piece] : [];
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const m = metresBetween(a, b);
    if (piece && metresToPath(partWay(a, b, 0.5), rub) > m / 2 + radiusM) { piece.push(b); continue; }
    const n = Math.max(1, Math.ceil(m / (radiusM / 3)));
    let last = a;
    for (let k = 1; k <= n; k++) {
      const p = k === n ? b : partWay(a, b, k / n);
      if (clear(p)) {
        if (!piece) out.push(piece = [p]); else if (k === n) piece.push(p);
      } else {
        touched = true;
        if (piece && piece.at(-1) !== last) piece.push(last);
        piece = null;
      }
      last = p;
    }
  }
  return touched ? out.filter((x) => x.length > 1) : null;
}

/** The same for a GPS track, which stays one list with a mark at each cut. Returns the track itself when not touched. */
export function rubTrack(track, rub, radiusM) {
  const out = [];
  let [cut, touched] = [false, false];
  for (const piece of trackPieces(track)) {
    const left = rubOut(piece, rub, radiusM);
    if (!left) { out.push(marked(piece[0], cut ? CUT : piece[0][3]), ...piece.slice(1)); cut = false; continue; }
    touched = true;
    cut ||= left[0]?.[0] !== piece[0];
    for (const part of left) { out.push(marked(part[0], cut ? CUT : part[0][3]), ...part.slice(1)); cut = true; }
    if (left.length) cut = left.at(-1).at(-1) !== piece.at(-1);
  }
  if (!touched) return track;
  return out.length > 1 ? [marked(out[0], 0), ...out.slice(1)] : [];
}

// Judgement call: this little on foot in the middle of a drive is a red light, not a walk.
const STOPPED_M = 100;

/** A track without the parts at driving speed. */
export function withoutDrive(track) {
  const runs = trackRuns(track);
  const drove = (r) => r?.mode === 'drive';
  const out = [];
  let kept = true;
  runs.forEach((r, i) => {
    const [a, b] = [runs[i - 1], runs[i + 1]];
    const light = (drove(a) || drove(b)) && (!a || drove(a)) && (!b || drove(b)) && pathMetres(r.path) < STOPPED_M;
    if (drove(r) || light) { kept = false; return; }
    out.push(marked(r.path[0], out.length ? (kept ? r.path[0][3] : CUT) : 0), ...r.path.slice(1));
    kept = true;
  });
  return out;
}

/** The place on a track nearest to a tap: { m: metres off, i: the point before it, f: how far on to the next, at: the point }, or null. */
export function nearestOnTrack(track = [], p) {
  const kx = Math.cos((p[0] * Math.PI) / 180);
  let best = null;
  for (let i = 0; i + 1 < track.length; i++) {
    const [a, b] = [track[i], track[i + 1]];
    if (b[3]) continue;
    const [ax, ay, dx, dy] = [(a[1] - p[1]) * kx, a[0] - p[0], (b[1] - a[1]) * kx, b[0] - a[0]];
    const f = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    const at = partWay(a, b, f);
    const m = metresBetween(at, p);
    if (!best || m < best.m) best = { m, i, f, at };
  }
  return best;
}

/** Keeps only what came before, or after, a place from nearestOnTrack(). */
export function cutTrack(track, { i, f, at }, keep) {
  const out = keep === 'before' ? [...track.slice(0, i + 1), ...(f > 0 ? [at] : [])] : [...(f < 1 ? [at] : []), ...track.slice(i + 1)];
  return out.length > 1 ? [marked(out[0], 0), ...out.slice(1)] : [];
}

/** Times for a walk whose track now starts later or stops sooner than it did, or null when they still hold. */
export function trimmedTimes(log, track) {
  if (!log.startedAt || !log.endedAt || !(track?.length > 1)) return null;
  const was = log.track;
  const t = Date.parse;
  const sooner = (a, b) => t(a) < t(b) - 60000;
  const startedAt = sooner(was[0][2], track[0][2]) && sooner(log.startedAt, track[0][2]) ? track[0][2] : log.startedAt;
  const endedAt = sooner(track.at(-1)[2], was.at(-1)[2]) && sooner(track.at(-1)[2], log.endedAt) ? track.at(-1)[2] : log.endedAt;
  if ((startedAt === log.startedAt && endedAt === log.endedAt) || t(endedAt) <= t(startedAt)) return null;
  return { startedAt, endedAt, hours: Math.max(0.25, Math.round((t(endedAt) - t(startedAt)) / 900000) / 4) };
}

/** Finds placed only by where the track was at the time, given that place for good, so they stay when the track is cut. */
export const pinFinds = (log) => (log.found || []).map((f) => {
  const p = !f.pts?.length && f.at && log.track?.length ? positionAt(log.track, f.at) : null;
  return p ? { ...f, pts: [[p[0], p[1], f.at, 'gps']] } : f;
});

/** Everywhere the walk covered: GPS runs first, then anything drawn by hand. */
export function covered(log) {
  return [
    ...trackRuns(log.track).map((r) => ({ ...r, via: 'gps' })),
    ...(log.drawn || []).map((r) => ({ ...r, via: 'drawn' }))
  ];
}

/** Kilometres walked and driven, and whether any of it was drawn by hand. */
export function coveredKm(log) {
  const sum = (mode) => Math.round(covered(log).filter((r) => r.mode === mode).reduce((m, r) => m + pathMetres(r.path), 0) / 100) / 10;
  return { walk: sum('walk'), drive: sum('drive'), estimate: Boolean(log.drawn?.length) };
}

/** Metres from a point to a [[lat, lng]] line, on a local flat plane. */
export function metresToPath(p, path) {
  if (!path.length) return Infinity;
  if (path.length === 1) return metresBetween(p, path[0]);
  const ky = 111195;
  const kx = ky * Math.cos((p[0] * Math.PI) / 180);
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const ax = (path[i - 1][1] - p[1]) * kx;
    const ay = (path[i - 1][0] - p[0]) * ky;
    const dx = (path[i][1] - p[1]) * kx - ax;
    const dy = (path[i][0] - p[0]) * ky - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** Where the phone was at a time, from the track (null in a gap or outside it). */
export function positionAt(track = [], iso) {
  const t = Date.parse(iso);
  for (let i = 0; i < track.length; i++) {
    const at = Date.parse(track[i][2]);
    if (at < t) continue;
    const prev = track[i - 1];
    if (!prev || track[i][3]) return at - t <= 60000 ? track[i].slice(0, 2) : null;
    const f = (t - Date.parse(prev[2])) / Math.max(1, at - Date.parse(prev[2]));
    return [prev[0] + (track[i][0] - prev[0]) * f, prev[1] + (track[i][1] - prev[1]) * f];
  }
  const last = track[track.length - 1];
  return last && t - Date.parse(last[2]) <= 600000 ? last.slice(0, 2) : null;
}

/**
 * Every place an animal was logged: [{ speciesId, how, lat, lng, at, via }].
 * Uses the points saved with the find, else where the track was at that time.
 */
export function findPoints(log) {
  const out = [];
  for (const f of log.found || []) {
    if (f.pts?.length) {
      for (const [lat, lng, at, via] of f.pts) out.push({ speciesId: f.speciesId, how: f.how, lat, lng, at: at || null, via: via || 'gps' });
    } else if (f.at && log.track?.length) {
      const p = positionAt(log.track, f.at);
      if (p) out.push({ speciesId: f.speciesId, how: f.how, lat: p[0], lng: p[1], at: f.at, via: 'gps' });
    }
  }
  return out;
}

/** Route stops the walk came within `near` metres of, and the ones it did not. */
export function stopsReached(stops = [], runs = [], near = 50) {
  const hit = (st) => runs.some((r) => metresToPath(st.at, r.path) <= near);
  return { reached: stops.filter(hit), missed: stops.filter((s) => !hit(s)) };
}

// ---- Weather while out ----------------------------------------------------

/** Open-Meteo URL covering a past night: recent dates from the forecast service, older ones from the archive. */
export function pastWeatherUrl(url, date, today) {
  const back = Math.round((Date.parse(today) - Date.parse(date)) / 86400000);
  const u = new URL(url);
  if (back <= 80) {
    u.searchParams.set('past_days', String(Math.max(10, back + 11)));
    u.searchParams.set('forecast_days', '2');
    return u.href;
  }
  u.hostname = 'archive-api.open-meteo.com';
  u.pathname = '/v1/archive';
  u.searchParams.delete('past_days');
  u.searchParams.delete('forecast_days');
  u.searchParams.set('start_date', addDays(date, -10));
  u.searchParams.set('end_date', addDays(date, 1));
  return u.href;
}

/**
 * One row per clock hour of the walk. Temperature, humidity, wind and cloud
 * are the values at the top of that hour; rain and gusts cover the hour after
 * it (Open-Meteo labels those by the hour just finished).
 */
export function hourlyRows(om, date, startedAt, endedAt, place) {
  const from = Math.floor(minutesInto(date, startedAt) / 60);
  const to = Math.ceil(minutesInto(date, endedAt) / 60);
  const h = om.hourly;
  const rows = [];
  for (let k = from; k < Math.max(to, from + 1); k++) {
    const label = `${addDays(date, Math.floor(k / 24))}T${String(k % 24).padStart(2, '0')}:00`;
    const i = h.time.indexOf(label);
    if (i < 0) continue;
    const mid = new Date(Date.parse(`${label}:00Z`) - (om.utc_offset_seconds ?? 0) * 1000 + 1800000);
    const up = moonAltitude(mid, place.lat, place.lng) > 0;
    rows.push({
      hour: k, temp: h.temperature_2m[i] ?? null, rh: h.relative_humidity_2m[i] ?? null,
      rain: h.precipitation[i + 1] ?? null, wind: h.wind_speed_10m[i] ?? null, gust: h.wind_gusts_10m[i + 1] ?? null,
      cloud: h.cloud_cover[i] ?? null, moonUp: up, moonLit: Math.round(moonIllumination(mid) * 100)
    });
  }
  return rows;
}

/**
 * Search windows for the walk's own hours: after sunset for the night groups,
 * daylight up to half an hour past sunset for the day group (`dusk`). Null
 * where the walk missed it.
 */
export function walkWindows(date, startedAt, endedAt, sunsetMin) {
  const a = minutesInto(date, startedAt);
  const b = minutesInto(date, endedAt);
  const win = (from, to) => (to - from >= 10 ? { start: hhmm(from), end: hhmm(to), hours: (to - from) / 60 } : null);
  return { night: win(Math.max(a, sunsetMin), b), dusk: win(a, Math.min(b, sunsetMin + 30)) };
}
export function sunsetMinutes(om, date) {
  const iso = om.daily.sunset[om.daily.time.indexOf(date)];
  return iso ? Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16)) : 20 * 60;
}

/** Group inputs for a window from walkWindows(), or null. */
export const windowInputs = (om, date, win, place) => (win ? nightInputs(om, date, { start: win.start, end: win.end }, place) : null);

/** What the forecast got wrong, in plain words. Only gaps worth mentioning. */
export function forecastMisses(before, after) {
  if (!before || !after) return [];
  const out = [];
  const diff = (key, min, up, down, unit, dp = 0) => {
    const [a, b] = [before[key], after[key]];
    if (typeof a !== 'number' || typeof b !== 'number' || Math.abs(b - a) < min) return;
    out.push(`${b > a ? up : down} than forecast: ${b.toFixed(dp)}${unit}, not ${a.toFixed(dp)}${unit}`);
  };
  diff('tempWindow', 1.5, 'Warmer', 'Cooler', '\u00b0');
  diff('rhWindow', 10, 'More humid', 'Drier air', '%');
  diff('rain24', 1, 'More rain in the 24 hours before', 'Less rain in the 24 hours before', ' mm', 1);
  diff('rainDuring', 0.5, 'Wetter while out', 'Drier while out', ' mm/h', 1);
  diff('gustMax', 8, 'Gustier', 'Calmer', ' km/h');
  return out;
}

// ---- Review ---------------------------------------------------------------

export const GROUP_NAME = { frogs: 'Frogs', geckos: 'Geckos', snakes: 'Night snakes', dusk: 'Day reptiles' };
const GROUP_ORDER = ['frogs', 'geckos', 'snakes', 'dusk'];
const ZONE_WORD = { 'wet-forest-gully': 'wet forest and gully', 'woodland-ridge': 'woodland and ridge', 'heath-rock': 'heath and rock', 'wetland-creek': 'wetland and creek', 'grassy-woodland': 'grassy woodland and grassland', 'mallee-woodland': 'mallee and dry inland woodland', 'saltbush-mulga': 'saltbush and mulga', spinifex: 'spinifex country' };
const FACTOR_WORD = { tempWindow: (v) => `${Math.round(v)}\u00b0`, meanMin10: (v) => `Nights averaging ${Math.round(v)}\u00b0 lately`, rhWindow: (v) => `${Math.round(v)}% humidity`, rain72: (v) => `${v} mm of rain in 3 days`, rain24: (v) => `${v} mm of rain in 24 hours`, rainDuring: (v) => `${v} mm/h of rain while out`, windMax: (v) => `${Math.round(v)} km/h wind`, gustMax: (v) => `${Math.round(v)} km/h gusts`, moonlight: () => 'Moonlight', cloudDay: (v) => `${Math.round(v)}% cloud through the day` };
const anyOf = (ps) => 1 - ps.reduce((m, p) => m * (1 - p), 1);

/** Small enough to keep with a log: chances per species and group, and what the weather did to each group. */
export function slimScore(score, ten = null) {
  if (!score) return null;
  const r = (x) => Math.round(x * 1000) / 1000;
  return {
    ...(ten === null ? {} : { ten }),
    hours: Math.round(score.hours * 100) / 100,
    any: r(score.today),
    veto: score.vetoes?.[0]?.label ?? null,
    groups: Object.fromEntries(Object.values(score.groups).map((g) => [g.id, {
      chance: r(g.today), best: r(g.bestDay),
      factors: (g.conditions?.factors ?? []).filter((f) => !f.missing).map((f) => ({ input: f.input, value: f.value, x: f.multiplier }))
    }])),
    species: Object.fromEntries(Object.values(score.groups).flatMap((g) => g.species.map((s) => [s.speciesId, { group: g.id, chance: r(s.today) }])))
  };
}

/** Chances saved with a walk as calibration targets, in slimScore() shape. */
export function scoreFromTargets(targets = [], hours = 2) {
  if (!targets.length) return null;
  const species = {};
  for (const t of targets) species[t.speciesId] = { group: t.group, chance: t.presence * (1 - (1 - Math.min(0.999, t.p2)) ** ((t.exposure * hours) / 2)) };
  const groups = {};
  for (const id of GROUP_ORDER) {
    const own = Object.values(species).filter((s) => s.group === id);
    if (own.length) groups[id] = { chance: anyOf(own.map((s) => s.chance)), factors: [] };
  }
  return { hours, any: anyOf(Object.values(species).filter((s) => s.group !== 'dusk').map((s) => s.chance)), groups, species };
}

/** Score rows: chance per group for the walk against what turned up. */
export function groupRows(score, found, speciesById) {
  if (!score) return [];
  return GROUP_ORDER.filter((id) => score.groups[id]).map((id) => {
    const hits = found.filter((f) => (score.species[f.speciesId]?.group ?? speciesById.get(f.speciesId)?.group) === id);
    return { id, label: GROUP_NAME[id], chance: score.groups[id].chance, found: hits.length, seen: hits.filter((f) => f.how === 'seen').length };
  });
}

/** Finds the score thought were long shots, and likely animals that did not show. */
export function surprises(score, found) {
  if (!score) return { unlikely: [], missed: [] };
  const got = new Set(found.map((f) => f.speciesId));
  return {
    unlikely: found.filter((f) => (score.species[f.speciesId]?.chance ?? 0) < 0.15).map((f) => ({ id: f.speciesId, chance: score.species[f.speciesId]?.chance ?? null })),
    missed: Object.entries(score.species).filter(([id, s]) => s.group !== 'dusk' && s.chance >= 0.4 && !got.has(id)).sort((a, b) => b[1].chance - a[1].chance).map(([id, s]) => ({ id, chance: s.chance }))
  };
}

/**
 * How well the walk's hours matched when a species is recorded at night.
 * Returns { share, best: [from, to] }: share is the walk's activity against
 * the best stretch of the same length (1 is the best time), hours past
 * midnight count on (25 is 1am). Null without enough timed records.
 */
export function timingFor(profile, startMin, endMin) {
  if (!profile?.hour || (profile.records?.timed ?? 0) < 30) return null;
  const at = (min) => profile.hour[Math.floor(min / 60) % 24];
  const sum = (from, len) => { let s = 0; for (let m = from; m < from + len; m += 15) s += at(m); return s; };
  const len = Math.max(60, Math.min(360, Math.round((endMin - startMin) / 15) * 15));
  let best = 19 * 60;
  for (let m = 19 * 60; m + len <= 28 * 60; m += 30) if (sum(m, len) > sum(best, len) + 1e-9) best = m;
  const top = sum(best, len);
  return top ? { share: Math.min(1, sum(startMin, len) / top), best: [Math.round(best / 60), Math.round((best + len) / 60)] } : null;
}

const list = (xs, max = 3) => {
  const a = xs.length > max ? [...xs.slice(0, max), `${xs.length - max} more`] : xs;
  return a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
};

/**
 * What to take from the night: [{ kind: 'good' | 'try', text }]. Every line
 * says what it rests on, and none of them judge the spot (one walk proves
 * nothing, Lucas 23 Dec).
 * @param {object} o { log, score, spot, stops, targets, profiles, name(id) }
 */
export function lessons({ log, score, spot = null, stops = [], targets = [], profiles = new Map(), name = (id) => id }) {
  const good = [];
  const next = [];
  const found = new Set(log.found.map((f) => f.speciesId));
  const listed = new Map((spot?.zones || []).flatMap((z) => z.targets.map((t) => [t.speciesId, t])));

  // Weather, from the same curves the score uses.
  if (score?.veto) next.push(`Safety limit tripped: ${score.veto.toLowerCase()}. The app warns against going out on a night like that.`);
  const held = new Map();
  for (const id of ['frogs', 'geckos', 'snakes']) {
    const fs = score?.groups[id]?.factors ?? [];
    for (const f of fs) {
      if (f.x > 0.75 || !FACTOR_WORD[f.input]) continue;
      const k = FACTOR_WORD[f.input](f.value);
      held.set(k, [...(held.get(k) || []), [id, f.x]]);
    }
    if (fs.length && fs.every((f) => f.x >= 0.9)) good.push(`Weather was close to ideal for ${GROUP_NAME[id].toLowerCase()}, on the curves the score uses.`);
  }
  for (const [what, hits] of [...held].sort((a, b) => Math.min(...a[1].map((h) => h[1])) - Math.min(...b[1].map((h) => h[1]))).slice(0, 2)) {
    next.push(`${what} cut the chances for ${list(hits.map(([id, x]) => `${GROUP_NAME[id].toLowerCase()} to ${Math.round(x * 100)}% of ideal`))}.`);
  }

  // Timing, for his targets that live here and did not show.
  if (log.startedAt && log.endedAt) {
    const a = minutesInto(log.date, log.startedAt);
    const b = minutesInto(log.date, log.endedAt);
    const off = targets.filter((id) => !found.has(id) && listed.has(id) && listed.get(id).group !== 'dusk')
      .map((id) => ({ id, t: timingFor(profiles.get(id), a, b) })).filter((x) => x.t && x.t.share < 0.6);
    for (const { id, t } of off.slice(0, 2)) next.push(`${name(id)} is recorded most from about ${hourText(t.best[0])} to ${hourText(t.best[1])} around Sydney. You were out ${clockText(log.startedAt)} to ${clockText(log.endedAt)}.`);
  }

  // Where the walk went.
  const runs = covered(log);
  if (runs.length && stops.length) {
    const { reached, missed } = stopsReached(stops.filter((s) => s.kind !== 'note'), runs);
    if (reached.length && !missed.length) good.push('You passed every stop on the route.');
    else if (missed.length && reached.length) next.push(`${missed.length === 1 ? 'Stop' : 'Stops'} ${list(missed.map((s) => String(s.n)), 6)} not reached (${list([...new Set(missed.map((s) => s.title.split(':')[0].toLowerCase()))], 3)}).`);
  }
  const mix = log.where?.mix;
  if (mix && spot) {
    const seenZones = new Set();
    for (const z of spot.zones) {
      if (seenZones.has(z.habitat) || (mix[z.habitat] ?? 0) >= 5) continue;
      seenZones.add(z.habitat);
      const who = z.targets.filter((t) => targets.includes(t.speciesId) && !found.has(t.speciesId) && t.group !== 'dusk').map((t) => name(t.speciesId));
      // Creeks are thin lines the vegetation map often misses, so only claim it for the wider habitats.
      if (who.length && z.habitat !== 'wetland-creek') next.push(`Almost none of your route was mapped as ${ZONE_WORD[z.habitat]}, where ${list(who)} ${who.length === 1 ? 'is' : 'are'} listed at this spot.`);
    }
  }
  const km = coveredKm(log);
  if (km.walk && !km.drive && !km.estimate && log.startedAt && log.hours >= 0.5) {
    const pace = km.walk / ((Date.parse(log.endedAt) - Date.parse(log.startedAt)) / 3600000);
    if (pace > 2) next.push(`You averaged ${pace.toFixed(1)} km/h. The app's walk times assume a slow search of about 1.2 km/h (its own rule of thumb).`);
  }
  const { unlikely } = surprises(score, log.found);
  if (unlikely.length) good.push(`${list(unlikely.map((u) => name(u.id)))} ${unlikely.length === 1 ? 'was a long shot' : 'were long shots'} on the night's numbers.`);
  return [...good.map((text) => ({ kind: 'good', text })), ...next.map((text) => ({ kind: 'try', text }))];
}
