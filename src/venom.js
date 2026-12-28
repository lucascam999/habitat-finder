// The note at the top of a snake's Intel page: how venomous it is and how bad a
// bite is for a person (Lucas, 28 Dec 2026). The facts are in `venom` in
// data/species-profiles.json; the headings and first aid are the same everywhere.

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

/** Every source on the page once, the venom note's own included. */
export function allSources(profile, species) {
  const list = [...(profile.sources || species.sources || []), ...(profile.venom ? [...profile.venom.sources, FIRST_AID] : [])];
  return list.filter((s, i) => list.findIndex((o) => o.url === s.url) === i);
}
