/**
 * Fresh finds beside a walk (27 Dec 2026, Lucas: if people have seen things
 * somewhere lately, it should lift where to go today, slightly).
 *
 * Tested on Sydney iNaturalist records 2016 to 2026 (docs/research/recent-finds.md):
 * on days someone recorded herps within 300 m of a walk, a find of the same
 * species there by someone else in the previous 30 days made a find more
 * likely, beyond that walk's usual rate for the time of year and beyond the
 * species being active across Sydney that week. Odds rose about 1.8 times for
 * frogs and 1.4 times for day reptiles, with no clear change for night snakes
 * or geckos. It held for quiet and busy walks alike, and on 2023 to 2026 when
 * fitted on earlier years. The lift lasts about a month, then fades by two.
 *
 * Applied as a search-rate factor, half the fitted size in log terms
 * (judgement call, as other fitted ratios here), only from records whose
 * public position is within 300 m of the walk (nearWalk). Threatened and
 * obscured records never carry nearWalk, so they never lift a walk. A find
 * counts once however many records or nights it has, so a busy walk gains no
 * more than a quiet one.
 */

/** Fitted log odds ratio per group for a find in the last 30 days. */
export const RECENT_LOG_ODDS = { frogs: 0.61, dusk: 0.37 };
/** Days a find counts in full, and the day it no longer counts. */
export const FULL_DAYS = 30;
export const GONE_DAYS = 60;
/** Records still awaiting ID count for half. */
export const NEEDS_ID_WEIGHT = 0.5;

const dayNo = (iso) => Math.floor(Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) / 864e5);

/** Weight of a find `age` days before the evening scored: 1 to 30 days, then fading to 0 at 60. */
export const ageWeight = (age) => (age < 0 ? 0 : age <= FULL_DAYS ? 1 : age >= GONE_DAYS ? 0 : (GONE_DAYS - age) / (GONE_DAYS - FULL_DAYS));

/**
 * Index the sightings feed: spot id to species id to its nearWalk finds.
 * @param {object[]} feed  data.sightings: [{ id, records: [{ speciesId, observed, grade, obscured, nearWalk }] }].
 * @param {Set<string>} [threatened]  Never lifted, whatever a record says.
 */
export function recentFinds(feed = [], threatened = new Set()) {
  const out = new Map();
  for (const spot of feed || []) {
    for (const r of spot?.records || []) {
      if (!r?.nearWalk || r.obscured || !r.speciesId || !r.observed || threatened.has(r.speciesId)) continue;
      if (!out.has(spot.id)) out.set(spot.id, new Map());
      const m = out.get(spot.id);
      if (!m.has(r.speciesId)) m.set(r.speciesId, []);
      m.get(r.speciesId).push({ day: dayNo(r.observed), research: r.grade === 'research' });
    }
  }
  return out;
}

/**
 * For one spot and evening: speciesId => { factor, daysAgo } or null.
 * The newest find that counts most sets it; more finds add nothing.
 */
export function recentAt(index, spotId, date, groupOf) {
  const m = index.get(spotId);
  const today = dayNo(date);
  return (id) => {
    const finds = m?.get(id);
    const k = RECENT_LOG_ODDS[groupOf(id)] ?? 0;
    if (!finds || !k) return null;
    let best = null;
    for (const f of finds) {
      const age = today - f.day;
      const w = ageWeight(age) * (f.research ? 1 : NEEDS_ID_WEIGHT);
      if (w > 0 && (!best || w > best.w || (w === best.w && age < best.daysAgo))) best = { w, daysAgo: age };
    }
    return best ? { factor: Math.exp((k / 2) * best.w), daysAgo: best.daysAgo } : null;
  };
}
