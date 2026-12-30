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

const GROUP_WORD = { dusk: 'day reptiles', gecko: 'geckos', geckos: 'geckos', snake: 'snakes', snakes: 'snakes', frog: 'frogs', frogs: 'frogs' };
const NONE_YET = 'because its own months are not worked out yet';
const capital = (s) => s.replace(/^./, (c) => c.toUpperCase());

/** What a species' Australia-wide curve was made from, read from the profile's own `basis`. */
function baseSource(p) {
  const b = p.basis || '';
  if (/^\d+ records \(season weight/.test(b)) {
    const n = p.records?.total ?? 0;
    if (!n) return `the usual pattern for animals like it around Sydney, ${NONE_YET}`;
    return `${n < MIN_RECORDS ? 'the usual pattern for animals like it, with its own few ' : ''}records around Sydney, corrected for how many people were out looking${/calling records/.test(b) ? ', and calling surveys' : ''}`;
  }
  if (/left flat/.test(b)) return null;
  if (/season[^.;]*FrogID|^Season from FrogID/i.test(b)) return 'the months FrogID says it calls';
  if (/season[^.;]*calling months in the National Recovery Plan|season[^.;]*calling and breeding months/.test(b)) return 'the months published for its calling';
  const inat = b.match(/season from (?:[\d,]+ )?(?:research-grade )?iNaturalist (?:research-grade )?records in ([A-Z][A-Za-z ]+?)(?= by month)/i);
  if (inat) return `sightings in ${inat[1]}${/not corrected/.test(b) ? ', not corrected for how many people were out looking' : `, set against all ${b.match(/against all (frog|reptile)/)?.[1] ?? 'frog and reptile'}s reported there`}`;
  const from = b.match(/borrowed from (?:the )?([^;:,.]+)/i)?.[1];
  const group = from?.match(/^(\w+) group$/)?.[1];
  if (/^(?:0 Sydney|\d+) records: (?:can call|hour)/.test(b) && !group) return 'the months published for it';
  if (/can call at any time of year/.test(b)) return 'the months published for its calling';
  if (group) return `the usual pattern for ${GROUP_WORD[group] ?? 'animals like it'} around Sydney, ${NONE_YET}`;
  return from ? `the ${from.replace(/(?<=^| )[a-z]/g, (c) => c.toUpperCase())}, a similar animal, ${NONE_YET}` : 'the few records there are';
}

/**
 * One plain sentence or two on where a species' Best months come from. Only
 * about one in five rests on records around Sydney, so the page must say which
 * (fact check, 30 Dec 2026).
 * @param {object} base  the species' activity profile
 * @param {{label: string, species?: object[]}|null} region  the region in use
 */
export function seasonSource(base, region) {
  const own = region && !region.reference ? region.species?.find((s) => s.id === base.id && s.season) : null;
  const from = baseSource(base);
  const frogid = own ? own.seasonBase : base.seasonBase;
  const add = frogid ? ' Averaged with when people record it on FrogID.' : '';
  if (own) return `Estimated from ${own.records} records nearby (${region.label}), corrected for how many people were out looking${own.seasonWeight >= 0.75 ? '' : `, and blended with ${from ? from.split(', corrected')[0] : 'a flat year'}`}.${add}`;
  if (!from) return 'FrogID gives no calling months for it, so every month is shown the same.';
  return `${capital(`estimated from ${from}`)}.${add}`;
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
