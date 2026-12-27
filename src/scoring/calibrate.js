// Learn from Lucas's walk logs. Pure functions, no DOM.
//
// Each logged walk tells us, for every target species at that spot, whether
// it was found. The model's guess for each was
//   P = presence x (1 - (1 - p2) ^ (k x exposure x hours / 2))
// where k is a learnt multiplier on the base find rate (k = 1 means the
// starting numbers were right). k is fitted per group, then per species, by
// maximum a posteriori with a log-normal prior centred on 1 (group) or on the
// group's k (species), so a handful of walks nudges the numbers and many walks
// move them a lot. This is a judgement call, standard shrinkage practice.
//
// Lucas's rule (23 Dec): his walks are one small, biased input. He goes on
// good nights to spots he expects to be good and misses species that are
// there, so his logs inform the numbers but never prove or disprove a spot.
// So: calibration only ever changes find rates (k), never whether a species is
// at a spot (presence), so a walk with no find never marks it absent; each walk
// counts as half a trial (WALK_WEIGHT); and the prior is tight (sigma 0.35, a
// few walks move a rate by well under two-fold).
//
// Lucas (27 Dec): not finding anything must never ruin a spot, and only a lot
// of data from many different people should really move scores. One person's
// walks are not that, and a blank can be a call not yet identified or a miss.
// So walks can only raise a find rate (FLOOR_K): a blank pulls a learnt lift
// back towards the science, but never below it.

export const PRIOR_SIGMA = 0.35;
/** Weight of one logged walk against the prior (judgement call, Lucas 23 Dec). */
export const WALK_WEIGHT = 0.5;
/** Walks never lower a find rate below the starting numbers (Lucas, 27 Dec). */
export const FLOOR_K = 1;
const GRID = Array.from({ length: 241 }, (_, i) => -3 + i * 0.025); // log k from -3 to 3

/** The model's chance for a trial with its find rate multiplied by k. */
export function chance(t, k) {
  const p2 = 1 - Math.pow(1 - Math.min(0.999, t.p2), k);
  return t.presence * (1 - Math.pow(1 - p2, (t.exposure * t.hours) / 2));
}

function logLik(trials, k) {
  let ll = 0;
  for (const t of trials) {
    const p = Math.min(1 - 1e-6, Math.max(1e-6, chance(t, k)));
    ll += WALK_WEIGHT * (t.found ? Math.log(p) : Math.log(1 - p));
  }
  return ll;
}

function fitK(trials, priorLogK, sigma = PRIOR_SIGMA) {
  let best = priorLogK;
  let bestScore = -Infinity;
  for (const lk of GRID) {
    const score = logLik(trials, Math.exp(lk)) - ((lk - priorLogK) ** 2) / (2 * sigma ** 2);
    if (score > bestScore) {
      bestScore = score;
      best = lk;
    }
  }
  return Math.exp(best);
}

/**
 * Turn logged walks into trials: one per target species per walk.
 * @param {object[]} logs   Walk-log records with `targets` (from the score saved
 *                          at log time) and `found` (species ids found).
 */
export function trialsFromLogs(logs) {
  const out = [];
  for (const log of logs) {
    const found = new Set(log.found.map((f) => f.speciesId));
    const guessed = new Set(log.found.filter((f) => f.guess).map((f) => f.speciesId));
    for (const t of log.targets) {
      if (guessed.has(t.speciesId)) continue; // a sound guess is neither a find nor a blank
      out.push({ ...t, hours: log.hours, found: found.has(t.speciesId) });
    }
  }
  return out;
}

/**
 * Fit rate multipliers from trials.
 * @returns {{groups: Record<string, number>, species: Record<string, number>, trials: number}}
 */
export function calibrate(trials) {
  const groups = {};
  const species = {};
  const byGroup = new Map();
  for (const t of trials) {
    if (!byGroup.has(t.group)) byGroup.set(t.group, []);
    byGroup.get(t.group).push(t);
  }
  for (const [g, ts] of byGroup) {
    groups[g] = round3(Math.max(FLOOR_K, fitK(ts, 0)));
    const bySp = new Map();
    for (const t of ts) {
      if (!bySp.has(t.speciesId)) bySp.set(t.speciesId, []);
      bySp.get(t.speciesId).push(t);
    }
    for (const [s, sts] of bySp) {
      // Species rate relative to its group's fitted rate.
      const kS = fitK(sts, Math.log(groups[g]));
      // Never below the starting numbers in total, so species x group >= 1.
      species[s] = round3(Math.max(FLOOR_K, kS) / groups[g]);
    }
  }
  return { groups, species, trials: trials.length };
}

/**
 * How good the guesses were: Brier score (0 is perfect, 0.25 is a coin toss
 * at 50%) and the share found compared with the share predicted.
 */
export function skill(trials, cal = null) {
  if (!trials.length) return { brier: null, predicted: null, observed: null, n: 0 };
  let brier = 0;
  let pred = 0;
  let obs = 0;
  for (const t of trials) {
    const k = (cal?.groups?.[t.group] ?? 1) * (cal?.species?.[t.speciesId] ?? 1);
    const p = chance(t, k);
    brier += (p - (t.found ? 1 : 0)) ** 2;
    pred += p;
    obs += t.found ? 1 : 0;
  }
  const n = trials.length;
  return { brier: round3(brier / n), predicted: round3(pred / n), observed: round3(obs / n), n };
}

const round3 = (x) => Math.round(x * 1000) / 1000;

/** Model version stamped on logs whose targets came from this code. */
export const MODEL_VERSION = 'v2-2026-12-19';

/**
 * The per-target predictions a walk log stores, from a scoreSpot or
 * scoreSpotLive result. Exposure is season x weather (hours are applied
 * later from the log's own hours), so calibration can relearn from them.
 * @param {object} score  Result of scoreSpot / scoreSpotLive.
 * @returns {{speciesId:string, group:string, presence:number, p2:number, exposure:number}[]}
 */
export function targetsFromScore(score) {
  return Object.values(score.groups).flatMap((g) => g.species.map((s) => ({
    speciesId: s.speciesId,
    group: g.id,
    presence: s.presence,
    p2: s.p2,
    exposure: Math.round(s.season * s.weather * 1000) / 1000,
    ...((s.cruise ?? 1) !== 1 ? { cruise: s.cruise } : {})
  })));
}
