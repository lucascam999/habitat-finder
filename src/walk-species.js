// What Lucas's walks add to the picture of one species, for its Intel page.
// Pure, no DOM. Plain counts beside what the research says; it never rewrites
// the researched profile.
import { TAPS, microOf } from './microhabitat.js';
import { LAND } from './terrain.js';
import { WALKS_MOVE_SCORES } from './scoring/learn.js';

const ZONES = { 'wet-forest-gully': 'wet forest and gully', 'woodland-ridge': 'woodland and ridge', 'heath-rock': 'heath and rock', 'wetland-creek': 'wetland and creek', 'grassy-woodland': 'grassy woodland and grassland', 'mallee-woodland': 'mallee and dry inland woodland', 'saltbush-mulga': 'saltbush and mulga', spinifex: 'spinifex country' };
const s = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const nums = (xs) => xs.filter((x) => typeof x === 'number' && Number.isFinite(x));
const count = (xs) => Object.entries(xs.reduce((a, x) => { a[x] = (a[x] || 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1]);
const span = (xs, unit) => { const [a, b] = [Math.round(Math.min(...xs)), Math.round(Math.max(...xs))]; return a === b ? `${a}${unit}` : `${a} to ${b}${unit}`; };
const list = (pairs, label) => pairs.map(([k, n]) => `${label(k)} (${n})`).join(', ');
const about = (k) => { const p = Math.round((k - 1) * 100); return Math.abs(p) < 3 ? null : `${p > 0 ? 'up' : 'down'} about ${Math.abs(p)}%`; };

/**
 * @param {string} id  Species.
 * @param {object[]} logs  mergeLogs() result, only his own walks.
 * @param {object} o { learnt: learnFromWalks() result or null, locOf(log), profileZones: string[] }
 * @returns {{ summary: string, effect: string, rows: [string, string][], differs: string|null }|null}  null when his walks say nothing yet.
 */
export function speciesFromWalks(id, logs, { learnt = null, locOf = () => null, profileZones = [] } = {}) {
  const e = learnt?.evidence?.[id] ?? { looked: 0, found: 0, expected: 0 };
  const hits = logs.filter((l) => l.found.some((f) => f.speciesId === id && !f.guess));
  if (!hits.length && !e.looked) return null;
  const finds = hits.flatMap((l) => microOf(l, locOf(l)).filter((m) => m.speciesId === id).map((m) => ({ ...m, log: l })));
  const zones = finds.map((m) => m.place?.zone ?? m.log.found.find((f) => f.speciesId === id)?.habitat).filter((z) => ZONES[z]);
  const rows = [];
  const add = (k, v) => { if (v) rows.push([k, v]); };
  const temps = nums(hits.map((l) => { const m = finds.find((x) => x.log === l && x.wx); return m ? m.wx.temp : l.weather?.tempWindow; }));
  add('Temperature', temps.length ? span(temps, '\u00b0') : null);
  const after = nums(finds.map((m) => m.sunset)).filter((m) => m > 0);
  add('After sunset', after.length ? `${Math.round(Math.min(...after) / 6) / 10} to ${Math.round(Math.max(...after) / 6) / 10} hours`.replace(/^([\d.]+) to \1 /, '$1 ') : null);
  const wet = nums(hits.map((l) => l.weather?.rain72));
  add('Rain in 3 days', wet.length ? span(wet, ' mm') : null);
  add('Habitat', zones.length ? list(count(zones), (z) => ZONES[z]) : null);
  add('Position', list(count(finds.map((m) => m.place?.land?.land).filter(Boolean)), (k) => LAND[k].toLowerCase()));
  const water = finds.map((m) => m.place).filter((p) => p?.water);
  add('Nearest creek', list(count(water.map((p) => (p.water.kind === 'tidal' ? 'tidal' : p.water.order ? `stream order ${p.water.order}` : 'mapped creek'))), (k) => k));
  for (const t of TAPS) add(t.label, list(count(finds.flatMap((m) => [m.tags[t.key] ?? []].flat())), (v) => t.options[v].toLowerCase()));

  const rate = learnt ? (learnt.groups?.[Object.keys(learnt.groups).find((g) => logs.some((l) => l.targets?.some((t) => t.speciesId === id && t.group === g)))] ?? 1) * (learnt.species?.[id] ?? 1) : 1;
  const lift = learnt?.habitat?.species?.[id];
  const by = lift ? Object.entries(lift).map(([z, w]) => [z, about(w)]).filter(([, w]) => w) : [];
  const moved = about(rate);
  const summary = e.looked ? `Found on ${e.found} of ${s(e.looked, 'walk')} where it was a chance. The scores expected about ${e.expected < 0.95 ? (e.expected < 0.1 ? 'none' : e.expected.toFixed(1)) : Math.round(e.expected * 10) / 10}.`
    : `Found on ${s(hits.length, 'walk')}, with no saved chances to compare with.`;
  const effect = !WALKS_MOVE_SCORES ? 'Your walks do not change any scores: one person\'s walks are too few to go on, so the scores rest on everyone\'s records. A find you post to iNaturalist counts like anyone else\'s.'
    : !learnt ? 'Your walks are switched off for scores.'
    : moved || by.length ? `Your walks move how easily it is found ${[moved ? `${moved} everywhere` : null, ...by.map(([z, w]) => `${w} in ${ZONES[z]}`)].filter(Boolean).join(', ')}. They never change where it is thought to live.`
      : 'Too little so far to move its scores.';
  const odd = profileZones.length ? count(zones).filter(([z]) => !profileZones.includes(z)) : [];
  const lent = WALKS_MOVE_SCORES && !e.found && rate > 1 && moved ? ' That comes from the rest of its group, which you find more often than the scores expected.' : '';
  return { summary, effect: effect + lent, rows, differs: odd.length ? `You found it in ${odd.map(([z]) => ZONES[z]).join(' and ')}, which its profile does not list. The pin or the map can be out, so more finds would settle it.` : null };
}

/** The biggest shifts his walks make to the scores: [{ id, looked, found, expected, up }]. */
export function biggestShifts(learnt, groupOf, max = 6) {
  return Object.entries(learnt?.evidence || {}).map(([id, e]) => ({ id, ...e, k: (learnt.groups[groupOf(id)] ?? 1) * (learnt.species[id] ?? 1) }))
    .map((x) => ({ ...x, move: about(x.k), withGroup: !x.found && x.k > 1 })).filter((x) => x.move).sort((a, b) => Math.abs(Math.log(b.k)) - Math.abs(Math.log(a.k))).slice(0, max);
}
