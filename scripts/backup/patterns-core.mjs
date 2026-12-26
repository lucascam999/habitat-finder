// Looks for patterns in a set of walks that are easy to miss by eye. Pure, no
// files and no network. Two questions:
//   1. alike(): what do the walked spots share that the other spots nearby do not?
//   2. surprises(): on which nights did a group turn up more, or less, than the
//      scores expected, and does that go with the weather, time or ground?
// Walks are few and hand picked, so each answer carries the chance of seeing it
// by luck, corrected for how many things were tried. A line that does not hold
// up is an idea to test on a later walk, never a reason to change a score.
import { chance } from '../../src/scoring/calibrate.js';
import { walkTrials } from '../../src/scoring/learn.js';

/** Fewest walks before a link with weather or ground is looked for. Judgement call. */
export const MIN_WALKS = 6;
/** Corrected chance of luck under which a pattern is said to hold up. The usual 5%. */
export const HOLDS = 0.05;

const num = (x) => typeof x === 'number' && Number.isFinite(x);
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

/** Repeatable random numbers, so the same walks always give the same answer. */
function seeded(seed = 1) {
  let s = seed;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Ranks from 0 to 1, ties shared. */
export function ranks(xs) {
  const order = xs.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array(xs.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j < order.length && order[j][0] === order[i][0]) j += 1;
    for (let k = i; k < j; k += 1) out[order[k][1]] = xs.length > 1 ? ((i + j - 1) / 2) / (xs.length - 1) : 0.5;
    i = j;
  }
  return out;
}

/** Holm's correction: each chance of luck raised for the number of things tried. */
export function holm(rows) {
  let worst = 0;
  return [...rows].sort((a, b) => a.luck - b.luck).map((r, i, all) => {
    worst = Math.max(worst, Math.min(1, r.luck * (all.length - i)));
    return { ...r, luck: round(r.luck, 4), corrected: round(worst, 4), holds: worst < HOLDS };
  });
}

/**
 * What walked spots share against the pool they were picked from.
 * @param {string[]} walked  Spot ids, each once.
 * @param {{ id: string, features: Record<string, number|null> }[]} pool  Every spot in reach, walked ones included.
 * @returns {object[]} one row per feature, strongest first.
 */
export function alike(walked, pool, { tries = 20000 } = {}) {
  const rand = seeded(7);
  const keys = [...new Set(pool.flatMap((p) => Object.keys(p.features)))];
  const rows = [];
  for (const key of keys) {
    const have = pool.filter((p) => num(p.features[key]));
    const mine = have.map((p, i) => (walked.includes(p.id) ? i : -1)).filter((i) => i >= 0);
    if (mine.length < 3 || have.length < mine.length * 3) continue;
    const xs = have.map((p) => p.features[key]);
    if (new Set(xs).size < 3) continue;
    const r = ranks(xs);
    const mid = mean(r);
    const off = Math.abs(mean(mine.map((i) => r[i])) - mid);
    let as = 0;
    for (let t = 0; t < tries; t += 1) {
      const pick = new Set();
      while (pick.size < mine.length) pick.add(Math.floor(rand() * r.length));
      if (Math.abs(mean([...pick].map((i) => r[i])) - mid) >= off - 1e-9) as += 1;
    }
    const sorted = [...xs].sort((a, b) => a - b);
    rows.push({ key, spots: mine.length, yours: round(mean(mine.map((i) => xs[i])), 1), range: [Math.min(...mine.map((i) => xs[i])), Math.max(...mine.map((i) => xs[i]))], typical: round(sorted[Math.floor(sorted.length / 2)], 1), pool: have.length, luck: (as + 1) / (tries + 1) });
  }
  return holm(rows);
}

/** Species found less species expected, per group, for one walk. */
export function surprise(log, baseP2) {
  const out = {};
  for (const t of walkTrials(log, baseP2)) {
    const g = (out[t.group] ??= { found: 0, expected: 0 });
    g.expected += Math.min(0.999, chance(t, 1));
    if (t.found) g.found += 1;
  }
  for (const g of Object.values(out)) { g.expected = round(g.expected); g.gap = round(g.found - g.expected); }
  return out;
}

function correlation(a, b) {
  const [x, y] = [ranks(a), ranks(b)];
  const [mx, my] = [mean(x), mean(y)];
  const sum = (f) => x.reduce((s, _, i) => s + f(i), 0);
  const d = Math.sqrt(sum((i) => (x[i] - mx) ** 2) * sum((i) => (y[i] - my) ** 2));
  return d ? sum((i) => (x[i] - mx) * (y[i] - my)) / d : 0;
}

/**
 * Do the surprises go with anything? Rank correlation, luck by shuffling.
 * @param {{ gaps: Record<string, { gap: number }>, factors: Record<string, number|null> }[]} walks
 */
export function surprises(walks, { tries = 10000 } = {}) {
  const rand = seeded(11);
  const rows = [];
  const thin = new Set();
  for (const group of [...new Set(walks.flatMap((w) => Object.keys(w.gaps)))]) {
    for (const key of [...new Set(walks.flatMap((w) => Object.keys(w.factors)))]) {
      const use = walks.filter((w) => w.gaps[group] && num(w.factors[key]));
      if (use.length < MIN_WALKS) { thin.add(`${group}: ${use.length}`); continue; }
      const a = use.map((w) => w.factors[key]);
      const b = use.map((w) => w.gaps[group].gap);
      if (new Set(a).size < 3 || new Set(b).size < 3) continue;
      const r = correlation(a, b);
      let as = 0;
      const mix = [...b];
      for (let t = 0; t < tries; t += 1) {
        for (let i = mix.length - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [mix[i], mix[j]] = [mix[j], mix[i]]; }
        if (Math.abs(correlation(a, mix)) >= Math.abs(r) - 1e-9) as += 1;
      }
      rows.push({ group, key, walks: use.length, r: round(r), luck: (as + 1) / (tries + 1) });
    }
  }
  return { rows: holm(rows), thin: [...thin] };
}
