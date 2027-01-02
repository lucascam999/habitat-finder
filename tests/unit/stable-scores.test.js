// Same conditions, same answer (Lucas, 22 Dec). The real spots and data, a
// made-up forecast, and a network that is slow, out of order or failing:
// every load must give identical scores, order and colours, and a failure
// must never be scored as a good night or as zero records.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAll } from '../../src/data.js';
import { stormCells } from '../../src/scoring/storms.js';
import { createScorer } from '../../src/scores.js';
import { siteGo, goFor, getCurrentNight } from '../../src/scoring/go.js';
import { batchUrl, gridKey, splitBatch, CHUNK } from '../../src/scoring/forecast.js';
import { loadFiles, loadSchemas } from './helpers.js';

const { data } = checkAll(loadFiles('data'), loadSchemas());
const DATE = '2026-12-23';
const NOW = Date.parse('2026-12-23T08:00:00Z'); // 7pm Sydney

// A made-up but varied forecast for one grid point (deterministic per point).
function fakePlace(key) {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) % 9973;
  const r = (i) => ((Math.sin(h + i * 12.9898) * 43758.5453) % 1 + 1) % 1;
  // One decimal, as a real forecast comes. With every digit, 13,000 spots no longer fit in one text (Node's limit is 512 MB).
  const near = (xs) => xs.map((x) => Math.round(x * 10) / 10);
  const time = [];
  const days = [];
  const t0 = Date.parse(`${DATE}T00:00:00Z`) - 10 * 86400000;
  for (let d = 0; d < 17; d++) {
    const day = new Date(t0 + d * 86400000).toISOString().slice(0, 10);
    days.push(day);
    for (let hr = 0; hr < 24; hr++) time.push(`${day}T${String(hr).padStart(2, '0')}:00`);
  }
  const n = time.length;
  const hourly = {
    time,
    temperature_2m: near(time.map((_, i) => 14 + 10 * r(i))),
    relative_humidity_2m: near(time.map((_, i) => 55 + 40 * r(i + 1))),
    precipitation: near(time.map((_, i) => (r(i + 2) > 0.85 ? 3 * r(i + 3) : 0))),
    wind_speed_10m: near(time.map((_, i) => 20 * r(i + 4))),
    wind_gusts_10m: near(time.map((_, i) => 38 * r(i + 5))),
    cloud_cover: near(time.map((_, i) => 100 * r(i + 6))),
    weather_code: time.map(() => 1)
  };
  assert.equal(hourly.temperature_2m.length, n);
  return { utc_offset_seconds: 39600, hourly, daily: { time: days, temperature_2m_min: days.map((_, i) => 12 + 6 * r(i + 7)), sunset: days.map((d) => `${d}T20:05`) } };
}

const memStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const okJson = (body) => ({ ok: true, json: async () => body });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A network with random delays; fail: 'forecast' | 'records' | null.
function network(seed, fail = null) {
  let s = seed;
  const rand = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    await wait(Math.floor(rand() * 15));
    if (url.includes('open-meteo')) {
      if (fail === 'forecast' || fail === 'forecast-metno-up') throw new Error('offline');
      const u = new URL(url);
      const lat = u.searchParams.get('latitude').split(',');
      const lng = u.searchParams.get('longitude').split(',');
      return okJson(lat.map((a, i) => fakePlace(`${a},${lng[i]}`)));
    }
    if (url.includes('api.met.no')) {
      if (fail !== 'forecast-metno-up') return { ok: false, json: async () => null };
      // Made-up MET Norway answer: 48 calm, mild, dry hours from 7pm Sydney.
      const timeseries = Array.from({ length: 48 }, (_, i) => ({
        time: new Date(NOW + i * 3600000).toISOString().replace('.000', ''),
        data: { instant: { details: { air_temperature: 21, relative_humidity: 80, wind_speed: 2, cloud_area_fraction: 50 } },
          next_1_hours: { summary: { symbol_code: 'cloudy' }, details: { precipitation_amount: 0 } } }
      }));
      return okJson({ properties: { timeseries } });
    }
    if (fail === 'records') return { ok: false, json: async () => null };
    return okJson({ results: [], total_results: 0 });
  };
  return { fetcher, calls };
}

// Every spot's scores take over a gigabyte, so the scorer itself is only handed
// back when a test asks for it (keep): two at once is more than Node allows.
async function load(seed, opts = {}) {
  const net = network(seed, opts.fail);
  const scorer = createScorer(data, { date: DATE, fetcher: net.fetcher, storage: opts.storage ?? memStorage(), now: () => opts.now ?? NOW });
  // Ask in a random order, as the map and Tonight do.
  const order = [...data.spots].sort((a, b) => ((a.id.length * seed) % 7) - ((b.id.length * seed) % 7));
  await Promise.all([scorer.scoreAll(order.slice(0, 10)), scorer.whenAll(), scorer.scoreAll(order.slice(10))]);
  const ids = data.spots.map((s) => s.id).filter((id) => scorer.rows.has(id));
  const site = (id) => scorer.site(id);
  const snap = ids.map((id) => {
    const st = site(id);
    const g = scorer.rows.get(id).score.groups;
    return `${id} ${st.ten.toFixed(1)} ${siteGo(st).word} ${Object.keys(g).map((k) => `${k}:${(g[k].today * 100).toFixed(2)}:${goFor(g[k].today, { group: k, spotBest: g[k].bestDay }).word}`).join(',')}`;
  });
  const values = scorer.values(data.spots, { origin: null, time: 'night' });
  const order2 = values ? [...values].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id]) => id) : null;
  return { ...(opts.keep && { scorer }), scored: scorer.rows.size, unscored: scorer.unscored.size, status: scorer.status(), snap, order: order2, calls: net.calls };
}

test('one forecast request for every spot, on a stable grid', () => {
  const keys = new Set(data.spots.map((s) => gridKey(s.location.lat, s.location.lng)));
  const a = batchUrl(keys);
  const b = batchUrl(new Set([...keys].reverse()));
  assert.equal(a.url, b.url);
  assert.ok(keys.size <= data.spots.length);
  assert.equal(splitBatch({ hourly: {} }, ['x']), null, 'malformed forecast is rejected, not scored');
});

test('every spot has stored records from the daily file', () => {
  const ids = new Set(data['local-records'].map((r) => r.id));
  const missing = data.spots.filter((s) => !ids.has(s.id)).map((s) => s.id);
  assert.deepEqual(missing, []);
});

test('ten loads with slow, out of order requests give identical scores, order and colours', async () => {
  const first = await load(1);
  assert.equal(first.scored, data.spots.length, 'every spot scored');
  const keys = new Set(data.spots.map((s) => gridKey(s.location.lat, s.location.lng)));
  assert.equal(first.calls.filter((u) => u.includes('open-meteo') && !u.includes('models=')).length, Math.ceil(keys.size / CHUNK), 'one forecast request per 100 places, never one per spot');
  assert.equal(first.calls.filter((u) => u.includes('models=')).length, Math.ceil(stormCells(keys).length / CHUNK), 'and one storm check per 100 cells');
  assert.equal(first.calls.filter((u) => u.includes('inaturalist')).length, 0, 'no live record lookups');
  for (let seed = 2; seed <= 10; seed++) {
    const again = await load(seed * 7919);
    assert.deepEqual(again.snap, first.snap, `load ${seed}`);
    assert.deepEqual(again.order, first.order, `order ${seed}`);
  }
});

test('a failed forecast scores nothing (never a perfect night); a kept snapshot gives the same answer', async () => {
  const storage = memStorage();
  const good = await load(3, { storage });
  const failed = await load(5, { fail: 'forecast' });
  assert.equal(failed.scored, 0);
  assert.equal(failed.unscored, data.spots.length);
  assert.equal(failed.order, null, 'no ranking from nothing');
  // Next load 90 minutes later: refresh fails, the kept snapshot is used and labelled.
  const later = await load(9, { storage, fail: 'forecast', now: NOW + 90 * 60000 });
  // Only roads behind a gate, judged on what is left of their day, move with the clock.
  const gated = new Set(data.spots.filter((s) => s.openHoursOnly).map((s) => s.id));
  const steady = (x) => x.snap.filter((line) => !gated.has(line.split(' ')[0]));
  assert.deepEqual(steady(later), steady(good));
  assert.equal(later.status.forecastStale, true);
  // Opened again a few minutes later: no new request at all.
  const soon = await load(11, { storage, now: NOW + 5 * 60000 });
  assert.equal(soon.calls.filter((u) => u.includes('open-meteo')).length, 0);
  assert.deepEqual(soon.snap, good.snap);
});

test('Open-Meteo down: MET Norway refreshes the hours ahead of the last good forecast, labelled, never without past weather', async () => {
  const storage = memStorage();
  const good = await load(3, { storage });
  // Three hours later Open-Meteo fails and MET Norway answers.
  const backup = await load(7, { storage, fail: 'forecast-metno-up', now: NOW + 3 * 3600000 });
  assert.equal(backup.scored, data.spots.length, 'every spot scored');
  const st = backup.status;
  assert.equal(st.forecastSource, 'MET Norway');
  assert.match(st.forecastNote, /past rain and temperatures from Open-Meteo/);
  assert.match(st.forecastNote, /gusts estimated/);
  assert.notDeepEqual(backup.snap, good.snap, 'tonight now follows the backup forecast');
  const cells = new Set(backup.calls.filter((u) => u.includes('api.met.no')));
  assert.ok(cells.size < data.spots.length * 0.75, `one request per 5 km cell (${cells.size})`);
  for (const u of cells) assert.match(u, /lat=-?\d+\.\d{1,4}&lon=\d+\.\d{1,4}$/, 'at most 4 decimals');
  // A phone with no earlier Open-Meteo forecast: MET Norway alone has no past rain, so nothing is scored.
  const fresh = await load(9, { fail: 'forecast-metno-up' });
  assert.equal(fresh.scored, 0);
});

test('a spot with no stored records is looked up once; a failed lookup is not scored as zero', async () => {
  const lean = { ...data, 'local-records': data['local-records'].filter((r) => r.id !== data.spots[0].id) };
  const net = network(4, 'records');
  const scorer = createScorer(lean, { date: DATE, fetcher: net.fetcher, storage: memStorage(), now: () => NOW });
  await scorer.whenAll();
  assert.equal(scorer.rows.has(data.spots[0].id), false);
  assert.match(scorer.unscored.get(data.spots[0].id), /No sighting records/);
  assert.equal(scorer.rows.size, data.spots.length - 1);
});

for (const [clock, now, dayFits] of [['midday', NOW - 7 * 3600000, true], ['7pm, too late for a day trip', NOW, false], ['8pm, too late for the gate', NOW + 3600000, false]]) test(`best spots are the true best of every matching spot, for each filter, at ${clock}`, async () => {
  const { DEFAULT_FILTER, candidates, pickSpots, useSpecies } = await import('../../src/spot-filter.js');
  useSpecies(data.species);
  const { kmBetween } = await import('../../src/data.js');
  const { scorer } = await load(13, { now, keep: true });
  const taxon = new Map(data.species.map((s) => [s.id, s.taxon]));
  const anyOf = (ps) => 1 - ps.reduce((m, p) => m * (1 - p), 1);
  // Brute force: the value of one spot for a filter, worked out on its own.
  const truth = (s, f) => {
    // A road behind a gate keeps its day until one drive no longer fits.
    const gateOpen = s.openHoursOnly && now <= NOW;
    const g = scorer.rows.get(s.id)?.score.groups;
    if (!g) return 0;
    if (f.speciesId) return anyOf(Object.values(g).flatMap((x) => x.species).filter((x) => x.speciesId === f.speciesId).map((x) => x.today));
    const kind = (groups) => anyOf(groups.flatMap((k) => g[k]?.species ?? []).filter((x) => taxon.get(x.speciesId) === { snakes: 'snake', frogs: 'frog' }[f.group]).map((x) => x.today));
    // All leaves the day out once a day trip no longer fits before sunset.
    const [day, night] = [f.time === 'day' || (f.time === 'all' && (dayFits || gateOpen)), f.time !== 'day'];
    if (f.group !== 'all') return Math.max(day ? kind(['dusk']) : 0, night && !(gateOpen && !dayFits && f.time === 'all') ? kind(['frogs', 'snakes', 'geckos']) : 0);
    // Ranked on the score shown, ties on the value under it.
    const site = (time) => { const x = scorer.site(s.id, kmBetween(f.origin, s.location), time); return x.ten + Math.min(1, x.value) * 1e-3; };
    return Math.max(day ? site('day') : 0, night && !(s.openHoursOnly && f.time === 'all') ? site('night') : 0);
  };
  const filters = [
    {}, { top: 20 }, { radiusKm: 10 }, { radiusKm: 50 }, { mode: 'cruise' }, { effort: 'easy' }, { effort: 'hard' },
    { group: 'snakes' }, { group: 'frogs' }, { time: 'day' }, { time: 'night' }, { time: 'day', group: 'snakes' }, { speciesId: 'golden-crowned-snake' }, { speciesId: 'giant-burrowing-frog' },
    { speciesId: 'southern-death-adder', radiusKm: 50 }
  ];
  for (const extra of filters) {
    const f = { ...DEFAULT_FILTER, ...extra };
    const values = scorer.values(candidates(data.spots, f), f);
    assert.ok(candidates(data.spots, f).length > 0, `spots match ${JSON.stringify(extra)}`);
    const backups = scorer.backups(candidates(data.spots, f), f);
    assert.ok(values, `scored for ${JSON.stringify(extra)}`);
    const shown = pickSpots(data.spots, f, (s) => values.get(s.id) ?? 0, (s) => backups.get(s.id) ?? 0).map((p) => p.spot.id);
    const all = candidates(data.spots, f).map((s) => ({ id: s.id, v: truth(s, f), km: kmBetween(f.origin, s.location) }))
      .filter((x) => x.v > 0).sort((a, b) => b.v - a.v || a.km - b.km).slice(0, f.top).map((x) => x.id);
    // Spots with a chance come first, in true order; spots at 0 only fill what is left.
    assert.deepEqual(shown.slice(0, all.length), all, `filter ${JSON.stringify(extra)}`);
    // Only roads behind a gate ever leave All, once one drive no longer fits.
    const open = candidates(data.spots, f).filter((s) => dayFits || now <= NOW || f.time !== 'all' || !s.openHoursOnly);
    assert.equal(shown.length, Math.min(f.top, open.length), `matching spots always show ${JSON.stringify(extra)}`);
  }
});

test('the night verdict follows the start point: another region never decides it', async () => {
  // Calm and mild in Sydney, a gale in the mountains.
  const calm = fakePlace('calm');
  const gale = fakePlace('gale');
  gale.hourly.wind_gusts_10m = gale.hourly.wind_gusts_10m.map(() => 70);
  const fetcher = async (url) => {
    if (!url.includes('open-meteo')) return { ok: false };
    const lng = new URL(url).searchParams.get('longitude').split(',').map(Number);
    return okJson(lng.map((x) => (x < 150.6 ? gale : calm)));
  };
  const s = createScorer(data, { fetcher, date: DATE, storage: memStorage(), now: () => NOW });
  await s.whenAll();
  s.setPlace({ lat: -33.8688, lng: 151.2093 });
  assert.equal(getCurrentNight().overallVetoed, false, 'Sydney keeps its own verdict');
  s.setPlace({ lat: -33.5046, lng: 150.3776 });
  assert.equal(getCurrentNight().overallVetoed, true, 'Mount Wilson shows its gale');
});

test('scores do not follow how many sightings people have logged (Lucas, 25 Dec)', async () => {
  const strip = (r) => ({ ...r, species: r.species.map((s) => ({ ...s, allTime: s.allTime ? 1 : 0, last90: 0 })) });
  const run = async (recs) => {
    const s = createScorer({ ...data, 'local-records': recs }, { date: DATE, fetcher: network(4).fetcher, storage: memStorage(), now: () => NOW });
    await s.whenAll();
    return data.spots.map((x) => `${x.id} ${s.site(x.id).value.toFixed(6)}`);
  };
  assert.deepEqual(await run(data['local-records'].map(strip)), await run(data['local-records']));
});
