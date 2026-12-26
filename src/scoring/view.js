// Turn a scoreSpot() result into what the spot score panel shows.
// Pure, no DOM, so the tests check the wording and numbers directly.

import { DAY_GROUP, onlyParts, partChance, partVetoes } from './day.js';

const GROUP_LABEL = { frogs: 'Frogs', snakes: 'Snakes', geckos: 'Geckos', dusk: 'Day' };
const GROUP_NOUN = { frogs: 'frog', snakes: 'snake', geckos: 'gecko', dusk: 'day' };
const SPECIES_GROUP = { frogs: 'Frog', snakes: 'Night snake', geckos: 'Gecko', dusk: 'Day reptile' };
/** By day the pills split the one day group by kind of animal. */
const DAY_KINDS = [['snake', 'Snakes'], ['lizard', 'Lizards'], ['turtle', 'Turtles']];
const NIGHT = ['frogs', 'geckos', 'snakes'];
const UNIT = { tempWindow: ' C', meanMin10: ' C', rain72: ' mm', rain24: ' mm', rainDuring: ' mm/h', windMax: ' km/h', gustMax: ' km/h', rhWindow: '%', cloudDay: '% cloud', cloudWindow: '% cloud', moonlight: '' };

/** Whole percent, never rounding a real chance down to 0 or up to 100. */
export function pct(p) {
  if (p <= 0) return 0;
  if (p >= 1) return 100;
  return Math.min(99, Math.max(1, Math.round(p * 100)));
}

function fmt(v, input) {
  if (v === null || v === undefined) return '?';
  if (input === 'moonlight') return v < 0.05 ? 'Moon down' : `Moonlight ${Math.round(v * 100)}%`;
  return `${Math.round(v * 10) / 10}${UNIT[input] ?? ''}`;
}

/**
 * "up from 8% from your walks", when his own walks move the shown percent for
 * a species he has looked for. Null otherwise.
 */
export function walkNote(s) {
  if (!s.walkEvidence?.looked || s.without === undefined) return null;
  const [a, b] = [pct(s.without), pct(s.today)];
  return a === b ? null : `${b > a ? 'up' : 'down'} from ${a}% from your walks`;
}

/** Why a road cruise moves a species' chance, in a few words. Null on a walk or when it does not. */
export function driveNote(s) {
  const r = s.cruise ?? 1;
  if (r === 1) return null;
  return r > 1 ? 'easier to find by road (estimate)' : 'harder to find from a car (estimate)';
}

/**
 * @param {object} score  scoreSpot() result.
 * @param {Map<string, object>} speciesById  species.json records.
 * @param {object} [o]
 * @param {number} [o.top]  How many likely species to list.
 * @param {'day'|'night'|'all'} [o.time]  The Day / Night / All choice.
 * @param {'day'|'night'} [o.part]  The outing the headline is about.
 */
export function spotView(full, speciesById, { top = 5, time = 'all', part = time === 'day' ? 'day' : 'night' } = {}) {
  const score = onlyParts(full, time);
  const day = part === 'day';
  const isKind = (kind) => (id) => speciesById.get(id)?.taxon === kind;
  const kinds = DAY_KINDS.filter(([kind]) => score.groups[DAY_GROUP]?.species.some((s) => isKind(kind)(s.speciesId)))
    .map(([kind, label]) => ({ id: `day-${kind}`, group: DAY_GROUP, label, chance: partChance(score, 'day', isKind(kind)), best: partChance(score, 'day', isKind(kind), 'bestDay') }))
    .map((g) => ({ ...g, pct: pct(g.chance), bestPct: pct(g.best) }));
  const groups = time === 'day' ? kinds : ['frogs', 'geckos', 'snakes', 'dusk']
    .filter((g) => score.groups[g])
    .map((g) => ({ id: g, group: g, label: GROUP_LABEL[g], chance: score.groups[g].today, best: score.groups[g].bestDay, pct: pct(score.groups[g].today), bestPct: pct(score.groups[g].bestDay) }));

  const night = (day ? [DAY_GROUP] : NIGHT).filter((g) => score.groups[g]).map((g) => score.groups[g]);
  // Every potential species at the spot, the headline outing's first, best chance first.
  const asItem = (s, group) => ({
    id: s.speciesId,
    name: speciesById.get(s.speciesId)?.commonName ?? s.speciesId,
    kind: SPECIES_GROUP[group],
    group,
    likelihood: s.likelihood,
    estimate: s.presenceBasis === 'habitat-estimate',
    walks: walkNote(s),
    drive: driveNote(s),
    threatened: Boolean(speciesById.get(s.speciesId)?.threatened),
    chance: s.today,
    best: s.bestDay,
    pct: pct(s.today)
  });
  const listOf = (ids) => ids.flatMap((id) => (score.groups[id]?.species ?? []).map((s) => asItem(s, id))).sort((a, b) => b.chance - a.chance);
  const allSpecies = day ? [...listOf([DAY_GROUP]), ...listOf(NIGHT)] : [...listOf(NIGHT), ...listOf([DAY_GROUP])];
  const species = night
    .flatMap((g) => g.species.map((s) => ({ ...s, group: g.id })))
    .sort((a, b) => b.today - a.today)
    .slice(0, top)
    .map((s) => ({
      id: s.speciesId,
      name: speciesById.get(s.speciesId)?.commonName ?? s.speciesId,
      kind: SPECIES_GROUP[s.group],
      pct: pct(s.today)
    }));

  const lead = night.slice().sort((a, b) => b.today - a.today)[0];
  const strong = night.filter((g) => g.today >= 0.3);
  let headline;
  const vetoes = partVetoes(score, part);
  if (vetoes.length) headline = `Not ${day ? 'today' : 'tonight'}: ${vetoes[0].label.toLowerCase()}`;
  else if (day) headline = lead && lead.today >= 0.3 ? 'A good day out' : 'Quiet here today';
  else if (strong.length >= 2) headline = 'An all-round night';
  else if (lead && lead.today >= 0.3) headline = `A ${GROUP_NOUN[lead.id]} night`;
  else headline = 'Quiet here tonight';

  const expected = Math.round(night.reduce((a, g) => a + g.expected, 0) * 10) / 10;
  const finds = expected < 0.5 ? 'a find is a long shot' : `about ${expected} species in ${score.hours} hours`;

  // What holds it back: factors of the outing's groups costing 20% or more.
  const holding = [];
  for (const g of night) {
    for (const f of g.conditions?.factors ?? []) {
      if (!f.missing && f.multiplier <= 0.8) holding.push({ text: `${fmt(f.value, f.input)}: ${day ? 'day reptiles' : GROUP_LABEL[g.id].toLowerCase()} x${f.multiplier}`, low: true, m: f.multiplier });
    }
  }
  holding.sort((a, b) => a.m - b.m);

  return {
    part,
    chance: partChance(score, part),
    pct: pct(partChance(score, part)),
    bestPct: pct(partChance(score, part, undefined, 'bestDay')),
    headline,
    finds,
    groups,
    species,
    allSpecies,
    holding: holding.slice(0, 4),
    forecast: score.forecast,
    vetoed: vetoes.length > 0
  };
}
