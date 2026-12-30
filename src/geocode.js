// Place search for the start point, using the Open-Meteo geocoding API (free, no key).
// https://open-meteo.com/en/docs/geocoding-api
// Only places the app covers come up (Lucas, 28 Dec 2026): somewhere with a live
// spot inside the furthest distance the slider allows, so new spots open up the
// places around them, or anywhere in a state already filled in (src/states.js).
import { kmBetween } from './data.js';
import { RADIUS_MAX } from './spot-filter.js';
import { STATES } from './states.js';

const FULL_NAMES = {
  NSW: 'New South Wales', ACT: 'Australian Capital Territory', VIC: 'Victoria', QLD: 'Queensland',
  SA: 'South Australia', WA: 'Western Australia', TAS: 'Tasmania', NT: 'Northern Territory'
};
const norm = (t) => t.toLowerCase().replace(/\./g, '').replace(/[\s,]+/g, ' ').trim();
const sayState = (id) => STATES[id]?.name ?? (id === 'NT' ? 'the Northern Territory' : FULL_NAMES[id]);

/** The state that is the whole of the text. Two letters may be the start of a suburb: Warriewood. */
const wholeState = (q) => Object.keys(FULL_NAMES).find((id) => q === FULL_NAMES[id].toLowerCase() || (id.length > 2 && q === id.toLowerCase()));

/** "newcastle nsw" as the name and the state, or null when no state is on the end. */
function splitState(q) {
  for (const [id, full] of Object.entries(FULL_NAMES)) {
    for (const end of [` ${full.toLowerCase()}`, ` ${id.toLowerCase()}`]) if (q.endsWith(end)) return { name: q.slice(0, -end.length), id };
  }
  return null;
}

function stateNote(id, spots) {
  return !spots.length || spots.some((s) => (s.state ?? 'NSW') === id)
    ? `Type a town or suburb in ${sayState(id)}.` : `No spots in ${sayState(id)} yet.`;
}

/** A result's text, which says so when even the furthest distance shows no spots there. */
export const placeLabel = (p) => (p.nearestKm ? `${p.name} (nearest spot ${p.nearestKm} km away)` : p.name);

/**
 * Covered places with that name, exact names and then the closest to a spot of
 * ours first. `note` is one plain line for the person when what they typed is a
 * state, isn't covered yet or isn't found, else null.
 * @param {string} name
 * @param {{ spots?: { location: { lat: number, lng: number }, state?: string }[], fetcher?: typeof fetch }} [o]
 * @returns {Promise<{ places: { lat: number, lng: number, name: string, nearestKm?: number }[], note: string | null }>}
 */
export async function searchPlaces(name, { spots = [], fetcher = fetch } = {}) {
  const typed = norm(name);
  if (typed.length < 2) return { places: [], note: null };
  if (typed === 'australia') return { places: [], note: 'Type a town or suburb.' };
  const q = typed.replace(/ australia$/, (end) => (/(^| )(south|western)$/.test(typed.slice(0, -end.length)) ? end : ''));
  const state = wholeState(q);
  if (state) return { places: [], note: stateNote(state, spots) };

  const ask = async (text, stateId) => {
    const res = await fetcher(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(text)}&count=100&language=en&format=json&countryCode=AU`);
    if (!res.ok) throw new Error(`place search: HTTP ${res.status}`);
    const found = ((await res.json()).results || [])
      .filter((r) => (r.country_code ?? 'AU') === 'AU' && (!stateId || r.admin1 === FULL_NAMES[stateId]))
      .map((r) => {
        const place = { lat: r.latitude, lng: r.longitude, name: [r.name, r.admin1].filter(Boolean).join(', ') };
        const filled = Object.keys(STATES).some((id) => STATES[id].filled && FULL_NAMES[id] === r.admin1);
        return { place, filled, exact: norm(r.name) === text, km: spots.length ? Math.min(...spots.map((s) => kmBetween(place, s.location))) : 0 };
      });
    const covered = found.filter((f) => f.km <= RADIUS_MAX || f.filled);
    for (const f of covered) if (f.km > RADIUS_MAX) f.place.nearestKm = Math.round(f.km);
    // The name as typed beats a longer one: Hornsby before Hornsby Park.
    if (spots.length) covered.sort((a, b) => Number(b.exact) - Number(a.exact) || a.km - b.km);
    return { covered, away: covered.some((f) => f.exact) ? null : found.find((f) => f.exact) };
  };
  // As typed first: Mount Victoria is a town, not a Mount in Victoria.
  let { covered, away } = await ask(q);
  const split = splitState(q);
  if (!covered.length && !away && split && split.name.length > 1) ({ covered, away } = await ask(split.name, split.id));

  // The same name in the same state twice helps nobody: keep the closer one.
  const all = covered.map((f) => f.place);
  const places = all.filter((p, i) => all.findIndex((x) => x.name === p.name) === i).slice(0, 6);
  if (away) return { places, note: `No spots near ${away.place.name} yet.` };
  if (places.length || q.length < 3) return { places, note: null };
  // Halfway through a state's name.
  const half = q.length > 4 && Object.keys(FULL_NAMES).find((id) => FULL_NAMES[id].toLowerCase().startsWith(q));
  return { places, note: half ? stateNote(half, spots) : 'No place with that name in the areas covered so far.' };
}
