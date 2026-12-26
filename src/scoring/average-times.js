// The day averaged over many spots (Lucas, 26 Dec 2026: "best average time for
// all spots across the day, given the weather forecast, not for one spot").
// Every spot's own day in half hours (times.js, its own forecast and species)
// is worked out first, then averaged, so no single spot decides the best time.
//
// Each half hour is the mean over the spots that are safe then, as the day
// rating does: a spot over a safety limit is left out, not counted as 0. When
// fewer than SAFE_SHARE of the spots are safe, the hour itself counts as unsafe.
// Pure functions, no DOM. docs/research/scoring-model.md, "Best times".
import { anyOf } from './model.js';
import { SAFE_SHARE } from './day-rating.js';
import { DAY_GROUP, partOfGroup, partsOf } from './day.js';

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const round1 = (x) => Math.round(x * 10) / 10;

/** Mean of the numbers in each weather input; null where no spot has one. */
function meanInputs(list) {
  const out = {};
  for (const k of ['tempWindow', 'rhWindow', 'gustMax', 'windMax', 'rainDuring', 'cloudWindow', 'dayPart', 'thunder']) {
    const xs = list.map((i) => i[k]).filter((v) => Number.isFinite(v));
    out[k] = xs.length ? (k === 'dayPart' || k === 'thunder' ? mean(xs) : round1(mean(xs))) : null;
  }
  return out;
}

/**
 * @param {{ evening: object, value: (score: object, part: 'day'|'night') => number }[]} items
 *   one per spot: evening() from times.js, and the spot's own site score value
 * @returns {{ sunrise, sunset, spots: number, points: { min, inputs, at: object[] }[], groups: Set<string>, species: Map } | null}
 */
export function averageDay(items) {
  const list = items.filter((i) => i.evening);
  if (!list.length) return null;
  const byMin = new Map();
  for (const item of list) {
    for (const p of item.evening.points) {
      if (!byMin.has(p.min)) byMin.set(p.min, []);
      byMin.get(p.min).push({ item, p });
    }
  }
  // An hour only a few spots have (sunrise a minute earlier on the coast) is left off the ends.
  const points = [...byMin].sort((a, b) => a[0] - b[0]).filter(([, at]) => at.length >= list.length / 4)
    .map(([min, at]) => ({ min, at, inputs: meanInputs(at.map((x) => x.p.inputs)) }));
  if (points.length < 3) return null;
  const groups = new Set(points.flatMap((p) => p.at.flatMap((x) => Object.keys(x.p.score.groups))));
  return { sunrise: Math.round(mean(list.map((i) => i.evening.sunrise))), sunset: Math.round(mean(list.map((i) => i.evening.sunset))), spots: list.length, points, groups, species: speciesOver(points, list.length) };
}

/** Each species through the day: how active it is where it lives, and its mean chance over all the spots. */
function speciesOver(points, spots) {
  const out = new Map();
  points.forEach((p, i) => {
    for (const { p: q } of p.at) {
      for (const [group, g] of Object.entries(q.score.groups)) {
        for (const s of g.species) {
          if (!out.has(s.speciesId)) out.set(s.speciesId, { group, season: [], run: points.map((x) => ({ min: x.min, active: 0, n: 0, chance: 0 })) });
          const o = out.get(s.speciesId);
          o.season.push(s.season);
          o.run[i].active += q.active.get(s.speciesId) ?? 0;
          o.run[i].n += 1;
          o.run[i].chance += s.today / spots;
        }
      }
    }
  });
  for (const o of out.values()) {
    o.season = mean(o.season);
    o.run = o.run.map((r) => ({ min: r.min, value: r.n ? r.active / r.n : 0, chance: r.chance }));
  }
  return out;
}

/**
 * One spot at one time: its value there and the limits it is over, for what is
 * charted. Null when it has nothing out then. With day and night both charted
 * the better one that is safe counts.
 * @param {string} metric  'all' | 'day' | 'night' | a group id | a species id
 * @param {(id: string) => boolean} [test]  only these animals, day and night
 */
function spotAt({ item, p }, metric, test) {
  const ids = Object.keys(p.score.groups);
  const chance = (gs, ok = () => true) => anyOf(gs.flatMap((g) => p.score.groups[g].species).filter((s) => ok(s.speciesId)).map((s) => s.today));
  const vetoes = (gs) => gs.flatMap((g) => p.groupVetoes[g]);
  let options;
  if (test || ['all', 'day', 'night'].includes(metric)) {
    options = partsOf(test ? 'all' : metric).map((part) => ({ part, gs: ids.filter((g) => partOfGroup(g) === part && (!test || p.score.groups[g].species.some((s) => test(s.speciesId)))) }))
      .filter((o) => o.gs.length).map(({ part, gs }) => ({ value: test ? chance(gs, test) : item.value(p.score, part), vetoes: vetoes(gs) }));
  } else {
    const gs = ids.includes(metric) ? [metric] : ids.filter((g) => p.score.groups[g].species.some((s) => s.speciesId === metric));
    options = gs.length ? [{ value: chance(gs, ids.includes(metric) ? undefined : (id) => id === metric), vetoes: vetoes(gs) }] : [];
  }
  if (!options.length) return null;
  const safe = options.filter((o) => !o.vetoes.length);
  return { calm: Math.max(...options.map((o) => o.value)), value: safe.length ? Math.max(...safe.map((o) => o.value)) : null, vetoes: safe.length ? [] : options.flatMap((o) => o.vetoes) };
}

/**
 * The line to draw: rows of { min, value, calm, vetoes, safe, total, point }.
 * `calm` is what is drawn: the mean over the safe spots, or over them all in an
 * hour that is unsafe at most spots (value 0 then, with the worst limits).
 */
export function averageRows(day, metric, test = null) {
  const rows = [];
  for (const point of day.points) {
    const at = point.at.map((x) => spotAt(x, metric, test)).filter(Boolean);
    if (!at.length) continue;
    const safe = at.filter((x) => x.value !== null);
    const ok = safe.length / at.length >= SAFE_SHARE;
    const calm = ok ? mean(safe.map((x) => x.value)) : mean(at.map((x) => x.calm));
    const worst = new Map(at.flatMap((x) => x.vetoes).sort((a, b) => a.value - b.value).map((v) => [v.id, v]));
    rows.push({ min: point.min, value: ok ? calm : 0, calm, vetoes: ok ? [] : [...worst.values()], safe: safe.length, total: at.length, point });
  }
  // A tail that only a few of the spots reach would be a different set of spots.
  const most = Math.max(0, ...rows.map((r) => r.total));
  return metric === 'all' || test ? rows : rows.filter((r) => r.total >= most / 4);
}

/** The average with nothing active (a place part stays whatever the hour), for judging "near the peak". */
export function restingValue(day, part) {
  const seen = new Map();
  for (const { at } of day.points) {
    for (const { item, p } of at) {
      if (seen.has(item) || !Object.keys(p.score.groups).some((g) => (g === DAY_GROUP) === (part === 'day'))) continue;
      const groups = Object.fromEntries(Object.entries(p.score.groups).map(([g, v]) => [g, { ...v, species: v.species.map((s) => ({ ...s, today: 0 })) }]));
      seen.set(item, item.value({ ...p.score, groups }, part));
    }
  }
  return seen.size ? mean([...seen.values()]) : 0;
}
