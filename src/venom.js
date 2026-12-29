// The note at the top of a snake's Intel page: how venomous it is and how bad a
// bite is for a person (Lucas, 28 Dec 2026). The facts are in `venom` in
// data/species-profiles.json; the headings and first aid are the same everywhere.
// Its Find out more button opens Venom and fangs, further down the same page, which
// is drawn from data/venom-guide.json.

export const VENOM_TITLE = {
  dangerous: 'Dangerously venomous',
  moderate: 'Venomous, take care',
  weak: 'Weakly venomous',
  none: 'Not venomous'
};

export const FIRST_AID = {
  url: 'https://www.poisonsinfo.health.qld.gov.au/bites-and-stings/snake-bites',
  title: 'Queensland Poisons Information Centre: Snake bites',
  checked: '2026-12-28'
};

/** { level, title, bite, aid }, or null for anything that is not a snake. */
export function venomNote(profile) {
  const v = profile?.venom;
  if (!v) return null;
  const steps = 'keep still, call 000 and bandage the whole limb firmly.';
  return {
    level: v.level,
    title: VENOM_TITLE[v.level],
    bite: v.bite,
    // A snake is easily misnamed, so even a harmless one says what to do when unsure.
    aid: v.level === 'none' ? `Not sure which snake bit you? Treat it as venomous: ${steps}` : `Bitten? ${steps[0].toUpperCase()}${steps.slice(1)}`
  };
}

/** What Venom and fangs says about one snake: its group's record, with its own facts in place of the group's. */
export function venomGuide(id, guides) {
  const group = (guides || []).find((g) => g.snakes.includes(id));
  if (!group) return null;
  const { own, ...shared } = group;
  return { ...shared, ...own?.find((o) => o.id === id), id: group.id };
}

/** Longest fang measured in any snake here, [species id, mm]: what the others are drawn against. */
export function longestFang(guides) {
  return (guides || []).flatMap((g) => [g, ...(g.own || [])].filter((r) => r.size?.mm).map((r) => [r === g ? g.snakes[0] : r.id, r.size.mm[1]]))
    .reduce((best, x) => (!best || x[1] > best[1] ? x : best), null);
}

/** Every source on the page once, the venom note's and the guide's own included. */
export function allSources(profile, species, guide) {
  const list = [...(profile.sources || species.sources || []), ...(profile.venom ? [...profile.venom.sources, FIRST_AID] : []), ...(guide?.sources || [])];
  return list.filter((s, i) => list.findIndex((o) => o.url === s.url) === i);
}
