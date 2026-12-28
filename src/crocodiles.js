// The red crocodile warning at the top of a spot's page. Crocodiles never keep a
// walk out of the app: it goes in and says so (Lucas, 28 Dec 2026). `where` on
// the walk and the source are in the spot's record; the words are the same everywhere.

/** { title, text, where, source }, or null for a spot with no such water on it. */
export function crocodileWarning(spot) {
  const c = spot.crocodiles;
  if (!c) return null;
  const drive = spot.route?.kind === 'public-road';
  return {
    title: 'Danger: crocodiles',
    where: c.where,
    text: `Estuarine crocodiles can be in this water and an attack can kill, even with no sign up. ${drive ? 'If you get out, stay' : 'Stay'} out of the water and more than 5 m from the edge, never stop on a low bridge or at a crossing, and take most care at night and from September to April.`,
    source: c.source
  };
}
