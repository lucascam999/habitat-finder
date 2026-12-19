// Place search for the start point, using the Open-Meteo geocoding API (free, no key).
// https://open-meteo.com/en/docs/geocoding-api
export async function searchPlaces(name, fetchImpl = fetch) {
  const q = name.trim();
  if (q.length < 2) return [];
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`place search: HTTP ${res.status}`);
  const data = await res.json();
  return (data.results || []).map((r) => ({
    lat: r.latitude,
    lng: r.longitude,
    name: [r.name, r.admin1, r.country_code].filter(Boolean).join(', ')
  }));
}
