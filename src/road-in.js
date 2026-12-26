// What the road in is like, said the same way on every spot (Lucas, 26 Dec 2026).
// The facts and their source are in each spot's parking.roadIn. It is a note
// only: it never hides a spot or changes a score.

const LEVEL = { '4wd-only': '4WD only', '4wd-advised': '4WD or AWD advised', unsealed: 'Unsealed road' };
const WET = { '4wd': 'needs a 4WD when wet', 'dry-only': 'dry weather only', 'can-close': 'can close when wet' };
const TEXT = {
  '4wd-only': 'A normal car should not take this road.',
  '4wd-advised': 'A normal car may struggle on this road.',
};
const CAR = {
  fine: 'Official advice says a normal car is fine',
  'not-confirmed': 'No official word on whether a normal car can do it, so that is not confirmed.'
};

/** The note about the road in: { title, text, source, strong }, or null when it needs none. */
export function roadInNote(spot) {
  const r = spot.parking?.roadIn;
  if (!r) return null;
  const advice = TEXT[r.level] ?? (r.normalCar === 'fine' ? `${CAR.fine}${r.wet === '4wd' || r.wet === 'dry-only' ? " when it's dry" : ''}.` : CAR['not-confirmed']);
  const dirt = r.dirtKm ? `About ${r.dirtKm} km of dirt road before you park. ` : '';
  return {
    title: LEVEL[r.level] + (r.wet ? `, ${WET[r.wet]}` : ''),
    text: dirt + advice,
    source: r.source,
    strong: r.level !== 'unsealed' || Boolean(r.wet)
  };
}
