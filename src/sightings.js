// Live sightings feed (layout B "by species", recommended option built 20 Dec 2026,
// mockups/sightings-feed). Data comes from data/sightings.json, refreshed
// daily by scripts/sightings-feed.mjs. Pure functions, tested in Node.
//
// Records are area activity, never a place to go: the feed holds no
// coordinates or place names, and obscured records stay obscured.

const DAY = 86400000;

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
 * @returns {{night: object[], day: object[], last90Days: number, last7Days: number}}
 */
export function feedBySpecies(feed, speciesById, today) {
  const rows = new Map();
  for (const r of feed?.records ?? []) {
    const key = r.speciesId || `t${r.taxonId}`;
    const sp = r.speciesId ? speciesById.get(r.speciesId) : null;
    if (sp?.escapee) continue;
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
