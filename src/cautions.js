// What a walk's page says up front about things that never keep it out of the app
// (Lucas, 29 Dec 2026: only too little real bush, or being closed right now, does).
// The facts are in each spot's `cautions`; the words are the same everywhere.

const KINDS = {
  cliffs: { danger: true, title: 'Danger: cliffs', text: 'Drops here can be unfenced and hard to see at night. Stay on the track, well back from any edge, and turn back if the track is not clear.' },
  steep: { danger: true, title: 'Danger: steep ground', text: 'Take a strong light and proper shoes, and leave it for another night when it is wet.' },
  traffic: { danger: true, title: 'Danger: cars on part of this walk', text: 'Stay off the road, wear something bright and keep a light on.' },
  open: { title: 'Not confirmed open', text: 'No official page says so either way. Obey any sign or closed gate.' },
  land: { title: 'Land owner not confirmed', text: 'Turn back at any private or no entry sign.' },
  'private-land': { title: 'Crosses private land', text: 'Keep to the track, leave gates as you find them and obey any sign.' },
  houses: { title: 'Beside houses', text: 'Keep voices and lights low.' },
  parking: { title: 'Longer walk from the car', text: '' }
};

/** Which of the limits in feasibility.js each caution answers, once the page says it. */
export const ANSWERS = {
  traffic: ['busy-road', 'access-road', 'ends-on-road'],
  houses: ['houses', 'late-bush', 'streets'],
  parking: ['streets', 'late-bush'],
  land: ['land'],
  'private-land': ['land']
};

/** { dangers, notes }: each { kind, title, where, text, source }, in the order they matter. */
export function cautionsFor(spot) {
  const list = Object.keys(KINDS).flatMap((kind) => (spot.cautions || []).filter((c) => c.kind === kind)
    .map((c) => ({ kind, title: KINDS[kind].title, where: c.where, text: KINDS[kind].text, source: c.source, danger: Boolean(KINDS[kind].danger) })));
  return { dangers: list.filter((c) => c.danger), notes: list.filter((c) => !c.danger) };
}

// Frog disease (Lucas, 30 Dec 2026: people using the app go to the same spots). One
// wording for every walk with frogs on its list and every frog's page. How to clean
// boots in full is in the frog field tips, from the NSW hygiene guidelines 2020.
export const CLEAN_BOOTS = {
  text: 'Brush off mud and let your boots dry before each spot. Wet or muddy boots can spread chytrid, a disease that kills frogs.',
  source: { url: 'https://www.environment.nsw.gov.au/topics/animals-and-plants/native-animals/native-animal-facts/amphibians/frogs/threats-to-frogs/frog-chytrid-fungus', title: 'NSW Government: Frog chytrid fungus' }
};

/** True for a walk with a frog on its list. A drive stays on the road. */
export const needsCleanBoots = (spot) => spot.route?.kind !== 'public-road' && spot.zones.some((z) => z.targets.some((t) => t.group === 'frogs'));
