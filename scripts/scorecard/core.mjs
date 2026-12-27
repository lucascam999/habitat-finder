// Do the app's chances come true? Pure functions, no files and no network.
// What each check can and can't show is in docs/research/scorecard.md.
//
// iNaturalist only holds what people chose to post. Nobody posts "looked and
// found nothing", so these records can test the ORDER of the app's chances
// (which species, which nights, which places) but never the percentage itself.
// Only walks with known effort test that (walks.mjs, private).
import { NIGHT_GROUPS, anyOf } from '../../src/scoring/model.js';
import { DAY_GROUP } from '../../src/scoring/day.js';
import { withoutVeto } from '../../src/planner.js';

export const PARTS = { night: NIGHT_GROUPS, day: [DAY_GROUP] };
/** Hours a record must fall in: the night hours the weather curves were fitted on, to 5am; daylight for day reptiles. */
export const NIGHT_FROM = '19:00';
export const NIGHT_TO = '05:00';
export const DAY_FROM = '06:00';
/** Nights either side that a find's night is compared with, and the fewest that make a fair comparison. Judgement calls. */
export const AROUND = 15;
export const MIN_NIGHTS = 8;
/** Fewest separate people and finds (or expected finds) before a species gets a verdict. Judgement calls. */
export const MIN_PEOPLE = 4;
export const MIN_FINDS = 8;
/** Fewest separate dates before a group gets a verdict. Judgement call. */
export const MIN_DATES = 15;

const DAY = 86400000;
const round = (x, d = 3) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** Local "YYYY-MM-DDTHH:MM" in Sydney. */
export const localStamp = (when) => new Date(when).toLocaleString('sv-SE', { timeZone: 'Australia/Sydney' }).slice(0, 16).replace(' ', 'T');

/**
 * One outing's chances at every spot, packed small: per spot [species number,
 * chance in thousandths, ...]. Chances are before the safety limits: those keep
 * people home, they don't hide animals.
 * @param {{ spot: object, score: object }[]} rows  from createScorer().scoreWeek()
 */
export function packPart(rows, part, date, index) {
  const spots = {};
  for (const { spot, score } of rows) {
    const s = withoutVeto(score);
    const list = PARTS[part].flatMap((g) => s.groups[g]?.species ?? []);
    if (list.length) spots[spot.id] = list.flatMap((x) => [index(x.speciesId), Math.round(x.today * 1000)]);
  }
  return { date, spots };
}

/** A packed outing back as spot id -> Map(species id -> chance). */
export function unpackPart(file, part) {
  const out = new Map();
  for (const [id, xs] of Object.entries(file[part]?.spots ?? {})) {
    const m = new Map();
    for (let i = 0; i < xs.length; i += 2) m.set(file.species[xs[i]], xs[i + 1] / 1000);
    out.set(id, m);
  }
  return out;
}

/** Which outing a record belongs to, or null when its time is missing or between the two. */
export function outingOf(r, group) {
  if (!r.time || !r.observed) return null;
  if (group === DAY_GROUP) return r.time >= DAY_FROM && r.time < NIGHT_FROM ? { part: 'day', date: r.observed } : null;
  if (!NIGHT_GROUPS.includes(group)) return null;
  if (r.time >= NIGHT_FROM) return { part: 'night', date: r.observed };
  return r.time < NIGHT_TO ? { part: 'night', date: addDays(r.observed, -1) } : null;
}

/**
 * Finds beside our walks, as outings: one person, one evening (or day), one
 * walk. A find within reach of several spots counts once, at the spot that
 * covers most of what that person found. Obscured and threatened records never
 * carry `nearWalk`, so they are never here.
 * @param {object[]} feed  data/sightings.json spots
 * @param {(id: string) => string|undefined} groupOf
 */
export function outings(feed, groupOf) {
  const people = new Map();
  for (const spot of feed) {
    for (const r of spot.records) {
      if (!r.nearWalk || r.obscured || !r.speciesId) continue;
      const at = outingOf(r, groupOf(r.speciesId));
      if (!at) continue;
      const key = `${at.part}|${at.date}|${r.observer ?? r.url}`;
      if (!people.has(key)) people.set(key, { ...at, who: r.observer ?? r.url, spots: new Map() });
      const { spots } = people.get(key);
      if (!spots.has(spot.id)) spots.set(spot.id, new Map());
      spots.get(spot.id).set(r.url, { id: r.speciesId, stamp: `${r.observed}T${r.time}` });
    }
  }
  const out = [];
  for (const { part, date, who, spots } of people.values()) {
    const left = new Map([...spots].map(([id, m]) => [id, new Map(m)]));
    for (;;) {
      const [id, finds] = [...left].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))[0];
      if (!finds.size) break;
      out.push({ part, date, who, spot: id, finds: [...finds.values()] });
      const used = [...finds.keys()];
      for (const m of left.values()) for (const url of used) m.delete(url);
    }
  }
  return out;
}

/** Where x sits among xs, 0 to 1, ties shared; weights default to 1 each. */
export function placeIn(x, xs, weights = xs.map(() => 1)) {
  let below = 0;
  let all = 0;
  xs.forEach((y, i) => { all += weights[i]; below += y < x ? weights[i] : y === x ? weights[i] / 2 : 0; });
  return all > 0 ? below / all : null;
}

/**
 * Judge every outing on the dates that have saved chances.
 * @param {object[]} files  saved prediction files
 * @param {object[]} outs   outings()
 * @param {object} o
 * @param {(spot: string, part: string, date: string) => number|null} [o.effort]
 *   other wildlife posted around there that day: how many people were out
 * @param {boolean} [o.late] true for the look back, where chances were worked out afterwards
 * @returns {Record<string, object>} `part|date` -> { outings, expected }
 */
export function judge(files, outs, { groupOf, effort = () => null, late = false }) {
  const saved = new Map();
  for (const f of files) for (const part of Object.keys(PARTS)) if (f[part]) saved.set(`${part}|${f[part].date}`, { at: localStamp(f.savedAt), chances: unpackPart(f, part) });
  // How common each species is by the app's own account, everywhere at once: the simplest guess to beat.
  const usual = new Map();
  for (const [key, s] of saved) {
    const sum = new Map();
    for (const m of s.chances.values()) for (const [id, p] of m) sum.set(id, (sum.get(id) ?? 0) + p);
    usual.set(key, sum);
  }
  const days = {};
  for (const key of saved.keys()) days[key] = { outings: [], expected: {} };
  for (const o of outs) {
    const key = `${o.part}|${o.date}`;
    const s = saved.get(key);
    const chances = s?.chances.get(o.spot);
    if (!chances) continue;
    // Only finds made after the chances were saved.
    const ids = [...new Set(o.finds.filter((f) => late || f.stamp > s.at).map((f) => f.id))].sort();
    if (!ids.length) continue;
    const list = [...chances];
    const ps = list.map(([, p]) => p);
    const common = list.map(([id]) => usual.get(key).get(id));
    const listed = ids.filter((id) => chances.has(id));
    const finds = listed.map((id) => {
      const p = chances.get(id);
      const [near, weights] = [[], []];
      for (let d = -AROUND; d <= AROUND; d++) {
        const other = addDays(o.date, d);
        const q = saved.get(`${o.part}|${other}`)?.chances.get(o.spot)?.get(id);
        if (q === undefined) continue;
        near.push(q);
        weights.push(effort(o.spot, o.part, other) ?? 1);
      }
      return {
        id, group: groupOf(id), p,
        rank: list.length > 1 ? round(placeIn(p, ps)) : null,
        usual: list.length > 1 ? round(placeIn(usual.get(key).get(id), common)) : null,
        night: near.length >= MIN_NIGHTS ? round(placeIn(p, near, weights)) : null
      };
    });
    // Only where the app rates that group at all: a night drive says nothing about day reptiles.
    const rated = new Set(list.map(([id]) => groupOf(id)));
    days[key].outings.push({ spot: o.spot, who: o.who, finds, unlisted: ids.filter((id) => !chances.has(id) && rated.has(groupOf(id))) });
    // Had finds followed the app's chances exactly, how many of each species these would have been.
    for (const g of PARTS[o.part]) {
      const n = finds.filter((f) => f.group === g).length;
      const mine = list.filter(([id]) => groupOf(id) === g);
      const total = mine.reduce((a, [, p]) => a + p, 0);
      if (n && total > 0) for (const [id, p] of mine) days[key].expected[id] = round((days[key].expected[id] ?? 0) + (n * p) / total, 4);
    }
  }
  return days;
}

/** Repeatable random numbers, so the same finds always give the same answer. */
function seeded(seed = 1) {
  let s = seed;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Range of `stat` when whole clusters (nights, people, spots) are drawn again: finds on one night are not independent. */
export function range(clusters, stat, { level = 0.95, tries = 2000 } = {}) {
  const list = [...clusters];
  if (list.length < 2) return null;
  const rand = seeded(11);
  const got = [];
  for (let i = 0; i < tries; i++) {
    const v = stat(Array.from(list, () => list[Math.floor(rand() * list.length)]));
    if (v !== null && Number.isFinite(v)) got.push(v);
  }
  if (got.length < tries / 2) return null;
  got.sort((a, b) => a - b);
  const at = (q) => round(got[Math.min(got.length - 1, Math.floor(q * got.length))]);
  return [at((1 - level) / 2), at((1 + level) / 2)];
}

function byKey(rows, key) {
  const m = new Map();
  for (const r of rows) { const k = key(r); (m.get(k) ?? m.set(k, []).get(k)).push(r); }
  return m;
}

/** Average place (0 to 1, luck is 0.5) of the finds, with its range over dates. */
function placed(finds, key) {
  const use = finds.filter((f) => f[key] !== null && f[key] !== undefined);
  const dates = byKey(use, (f) => f.date);
  const stat = (cl) => mean(cl.flat().map((f) => f[key]));
  const r = range(dates.values(), stat);
  const verdict = dates.size < MIN_DATES || !r ? 'too few' : r[0] > 0.5 ? 'works' : r[1] < 0.5 ? 'backwards' : 'no better than luck';
  return { place: round(mean(use.map((f) => f[key]))), range: r, finds: use.length, dates: dates.size, verdict };
}

/**
 * Finds of a species against what the app's order would have given.
 * `ratio` over 1: posted more than the app ranks it. That can also be because
 * people like posting it, so it is a reason to look, never proof.
 */
function speciesRows(days, groupOf) {
  const got = new Map();
  const want = new Map();
  for (const [key, day] of Object.entries(days)) {
    for (const [id, e] of Object.entries(day.expected)) want.set(id, (want.get(id) ?? 0) + e);
    for (const o of day.outings) for (const f of o.finds) (got.get(f.id) ?? got.set(f.id, []).get(f.id)).push({ who: o.who, key });
  }
  const rows = [];
  for (const [id, expected] of want) {
    const finds = got.get(id) ?? [];
    const people = byKey(finds, (f) => f.who);
    // Poisson-like range on the count, by person: one keen person is one voice. 99%, as many species are tried.
    const spread = Math.sqrt([...people.values()].reduce((a, p) => a + p.length ** 2, 0) + 1);
    const low = Math.max(0, finds.length - 2.58 * spread);
    const high = finds.length + 2.58 * spread;
    const enough = Math.max(finds.length, expected) >= MIN_FINDS && (people.size >= MIN_PEOPLE || expected >= MIN_FINDS);
    const verdict = !enough ? 'too few' : low > expected ? 'harsh' : high < expected ? 'hopeful' : 'in line';
    rows.push({ id, group: groupOf(id), found: finds.length, people: people.size, expected: round(expected, 1), ratio: round(finds.length / expected, 2), verdict });
  }
  return rows.sort((a, b) => b.found - a.found || b.expected - a.expected || a.id.localeCompare(b.id));
}

/**
 * Do the walks the app rates higher for a group get more finds of it, for as
 * many people out? Thirds by the app's average chance, over walks where anyone
 * posted other wildlife.
 * @param {{ spot: string, chance: number, effort: number, found: number }[]} walks
 */
export function places(walks) {
  const use = walks.filter((w) => w.effort > 0).sort((a, b) => a.chance - b.chance);
  const found = use.reduce((a, w) => a + w.found, 0);
  const third = Math.floor(use.length / 3);
  if (third < 5 || found < MIN_FINDS) return { walks: use.length, finds: found, ratio: null, range: null, verdict: 'too few' };
  // Half a find added to each side, so a third with none still gives an answer.
  const rate = (ws) => (ws.reduce((a, w) => a + w.found, 0) + 0.5) / ws.reduce((a, w) => a + w.effort, 0);
  const tagged = [...use.slice(0, third).map((w) => ({ ...w, top: false })), ...use.slice(-third).map((w) => ({ ...w, top: true }))];
  const stat = (ws) => { const [t, b] = [ws.filter((w) => w.top), ws.filter((w) => !w.top)]; return t.length && b.length ? rate(t) / rate(b) : null; };
  const r = range(tagged, stat);
  return { walks: use.length, finds: found, ratio: round(stat(tagged), 2), range: r, verdict: !r ? 'too few' : r[0] > 1 ? 'works' : r[1] < 1 ? 'backwards' : 'no better than luck' };
}

/** Average chance of any of a group per spot, over the saved files. */
export function averageChance(files, groupOf) {
  const sums = new Map();
  for (const f of files) {
    for (const [part, groups] of Object.entries(PARTS)) {
      for (const [spot, m] of unpackPart(f, part)) {
        for (const g of groups) {
          const ps = [...m].filter(([id]) => groupOf(id) === g).map(([, p]) => p);
          const key = `${g}|${spot}`;
          const s = sums.get(key) ?? { group: g, spot, part, sum: 0, n: 0 };
          s.sum += anyOf(ps);
          s.n += 1;
          sums.set(key, s);
        }
      }
    }
  }
  return [...sums.values()].map(({ sum, n, ...s }) => ({ ...s, chance: sum / n }));
}

/**
 * The scorecard.
 * @param {Record<string, object>} days  judge() result, all dates so far
 * @param {object} [o] { groupOf, walks: { group: rows for places() } }
 */
export function scorecard(days, { groupOf, walks = {} }) {
  const finds = Object.entries(days).flatMap(([key, day]) => day.outings.flatMap((o) => o.finds.map((f) => ({ ...f, spot: o.spot, who: o.who, date: key.split('|')[1] }))));
  const missed = byKey(Object.values(days).flatMap((d) => d.outings.flatMap((o) => o.unlisted.map((id) => ({ id, spot: o.spot })))), (x) => x.id);
  const groups = {};
  for (const g of [...NIGHT_GROUPS, DAY_GROUP]) {
    const mine = finds.filter((f) => f.group === g);
    groups[g] = {
      finds: mine.length, people: new Set(mine.map((f) => f.who)).size,
      which: placed(mine, 'rank'), usual: placed(mine, 'usual'), when: placed(mine, 'night'),
      where: places(walks[g] ?? []),
      unlisted: [...missed].filter(([id]) => groupOf(id) === g).reduce((a, [, x]) => a + x.length, 0)
    };
  }
  const dates = Object.keys(days).map((k) => k.split('|')[1]).sort();
  return {
    from: dates[0] ?? null, to: dates.at(-1) ?? null,
    outings: Object.values(days).reduce((a, d) => a + d.outings.length, 0),
    groups,
    species: speciesRows(days, groupOf),
    unlisted: [...missed].map(([id, x]) => ({ id, group: groupOf(id), found: x.length, spots: [...new Set(x.map((y) => y.spot))].sort() })).sort((a, b) => b.found - a.found || a.id.localeCompare(b.id))
  };
}

const GROUP_WORDS = { frogs: 'Frogs', snakes: 'Night snakes', geckos: 'Geckos', [DAY_GROUP]: 'Day reptiles' };
const pct = (x) => `${Math.round(x * 100)}`;

/** The scorecard as a short page anyone can read. */
export function words(card, { name = (id) => id, title = 'Scorecard', intro = '' } = {}) {
  const say = { works: 'works', backwards: 'BACKWARDS', 'no better than luck': 'can\'t be told from luck', 'too few': 'too few finds to judge' };
  const cell = (c, f) => (c.verdict === 'too few' ? say['too few'] : `${say[c.verdict]} (${f(c)})`);
  const place = (c) => `${pct(c.place)} out of 100, range ${pct(c.range[0])} to ${pct(c.range[1])}, luck is 50`;
  const lines = [`# ${title}`, '', intro, '', `Dates ${card.from ?? 'none yet'} to ${card.to ?? 'none yet'}. ${card.outings} outings with finds beside our walks, from iNaturalist (https://www.inaturalist.org/).`, '',
    'iNaturalist shows only what people posted, never what they looked for and missed. So this tests the order of the chances, not the percentages.', '',
    '| | Finds | Right species for the walk? | Right nights or days? | Right walks? |', '|---|---|---|---|---|'];
  for (const [g, x] of Object.entries(card.groups)) lines.push(`| ${GROUP_WORDS[g]} | ${x.finds} by ${x.people} people | ${cell(x.which, place)} | ${cell(x.when, place)} | ${cell(x.where, (c) => `${c.ratio} times as many finds at the top third, range ${c.range[0]} to ${c.range[1]}, luck is 1`)} |`);
  const list = (v) => card.species.filter((s) => s.verdict === v).map((s) => `- ${name(s.id)}: ${s.found} found by ${s.people} people, about ${s.expected} if finds followed the app's order`);
  const part = (head, rows) => lines.push('', `## ${head}`, '', ...(rows.length ? rows : ['None.']));
  part('Perhaps too harsh (posted more than the app ranks them; some are just popular to post)', list('harsh'));
  part('Perhaps too hopeful (posted less than the app ranks them; some are just heard or ignored)', list('hopeful'));
  part('In line', list('in line'));
  part('Found where the app does not list them', card.unlisted.map((s) => `- ${name(s.id)}: ${s.found}, at ${s.spots.join(', ')}`));
  lines.push('', `${card.species.filter((s) => s.verdict === 'too few').length} other species have too few finds to judge.`, '');
  return lines.join('\n');
}

/** Fewest walks before logged walks say anything about the percentages. Judgement call. */
export const MIN_WALKS = 10;

/**
 * Logged walks against the percentages, per group: finds the app expected for
 * the hours and weather, against finds logged. Private: only for a session
 * allowed to read the walks (scripts/backup/patterns.mjs).
 *
 * A blank is never held against anything (Lucas, 28 Dec 2026): a call nobody
 * could name, a FrogID answer still to come or an animal walked past all look
 * the same as nothing there. So this can say a percentage is too low, when far
 * more turns up than expected, and never that one is too high: that would take
 * many walks by many different people.
 * @param {{ group: string, expected: number, found: number }[][]} walks  one list per walk
 */
export function walkCheck(walks) {
  const groups = [...new Set(walks.flat().map((x) => x.group))];
  return groups.map((group) => {
    const mine = walks.map((w) => w.find((x) => x.group === group)).filter(Boolean);
    const sum = (rows, k) => rows.reduce((a, x) => a + x[k], 0);
    const ratio = (rows) => (sum(rows, 'expected') > 0 ? sum(rows, 'found') / sum(rows, 'expected') : null);
    const r = range(mine, ratio);
    return { group, walks: mine.length, found: sum(mine, 'found'), expected: round(sum(mine, 'expected'), 2), range: r, verdict: mine.length < MIN_WALKS || !r ? 'too few' : r[0] > 1 ? 'harsh' : 'can\'t say' };
  });
}
