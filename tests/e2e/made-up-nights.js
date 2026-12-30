// A made-up forecast where chosen nights are great and the rest are poor, for
// the great-night alert's tests here and in the Android app (app/test).

/**
 * Runs in the page, before the app: answers every Open-Meteo request from the
 * nights kept in localStorage under "made-up-nights", { "2027-01-05": "great" }.
 * great: warm, damp and still after rain. gusty: the same, over the gust limit.
 */
export function madeUpNights() {
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input, location.href);
    if (url.hostname !== 'api.open-meteo.com') return real(input, init);
    const nights = JSON.parse(localStorage.getItem('made-up-nights') || '{}');
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
    const days = Array.from({ length: 17 }, (_, d) => new Date(Date.parse(`${today}T00:00:00Z`) + (d - 10) * 86400000).toISOString().slice(0, 10));
    const time = days.flatMap((d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, '0')}:00`));
    const warm = time.map((t) => Boolean(nights[t.slice(0, 10)]));
    const wind = time.map((t) => (nights[t.slice(0, 10)] === 'gusty' ? 95 : 6));
    // Rain on the morning of a great day and the day before it, dry by the evening.
    const wet = (t) => { const d = Date.parse(`${t.slice(0, 10)}T00:00:00Z`); const h = Number(t.slice(11, 13)); return h < 12 && [0, 1].some((n) => nights[new Date(d + n * 86400000).toISOString().slice(0, 10)]); };
    const rain = time.map((t) => (wet(t) ? 2 : 0));
    const one = {
      utc_offset_seconds: 39600,
      hourly: { time, temperature_2m: warm.map((w) => (w ? 23 : 6)), relative_humidity_2m: warm.map((w) => (w ? 92 : 35)), precipitation: rain, wind_speed_10m: wind.map((g) => g / 2), wind_gusts_10m: wind, cloud_cover: time.map(() => 90), weather_code: time.map(() => 3) },
      daily: { time: days, temperature_2m_min: days.map((d) => (nights[d] ? 20 : 4)), sunset: days.map((d) => `${d}T20:05`), precipitation_sum: days.map((_, i) => rain.slice(i * 24, i * 24 + 24).reduce((a, b) => a + b, 0)) }
    };
    const n = (url.searchParams.get('latitude') || '0').split(',').length;
    return Promise.resolve(new Response(JSON.stringify(n === 1 ? one : Array(n).fill(one)), { headers: { 'content-type': 'application/json' } }));
  };
}

/** Change the nights and have the app read the new forecast on its next opening. */
export const setNights = (page, nights) => page.evaluate(async (n) => {
  localStorage.setItem('made-up-nights', JSON.stringify(n));
  await new Promise((done) => { const r = indexedDB.deleteDatabase('habitat-finder-forecast'); r.onsuccess = r.onerror = r.onblocked = done; });
}, nights);

/** A date in Sydney, days from now. */
export const inDays = (n, now = Date.now()) => new Date(Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(now)}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
