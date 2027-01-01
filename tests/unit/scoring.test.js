// Scoring engine rules. Spots and weather here are made up.
import { searchedShare } from '../../src/feasibility.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curve, seasonOn, groupConditions, presence, findChance, anyOf, scoreSpot, toTen, rankSpots } from '../../src/scoring/model.js';
import { calibrate, skill, trialsFromLogs } from '../../src/scoring/calibrate.js';
import { moonIllumination, sunAltitude } from '../../src/scoring/astro.js';
import { nightInputs, resolveWindow } from '../../src/scoring/weather.js';
import { checkAll } from '../../src/data.js';
import { loadFiles, loadSchemas, readJson } from './helpers.js';
import { walkTrials } from '../../src/scoring/learn.js';

const model = readJson('data/scoring-model.json').groups;
const groupModels = new Map(model.map((g) => [g.id, g]));

const flatProfile = (id, p2 = 0.5) => ({ id, season: new Array(12).fill(1), hour: new Array(24).fill(1), share: 0.01, p2 });
const profiles = new Map(['frog-a', 'snake-a', 'gecko-a', 'lizard-a'].map((id) => [id, flatProfile(id)]));

const spot = (id, extra = {}) => ({
  id,
  methods: ['trail'],
  difficulty: { level: 'easy', distanceKm: 1, ascentM: 0, surface: 'track' },
  zones: [
    { name: 'Creek', habitat: 'wetland-creek', targets: [
      { speciesId: 'frog-a', group: 'frogs', likelihood: 'likely' },
      { speciesId: 'snake-a', group: 'snakes', likelihood: 'possible' },
      { speciesId: 'lizard-a', group: 'dusk', likelihood: 'likely' }
    ] },
    { name: 'Rock', habitat: 'heath-rock', targets: [
      { speciesId: 'gecko-a', group: 'geckos', likelihood: 'occasional' },
      { speciesId: 'frog-a', group: 'frogs', likelihood: 'possible' }
    ] }
  ],
  ...extra
});

const perfect = { tempWindow: 26, meanMin10: 19, rain72: 30, rainDuring: 0, windMax: 0, gustMax: 5, rhWindow: 90, moonlight: 0, cloudDay: 0, thunder: 0 };
const cold = { tempWindow: 9, meanMin10: 6, rain72: 0, rainDuring: 0, windMax: 25, gustMax: 30, rhWindow: 45, moonlight: 1, cloudDay: 90, thunder: 0 };
const allGroups = (inp) => ({ frogs: inp, snakes: inp, geckos: inp, dusk: inp });

test('curve interpolates and stays flat past the ends', () => {
  const pts = [[10, 0], [20, 1]];
  assert.equal(curve(pts, 5), 0);
  assert.equal(curve(pts, 15), 0.5);
  assert.equal(curve(pts, 30), 1);
  assert.equal(curve(pts, null), null);
});

test('season wraps from December into January', () => {
  const months = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  assert.ok(seasonOn(months, '2026-01-15') > 0.95);
  const endDec = seasonOn(months, '2026-12-31');
  assert.ok(endDec > 0.4 && endDec < 0.6, `31 Dec sits halfway to mid January, got ${endDec}`);
  assert.ok(seasonOn(months, '2026-07-01') === 0);
});

test('scoring model: curves stay between 0 and 1, x rises, evidence exists', () => {
  const ids = new Set(readJson('data/evidence.json').evidence.map((e) => e.id));
  for (const g of model) {
    for (const f of g.factors) {
      f.points.forEach(([, y]) => assert.ok(y >= 0 && y <= 1, `${g.id}.${f.key} y=${y}`));
      for (let i = 1; i < f.points.length; i++) assert.ok(f.points[i][0] > f.points[i - 1][0], `${g.id}.${f.key} x must rise`);
      for (const e of f.evidence) assert.ok(ids.has(e), `${g.id}.${f.key}: unknown evidence ${e}`);
      if (f.evidence.length === 0) assert.equal(f.judgementCall, true);
    }
    for (const v of g.vetoes) for (const e of v.evidence) assert.ok(ids.has(e), `${g.id}.${v.id}: unknown evidence ${e}`);
  }
});

test('scoring model: every night group vetoes gusts over 40 km/h in the walk window', () => {
  for (const id of ['frogs', 'snakes', 'geckos']) {
    const v = groupModels.get(id).vetoes.find((x) => x.input === 'gustMax');
    assert.equal(v.above, 40);
    assert.equal(groupConditions(groupModels.get(id), { ...perfect, gustMax: 52 }).vetoes.length, 1);
    assert.equal(groupConditions(groupModels.get(id), { ...perfect, windMax: 15, gustMax: 39 }).vetoes.length, 0);
  }
});

test('missing weather costs nothing and is flagged, never scored as perfect silently', () => {
  const c = groupConditions(groupModels.get('frogs'), { ...perfect, rhWindow: null });
  const f = c.factors.find((x) => x.input === 'rhWindow');
  assert.equal(f.missing, true);
  assert.equal(f.multiplier, 1);
});

test('moon is a small negative only, except the gecko effect from Lardner et al.', () => {
  for (const g of model) {
    const m = g.factors.find((f) => f.input === 'moonlight');
    if (!m) continue;
    const full = curve(m.points, 1);
    assert.ok(full >= (g.id === 'geckos' ? 0.75 : 0.9), `${g.id} moon too strong: ${full}`);
  }
});

test('presence: habitat decides; how many records and how recent never matters', () => {
  const at = (local, near = false) => presence('occasional', local, 400, 0.01, false, 0.6, near).psi;
  assert.equal(at({ allTime: 1 }), 0.6);
  assert.equal(at({ allTime: 500, last90: 40 }), 0.6, 'a pile of fresh records lifts nothing');
  assert.equal(at({}, true), 0.6, 'a neighbour record says the same as one here');
  assert.ok(Math.abs(at({}) - 0.3 / 0.7) < 1e-9, 'a long blank at most halves the odds');
  assert.equal(presence('occasional', { allTime: 2 }, 400, 0.01, false, 0.1).psi, 0.35, 'rare for the habitat, but known from this bush');
  const lots = presence('likely', {}, 1000, 0.01).psi;
  const few = presence('likely', {}, 5, 0.01).psi;
  assert.ok(lots < few, 'more blank searching nearby means lower presence');
  assert.equal(presence('likely', {}, 0, 0.01).basis, 'unsurveyed');
  assert.equal(presence('likely', {}, 1000, 0.01, true).psi, 0.9, 'threatened records are obscured, so a blank proves nothing');
});

test('hours and activity trade off: 4 hours at half activity equals 2 hours at full', () => {
  const a = findChance(0.8, 0.4, 0.5, 4);
  const b = findChance(0.8, 0.4, 1, 2);
  assert.ok(Math.abs(a - b) < 1e-12);
  assert.ok(findChance(0.8, 0.4, 1, 4) > b);
  assert.ok(findChance(0.8, 0.4, 1, 1000) <= 0.8, 'never above presence');
});

test('anyOf combines independent chances', () => {
  assert.ok(Math.abs(anyOf([0.5, 0.5]) - 0.75) < 1e-12);
  assert.equal(anyOf([]), 0);
});

test('tonight never beats the best-day potential, whatever the weather', () => {
  const s = spot('test-a');
  for (let i = 0; i < 200; i++) {
    const rnd = (lo, hi) => lo + Math.random() * (hi - lo);
    const inp = { tempWindow: rnd(0, 35), meanMin10: rnd(0, 25), rain72: rnd(0, 60), rainDuring: rnd(0, 12), windMax: rnd(0, 35), gustMax: rnd(0, 39), rhWindow: rnd(20, 100), moonlight: rnd(0, 1), cloudDay: rnd(0, 100), thunder: 0 };
    const r = scoreSpot({ spot: s, groupModels, profiles, inputs: allGroups(inp), date: '2026-02-10' });
    assert.ok(r.today <= r.bestDay + 1e-12);
    for (const g of Object.values(r.groups)) assert.ok(g.today <= g.bestDay + 1e-12);
  }
});

test('a perfect night beats a cold windy one, and a safety limit only warns', () => {
  const s = spot('test-a');
  const good = scoreSpot({ spot: s, groupModels, profiles, inputs: allGroups(perfect), date: '2026-01-20' });
  const bad = scoreSpot({ spot: s, groupModels, profiles, inputs: allGroups(cold), date: '2026-01-20' });
  assert.ok(good.today > bad.today);
  assert.ok(Math.abs(good.today - good.bestDay) < 1e-9, 'perfect weather in peak season reaches best-day');
  const storm = scoreSpot({ spot: s, groupModels, profiles, inputs: allGroups({ ...perfect, gustMax: 60 }), date: '2026-01-20' });
  // Over a safety limit the night is still scored by the weather (Lucas, 29 Dec 2026: never 0).
  assert.ok(storm.today > 0);
  assert.equal(storm.vetoes[0].id, 'gust-veto');
});

test('dusk species never count toward the night headline', () => {
  const s = spot('test-a');
  const r = scoreSpot({ spot: s, groupModels, profiles, inputs: allGroups(perfect), date: '2026-01-20' });
  const nightIds = ['frogs', 'snakes', 'geckos'].flatMap((g) => r.groups[g].species.map((x) => x.speciesId));
  assert.ok(!nightIds.includes('lizard-a'));
  assert.ok(r.groups.dusk.today > 0);
  const nightOnly = anyOf(['frogs', 'snakes', 'geckos'].map((g) => r.groups[g].today));
  assert.ok(Math.abs(r.today - nightOnly) < 1e-12);
});

test('a species takes its best zone likelihood at the spot', () => {
  const r = scoreSpot({ spot: spot('test-a'), groupModels, profiles, inputs: null, date: '2026-01-20' });
  assert.equal(r.groups.frogs.species[0].likelihood, 'likely');
  assert.equal(r.forecast, false);
});

test('0 to 10 display: one decimal, never rounds up to a perfect 10', () => {
  assert.equal(toTen(0.999), 9.9);
  assert.equal(toTen(1), 10);
  assert.equal(toTen(0.456), 4.5);
});

test('ranking filters by method, difficulty and target species', () => {
  const rows = [
    { spot: spot('walk-easy'), score: scoreSpot({ spot: spot('walk-easy'), groupModels, profiles, inputs: allGroups(perfect), date: '2026-01-20' }) },
    { spot: spot('cruise-hard', { methods: ['road-cruise'], difficulty: { level: 'hard', distanceKm: 20, ascentM: 0, surface: 'road' } }), score: null }
  ];
  rows[1].score = scoreSpot({ spot: rows[1].spot, groupModels, profiles, inputs: allGroups(perfect), date: '2026-01-20' });
  assert.deepEqual(rankSpots(rows, { method: 'cruise' }).map((r) => r.spot.id), ['cruise-hard']);
  assert.deepEqual(rankSpots(rows, { method: 'walk' }).map((r) => r.spot.id), ['walk-easy']);
  assert.deepEqual(rankSpots(rows, { difficulty: 'easy' }).map((r) => r.spot.id), ['walk-easy']);
  assert.equal(rankSpots(rows, { speciesId: 'gecko-a' }).length, 2);
  assert.equal(rankSpots(rows, { speciesId: 'nobody' }).length, 0);
  assert.equal(rankSpots(rows, { kind: 'dusk' }).length, 2);
});

test('calibration: finds push the rate up, blanks never push it below the starting numbers (Lucas, 27 Dec)', () => {
  const t = (found) => ({ speciesId: 'frog-a', group: 'frogs', presence: 0.9, p2: 0.3, exposure: 1, hours: 2, found });
  const up = calibrate([t(true), t(true), t(true)]);
  const down = calibrate(Array.from({ length: 20 }, () => t(false)));
  assert.ok(up.groups.frogs > 1);
  assert.equal(down.groups.frogs, 1);
  assert.equal(down.species['frog-a'], 1);
  assert.ok(calibrate([t(true), t(true), t(true), t(false)]).groups.frogs < up.groups.frogs, 'a blank still tempers a lift');
  assert.deepEqual(calibrate([]), { groups: {}, species: {}, trials: 0 });
});

test('calibration improves the Brier score on the walks it learnt from', () => {
  const trials = [];
  for (let i = 0; i < 30; i++) trials.push({ speciesId: 'snake-a', group: 'snakes', presence: 0.8, p2: 0.05, exposure: 1, hours: 2, found: i % 3 === 0 });
  const cal = calibrate(trials);
  assert.ok(skill(trials, cal).brier < skill(trials).brier);
});

test('trialsFromLogs makes one trial per target per walk', () => {
  const logs = [{ hours: 2, found: [{ speciesId: 'frog-a', how: 'heard' }], targets: [
    { speciesId: 'frog-a', group: 'frogs', presence: 0.9, p2: 0.5, exposure: 0.8 },
    { speciesId: 'snake-a', group: 'snakes', presence: 0.5, p2: 0.1, exposure: 0.8 }
  ] }];
  const tr = trialsFromLogs(logs);
  assert.deepEqual(tr.map((x) => x.found), [true, false]);
});

test('moon: full and new moons, and the sun is up at Sydney noon', () => {
  assert.ok(moonIllumination(new Date('2024-01-25T17:54:00Z')) > 0.98);
  assert.ok(moonIllumination(new Date('2024-01-11T11:57:00Z')) < 0.02);
  assert.ok(sunAltitude(new Date('2026-12-21T02:00:00Z'), -33.72, 151.12) > 70);
  assert.ok(sunAltitude(new Date('2026-12-21T12:00:00Z'), -33.72, 151.12) < 0);
});

test('weather inputs come from the walk window, with gusts and 72 hour rain', () => {
  const days = ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'];
  const time = [];
  const h = { temperature_2m: [], relative_humidity_2m: [], precipitation: [], wind_speed_10m: [], wind_gusts_10m: [], cloud_cover: [], weather_code: [] };
  for (const d of days) {
    for (let i = 0; i < 24; i++) {
      time.push(`${d}T${String(i).padStart(2, '0')}:00`);
      const inWin = d === '2026-12-18' && i >= 20 && i < 23;
      h.temperature_2m.push(inWin ? 21 : 15);
      h.relative_humidity_2m.push(80);
      h.precipitation.push(d === '2026-12-16' && i === 10 ? 12 : 0);
      h.wind_speed_10m.push(inWin ? 12 : 30);
      h.wind_gusts_10m.push(inWin && i === 22 ? 52 : 20);
      h.cloud_cover.push(100);
      h.weather_code.push(3);
    }
  }
  const om = { utc_offset_seconds: 39600, hourly: { time, ...h }, daily: { time: days, temperature_2m_min: days.map(() => 14), sunset: days.map((d) => `${d}T20:05`) } };
  const inp = nightInputs(om, '2026-12-18', { start: '20:00', end: '23:00' }, { lat: -33.7, lng: 151.1 });
  assert.equal(inp.tempWindow, 21);
  assert.equal(inp.windMax, 12);
  assert.equal(inp.gustMax, 52, 'the 52 km/h gust of 15 Dec style nights must be seen');
  assert.equal(inp.rain72, 12);
  assert.equal(inp.rain24, 0);
  assert.equal(inp.meanMin10, 14);
  assert.equal(inp.moonlight, 0, 'full cloud hides the moon');
  const dusk = resolveWindow({ start: 'sunset-60', end: 'sunset+30' }, 20 * 60 + 5);
  assert.deepEqual(dusk, { start: 19 * 60 + 5, end: 20 * 60 + 35 });
});

test('activity profiles cover every species and stay between 0 and 1', () => {
  const { data, issues } = checkAll(loadFiles('data'), loadSchemas());
  assert.deepEqual(issues.filter((i) => i.dataset === 'activity-profiles'), []);
  const ids = new Set(data['activity-profiles'].map((p) => p.id));
  for (const s of data.species) assert.ok(ids.has(s.id), `no activity profile for ${s.id}`);
  for (const p of data['activity-profiles']) assert.equal(Math.max(...p.season), 1, `${p.id} season must peak at 1`);
});

test('spot view: percent never shows 0 or 100 for a real chance, headline and finds line read right', async () => {
  const { spotView, pct } = await import('../../src/scoring/view.js');
  assert.equal(pct(0.004), 1);
  assert.equal(pct(0.999), 99);
  assert.equal(pct(0), 0);
  const s = spot('test-a');
  const names = new Map([['frog-a', { commonName: 'Test Frog' }]]);
  const good = spotView(scoreSpot({ spot: s, groupModels, profiles, inputs: allGroups(perfect), date: '2026-01-20' }), names);
  assert.match(good.headline, /night/);
  assert.match(good.finds, /species in 2 hours/);
  assert.equal(good.species[0].name, 'Test Frog');
  assert.ok(!good.species.some((x) => x.id === 'lizard-a'), 'dusk species stay out of the night list');
  assert.ok(good.pct <= good.bestPct);
  const storm = spotView(scoreSpot({ spot: s, groupModels, profiles, inputs: allGroups({ ...perfect, gustMax: 60 }), date: '2026-01-20' }), names);
  assert.match(storm.headline, /^Not tonight: gusts over 40/);
  const chilly = spotView(scoreSpot({ spot: s, groupModels, profiles, inputs: allGroups(cold), date: '2026-01-20' }), names);
  assert.ok(chilly.holding.length > 0 && chilly.holding.every((h) => / x0\./.test(h.text)));
});

test('targetsFromScore gives the walk-log target shape', async () => {
  const { targetsFromScore } = await import('../../src/scoring/calibrate.js');
  const score = { groups: { frogs: { id: 'frogs', species: [{ speciesId: 'test-frog', presence: 0.9, p2: 0.5, season: 0.8, weather: 0.5 }] } } };
  assert.deepEqual(targetsFromScore(score), [{ speciesId: 'test-frog', group: 'frogs', presence: 0.9, p2: 0.5, exposure: 0.4 }]);
});

test('site score: each species counts by its chance against how findable it is; no group counts more (26 Dec)', async () => {
  const { siteScore, searchHours, worthOf } = await import('../../src/scoring/site.js');
  // Made-up species: p2 is the chance in 2 hours where it surely lives on a perfect night.
  const speciesById = new Map(['common-frog', 'shy-frog', 'frog-b', 'frog-c', 'snake'].map((id) => [id, { id, taxon: id === 'snake' ? 'snake' : 'frog' }]));
  const profiles = new Map([['common-frog', { p2: 0.9 }], ['shy-frog', { p2: 0.06 }], ['frog-b', { p2: 0.5 }], ['frog-c', { p2: 0.5 }], ['snake', { p2: 0.08 }]]);
  const sp = (id, today, best = today) => ({ speciesId: id, today, bestDay: best, presenceBasis: 'record' });
  const mk = (groups) => ({ groups: Object.fromEntries(Object.entries(groups).map(([id, list]) => [id, { id, species: list }])), vetoes: [] });
  const opts = { spot: { difficulty: { level: 'easy' } }, speciesById, profiles };
  const night = (groups) => siteScore(mk(groups), opts);
  // Frog night: the common frog is out in force, the shy one only fairly.
  const common = night({ frogs: [sp('common-frog', 0.6, 0.9)] });
  const shy = night({ frogs: [sp('shy-frog', 0.05, 0.06)] });
  assert.ok(shy.value > common.value, '5% for a hard-to-find frog beats 60% for an everyday one');
  // A good snake night: 6% is most of what this snake ever gives, so it scores well, with no snake bonus.
  const snakeGood = night({ snakes: [sp('snake', 0.06, 0.08)] });
  const snakePoor = night({ snakes: [sp('snake', 0.005, 0.08)] });
  assert.ok(snakeGood.value > common.value && snakeGood.value > 4 * snakePoor.value);
  const frogAsGood = night({ frogs: [sp('shy-frog', 0.045, 0.06)] });
  assert.ok(Math.abs(frogAsGood.value - snakeGood.value) < 0.02, 'a frog and a snake equally near their best count the same');
  assert.equal(worthOf(speciesById.get('snake'), { p2: 0.3 }), worthOf(speciesById.get('common-frog'), { p2: 0.3 }), 'worth comes from findability alone');
  // Poor night: a spot's potential never lifts low chances tonight.
  const poor = night({ frogs: [sp('frog-b', 0.02, 0.5), sp('frog-c', 0.02, 0.5)] });
  const fair = night({ frogs: [sp('frog-b', 0.25, 0.3)] });
  assert.ok(fair.value > poor.value, 'tonight leads, not best-night potential');
  // Variety: several decent chances beat one or two long shots.
  const several = night({ frogs: [sp('frog-b', 0.25), sp('frog-c', 0.25), sp('shy-frog', 0.02)] });
  const longShots = night({ snakes: [sp('snake', 0.01, 0.08)], frogs: [sp('shy-frog', 0.005, 0.06)] });
  assert.ok(several.value > longShots.value * 2);
  assert.ok(night({ frogs: [sp('frog-b', 0.25), sp('frog-c', 0.25)] }).value > night({ frogs: [sp('frog-b', 0.25)] }).value, 'more species, higher score');
  // Day and night are two outings: neither lends the other a point.
  const both = mk({ snakes: [sp('snake', 0.06)], dusk: [sp('shy-frog', 0.05)] });
  assert.equal(siteScore(both, opts).value, snakeGood.value, 'day animals never lift a night score');
  assert.deepEqual(siteScore(both, { ...opts, part: 'day' }).top.map((x) => x.speciesId), ['shy-frog'], 'night animals never lift a day score');
  const far = siteScore(mk({ snakes: [sp('snake', 0.06)] }), { ...opts, km: 30 });
  assert.equal(far.value, snakeGood.value, 'the drive from home does not change the score (28 Dec 2026)');
  assert.ok(searchHours(0, 'hard').hours < searchHours(0, 'easy').hours);
  assert.equal(night({}).value, 0, 'no chance, no score');
  assert.ok(night({ snakes: [sp('snake', 0.08)] }).ten < 10, '10 is out of reach for one species');
  assert.equal(siteScore({ ...mk({ snakes: [sp('snake', 0, 0.08)] }), vetoes: [{ id: 'gust-veto' }] }, opts).value, 0, 'a vetoed night scores 0');
});

test('road cruises: a car finds tree frogs less and ground snakes more, walks are unchanged', () => {
  const evidence = new Set(readJson('data/evidence.json').evidence.map((e) => e.id));
  const species = new Map(readJson('data/species.json').species.map((s) => [s.id, s.group]));
  const models = new Map(readJson('data/scoring-model.json').groups.map((g) => [g.id, g]));
  for (const g of models.values()) {
    g.cruise.evidence.forEach((id) => assert.ok(evidence.has(id), id));
    if (!g.cruise.evidence.length) assert.equal(g.cruise.judgementCall, true);
    const ids = g.cruise.species.flatMap((x) => x.ids);
    assert.equal(new Set(ids).size, ids.length, `${g.id}: a species is listed twice`);
    ids.forEach((id) => assert.equal(species.get(id), g.id, id));
  }
  const ids = [['perons-tree-frog', 'frogs'], ['giant-burrowing-frog', 'frogs'], ['bandy-bandy', 'snakes']];
  const profiles = new Map(ids.map(([id]) => [id, flatProfile(id)]));
  const at = (methods, calibration = null) => {
    const spot = { id: 'test-road', methods, zones: [{ name: 'Test', habitat: 'heath-rock', targets: ids.map(([speciesId, group]) => ({ speciesId, group, likelihood: 'likely' })) }] };
    const r = scoreSpot({ spot, groupModels: models, profiles, inputs: null, date: '2026-01-15', calibration });
    return Object.fromEntries(Object.values(r.groups).flatMap((g) => g.species).map((s) => [s.speciesId, s]));
  };
  const walk = at(['trail']);
  const drive = at(['road-cruise']);
  const both = at(['trail', 'road-cruise']);
  assert.ok(drive['perons-tree-frog'].today < walk['perons-tree-frog'].today * 0.4);
  assert.ok(drive['perons-tree-frog'].bestDay < walk['perons-tree-frog'].bestDay * 0.4);
  assert.equal(drive['giant-burrowing-frog'].today, walk['giant-burrowing-frog'].today);
  assert.ok(drive['bandy-bandy'].today > walk['bandy-bandy'].today);
  assert.deepEqual(both, walk);
  // Learning takes the same rate back out, so one cruise is judged as a cruise.
  const [t] = walkTrials({ id: 'x', hours: 2, found: [], targets: [{ speciesId: 'perons-tree-frog', group: 'frogs', presence: 0.9, p2: 0.1, exposure: 1, cruise: 0.15 }] }, () => 0.5);
  assert.ok(Math.abs(t.p2 - (1 - 0.5 ** 0.15)) < 1e-9);
});

test('guilds: curves stay between 0 and 1, cite real evidence, name real species once', () => {
  const ids = new Set(readJson('data/evidence.json').evidence.map((e) => e.id));
  const species = new Map(readJson('data/species.json').species.map((s) => [s.id, s]));
  for (const g of model) {
    const seen = new Set();
    for (const guild of g.guilds ?? []) {
      guild.evidence.forEach((id) => assert.ok(ids.has(id), `${guild.id} cites ${id}`));
      for (const sp of guild.species) {
        assert.equal(species.get(sp)?.group, g.id, `${guild.id}: ${sp} is a ${g.id} species`);
        assert.ok(!seen.has(sp), `${sp} sits in one guild only`);
        seen.add(sp);
      }
      for (const f of guild.factors) {
        f.points.forEach(([, y]) => assert.ok(y >= 0 && y <= 1, `${guild.id}.${f.key} y=${y}`));
        for (let i = 1; i < f.points.length; i++) assert.ok(f.points[i][0] > f.points[i - 1][0], `${guild.id}.${f.key} x must rise`);
        f.evidence.forEach((id) => assert.ok(ids.has(id), `${guild.id}.${f.key} cites ${id}`));
      }
    }
  }
});

test('guilds: rain lifts burrowing frogs and toadlets far more than tree frogs', () => {
  const frogSpot = {
    id: 'made-up-swamp', methods: ['trail'], difficulty: { level: 'easy', distanceKm: 1, ascentM: 0, surface: 'track' },
    zones: [{ name: 'Soak', habitat: 'wetland-creek', targets: ['giant-burrowing-frog', 'red-crowned-toadlet', 'perons-tree-frog', 'frog-a']
      .map((speciesId) => ({ speciesId, group: 'frogs', likelihood: 'likely' })) }]
  };
  const profs = new Map(['giant-burrowing-frog', 'red-crowned-toadlet', 'perons-tree-frog', 'frog-a'].map((id) => [id, flatProfile(id, 0.3)]));
  const base = { ...perfect, rhWindow: 85 };
  const dry = { ...base, rain24: 0, rain72: 0 };
  const wet = { ...base, rain24: 12, rain72: 30 };
  const run = (inp) => {
    const s = scoreSpot({ spot: frogSpot, groupModels, profiles: profs, inputs: allGroups(inp), date: '2026-12-15' });
    return new Map(s.groups.frogs.species.map((x) => [x.speciesId, x]));
  };
  const d = run(dry);
  const w = run(wet);
  const lift = (id) => w.get(id).weather / d.get(id).weather;
  assert.equal(w.get('giant-burrowing-frog').guild, 'giant-burrowing-frog');
  assert.equal(w.get('frog-a').guild, null);
  assert.ok(lift('giant-burrowing-frog') >= 3, `burrowing lift ${lift('giant-burrowing-frog')}`);
  assert.ok(lift('red-crowned-toadlet') >= 5, `toadlet lift ${lift('red-crowned-toadlet')}`);
  assert.ok(lift('perons-tree-frog') < lift('frog-a'), 'tree frogs respond less than the group');
  // 1.53 on its own FrogID curve (docs/research/frogid-data.md): still far below the burrowers' 3.
  assert.ok(lift('perons-tree-frog') < 1.6, `tree frog lift ${lift('perons-tree-frog')}`);
  for (const x of w.values()) assert.ok(x.today <= x.bestDay + 1e-12, `${x.speciesId} today never beats best day`);
});

test('target species guilds: death adders prefer hot dry nights, Giant Burrowing Frogs warm wet ones', () => {
  const spot = {
    id: 'made-up-ridge', methods: ['trail'], difficulty: { level: 'easy', distanceKm: 1, ascentM: 0, surface: 'track' },
    zones: [{ name: 'Ridge', habitat: 'heath-rock', targets: [
      { speciesId: 'southern-death-adder', group: 'snakes', likelihood: 'possible' },
      { speciesId: 'giant-burrowing-frog', group: 'frogs', likelihood: 'possible' }] }]
  };
  const profs = new Map(['southern-death-adder', 'giant-burrowing-frog'].map((id) => [id, flatProfile(id, 0.2)]));
  const run = (inp) => {
    const s = scoreSpot({ spot, groupModels, profiles: profs, inputs: allGroups({ ...perfect, ...inp }), date: '2026-12-15' });
    return { adder: s.groups.snakes.species[0], gbf: s.groups.frogs.species[0] };
  };
  const hotDry = run({ tempWindow: 25, rhWindow: 55, rain24: 0, rain72: 0 });
  const warmWet = run({ tempWindow: 23, rhWindow: 95, rain24: 10, rain72: 25 });
  const coolWet = run({ tempWindow: 16, rhWindow: 95, rain24: 10, rain72: 25 });
  assert.equal(hotDry.adder.guild, 'death-adder');
  assert.ok(hotDry.adder.weather > 2 * warmWet.adder.weather, 'adder: dry beats wet');
  assert.ok(warmWet.gbf.weather > 2 * hotDry.gbf.weather, 'frog: wet beats dry');
  assert.ok(warmWet.gbf.weather > coolWet.gbf.weather, 'frog: warm beats cool');
});

test('weather: rain and gusts are read for the hour they fell (Open-Meteo labels the hour before)', async () => {
  const { nightInputs } = await import('../../src/scoring/weather.js');
  const time = [];
  for (const d of ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23']) for (let h = 0; h < 24; h++) time.push(`${d}T${String(h).padStart(2, '0')}:00`);
  const at = (label) => time.indexOf(label);
  const zero = () => time.map(() => 0);
  const om = { utc_offset_seconds: 39600, hourly: { time, temperature_2m: time.map(() => 20), relative_humidity_2m: time.map(() => 80), precipitation: zero(), wind_speed_10m: zero(), wind_gusts_10m: zero(), cloud_cover: zero(), weather_code: zero() }, daily: { time: ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'], temperature_2m_min: [15, 15, 15, 15], sunset: ['2026-12-20T20:05', '2026-12-21T20:05', '2026-12-22T20:05', '2026-12-22T20:05'] } };
  // A 50 km/h gust from 10 to 11pm carries the label 23:00.
  om.hourly.wind_gusts_10m[at('2026-12-22T23:00')] = 50;
  // 4 mm from 7 to 8pm carries the label 20:00: before the walk, so in rain24, not rain during.
  om.hourly.precipitation[at('2026-12-22T20:00')] = 4;
  const w = nightInputs(om, '2026-12-22', { start: '20:00', end: '23:00' }, { lat: -33.7, lng: 151.1 });
  assert.equal(w.gustMax, 50);
  assert.equal(w.rainDuring, 0);
  assert.equal(w.rain24, 4);
});

test('a dusk-only spot gets the safety veto too', () => {
  const spot = {
    id: 'made-up-basking-road', methods: ['cruise'], difficulty: { level: 'easy', distanceKm: 1, ascentM: 0, surface: 'road' },
    zones: [{ name: 'Road', habitat: 'heath-rock', targets: [{ speciesId: 'lace-monitor', group: 'dusk', likelihood: 'likely' }] }]
  };
  const profs = new Map([['lace-monitor', flatProfile('lace-monitor', 0.2)]]);
  const s = scoreSpot({ spot, groupModels, profiles: profs, inputs: allGroups({ ...perfect, gustMax: 55 }), date: '2026-12-15' });
  assert.deepEqual(s.vetoes.map((v) => v.id), ['gust-veto']);
});

test('parking behind a gate that locks: night groups pay for the walk-in, dusk targets do not', async () => {
  const { siteScore, gateWalkInKm, GATE } = await import('../../src/scoring/site.js');
  const inside = { id: 'made-up-gated-walk', accessId: 'made-up-park', difficulty: { level: 'easy' }, parking: { name: 'Inner car park', lat: -33.6, lng: 151.3, insideGate: true } };
  const outside = { id: 'made-up-gate-walk', accessId: 'made-up-park', difficulty: { level: 'easy' }, parking: { name: 'Outside the gate', lat: -33.63, lng: 151.3 } };
  const other = { id: 'made-up-other-park', accessId: 'another-park', difficulty: { level: 'easy' }, parking: { name: 'Elsewhere', lat: -33.6, lng: 151.31 } };
  const km = gateWalkInKm(inside, [inside, outside, other]);
  assert.ok(km > 3.3 * GATE.pathFactor && km < 3.4 * GATE.pathFactor, `one-way walk-in from the outside parking of the same park (${km})`);
  assert.equal(gateWalkInKm(outside, [inside, outside]), null);
  assert.equal(gateWalkInKm(inside, [inside, outside], { afterGate: { lengthKm: 4.23 } }), 4.2, 'the mapped walk-in wins over the straight line');
  const speciesById = new Map([['night-frog', { taxon: 'frog' }], ['dusk-skink', { taxon: 'lizard' }]]);
  const profiles = new Map([['night-frog', { share: 0.01 }], ['dusk-skink', { share: 0.01 }]]);
  const sp = (id, today) => ({ speciesId: id, today, bestDay: today, presenceBasis: 'record' });
  const night = { groups: { frogs: { id: 'frogs', species: [sp('night-frog', 0.6)] } }, vetoes: [] };
  const dusk = { groups: { dusk: { id: 'dusk', species: [sp('dusk-skink', 0.6)] } }, vetoes: [] };
  const opts = { spot: inside, speciesById, profiles, km: 10 };
  const free = siteScore(night, opts);
  const walked = siteScore(night, { ...opts, gateWalkKm: km });
  assert.ok(walked.value < free.value * 0.9, 'a long night walk-in costs search time');
  assert.equal(walked.gateWalk.level, 'moderate', 'and makes an easy walk harder');
  assert.ok(walked.value > 0, 'the walk is still scored, never dropped');
  assert.equal(siteScore(dusk, { ...opts, gateWalkKm: km }).value, siteScore(dusk, opts).value, 'dusk score unchanged');
});

test('habitat first, records refine: a quiet spot keeps what its habitat supports; a busy blank lowers it a little', async () => {
  const { buildHabitatPrior } = await import('../../src/scoring/habitat-prior.js');
  // Made-up spots: four well-surveyed gullies, three with the frog recorded.
  const gully = (id) => ({ id, zones: [{ name: 'Gully', habitat: 'wet-forest-gully', targets: [] }] });
  const spots = ['g1', 'g2', 'g3', 'g4'].map(gully);
  const quiet = { ...gully('quiet'), zones: [{ name: 'Gully', habitat: 'wet-forest-gully', targets: [{ speciesId: 'gully-gecko', group: 'geckos', likelihood: 'occasional' }] }] };
  const records = new Map([
    ...['g1', 'g2', 'g3'].map((id) => [id, { herpTotal: 150, local: { 'gully-frog': { allTime: 4, last90: 0 }, 'gully-gecko': { allTime: 1, last90: 0 } } }]),
    ['g4', { herpTotal: 150, local: { 'gully-gecko': { allTime: 1, last90: 0 } } }],
    ['quiet', { herpTotal: 4, local: { 'gully-gecko': { allTime: 1, last90: 0 } } }]
  ]);
  const species = [{ id: 'gully-frog', group: 'frogs' }, { id: 'gully-gecko', group: 'geckos' }, { id: 'heath-frog', group: 'frogs' }];
  const zones = new Map([['gully-frog', ['wet-forest-gully']], ['gully-gecko', ['wet-forest-gully']], ['heath-frog', ['heath-rock']]]);
  const habitat = buildHabitatPrior([...spots, quiet], records, species, { zones });
  assert.ok(Math.abs(habitat.rate('wet-forest-gully', 'gully-frog') - 3.5 / 6) < 1e-9, 'rate shrunk towards 0');
  assert.equal(habitat.rate('wet-forest-gully', 'heath-frog'), null, 'only in the habitat its profile names');
  const profiles = new Map([['gully-frog', flatProfile('gully-frog', 0.5)], ['gully-gecko', flatProfile('gully-gecko', 0.5)]]);
  const speciesGroup = new Map(species.map((s) => [s.id, s.group]));
  const run = (spot, herpTotal, local = {}) => scoreSpot({ spot, groupModels, profiles, inputs: allGroups(perfect), date: '2026-12-15', local, herpTotal, habitat, speciesGroup });
  const q = run(quiet, 4, { 'gully-gecko': { allTime: 1, last90: 0 } });
  const frog = q.groups.frogs.species.find((s) => s.speciesId === 'gully-frog');
  assert.equal(frog.presenceBasis, 'habitat-estimate');
  assert.ok(frog.inferred && frog.presence > 0.3, `added from habitat (${frog.presence})`);
  const busy = run(quiet, 1000, { 'gully-gecko': { allTime: 1, last90: 0 } });
  const blank = busy.groups.frogs.species[0].presence;
  assert.ok(blank < frog.presence && blank > frog.presence / 2, `many blank records nearby: lower, never gone (${blank})`);
  const recorded = run(quiet, 1000, { 'gully-frog': { allTime: 2, last90: 1 }, 'gully-gecko': { allTime: 1, last90: 0 } });
  assert.equal(recorded.groups.frogs.species[0].presence, 0.58, 'a recent record leaves it at the habitat rate');
  assert.equal(run(quiet, 4).groups.frogs.species.length, 1);
});

test('connected bush: route habitat counts, neighbours only confirm, threatened records are ignored, no double discount', async () => {
  const { buildHabitatPrior } = await import('../../src/scoring/habitat-prior.js');
  // Made-up spots on a made-up grid: four well-surveyed ridges, a quiet heath
  // spot whose mapped route runs along the ridge, and a far one.
  const at = (lat) => ({ lat, lng: 150 });
  const ridge = (id, lat) => ({ id, location: at(lat), zones: [{ name: 'Ridge', habitat: 'woodland-ridge', targets: [] }] });
  const spots = [ridge('r1', -30), ridge('r2', -30.3), ridge('r3', -30.6), ridge('r4', -30.9)];
  const quiet = { id: 'quiet', location: at(-30.02), zones: [{ name: 'Heath', habitat: 'heath-rock', targets: [{ speciesId: 'rare-frog', group: 'frogs', likelihood: 'possible' }] }] };
  const far = { ...quiet, id: 'far', location: at(-31.5) };
  const routes = [{ id: 'quiet', options: [{ pick: 'main', habitatMix: { 'woodland-ridge': 80, 'heath-rock': 20 } }] }];
  const rec = (local) => ({ herpTotal: 150, local });
  const records = new Map([
    ['r1', rec({ 'ridge-gecko': { allTime: 3, last90: 0 }, 'rare-frog': { allTime: 9, last90: 2 } })],
    ['r2', rec({ 'ridge-gecko': { allTime: 2, last90: 0 } })],
    ['r3', rec({ 'ridge-gecko': { allTime: 1, last90: 0 } })],
    ['r4', rec({})]
  ]);
  const species = [{ id: 'ridge-gecko', group: 'geckos' }, { id: 'rare-frog', group: 'frogs' }];
  const zones = new Map([['ridge-gecko', ['woodland-ridge']], ['rare-frog', ['heath-rock', 'woodland-ridge']]]);
  const habitat = buildHabitatPrior([...spots, quiet, far], records, species, { zones, routes, hidden: new Set(['rare-frog']) });
  assert.deepEqual([...habitat.habitatsOf(quiet)].sort(), ['heath-rock', 'woodland-ridge'], 'the mapped route adds its habitat');
  assert.equal(habitat.near(quiet, 'ridge-gecko'), true, 'a recorded spot within 5 km');
  assert.equal(habitat.near(far, 'ridge-gecko'), false, 'nothing nearby');
  assert.equal(habitat.near(quiet, 'rare-frog'), false, 'threatened records are shifted, so never shared');
  const profiles = new Map([['ridge-gecko', flatProfile('ridge-gecko', 0.5)], ['rare-frog', flatProfile('rare-frog', 0.5)]]);
  const speciesGroup = new Map(species.map((s) => [s.id, s.group]));
  const threatened = new Set(['rare-frog']);
  const run = (spot, local = {}) => scoreSpot({ spot, groupModels, profiles, inputs: allGroups(perfect), date: '2026-12-15', local, herpTotal: 10, habitat, speciesGroup, threatened });
  const gecko = run(quiet).groups.geckos.species[0];
  assert.ok(gecko.inferred && gecko.presence === 0.58, `added from the route habitat at its rate, not discounted twice (${gecko.presence})`);
  const frog = (local) => run(quiet, local).groups.frogs.species[0];
  assert.equal(frog({ 'rare-frog': { allTime: 5, last90: 3 } }).presence, frog({}).presence, 'a shifted threatened record neither lifts nor lowers');
  assert.equal(frog({}).presenceBasis, 'obscured');
});

test('tidal water: frogs on a tidal zone count as occasional at most, salt-tolerant froglet excepted, and add no frog estimates', () => {
  // Made-up spot with one tidal zone.
  const spot = { id: 'made-up-estuary', methods: ['trail'], difficulty: { level: 'easy', distanceKm: 1, ascentM: 0, surface: 'track' },
    zones: [{ name: 'Mangrove creek', habitat: 'wetland-creek', tidal: true, targets: [
      { speciesId: 'tree-frog-a', group: 'frogs', likelihood: 'likely' },
      { speciesId: 'common-eastern-froglet', group: 'frogs', likelihood: 'likely' }] }] };
  const profs = new Map([['tree-frog-a', flatProfile('tree-frog-a', 0.3)], ['common-eastern-froglet', flatProfile('common-eastern-froglet', 0.3)]]);
  const run = (sp) => scoreSpot({ spot: sp, groupModels, profiles: profs, inputs: allGroups(perfect), date: '2026-12-15' }).groups.frogs.species;
  const tidal = run(spot);
  const fresh = run({ ...spot, zones: spot.zones.map((z) => ({ ...z, tidal: false })) });
  const get = (list, id) => list.find((s) => s.speciesId === id);
  assert.ok(get(tidal, 'tree-frog-a').presence < get(fresh, 'tree-frog-a').presence, 'a tree frog on salt water is capped');
  assert.equal(get(tidal, 'common-eastern-froglet').presence, get(fresh, 'common-eastern-froglet').presence, 'the froglet breeds in brackish water');
});

test('street runoff holds back the clean-water frogs only', () => {
  const spot = { id: 'made-up-urban-gully', methods: ['trail'], difficulty: { level: 'easy', distanceKm: 1, ascentM: 0, surface: 'track' },
    zones: [{ name: 'Gully', habitat: 'wet-forest-gully', targets: ['red-crowned-toadlet', 'tree-frog-a'].map((speciesId) => ({ speciesId, group: 'frogs', likelihood: 'likely' })) }] };
  const profs = new Map(['red-crowned-toadlet', 'tree-frog-a'].map((id) => [id, flatProfile(id, 0.3)]));
  const run = (runoff) => scoreSpot({ spot, groupModels, profiles: profs, inputs: allGroups(perfect), date: '2026-12-15', runoff }).groups.frogs.species;
  const get = (list, id) => list.find((s) => s.speciesId === id).presence;
  assert.ok(get(run(true), 'red-crowned-toadlet') < get(run(false), 'red-crowned-toadlet'));
  assert.equal(get(run(true), 'tree-frog-a'), get(run(false), 'tree-frog-a'));
});

test('the part of a walk beside houses gives no search time for bush species, and full time for garden ones', () => {
  const spot = { id: 'made-up-fence-line', methods: ['trail'], difficulty: { level: 'easy', distanceKm: 1, ascentM: 0, surface: 'track' },
    zones: [{ name: 'Gully', habitat: 'wet-forest-gully', targets: ['frog-a', 'frog-b'].map((speciesId) => ({ speciesId, group: 'frogs', likelihood: 'likely' })) }] };
  const profs = new Map(['frog-a', 'frog-b'].map((id) => [id, flatProfile(id, 0.3)]));
  const at = searchedShare([{ id: spot.id, options: [{ id: 'short', housesPct: 90 }, { id: 'all', housesPct: 25 }] }], [{ id: spot.id, options: [{ id: 'short', pick: 'short' }, { id: 'all', pick: 'main' }] }], [{ id: 'frog-b', gardens: true }]);
  const run = (searched, hours) => Object.fromEntries(scoreSpot({ spot, groupModels, profiles: profs, inputs: allGroups(perfect), date: '2026-12-15', hours, searched }).groups.frogs.species.map((s) => [s.speciesId, s.today]));
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, `${a} is not ${b}`);
  near(run(at(spot.id), 2)['frog-a'], run(null, 1.5)['frog-a']);
  near(run(at(spot.id), 2)['frog-b'], run(null, 2)['frog-b']);
  near(run(at('never-measured'), 2)['frog-a'], run(null, 2)['frog-a']);
});

test("Lucas's walks are a light input: a few walks move a rate well under two-fold, and blanks never lower a score", () => {
  const t = (found) => ({ speciesId: 'frog-a', group: 'frogs', presence: 0.9, p2: 0.3, exposure: 1, hours: 2, found });
  const four = calibrate([t(true), t(true), t(true), t(true)]);
  assert.ok(four.groups.frogs < 2, `four finds moved the rate to ${four.groups.frogs}`);
  const blanks = calibrate([t(false), t(false), t(false), t(false)]);
  const spot = { id: 'made-up-gully', methods: ['trail'], difficulty: { level: 'easy', distanceKm: 1, ascentM: 0, surface: 'track' },
    zones: [{ name: 'Gully', habitat: 'wet-forest-gully', targets: [{ speciesId: 'frog-a', group: 'frogs', likelihood: 'likely' }] }] };
  const profs = new Map([['frog-a', flatProfile('frog-a', 0.3)]]);
  const run = (calibration) => scoreSpot({ spot, groupModels, profiles: profs, inputs: allGroups(perfect), date: '2026-12-15', calibration }).groups.frogs.species[0];
  assert.equal(run(blanks).presence, run(null).presence, 'presence is never lowered by a walk');
  assert.equal(run(blanks).today, run(null).today, 'blank walks change nothing');
  assert.equal(run(four).today, run(null).today, 'walks move no score for now (Lucas, 27 Dec)');
});

test('rough weather box: gust range, storm and rain hours, read for the hour they fall', async () => {
  const { windowHours, roughLines } = await import('../../src/scoring/weather.js');
  const time = Array.from({ length: 24 }, (_, h) => `2026-12-24T${String(h).padStart(2, '0')}:00`);
  const om = (gust, code, rain) => ({
    hourly: { time, wind_gusts_10m: time.map((_, h) => (h === 22 ? gust : 20)), precipitation: time.map((_, h) => (h === 21 ? rain : 0)), weather_code: time.map((_, h) => (h === 20 ? code : 1)) },
    daily: { time: ['2026-12-24'], sunset: ['2026-12-24T20:06'] }
  });
  const hours = (o) => windowHours(o, '2026-12-24', { start: '20:00', end: '23:00' });
  assert.deepEqual(roughLines([hours(om(43, 1, 0)), hours(om(68, 95, 4))], 40), [
    "Wind: gusts of 43 to 68 km/h (safety limit 40). Strongest by hour: 20 from 8pm, 68 from 9pm, 20 from 10pm.",
    'Storms: likely 8pm to 9pm.',
    'Rain: up to 4 mm an hour, 8pm to 9pm.'
  ]);
  assert.deepEqual(roughLines([hours(om(20, 1, 0))], 40).at(-1), 'Rain: little or none.');
  assert.deepEqual(roughLines([], 40), []);
});

test('regions: habitat evidence never crosses from one far-off area to another', async () => {
  const { regionsOf, regionalPriors } = await import('../../src/scoring/habitat-prior.js');
  // Made-up fixed regions and spots.
  const regions = [
    { id: 'coast', reference: true, centre: { lat: -33.7, lng: 151.3 }, radiusKm: 40 },
    { id: 'hills', centre: { lat: -33.7, lng: 150.1 }, radiusKm: 30 }
  ];
  const spot = (id, lat, lng) => ({ id, location: { lat, lng }, zones: [{ name: 'Gully', habitat: 'wet-forest-gully', targets: [] }] });
  const spots = [spot('coast-a', -33.7, 151.1), spot('coast-b', -33.7, 151.3), spot('coast-c', -33.7, 151.5), spot('mountain', -33.7, 150.1)];
  const region = regionsOf(spots, regions);
  assert.equal(region.get('coast-a'), 'coast');
  assert.equal(region.get('coast-c'), 'coast');
  assert.equal(region.get('mountain'), 'hills');
  const records = new Map([['coast-a', { herpTotal: 150, local: { 'gully-frog': { allTime: 4 } } }]]);
  const priorFor = regionalPriors(spots, records, [{ id: 'gully-frog', group: 'frogs' }], { regions });
  assert.ok(priorFor(spots[1]).rate('wet-forest-gully', 'gully-frog') > 0);
  assert.equal(priorFor(spots[3]).rate('wet-forest-gully', 'gully-frog'), null);
});

test('regions: filling the gap between Sydney and the mountains never merges them (25 Dec)', async () => {
  const { regionsOf } = await import('../../src/scoring/habitat-prior.js');
  const regions = readJson('data/regional-profiles.json').regions;
  // Made-up spots every 10 km or so on the line from northern Sydney to Mount Wilson.
  const from = { lat: -33.72, lng: 151.12 };
  const to = { lat: -33.5, lng: 150.38 };
  const line = Array.from({ length: 8 }, (_, i) => ({ id: `step-${i}`, location: { lat: from.lat + ((to.lat - from.lat) * i) / 7, lng: from.lng + ((to.lng - from.lng) * i) / 7 } }));
  const ends = [{ id: 'home', location: from }, { id: 'village', location: to }];
  const before = regionsOf(ends, regions);
  const after = regionsOf([...ends, ...line], regions);
  assert.notEqual(after.get('home'), after.get('village'));
  assert.equal(after.get('home'), before.get('home'));
  assert.equal(after.get('village'), before.get('village'));
  assert.equal(after.get('village'), 'blue-mountains');
  assert.equal(after.get('home'), 'sydney');
});

test('thin country: habitat elsewhere fills a spot only with species whose range reaches it (26 Dec)', async () => {
  const { regionalPriors } = await import('../../src/scoring/habitat-prior.js');
  // Made-up regions, spots, records and ranges.
  const regions = [
    { id: 'coast', reference: true, centre: { lat: -33.7, lng: 151.3 }, radiusKm: 40 },
    { id: 'west', centre: { lat: -34.2, lng: 149.8 }, radiusKm: 35 }
  ];
  const gully = [{ name: 'Gully', habitat: 'wet-forest-gully', targets: [] }];
  const coast = [0, 1, 2, 3].map((i) => ({ id: `coast-${i}`, location: { lat: -33.7, lng: 151.2 + i * 0.05 }, zones: gully }));
  const far = { id: 'far', location: { lat: -34.2, lng: 149.8 }, zones: gully };
  const records = new Map(coast.map((s) => [s.id, { herpTotal: 150, local: { 'gully-frog': { allTime: 3 }, 'coast-frog': { allTime: 3 } } }]));
  const species = [{ id: 'gully-frog', group: 'frogs' }, { id: 'coast-frog', group: 'frogs' }];
  const ranges = [{ id: 'gully-frog', squares: [[-34.2, 149.8]] }, { id: 'coast-frog', squares: [[-33.8, 151.2]] }];
  const without = regionalPriors([...coast, far], records, species, { regions });
  assert.deepEqual(without(far).pool('wet-forest-gully'), [], 'no well-surveyed spots out west: nothing inferred');
  const priorFor = regionalPriors([...coast, far], records, species, { regions, ranges });
  assert.deepEqual(priorFor(far).pool('wet-forest-gully').map((x) => x.speciesId), ['gully-frog']);
  assert.ok(priorFor(far).rate('wet-forest-gully', 'gully-frog') > 0.3);
  assert.equal(priorFor(far).rate('wet-forest-gully', 'coast-frog'), null, 'out of its range');
  assert.deepEqual(priorFor(coast[0]).pool('wet-forest-gully'), without(coast[0]).pool('wet-forest-gully'), 'well-surveyed regions unchanged');
});

test('quiet country: an animal recorded a little further out counts for less, and blanks count only in range (1 Jan 2027)', async () => {
  const { regionalPriors, rangeKm, FAR_RANGE } = await import('../../src/scoring/habitat-prior.js');
  // Made-up regions, spots, records and ranges.
  const regions = [
    { id: 'coast', reference: true, centre: { lat: -33.7, lng: 151.3 }, radiusKm: 40 },
    { id: 'north', centre: { lat: -17, lng: 145.5 }, radiusKm: 40 },
    { id: 'west', centre: { lat: -34.1, lng: 149.5 }, radiusKm: 35 }
  ];
  const gully = [{ name: 'Gully', habitat: 'wet-forest-gully', targets: [] }];
  const coast = [0, 1, 2, 3].map((i) => ({ id: `coast-${i}`, location: { lat: -33.7, lng: 151.2 + i * 0.05 }, zones: gully }));
  const north = [0, 1, 2, 3].map((i) => ({ id: `north-${i}`, location: { lat: -17, lng: 145.4 + i * 0.05 }, zones: gully }));
  const far = { id: 'far', location: { lat: -34.1, lng: 149.5 }, zones: gully };
  const ids = ['near', 'further', 'furthest', 'beyond', 'rock'];
  const found = Object.fromEntries(ids.map((id) => [id, { allTime: 3 }]));
  const records = new Map([...coast.map((s) => [s.id, { herpTotal: 150, local: found }]), ...north.map((s) => [s.id, { herpTotal: 150, local: {} }])]);
  // Square middles: here, 22 km north, 37 km east and 67 km north of the quiet spot.
  const squares = { near: [-34.2, 149.4], further: [-34, 149.4], furthest: [-34.2, 149.8], beyond: [-33.6, 149.4], rock: [-34, 149.4] };
  const km = rangeKm(ids.map((id) => ({ id, squares: [squares[id]] })));
  assert.ok(km(far.location, 'near') < 1);
  assert.ok(km(far.location, 'further') > 20 && km(far.location, 'further') <= 30);
  assert.ok(km(far.location, 'furthest') > 30 && km(far.location, 'furthest') <= 40);
  assert.equal(km(far.location, 'beyond'), Infinity);
  const needs = new Map([['rock', { ground: 'rock', why: 'made up' }]]);
  const spots = [...coast, ...north, far];
  const all = regionalPriors(spots, records, ids.map((id) => ({ id, group: 'frogs' })), { regions, needs, ranges: ids.map((id) => ({ id, squares: [squares[id], [-33.8, 151.2]] })) });
  const at = all(far);
  const rate = (id) => at.rate('wet-forest-gully', id, true);
  // Recorded at 4 of the 4 surveyed spots in its range: 4.5 / 6 is 0.75, and a carried rate keeps 0.75 of what is over 0.3.
  assert.ok(Math.abs(rate('near') - (0.3 + 0.75 * 0.45)) < 1e-9, 'the far north, where it never lived, is not held against it');
  assert.ok(Math.abs(rate('further') / rate('near') - FAR_RANGE[1][1]) < 1e-9);
  assert.ok(Math.abs(rate('furthest') / rate('near') - FAR_RANGE[2][1]) < 1e-9);
  assert.equal(rate('beyond'), null);
  assert.equal(rate('rock'), null, 'its ground was never measured here, so it is not guessed at from further out');
  assert.equal(at.rate('wet-forest-gully', 'further'), null, 'one listed by hand keeps its own label');
  assert.deepEqual(at.pool('wet-forest-gully').map((x) => x.speciesId).sort(), ['further', 'furthest', 'near']);
  // The counts made before, from every spot, give the same answer.
  const again = regionalPriors([far], new Map(), ids.map((id) => ({ id, group: 'frogs' })), { regions, needs, everywhere: all.everywhere, ranges: ids.map((id) => ({ id, squares: [squares[id], [-33.8, 151.2]] })) });
  assert.equal(again(far).rate('wet-forest-gully', 'further', true), rate('further'));
});

test('ground and needs: a sandstone frog is never estimated on clay, and clay woodland is read from clay woodland (26 Dec)', async () => {
  const { regionalPriors, needsMet, groundClass } = await import('../../src/scoring/habitat-prior.js');
  // Made-up spots, records, geology and needs.
  const regions = [{ id: 'basin', reference: true, centre: { lat: -33.7, lng: 151.0 }, radiusKm: 60 }];
  const woods = [{ name: 'Woods', habitat: 'woodland-ridge', targets: [] }];
  const at = (id, i) => ({ id, location: { lat: -33.7, lng: 150.8 + i * 0.03 }, zones: woods });
  const rock = [0, 1, 2, 3].map((i) => at(`rock-${i}`, i));
  const clay = [4, 5, 6].map((i) => at(`clay-${i}`, i));
  const plain = at('plain', 7);
  const ground = (sandstonePct, clayPct) => ({ sandstonePct, rockPct: 0, sandPct: 0, clayPct, units: [] });
  const option = { freshM: 0, headwaters: { near: 0, nearClean: 0, wide: 0, wideClean: 0 } };
  const checks = [...rock.map((s) => ({ id: s.id, options: [option], ground: ground(100, 0) })), ...[...clay, plain].map((s) => ({ id: s.id, options: [option], ground: ground(0, 100) }))];
  const records = new Map([
    ...rock.map((s) => [s.id, { herpTotal: 150, local: { 'rock-toadlet': { allTime: 2 }, 'any-frog': { allTime: 2 } } }]),
    ...clay.map((s) => [s.id, { herpTotal: 150, local: { 'clay-frog': { allTime: 2 }, 'any-frog': { allTime: 2 } } }])
  ]);
  const species = ['rock-toadlet', 'clay-frog', 'any-frog'].map((id) => ({ id, group: 'frogs' }));
  const needs = new Map([['rock-toadlet', { ground: 'sandstone', why: 'made up' }]]);
  const priorFor = regionalPriors([...rock, ...clay, plain], records, species, { regions, checks, needs });
  const pool = priorFor(plain).pool('woodland-ridge').map((x) => x.speciesId).sort();
  assert.deepEqual(pool, ['any-frog', 'clay-frog'], 'clay woodland pool, and no sandstone frog');
  assert.equal(priorFor(plain).rate('woodland-ridge', 'rock-toadlet'), null);
  assert.ok(priorFor(plain).lacks('rock-toadlet'));
  assert.ok(priorFor(rock[0]).rate('woodland-ridge', 'rock-toadlet') > 0.5);
  assert.equal(groundClass(checks[0]), 'sandstone');
  assert.equal(groundClass({ id: 'x' }), null);
  assert.ok(needsMet({ ground: 'sandstone' }, { options: [option] }), 'no geology measured: unknown, never nothing here');
  assert.ok(!needsMet({ stream: true }, { options: [option] }));
  assert.ok(needsMet({ stream: true }, { options: [{ ...option, freshM: 40 }] }));
});
