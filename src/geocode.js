// Place search for the start point, using the Open-Meteo geocoding API (free, no key).
// https://open-meteo.com/en/docs/geocoding-api
import { kmBetween } from './data.js';

/**
 * Places with that name, exact names and then the closest to a spot of ours first: there is a
 * Hornsby in Tennessee and a Richmond in three countries. Australia is asked
 * first, and the rest of the world only if it has none.
 * @param {string} name
 * @param {{ spots?: { location: { lat: number, lng: number } }[], fetcher?: typeof fetch }} [o]
 */
export async function searchPlaces(name, { spots = [], fetcher = fetch } = {}) {
  const q = name.trim();
  if (q.length < 2) return [];
  const ask = async (where) => {
    const res = await fetcher(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=20&language=en&format=json${where}`);
    if (!res.ok) throw new Error(`place search: HTTP ${res.status}`);
    return (await res.json()).results || [];
  };
  let found = await ask('&countryCode=AU');
  if (!found.length) found = await ask('');
  const places = found.map((r) => ({
    lat: r.latitude,
    lng: r.longitude,
    name: [r.name, r.admin1, r.country_code === 'AU' ? null : r.country_code].filter(Boolean).join(', ')
  }));
  if (spots.length) {
    const away = new Map(places.map((p) => [p, Math.min(...spots.map((s) => kmBetween(p, s.location)))]));
    // The name as typed beats a longer one: Hornsby before Hornsby Park.
    const exact = (p) => (p.name.split(',')[0].toLowerCase() === q.toLowerCase() ? 0 : 1);
    places.sort((a, b) => exact(a) - exact(b) || away.get(a) - away.get(b));
  }
  // The same name in the same state twice helps nobody: keep the closer one.
  return places.filter((p, i) => places.findIndex((x) => x.name === p.name) === i).slice(0, 6);
}
