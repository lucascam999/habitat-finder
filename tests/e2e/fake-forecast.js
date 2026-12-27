// A made-up Open-Meteo batch forecast for browser tests: answers any
// /v1/forecast request with one varied but fixed forecast per point,
// covering 10 days back and 7 ahead of today in Sydney.
export function fakeForecastBody(url) {
  const u = new URL(url);
  const lats = (u.searchParams.get('latitude') || '-33.7').split(',');
  const lngs = (u.searchParams.get('longitude') || '151.1').split(',');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
  const t0 = Date.parse(`${today}T00:00:00Z`) - 10 * 86400000;
  const utc = u.searchParams.get('timezone') === 'GMT';
  const one = (key) => {
    let h = 0;
    for (const c of key) h = (h * 31 + c.charCodeAt(0)) % 9973;
    const r = (i) => ((Math.sin(h + i * 12.9898) * 43758.5453) % 1 + 1) % 1;
    const time = [];
    const days = [];
    for (let d = 0; d < 17; d++) {
      const day = new Date(t0 + d * 86400000).toISOString().slice(0, 10);
      days.push(day);
      for (let hr = 0; hr < 24; hr++) time.push(`${day}T${String(hr).padStart(2, '0')}:00`);
    }
    return {
      utc_offset_seconds: utc ? 0 : 39600,
      hourly: {
        time,
        temperature_2m: time.map((_, i) => 16 + 8 * r(i)),
        relative_humidity_2m: time.map((_, i) => 60 + 35 * r(i + 1)),
        precipitation: time.map((_, i) => (r(i + 2) > 0.85 ? 2 * r(i + 3) : 0)),
        wind_speed_10m: time.map((_, i) => 15 * r(i + 4)),
        wind_gusts_10m: time.map((_, i) => 30 * r(i + 5)),
        cloud_cover: time.map((_, i) => 100 * r(i + 6)),
        weather_code: time.map(() => 1)
      },
      daily: { time: days, temperature_2m_min: days.map((_, i) => 13 + 5 * r(i + 7)), sunset: days.map((d) => `${d}T${utc ? '09' : '20'}:05`), precipitation_sum: days.map((_, d) => Math.round(10 * time.reduce((a, _t, i) => a + (Math.floor(i / 24) === d && r(i + 2) > 0.85 ? 2 * r(i + 3) : 0), 0)) / 10) }
    };
  };
  const list = lats.map((a, i) => one(`${a},${lngs[i]}`));
  return JSON.stringify(list.length === 1 ? list[0] : list);
}

/** Hold the page's clock at an hour of today in Sydney, so day or night does not hang on when the tests run. */
export async function atHour(page, hour) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
  await page.clock.setFixedTime(new Date(`${today}T${String(hour).padStart(2, '0')}:00:00+10:00`));
}

/** Route Open-Meteo forecasts (not geocoding) to the fake. */
export async function routeFakeForecast(page) {
  await page.route(/api\.open-meteo\.com\/v1\/forecast/, (route) => route.fulfill({ contentType: 'application/json', body: fakeForecastBody(route.request().url()) }));
}
