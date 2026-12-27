// What Lucas's own walks teach the scores (24 Dec 2026, his ask: use the
// patterns in his walks for the scoring, not just to look at). Pure functions:
// the same logs always give the same answer. Runs on the phone, where the logs
// are; nothing here sends anything.
//
// Two things are learnt, and both only change how readily a species is found
// (its find rate), never whether it lives at a spot:
//   1. Overall rate per group and species, from finds and blanks against what
//      the model expected for those hours and that weather (calibrate.js).
//   2. Which habitat his finds come from, against the habitat he covered. The
//      ground of walks with no find counts too, by how much searching it had.
// His walks are a small, skewed sample (his words), so each counts as half a
// trial and the starting numbers from the science hold until many walks agree.
import { WALK_WEIGHT, calibrate, chance, trialsFromLogs } from './calibrate.js';

/**
 * Finds' worth of doubt before habitat moves a rate: one find moves it by about
 * a twentieth. Judgement call.
 */
export const HABITAT_DOUBT = 8;
/** No habitat may move a rate further than this. Judgement call. */
export const HABITAT_LIMIT = 1.5;
/**
 * Habitat lifts only raise: where his finds did not come from is never marked
 * down, so quiet walks can't sink a spot (Lucas, 27 Dec).
 */
export const HABITAT_FLOOR = 1;
export const LEARN_KEY = 'hf.walkLearning.v1';

const round3 = (x) => Math.round(x * 1000) / 1000;
const NIGHT = new Set(['frogs', 'snakes', 'geckos']);

/** Phone logs over the walks that came with the app; an edited copy wins. */
export function mergeLogs(repo = [], phone = []) {
  const good = (Array.isArray(phone) ? phone : []).filter((l) => l && l.id && Array.isArray(l.found));
  const ids = new Set(good.map((l) => l.id));
  return [...repo.filter((l) => !ids.has(l.id)), ...good].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

/**
 * Trials a walk can fairly give: only groups active while he was out. A walk
 * that started after dark says nothing about dusk reptiles. Find rates restart
 * from the profile, so what was learnt before is never counted twice.
 */
export function walkTrials(log, baseP2 = () => null) {
  if (!log.targets?.length || !(log.hours > 0)) return [];
  const own = log.after?.own;
  const found = new Set(log.found.map((f) => f.speciesId));
  const duskSeen = log.targets.some((t) => t.group === 'dusk' && found.has(t.speciesId));
  return trialsFromLogs([{ ...log, hours: own?.hours || log.hours }])
    .filter((t) => (own?.groups ? Boolean(own.groups[t.group]) || t.found : NIGHT.has(t.group) || duskSeen))
    .map((t) => {
      // A blank from the car says less about a species a car rarely finds.
      const base = baseP2(t.speciesId);
      return { ...t, p2: base === null || base === undefined ? t.p2 : t.cruise ? 1 - Math.pow(1 - base, t.cruise) : base, walk: log.id };
    });
}

const mixOf = (log) => log.where?.mix ?? log.habitatMix ?? null;
/** Share of a species' placed finds on one walk in each habitat (adds to 1), or null. */
function zonesOf(log, speciesId) {
  const pins = (log.where?.finds || []).filter((f) => f.speciesId === speciesId && f.zone !== undefined).map((f) => f.zone ?? 'none');
  const zones = pins.length ? pins : log.found.filter((f) => f.speciesId === speciesId && f.habitat).map((f) => f.habitat);
  if (!zones.length) return null;
  const out = {};
  for (const z of zones) out[z] = (out[z] || 0) + 1 / zones.length;
  return out;
}

/**
 * Habitat lifts from [{ expected, mix, zones }]: finds per bit of expected
 * search in each habitat, pulled back to `prior` (1, or the lift of the rest of its group).
 */
function lifts(rows, prior = {}) {
  const got = {};
  const exp = {};
  let finds = 0;
  let search = 0;
  for (const r of rows) {
    search += r.expected;
    for (const [z, pct] of Object.entries(r.mix)) exp[z] = (exp[z] || 0) + r.expected * (pct / 100);
    if (r.zones) { finds += 1; for (const [z, x] of Object.entries(r.zones)) got[z] = (got[z] || 0) + x; }
  }
  if (!finds || !(search > 0)) return null;
  const out = {};
  for (const z of Object.keys(exp)) {
    if (z === 'none') continue;
    const p = prior[z] ?? 1;
    const w = (HABITAT_DOUBT * p + WALK_WEIGHT * (got[z] || 0)) / (HABITAT_DOUBT + WALK_WEIGHT * exp[z] * (finds / search));
    out[z] = round3(Math.min(HABITAT_LIMIT, Math.max(HABITAT_FLOOR, w)));
  }
  return out;
}

/**
 * Everything the scores take from a set of walks.
 * @param {object[]} logs   mergeLogs() result.
 * @param {object} [o] { baseP2(speciesId), skip: walk id to leave out }
 *   `skip` is for judging a walk: it must not be marked by its own finds.
 * @returns {object} { groups, species, trials } as calibrate(), plus
 *   habitat { groups, species } and evidence per species { looked, found, expected, placed }.
 */
export function learnFromWalks(logs, { baseP2, skip = null } = {}) {
  const use = logs.filter((l) => l.id !== skip);
  const byWalk = use.map((log) => ({ log, trials: walkTrials(log, baseP2) }));
  const trials = byWalk.flatMap((w) => w.trials);
  const cal = calibrate(trials);
  const evidence = {};
  const rows = { groups: {}, species: {} };
  for (const { log, trials: ts } of byWalk) {
    const mix = mixOf(log);
    for (const t of ts) {
      const p = Math.min(0.999, chance(t, 1));
      const e = (evidence[t.speciesId] ??= { looked: 0, found: 0, expected: 0, placed: 0 });
      e.looked += 1;
      e.expected = round3(e.expected + p);
      if (t.found) e.found += 1;
      if (!mix) continue;
      const row = { expected: -Math.log(1 - p), mix, zones: t.found ? zonesOf(log, t.speciesId) : null };
      if (t.found && !row.zones) continue; // found, but he never said where
      if (row.zones) e.placed += 1;
      (rows.groups[t.group] ??= []).push({ ...row, id: t.speciesId });
      (rows.species[t.speciesId] ??= { group: t.group, rows: [] }).rows.push(row);
    }
  }
  const habitat = { groups: {}, species: {} };
  for (const [g, r] of Object.entries(rows.groups)) { const w = lifts(r); if (w) habitat.groups[g] = w; }
  for (const [s, { group, rows: r }] of Object.entries(rows.species)) { const others = lifts(rows.groups[group].filter((x) => x.id !== s)) ?? {}; const w = lifts(r, others); if (w) habitat.species[s] = w; }
  return { ...cal, habitat, evidence, walks: byWalk.filter((w) => w.trials.length).length };
}

/**
 * Whether walk logs move any score (Lucas, 27 Dec 2026): not for now. One
 * person's walks are far too few to score on what was not found, and a find
 * counts as one ordinary record once it is on iNaturalist, like anyone's.
 * learnFromWalks() still runs for the "From your walks" summary and the
 * internal check of chances against finds.
 */
export const WALKS_MOVE_SCORES = false;

/** Find rate multiplier for a species over a spot's habitat mix ({zone: percent}). Always 1 while WALKS_MOVE_SCORES is off. */
export function walkRate(learnt, group, speciesId, mix = null) {
  if (!learnt || !WALKS_MOVE_SCORES) return 1;
  const k = (learnt.groups?.[group] ?? 1) * (learnt.species?.[speciesId] ?? 1);
  const w = learnt.habitat?.species?.[speciesId] ?? learnt.habitat?.groups?.[group];
  const all = Object.entries(mix || {});
  const total = all.reduce((a, [, v]) => a + v, 0);
  if (!w || !total) return k;
  return k * (all.reduce((a, [z, v]) => a + v * (w[z] ?? 1), 0) / total);
}

/** Habitat along a spot's main route, else its zones in equal parts. */
export function spotMix(spot, route = null) {
  const main = route?.options?.find((o) => o.pick === 'main') ?? route?.options?.[0];
  if (main?.habitatMix) return main.habitatMix;
  const zones = [...new Set(spot.zones.map((z) => z.habitat))];
  return Object.fromEntries(zones.map((z) => [z, 100 / zones.length]));
}
