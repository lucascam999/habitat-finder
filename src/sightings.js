// Live sightings feed (layout B "by species", recommended option built 20 Dec 2026,
// mockups/sightings-feed). Data comes from data/sightings.json, refreshed
// daily by scripts/sightings-feed.mjs, plus what was posted since then, checked
// every 2 hours by scripts/new-sightings.mjs. Pure functions, tested in Node.
//
// Records are area activity, never a place to go: the feed holds no
// coordinates or place names, and obscured records stay obscured.

import { isStray } from './scoring/local.js';
import { dayText } from './sydney-time.js';

const DAY = 86400000;
/** Newer posts than the daily file, on their own branch (.github/workflows/new-sightings.yml). */
export const NEW_URL = 'https://raw.githubusercontent.com/lucascam999/habitat-finder/sightings/new-sightings.json';
/** Hours without a check before the page says newer finds may be missing. */
export const STALE_HOURS = 12;

/** The new sightings file if it is one we can use, else null. */
export function readNew(file) {
  if (!file || file.schemaVersion !== 1 || Number.isNaN(Date.parse(file.checkedAt)) || typeof file.base !== 'string' || typeof file.spots !== 'object') return null;
  const fine = (r) => r && typeof r.name === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.observed) && /^https:\/\/www\.inaturalist\.org\/observations\/\d+$/.test(r.url);
  return { ...file, spots: Object.fromEntries(Object.entries(file.spots).filter(([, l]) => Array.isArray(l)).map(([id, l]) => [id, l.filter(fine)])) };
}

/**
 * One spot's daily feed with the newer posts joined in.
 * @param {object|null} feed  One record of data/sightings.json.
 * @param {object|null} fresh  readNew() result.
 * @param {string|null} daily  The daily file's date. When it is newer than the
 *   one the check compared with, what it says about a record already listed wins.
 * @param {string} today  Local YYYY-MM-DD.
 */
export function withNew(feed, fresh, daily, today) {
  const more = fresh?.spots[feed?.id];
  if (!more?.length) return feed;
  const records = new Map(feed.records.map((r) => [r.url, r]));
  let added = 0;
  for (const r of more) {
    if (!records.has(r.url)) added++;
    else if (daily && daily > fresh.base) continue;
    records.set(r.url, r);
  }
  const all = [...records.values()];
  return { ...feed, records: all, last90Days: feed.last90Days + added, last7Days: all.filter((r) => daysBetween(r.observed, today) <= 7).length };
}

/**
 * When sightings were last checked, in words, and whether that is too long ago.
 * @returns {{text: string, stale: boolean}|null}
 */
export function checkedWords(fresh, daily, now = new Date()) {
  const at = fresh ? new Date(fresh.checkedAt) : null;
  if (at) {
    const text = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(at);
    return { text: `Checked ${text}.`, stale: now - at > STALE_HOURS * 3600000 };
  }
  if (!daily) return null;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(now);
  return { text: `Refreshed ${dayText(daily)}.`, stale: daysBetween(daily, today) >= 2 };
}

function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}

/** "today", "yesterday", "3 days ago". */
export function ago(observed, today) {
  const d = Math.max(0, daysBetween(observed, today));
  if (d === 0) return 'today';
  if (d === 1) return 'yesterday';
  return `${d} days ago`;
}

/** "21:40" to "9:40 pm". */
export function clock(time) {
  if (!time) return null;
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/**
 * Group a spot's feed by species. Night species (nocturnal or crepuscular in
 * species.json, and any herp we have no profile for) come first, then dusk
 * and day species. Inside each, most recent first.
 * @param {object} feed  One record of data/sightings.json.
 * @param {Map<string, object>} speciesById
 * @param {string} today  Local YYYY-MM-DD.
 * @param {number} [lat]  The spot's latitude, to leave out animals only wild further north.
 * @param {number} [lng]  Its longitude, to leave out inland animals at the coast.
 * @returns {{night: object[], day: object[], last90Days: number, last7Days: number}}
 */
export function feedBySpecies(feed, speciesById, today, lat, lng) {
  const rows = new Map();
  for (const r of feed?.records ?? []) {
    const key = r.speciesId || `t${r.taxonId}`;
    const sp = r.speciesId ? speciesById.get(r.speciesId) : null;
    if (sp?.escapee || isStray(sp, lat, lng)) continue;
    let row = rows.get(key);
    if (!row) {
      row = {
        key,
        name: sp?.commonName || r.commonName || r.name,
        night: sp ? sp.activity !== 'diurnal' : true,
        threatened: Boolean(sp?.threatened),
        records: []
      };
      rows.set(key, row);
    }
    row.records.push(r);
  }
  const out = [...rows.values()].map((row) => {
    row.records.sort((a, b) => (b.observed + (b.time || '')).localeCompare(a.observed + (a.time || '')));
    const last = row.records[0];
    const days = daysBetween(last.observed, today);
    return { ...row, count: row.records.length, last, lastAgo: ago(last.observed, today), isNew: days <= 7 };
  });
  out.sort((a, b) => (b.last.observed + (b.last.time || '')).localeCompare(a.last.observed + (a.last.time || '')));
  return {
    night: out.filter((r) => r.night),
    day: out.filter((r) => !r.night),
    last90Days: feed?.last90Days ?? 0,
    last7Days: feed?.last7Days ?? 0
  };
}

/** One line under a species: "1 record, last 3 days ago, 9:40 pm". */
export function speciesLine(row) {
  const parts = [`${row.count} record${row.count === 1 ? '' : 's'}`, `last ${row.lastAgo}`];
  const t = clock(row.last.time);
  if (t) parts.push(t);
  if (row.last.grade === 'needs_id') parts.push('awaiting ID');
  return parts.join(', ');
}
