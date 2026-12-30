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

// The snakebite part of the ? page (Lucas, 30 Dec 2026: plain words there, no button
// on other screens). Only what these sources say, each read in full. Change the
// words only after reading them again, and move the checked date.
export const BITE_SOURCES = [
  { title: 'healthdirect: Snake bites', url: 'https://www.healthdirect.gov.au/snake-bites', checked: '2026-12-30' },
  { title: 'ANZCOR: First aid for Australian snake bite', url: 'https://www.anzcor.org/home/first-aid/guideline-9-4-1-first-aid-management-of-australian-snake-bite', checked: '2026-12-30' },
  { title: 'ANZCOR: Pressure immobilisation', url: 'https://www.anzcor.org/home/first-aid/guideline-9-4-8-envenomation-pressure-immobilisation-technique', checked: '2026-12-30' },
  { title: 'Telstra: If a Triple Zero call won\u2019t connect', url: 'https://www.telstra.com.au/support/mobiles-devices/triple-zero-calls', checked: '2026-12-30' },
  { title: 'Apple: Emergency SOS via satellite', url: 'https://support.apple.com/en-au/101573', checked: '2026-12-30' }
];

/** [what to do, the detail after it]. healthdirect's order, with ANZCOR's detail. */
export const BITE_STEPS = [
  ['Get away from the snake.', 'Don\u2019t try to catch or kill it.'],
  ['Call 000 and ask for an ambulance.', 'For every bite, even if it doesn\u2019t hurt or leave a mark.'],
  ['Keep the person still and calm.', 'Bring help to them. Don\u2019t walk them out if help can come.'],
  ['Bandage firmly over the bite.', 'A stretchy bandage 10 to 15 cm wide is best. If there isn\u2019t one, use clothing. Go over the top of clothes rather than taking them off.'],
  ['Bandage the whole arm or leg.', 'Start just above the fingers or toes and go up as far as you can. It should be tight enough that a finger won\u2019t easily slide under it.'],
  ['Splint it so it can\u2019t bend.', 'Use something stiff that reaches past the joints on both sides of the bite. Put an arm in a sling.'],
  ['Mark the bite and the times.', 'On the bandage, mark where the bite is. Write down when it happened and when the bandage went on.'],
  ['Stay with them until help arrives.', 'Leave the bandage and splint on until they are in hospital.']
];

/** [when, what to do] */
export const BITE_MORE = [
  ['Never', 'wash, cut or suck the bite, or use a tourniquet.'],
  ['Collapsed and not breathing normally?', 'Start CPR now. It comes before the bandage. Giving CPR can\u2019t pass the venom to you.'],
  ['Not on an arm or leg?', 'Press firmly on the bite. Never press hard on the neck or head, or make it harder to breathe.'],
  ['Call won\u2019t connect?', 'Try 000 even with no bars, as it can use another company\u2019s network. Hang up, try again straight away and stay on for up to a minute, even if it is silent. If 000 still doesn\u2019t work, try 112. Both need a mobile network.'],
  ['No network at all?', 'Get help from anyone nearby. An iPhone 14 or later can text 000 by satellite: try the call first, then tap Emergency Text via Satellite.'],
  ['Alone, and nobody can come?', 'Press on the bite if you can, and go and get help yourself.']
];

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
