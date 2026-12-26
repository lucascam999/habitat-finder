// How much repeat records near a walk say an animal is still there: animals
// that stay put (frogs at their breeding sites, rock geckos, small skinks)
// are found again where they were found before; snakes and big lizards
// range further (26 Dec 2026, Lucas). Per species from its profile's
// movement.fidelity (sourced, research thread); otherwise a default by group
// and family, a judgement call from the studies in
// docs/research/scoring-model.md ("Repeat records").

/** Lift per separate visit: presence becomes 1 - (1 - presence) x (1 - lift)^visits. */
export const VISIT_LIFT = { high: 0.4, medium: 0.25, low: 0.15 };

const BIG_SKINKS = new Set(['Tiliqua', 'Egernia', 'Bellatorias', 'Cyclodomorphus', 'Liopholis']);
const STAY_PUT = new Set(['Gekkonidae', 'Carphodactylidae', 'Diplodactylidae']);

/** Default fidelity for a species record (data/species.json) with no sourced value. */
export function defaultFidelity(s) {
  if (!s) return 'low';
  if (s.group === 'frogs' || STAY_PUT.has(s.family)) return 'high';
  if (s.family === 'Scincidae') return BIG_SKINKS.has(String(s.scientificName).split(' ')[0]) ? 'medium' : 'high';
  if (s.family === 'Pygopodidae') return 'medium';
  return 'low';
}

/** Species id to its lift per visit, sourced first. */
export function visitLift(species = [], profiles = []) {
  const own = new Map(profiles.filter((p) => p.movement?.fidelity).map((p) => [p.id, p.movement.fidelity]));
  const lift = new Map(species.map((s) => [s.id, VISIT_LIFT[own.get(s.id) ?? defaultFidelity(s)] ?? VISIT_LIFT.low]));
  return (id) => lift.get(id) ?? VISIT_LIFT.low;
}

/** Presence after `visits` separate recent visits near the walk. */
export const afterVisits = (psi, visits, lift) => (visits > 0 ? 1 - (1 - psi) * Math.pow(1 - lift, visits) : psi);
