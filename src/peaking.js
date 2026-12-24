// Which species are at their best this month (Lucas, 24 Dec 2026). Uses the
// same monthly season curve the scores use (data/activity-profiles.json:
// records corrected for how many people were out looking), so this list and
// the scores never disagree. Season only: tonight's weather is separate.
// Pure functions, no DOM.

/** At its best: within 10% of the species' own best month. Judgement call. */
export const PEAK_AT = 0.9;
/** Under this many records the curve is mostly borrowed from the wider group. */
export const MIN_RECORDS = 20;

/**
 * Where one species sits in its own year.
 * @param {{season: number[], records?: {total?: number}}} profile
 * @param {number} month  0 to 11
 */
export function seasonStage(profile, month) {
  const top = Math.max(...(profile?.season || [0]));
  if (!(top > 0)) return null;
  const rel = profile.season.map((v) => v / top);
  const now = rel[month];
  const best = rel.indexOf(1);
  // Under half its best is quiet; otherwise which side of the best month we are on.
  const stage = now >= PEAK_AT ? 'peak' : now < 0.5 ? 'quiet' : (best - month + 12) % 12 <= 6 ? 'building' : 'easing';
  return { rel, now, best, stage, borrowed: (profile.records?.total ?? 0) < MIN_RECORDS };
}

/**
 * The month's list. Targets are always there, whatever their stage, best
 * first. The rest are only species at their best that live at one of the
 * app's spots and have enough records for a curve of their own. Dusk species
 * stay in their own group: they are never night targets.
 * @param {object[]} species
 * @param {Map<string, object>} profiles  activity profiles by id
 * @param {{month: number, targets: Set<string>, atSpots: {has: (id: string) => boolean}, skip?: (sp: object) => boolean}} o
 */
export function peakingList(species, profiles, { month, targets, atSpots, skip = () => false }) {
  const rows = species
    .map((sp) => ({ sp, ...seasonStage(profiles.get(sp.id), month) }))
    .filter((r) => r.stage)
    .sort((a, b) => b.now - a.now || a.sp.commonName.localeCompare(b.sp.commonName));
  const rest = rows.filter((r) => !targets.has(r.sp.id) && r.stage === 'peak' && !r.borrowed && atSpots.has(r.sp.id) && !skip(r.sp));
  return {
    targets: rows.filter((r) => targets.has(r.sp.id)),
    night: rest.filter((r) => r.sp.group !== 'dusk'),
    dusk: rest.filter((r) => r.sp.group === 'dusk')
  };
}
