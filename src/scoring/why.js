// "Why this spot": two or three plain reasons behind a spot's score today, and
// a few notable species with a fair chance there (Lucas, 26 Dec 2026).
//
// Every reason is read back from the score that is on screen, never stored:
// - habitat: what is mapped along this spot's own route (never what a species
//   usually likes), and the site score's Place part against the region's spots;
// - weather and season: the multipliers of the species that carry the score
//   (what helps) and of those losing the most to them (what holds it back);
// - trip: search time left after the drive, the walk in and the track.
// Each is sized in points out of 10, so the biggest ones win. With a species
// or a Frogs, Lizards or Snakes filter on, only those animals are looked at.
// Pure functions, no DOM. docs/research/scoring-model.md, "Why this spot".
import { kindOf, kindWho } from '../animals.js';
import { DAY_SCALE, PARTS, SCALE, TRIP, novelty, worthOf } from './site.js';
import { DAY_GROUP, PART_GROUPS, partChance, partOfGroup, partVetoes } from './day.js';
import { goFor, siteGo } from './go.js';
import { pct } from './view.js';
import { levelOf } from '../status.js';

/** Judgement calls: what counts as worth saying. */
export const WHY = Object.freeze({
  reasons: 3,
  notable: 3,
  goodFrom: 0.8, // a multiplier at least this high helps...
  swing: 0.25, // ...if it could have been this much lower
  badTo: 0.7, // a multiplier this low holds a group back
  minPoints: 0.3, // points out of 10 a drawback must cost to be mentioned
  goodSpotPct: 60, // habitat better than this percent of spots in range is a plus
  weakSpotPct: 40, // and below this a minus
  minPct: 3, // "a fair chance": at least about 1 walk in 30, as shown on screen
  frogNovelty: 0.5, // frogs met less often than this are ones you would tell a mate about
  everydayShare: 0.1 // a species making up this much of all records is no surprise
});

const NOUN = { frogs: 'frogs', snakes: 'snakes', geckos: 'geckos', [DAY_GROUP]: 'day reptiles' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const HABITAT = { 'wet-forest-gully': 'wet gully forest', 'woodland-ridge': 'woodland', 'heath-rock': 'rocky heath', 'wetland-creek': 'wetland', 'grassy-woodland': 'grassy woodland', 'mallee-woodland': 'dry inland woodland', 'saltbush-mulga': 'saltbush and mulga' };
// Plainly good weather is often just the absence of bad, so it ranks lower.
const DEFAULT_GOOD = new Set(['rainDuring', 'windMax', 'cloudWindow', 'moonlight', 'meanMin10']);
const SKIP = new Set(['dayPart']); // the best hours are already the ones scored

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const join = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const hourOf = (min) => { const h = Math.round(min / 60); return [`${((h + 11) % 12) + 1}`, h % 24 < 12 ? 'am' : 'pm']; };
/** "8 to 11pm", "11am to 2pm". */
const span = (w) => { const [a, x] = hourOf(w.startMin); const [b, y] = hourOf(w.endMin); return `${a}${x === y ? '' : x} to ${b}${y}`; };

/**
 * Lizards people go out of their way to see: monitors, dragons, geckos that are
 * not house geckos, blue-tongues and other very large skinks. A judgement call,
 * by family, so it works anywhere.
 */
const COOL_FAMILIES = new Set(['Varanidae', 'Agamidae', 'Carphodactylidae', 'Diplodactylidae']);
const BIG_SKINK = /^(Tiliqua|Cyclodomorphus|Bellatorias|Egernia)\b/;

/** Is this a species worth pointing out: exciting, and not one seen on every walk? */
export function isNotable(sp, profile) {
  if (!sp || sp.escapee || (profile?.share ?? 0) >= WHY.everydayShare) return false;
  if (sp.taxon === 'snake') return sp.family !== 'Typhlopidae';
  if (sp.taxon === 'frog') return sp.family !== 'Bufonidae' && novelty(profile) >= WHY.frogNovelty;
  return COOL_FAMILIES.has(sp.family) || BIG_SKINK.test(sp.scientificName ?? '');
}

const count = (n, one, many = `${one}s`) => (n === 1 ? `a ${one}` : `${n} ${many}`);

/**
 * The ground along a spot's main route in a few words, from its mapped habitat
 * and stops (data/routes.json) and the measured water and rock beside it
 * (data/spot-habitat.json). Water comes first for frogs, rock for the rest.
 */
export function groundText(group, route, check) {
  const o = route?.options?.find((x) => x.pick === 'main') ?? route?.options?.[0];
  const m = check?.options?.find((x) => x.id === o?.id) ?? check?.options?.[0];
  const along = Object.entries(o?.habitatMix ?? {}).filter(([k]) => HABITAT[k]).sort((a, b) => b[1] - a[1]);
  const near = Object.entries(m?.habitatNear ?? {}).filter(([k]) => HABITAT[k]).sort((a, b) => b[1] - a[1]);
  const [first, second] = along.length && along[0][1] >= 25 ? along : near;
  let text = 'bush';
  if (first) {
    text = second?.[1] >= 25 ? `${HABITAT[first[0]]} and ${HABITAT[second[0]]}` : `${first[1] >= 85 ? 'nearly all ' : 'mostly '}${HABITAT[first[0]]}`;
  }
  const stops = (...kinds) => (o?.stops ?? []).filter((s) => kinds.includes(s.kind)).length;
  const crossings = stops('crossing', 'road-crossing');
  const water = crossings ? count(crossings, 'creek crossing') : stops('creekside') || m?.freshM >= 100 ? 'a creek close by' : m?.tidalM >= 100 ? 'tidal water close by' : null;
  const rock = stops('rock') ? count(stops('rock'), 'rock wall') : m?.sandstonePct >= 50 ? 'sandstone underfoot' : null;
  const extra = group === 'frogs' ? water ?? rock : rock ?? water;
  const line = `${text}${extra ? `, with ${extra}` : ''}`;
  return line[0].toUpperCase() + line.slice(1);
}

/** What the filter is about: one species, a kind of animal, or everything at the headline outing. */
function focusOf(score, site, filter, speciesById) {
  if (filter.speciesId) {
    const group = Object.values(score.groups).find((g) => g.species.some((s) => s.speciesId === filter.speciesId))?.id;
    return { kind: 'species', part: group ? partOfGroup(group) : site.part, who: speciesById.get(filter.speciesId)?.commonName ?? filter.speciesId, test: (id) => id === filter.speciesId };
  }
  const animal = kindOf(filter.group);
  if (animal) {
    const test = (id) => speciesById.get(id)?.taxon === animal.taxon;
    // The list ranks a kind on its better outing (scores.js values()), so do the same.
    const parts = filter.parts?.length ? filter.parts : [site.part];
    const part = [...parts].sort((a, b) => partChance(score, b, test) - partChance(score, a, test))[0];
    return { kind: 'group', part, who: filter.group, test };
  }
  return { kind: 'all', part: site.part, who: null, test: () => true };
}

/**
 * The multipliers behind a group's species, averaged by how much each could
 * add. A factor only some of them have counts as no effect (1) for the rest,
 * so one species' own curve never speaks for its whole group.
 */
function factorsOf(group, picks, date) {
  const all = sum(picks.map((p) => p.could));
  const byKey = new Map();
  const add = (f, w) => {
    const x = byKey.get(f.key) ?? { ...f, w: 0, m: 0, l: 0 };
    x.w += w;
    x.m += w * f.multiplier;
    x.l += w * (f.low ?? 0);
    byKey.set(f.key, x);
  };
  for (const p of picks) {
    const cond = group.guilds?.[p.s.guild]?.conditions ?? group.conditions;
    for (const f of cond?.factors ?? []) if (!f.missing && !SKIP.has(f.input)) add(f, p.could);
    add({ key: 'season', input: 'season', value: date, multiplier: p.s.season, low: 0.3 }, p.could);
  }
  return [...byKey.values()].filter((x) => x.w > 0).map((x) => ({ key: x.key, input: x.input, value: x.value, mult: (x.m + all - x.w) / all, low: (x.l + all - x.w) / all }));
}

/** One multiplier in plain words. `who` is "snakes and geckos" or a species' name. */
export function weatherText(f, who, good, { part = 'night', window = null } = {}) {
  const v = f.value;
  const mm = `${v < 1 ? Math.round(v * 10) / 10 : Math.round(v)} mm`;
  const when = window ? `from ${span(window)}` : part === 'day' ? 'by day' : 'after dark';
  const deg = `About ${Math.round(v)}\u00b0C ${when}`;
  switch (f.input) {
    case 'tempWindow': return good ? `${deg}, warm enough for ${who}` : `${deg}, ${v < 24 ? 'cooler' : 'hotter'} than ${who} like${who.startsWith('the ') ? 's' : ''} best`;
    case 'rain72': case 'rain24': case 'rain240': {
      const days = f.input === 'rain72' ? 'the last 3 days' : f.input === 'rain240' ? 'the last 10 days' : 'the last day';
      if (v < 0.5) return good ? `No rain in ${days}, which suits ${who}` : `No rain in ${days}, dry for ${who}`;
      if (v < 3) return good ? `Hardly any rain in ${days}, which suits ${who}` : `Only ${mm} of rain in ${days}, dry for ${who}`;
      return good ? `${mm} of rain in ${days} suits ${who}` : f.dry ? `${mm} of rain in ${days}, wet for ${who}` : `Only ${mm} of rain in ${days}, not much for ${who}`;
    }
    case 'rainDuring': return good ? `Dry while you are out, which suits ${who}` : `Rain while you are out, up to ${mm} an hour, makes ${who} harder to find`;
    case 'windMax': return good ? `Light wind, which suits ${who}` : `Wind up to ${Math.round(v)} km/h makes ${who} harder to find`;
    case 'rhWindow': return good ? (v >= 65 ? `Humid air, about ${Math.round(v)}%, suits ${who}` : `Dry air, about ${Math.round(v)}% humidity, suits ${who}`) : `${v >= 65 ? 'Humid' : 'Dry'} air, about ${Math.round(v)}% humidity, does not suit ${who}`;
    case 'moonlight': return good ? `A dark night, which suits ${who}` : `Bright moonlight makes ${who} harder to find`;
    case 'cloudWindow': case 'cloudDay': return good ? `Plenty of sun for ${who}` : `Cloudy, so less sun for ${who}`;
    case 'dayMax': return good ? `A hot day, about ${Math.round(v)}\u00b0C, suits ${who}` : `Only about ${Math.round(v)}\u00b0C by day, cooler than ${who} like${who.startsWith('the ') ? 's' : ''} before a night out`;
    case 'meanMin10': return good ? `Warm nights lately suit ${who}` : `Cold nights lately, slow for ${who}`;
    case 'season': { const month = MONTHS[Number(String(v).slice(5, 7)) - 1]; return good ? `${month} is a good month for ${who}` : `${month} is a slow month for ${who}`; }
    default: return null;
  }
}

const hoursText = (h) => { const x = Math.max(0.5, Math.round(h * 2) / 2); return x === 1 ? 'an hour' : x === 0.5 ? 'half an hour' : `${x} hours`; };

/**
 * @param {object} o
 * @param {object} o.spot
 * @param {object} o.score       The scored row's score (Unseen only and Targets only already applied).
 * @param {object} o.site        siteScore() result for the outing on screen.
 * @param {Map<string, object>} o.speciesById
 * @param {Map<string, object>} o.profiles   Activity profiles for this spot's region.
 * @param {object|null} [o.route]  Its record in data/routes.json.
 * @param {object|null} [o.check]  Its record in data/spot-habitat.json.
 * @param {number|null} [o.km]   Straight-line km from the start point.
 * @param {string[]} [o.targets] His target species.
 * @param {{speciesId?: string|null, group?: string, parts?: string[]}} [o.filter]
 * @returns {{title: string, weak: boolean, reasons: {id: string, good: boolean, text: string}[], notableTitle: string, notable: object[], part: string}|null}
 */
export function whySpot({ spot, score, site, speciesById, profiles, route = null, check = null, km = null, targets = [], filter = {} }) {
  if (!score?.forecast || !site) return null;
  const focus = focusOf(score, site, filter, speciesById);
  const { part, kind } = focus;
  const now = part === 'day' ? 'today' : 'tonight';
  const vetoes = partVetoes(score, part);
  // An animal kind's species can span groups, but only within this outing.
  const picks = PART_GROUPS[part].flatMap((id) => (score.groups[id]?.species ?? []).filter((s) => focus.test(s.speciesId)).map((s) => {
    const sp = speciesById.get(s.speciesId);
    const profile = profiles.get(s.speciesId);
    const worth = kind === 'all' ? worthOf(sp, profile) : 1;
    return { s, sp, profile, group: id, adds: worth * s.today, could: worth * s.bestDay, loss: worth * (s.bestDay - s.today) };
  }));

  // Points out of 10 a change in interest is worth in the site score.
  const scale = part === 'day' ? DAY_SCALE : SCALE;
  const trip = PARTS.tripFloor + (1 - PARTS.tripFloor) * site.parts.trip;
  const tonight = (x) => 1 - Math.exp(-x / scale);
  const adds = sum(picks.map((p) => p.adds));
  const points = (more) => 10 * PARTS.tonight * trip * (tonight(adds + more) - tonight(adds));

  const go = kind === 'species' ? goFor(picks[0]?.s.today ?? 0, { speciesId: filter.speciesId, spotBest: picks[0]?.s.bestDay ?? null }, score.night)
    : kind === 'group' ? goFor(partChance(score, part, focus.test), { ...kindWho(kindOf(filter.group), part), spotBest: partChance(score, part, focus.test, 'bestDay') }, score.night)
      : siteGo({ ...site, vetoed: false });
  const whom = kind === 'species' ? `the ${focus.who}` : focus.who;
  const forWho = focus.who ? ` for ${focus.who}` : '';
  const good = [];
  const bad = [];

  if (!picks.length) {
    return { part, weak: true, title: `Weak ${now}${forWho}`, reasons: [{ id: 'none', good: false, text: `The habitat here does not suit ${whom ?? 'much we score'}` }], notableTitle: '', notable: [], notableNote: null };
  }

  // Habitat: the ground measured along this walk, what it suits, and how the spot compares.
  const lead = leadGroup(picks, vetoes.length ? 'could' : 'adds');
  const named = groundText(lead, route, check);
  const kinds = picks.filter((p) => p.group === lead && p.s.likelihood !== 'occasional').length;
  const holds = kind === 'species'
    ? { likely: `likely home for ${whom}`, possible: `possible home for ${whom}`, occasional: `an occasional home for ${whom}` }[picks[0].s.likelihood]
    : kinds > 1 ? `good for ${kinds} kinds of ${{ frogs: 'frog', snakes: 'snake', geckos: 'gecko', [DAY_GROUP]: kind === 'group' ? kindOf(filter.group).taxon : 'day reptile' }[lead]}` : null;
  const spotPct = go.placePct ?? null;
  const tens = spotPct === null ? null : Math.floor(spotPct / 10 + 1e-9);
  if (spotPct !== null) {
    const than = tens >= 9 ? 'one of the best spots in the region' : `better than ${tens} in 10 spots in the region`;
    if (spotPct >= WHY.goodSpotPct) good.push({ id: 'habitat', points: 10, text: `${named}: ${[holds, than].filter(Boolean).join('. ').replace(/\. ([a-z])/, (_, c) => `. ${c.toUpperCase()}`)}` });
    else if (spotPct < WHY.weakSpotPct) bad.push({ id: 'habitat', points: 2, text: `${named}: ${tens < 1 ? 'one of the weakest spots in the region' : `${10 - tens} in 10 spots in the region are better`}${whom ? ` for ${whom}` : ''}` });
    else if (holds && kinds !== 0) good.push({ id: 'habitat', points: 1, text: `${named}: ${holds}` });
  } else if (holds) good.push({ id: 'habitat', points: 1, text: `${named}: ${holds}` });

  // Weather and season: what helps the animals carrying the score, and what
  // costs the ones losing most.
  const groups = [...new Set(picks.map((p) => p.group))].map((id) => {
    const mine = picks.filter((p) => p.group === id);
    return { id, window: score.groups[id].window, adds: sum(mine.map((p) => p.adds)), cost: points(sum(mine.map((p) => p.loss))), factors: factorsOf(score.groups[id], mine, score.date) };
  });
  const who = (ids) => (kind === 'species' ? whom : kind === 'group' ? filter.group : join(ids.map((id) => NOUN[id])));
  const carry = [...groups].sort((a, b) => b.adds - a.adds)[0];
  const helps = carry.factors.filter((f) => f.mult >= WHY.goodFrom && f.mult - f.low >= WHY.swing)
    .map((f) => ({ f, size: (f.mult - f.low) * (DEFAULT_GOOD.has(f.input) || f.input === 'season' ? 0.5 : 1) }))
    .sort((a, b) => b.size - a.size);
  for (const { f, size } of helps) {
    // True of every spot all month, so only worth saying for a species he picked.
    if (f.input === 'season' && kind !== 'species') continue;
    good.push({ id: f.input, points: size, text: weatherText(f, who([carry.id]), true, { part, window: carry.window }) });
  }
  const helped = good.some((x) => x.id !== 'habitat');
  const costs = new Map(); // input -> { points, ids, f, window }
  for (const g of groups) {
    const worst = g.factors.filter((f) => f.mult <= WHY.badTo).sort((a, b) => a.mult - b.mult)[0];
    if (!worst || g.cost < WHY.minPoints) continue;
    const c = costs.get(worst.input) ?? { points: 0, ids: [], f: worst, window: g.window };
    c.points += g.cost;
    c.ids.push([g.id, g.cost]);
    costs.set(worst.input, c);
  }
  if (!vetoes.length) {
    for (const [input, c] of costs) {
      const all = c.ids.sort((a, b) => b[1] - a[1]).map(([id]) => id);
      // Animals already shown as helped by the weather are left to that line.
      const rest = all.filter((id) => id !== carry.id);
      const ids = helped && rest.length ? rest : all;
      // Too wet rather than too dry: a dry spell would have scored higher.
      bad.push({ id: input, points: c.points, text: weatherText({ ...c.f, dry: c.f.value >= 10 }, who(ids), false, { part, window: c.window }) });
    }
  }

  // The trip only counts in the overall score, never for one animal or kind.
  if (kind === 'all' && km !== null) {
    const place = PARTS.tonight * site.parts.tonight + PARTS.place * site.parts.place;
    const cost = 10 * place * (1 - PARTS.tripFloor) * (1 - site.parts.trip);
    const away = `${Math.max(1, Math.round(km))} km away`;
    const level = spot.difficulty?.level;
    if (site.parts.trip >= 0.85 && km <= 10) good.push({ id: 'trip', points: 0.3, text: `Only ${away}${level === 'easy' ? ' and easy going' : ''}, so more time to search` });
    else if (cost >= WHY.minPoints) {
      const byWalk = site.gateWalk && site.gateWalk.hours > site.drive;
      bad.push({ id: 'trip', points: cost, text: byWalk
        ? `${site.gateWalk.km} km walk in each way once the gate locks, which leaves about ${hoursText(site.hours)} to search`
        : `${away}, which leaves about ${hoursText(site.hours)} to search in a ${TRIP.eveningHours}-hour outing` });
    }
  }

  good.sort((a, b) => b.points - a.points);
  bad.sort((a, b) => b.points - a.points);
  const weak = vetoes.length > 0 || go.level === 0 || go.level === 1;
  const vetoLines = vetoes.slice(0, 1).map((v) => ({ id: 'veto', text: `${v.id === 'gust-veto' ? `Gusts up to ${Math.round(v.value)} km/h` : v.label}. That is over a safety limit, so this spot scores 0` }));
  const order = vetoes.length ? [...vetoLines.map((x) => ({ ...x, good: false })), ...mark(good.filter((x) => x.id === 'habitat'), true)]
    : weak ? [...mark(bad.slice(0, 2), false), ...mark(good, true)]
      : [...mark(good.slice(0, 2), true), ...mark(bad.slice(0, 1), false), ...mark(good.slice(2), true)];
  const reasons = order.filter((x) => x.text).slice(0, WHY.reasons).map(({ id, good: g, text }) => ({ id, good: g, text }));

  // Notable species: worth pointing out and fairly likely, the best chance
  // first. On a night over a safety limit, their chance on a good one.
  const key = vetoes.length ? 'bestDay' : 'today';
  const cool = kind === 'species' ? [] : picks.filter((p) => Math.round(p.s[key] * 100) >= WHY.minPct && (isNotable(p.sp, p.profile) || targets.includes(p.s.speciesId))).sort((a, b) => b.s[key] - a.s[key]);
  const notable = variety(cool, WHY.notable).map((p) => ({ id: p.s.speciesId, name: p.sp.commonName, pct: pct(p.s[key]), threatened: Boolean(p.sp.threatened), level: levelOf(p.sp) }));

  // Nothing notable is likely enough: say so, with the best of them.
  const best = kind === 'species' || notable.length ? null : picks.filter((p) => isNotable(p.sp, p.profile)).sort((a, b) => b.s[key] - a.s[key])[0];
  const some = picks.some((p) => Math.round(p.s[key] * 100) >= WHY.minPct);
  const notableNote = best && best.s[key] > 0 ? `${some ? 'Only everyday species have' : `No ${{ snakes: 'snake', frogs: 'frog' }[focus.who] ?? 'animal'} has`} a real chance ${now}. The best ${some ? 'of the others' : 'bet'} is ${best.sp.commonName}, ${best.s[key] < 0.01 ? 'under 1' : pct(best.s[key])}%.` : null;

  return {
    part, weak, reasons, notable, notableNote,
    title: vetoes.length ? `Why not ${now}${forWho}` : weak ? `Why it is weak ${now}${forWho}` : `Why this spot ${now}${forWho}`,
    notableTitle: !notable.length ? '' : vetoes.length ? `Notable species on a good ${part}` : 'Notable species to look for'
  };
}

const mark = (xs, good) => xs.map((x) => ({ ...x, good }));
function leadGroup(picks, key) {
  const t = new Map();
  for (const p of picks) t.set(p.group, (t.get(p.group) ?? 0) + p[key]);
  return [...t].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** The first `n`, keeping a place for a second group when one has a fair chance. */
function variety(xs, n) {
  const top = xs.slice(0, n);
  if (top.length === n && new Set(top.map((x) => x.group)).size === 1) {
    const other = xs.find((x) => x.group !== top[0].group);
    if (other) top[n - 1] = other;
  }
  return top;
}
