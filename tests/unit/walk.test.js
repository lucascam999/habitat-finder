import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CUT, addTrackFix, coveredKm, cutTrack, findPoints, forecastMisses, gapCount, hourlyRows, forDay, localIso, localTime, metresToPath, nearestOnTrack, nightDate,
  pastWeatherUrl, pinFinds, positionAt, rubOut, rubTrack, stopsReached, surprises, weatherSpan, timingFor, trackPieces, trackRuns, trimmedTimes, walkTimes, walkWindows, withoutDrive
} from '../../src/walk-core.js';
import { readFileSync } from 'node:fs';
import { besideTrack } from '../../src/walk-place.js';
import { joinThree, threeUrl } from '../../src/walk-conditions.js';
import { sinceSunset, tagText, tap, microExport, microOf } from '../../src/microhabitat.js';
import { heightText, terrain } from '../../src/terrain.js';
import { creeksOf, distText, fireAt, lookupBox, samplePath } from '../../src/walk-place.js';
import { addFromInat, onWalk, slimObs, walkOf, walkSightings } from '../../src/inat-walks.js';
import { findPatterns, handover, walkRow } from '../../src/walk-patterns.js';
import { toGpx, toSchemaRecord } from '../../src/log-core.js';
import { forecastUrl } from '../../src/scoring/weather.js';
import { validate } from '../../src/validate.js';
import { loadSchemas } from './helpers.js';
import { fakeForecastBody } from '../e2e/fake-forecast.js';

const later = Date.parse('2027-06-01T00:00:00Z');
const at = (s) => new Date(Date.parse('2026-12-20T10:00:00Z') + s * 1000).toISOString();

test('Sydney times, in daylight saving and standard time', () => {
  assert.equal(localIso('2026-12-23', '21:10'), '2026-12-23T10:10:00.000Z');
  assert.equal(localIso('2026-06-23', '21:10'), '2026-06-23T11:10:00.000Z');
  assert.equal(localTime('2026-12-23T13:30:00Z'), '00:30');
  assert.equal(nightDate('2026-12-23T13:30:00Z'), '2026-12-23'); // 12:30am on the 24th
  assert.equal(nightDate('2026-12-23T20:30:00Z'), '2026-12-24'); // 7:30am
});

test('start and finish: past midnight, both after midnight, and bad input', () => {
  assert.deepEqual(walkTimes('2026-12-23', '22:30', '00:45', later), { startedAt: '2026-12-23T11:30:00.000Z', endedAt: '2026-12-23T13:45:00.000Z', hours: 2.25 });
  assert.equal(walkTimes('2026-12-23', '00:30', '02:00', later).startedAt, '2026-12-23T13:30:00.000Z');
  assert.deepEqual(walkTimes('2026-12-23', '', '', later), {});
  assert.match(walkTimes('2026-12-23', '21:00', '', later).error, /both/);
  assert.match(walkTimes('2026-12-23', '21:00', '21:00', later).error, /same/);
  assert.match(walkTimes('2026-12-23', '21:00', '20:00', later).error, /12 hours/);
  assert.match(walkTimes('2026-12-23', '21:00', '22:00', Date.parse('2026-12-23T10:30:00Z')).error, /still to come/);
});

test('a track marks GPS dropouts and jumps, but not standing still', () => {
  const t = [];
  const fix = (lat) => ({ lat, lng: 151.1, accuracy: 5 });
  assert.equal(addTrackFix(t, fix(-33.7), at(0)), true);
  assert.equal(addTrackFix(t, { ...fix(-33.71), accuracy: 90 }, at(5)), false);
  addTrackFix(t, fix(-33.70045), at(600), at(590)); // stood still 10 min with GPS running
  assert.equal(gapCount(t), 0);
  addTrackFix(t, fix(-33.7025), at(1200), at(600)); // phone locked for 10 min
  assert.equal(gapCount(t), 1);
  addTrackFix(t, fix(-33.7125), at(1203), at(1200)); // 1.1 km in 3 s
  assert.equal(gapCount(t), 2);
  assert.equal(coveredKm({ track: t }).walk, 0.1); // jumps are not counted as ground covered
  assert.equal((toGpx({ date: 'x', track: t }, 'n').match(/<trkseg>/g)).length, 3);
});

test('weak GPS keeps a rough point a minute, once it moved further than it could be wrong', () => {
  const t = [];
  const fix = (lat, accuracy) => ({ lat, lng: 151.1, accuracy });
  addTrackFix(t, fix(-33.7, 80), at(0));
  assert.deepEqual(t, [[-33.7, 151.1, at(0), 0, 80]]);
  assert.equal(addTrackFix(t, fix(-33.7005, 80), at(70), at(65)), false); // 56 m, inside its own error
  assert.equal(addTrackFix(t, fix(-33.701, 80), at(30), at(25)), false); // 111 m, but too soon
  assert.equal(addTrackFix(t, fix(-33.701, 80), at(90), at(85)), true);
  assert.equal(addTrackFix(t, fix(-33.702, 101), at(200), at(195)), false);
  assert.equal(gapCount(t), 0);
  assert.equal((toGpx({ date: 'x', track: t }, 'n').match(/<trkseg>/g)).length, 1);
});

test('GPS speed splits walking from driving, ignoring a short burst', () => {
  const t = [];
  let lat = -33.7;
  for (let i = 0; i < 20; i++) { lat -= 0.0001; t.push([lat, 151.1, at(i * 15)]); } // 0.7 m/s
  for (let i = 20; i < 40; i++) { lat -= 0.002; t.push([lat, 151.1, at(i * 15)]); } // 15 m/s
  assert.deepEqual(trackRuns(t).map((r) => r.mode), ['walk', 'drive']);
  const burst = t.slice(0, 20).map((p, i) => (i > 9 ? [p[0] - 0.001, p[1], p[2]] : p));
  assert.deepEqual(trackRuns(burst).map((r) => r.mode), ['walk']);
  const km = coveredKm({ drawn: [{ mode: 'drive', path: [[-33.7, 151.1], [-33.709, 151.1]] }] });
  assert.deepEqual(km, { walk: 0, drive: 1, estimate: true });
});

/** 20 points on foot, then 20 by car with a wait at a red light, all due south. */
function walkThenDrive() {
  const t = [];
  let [lat, s] = [-33.7, 0];
  for (let i = 0; i < 20; i++) { lat -= 0.0002; s += 30; t.push([lat, 151.1, at(s)]); }
  for (let i = 0; i < 20; i++) { lat -= 0.002; s += 15; t.push([lat, 151.1, at(s)]); if (i === 9) { lat -= 0.0002; s += 90; t.push([lat, 151.1, at(s)]); } }
  return t;
}

test('the eraser takes the part of a line it goes over, and leaves the rest as it was', () => {
  const path = [[-33.7, 151.1], [-33.71, 151.1]]; // one straight 1.1 km
  assert.equal(rubOut(path, [[-33.705, 151.2], [-33.706, 151.2]], 50), null);
  const left = rubOut(path, [[-33.705, 151.099], [-33.705, 151.101]], 50);
  assert.equal(left.length, 2);
  assert.deepEqual([left[0][0], left[1].at(-1)], path);
  const gone = 1112 - coveredKm({ drawn: left.map((p) => ({ mode: 'walk', path: p })) }).walk * 1000;
  assert.ok(gone > 50 && gone < 200, `${gone} m gone`);
  assert.deepEqual(rubOut(path, path, 50), []);
  assert.equal(rubOut(path, [[-33.7, 151.1]], 50).length, 1); // an end only
});

test('a rubbed out track keeps its times, and the cut is no GPS dropout', () => {
  const t = walkThenDrive();
  assert.equal(rubTrack(t, [[-33.9, 151.1]], 50), t);
  const left = rubTrack(t, [t[10]], 30);
  assert.equal(trackPieces(left).length, 2);
  assert.equal(left.filter((p) => p[3] === CUT).length, 1);
  assert.equal(gapCount(left), 0);
  assert.ok(left.every((p, i) => !i || Date.parse(p[2]) > Date.parse(left[i - 1][2])));
  assert.deepEqual(rubTrack(t, t, 50), []);
  // A real dropout further along stays one; the point after it may be rough.
  const gappy = t.map((p, i) => (i === 15 ? [...p, 1, 80] : p));
  assert.equal(gapCount(rubTrack(gappy, [t[5]], 30)), 1);
  assert.deepEqual(rubTrack(gappy, t.slice(0, 15), 30)[0].length > 3 ? rubTrack(gappy, t.slice(0, 15), 30)[0][3] : 0, 0);
});

test('the driving comes off in one go, red lights too, and a tap cuts the track there', () => {
  const t = walkThenDrive();
  const foot = withoutDrive(t);
  assert.deepEqual(trackRuns(foot).map((r) => r.mode), ['walk']);
  assert.ok(Math.abs(foot.length - 20) <= 1, `${foot.length} points`);
  assert.deepEqual(withoutDrive(foot), foot);
  const there = [...foot, ...t.slice(20).map((p) => p), ...foot.map((p, i) => [p[0] - 0.05, p[1], at(3000 + i * 30), ...(i ? [] : [1])])];
  const both = withoutDrive(there);
  assert.equal(trackPieces(both).length, 2);
  assert.equal(gapCount(both), 0);

  const near = nearestOnTrack(t, [(t[4][0] + t[5][0]) / 2, 151.1001]);
  assert.equal(near.i, 4);
  assert.ok(near.m < 12);
  const [a, b] = [cutTrack(t, near, 'before'), cutTrack(t, near, 'after')];
  assert.deepEqual([a.length, b.length], [6, t.length - 4]);
  assert.equal(a.at(-1)[2], b[0][2]);
  assert.equal(b[0].length, 3);
});

test('a track cut at an end offers the new times, and finds along it keep their place', () => {
  const t = walkThenDrive();
  const log = { startedAt: at(0), endedAt: t.at(-1)[2], track: t, found: [{ speciesId: 'x', how: 'seen', at: t[30][2] }, { speciesId: 'y', how: 'seen', pts: [[1, 2]] }] };
  const foot = withoutDrive(t);
  assert.deepEqual(trimmedTimes(log, foot), { startedAt: at(0), endedAt: foot.at(-1)[2], hours: 0.25 });
  assert.equal(trimmedTimes(log, rubTrack(t, [t[10]], 30)), null); // only the middle
  assert.equal(trimmedTimes({ ...log, endedAt: t[15][2] }, foot), null); // he had set it right already
  assert.equal(trimmedTimes(log, []), null);
  const found = pinFinds(log);
  assert.deepEqual(found[0].pts, [[t[30][0], 151.1, t[30][2], 'gps']]);
  assert.equal(found[1], log.found[1]);
});

test('finds sit where they were tapped, else where the track was at the time', () => {
  const track = [[-33.7, 151.1, at(0)], [-33.701, 151.1, at(100)], [-33.72, 151.1, at(900), 1]];
  assert.deepEqual(positionAt(track, at(50)).map((x) => Number(x.toFixed(6))), [-33.7005, 151.1]);
  assert.equal(positionAt(track, at(500)), null); // inside a gap: no guess
  const pts = findPoints({ track, found: [{ speciesId: 'a', how: 'seen', at: at(50) }, { speciesId: 'b', how: 'seen', pts: [[-33.8, 151.2, null, 'placed']] }, { speciesId: 'c', how: 'heard' }] });
  assert.deepEqual(pts.map((p) => [p.speciesId, p.via]), [['a', 'gps'], ['b', 'placed']]);
});

test('distances, samples and stops reached', () => {
  const path = [[-33.7, 151.1], [-33.71, 151.1]];
  assert.ok(Math.abs(metresToPath([-33.705, 151.101], path) - 92.5) < 1);
  assert.equal(samplePath(path, 100).length, 12);
  const { reached, missed } = stopsReached([{ n: 1, at: [-33.702, 151.1001] }, { n: 2, at: [-33.73, 151.1] }], [{ path }]);
  assert.deepEqual([reached[0].n, missed[0].n], [1, 2]);
  assert.equal(distText(37, 'gps'), 'about 35 m');
  assert.equal(distText(37, 'placed'), 'about 40 m');
  assert.equal(distText(400), 'over 400 m');
});

test('the creek and road lookup box is rounded and never centres on a find', () => {
  assert.deepEqual(lookupBox([[-33.71234, 151.15678]]), [151.15, -33.72, 151.17, -33.7]);
  assert.equal(lookupBox([[-33.7, 151.1], [-33.9, 151.1]]), null);
});

test('hourly weather covers the hours out, past midnight too', () => {
  const om = JSON.parse(fakeForecastBody('https://x/?latitude=-33.7&longitude=151.1'));
  const date = om.daily.time[8];
  const { startedAt, endedAt } = walkTimes(date, '22:30', '00:45', Infinity);
  const rows = hourlyRows(om, date, startedAt, endedAt, { lat: -33.7, lng: 151.1 });
  assert.deepEqual(rows.map((r) => r.hour), [22, 23, 24]);
  const i = om.hourly.time.indexOf(`${date}T22:00`);
  assert.equal(rows[0].temp, om.hourly.temperature_2m[i]);
  assert.equal(rows[0].gust, om.hourly.wind_gusts_10m[i + 1]);
  const w = walkWindows(date, startedAt, endedAt, 20 * 60 + 5);
  assert.deepEqual([w.night.start, w.night.end, w.dusk], ['22:30', '24:45', null]);
});

test('older nights come from the weather archive', () => {
  const url = forecastUrl(-33.7, 151.1);
  assert.match(pastWeatherUrl(url, '2026-12-01', '2026-12-24'), /api\.open-meteo\.com\/v1\/forecast.*past_days=34/);
  assert.match(pastWeatherUrl(url, '2026-06-01', '2026-12-24'), /archive-api\.open-meteo\.com\/v1\/archive.*start_date=2026-05-22&end_date=2026-06-02/);
});

test('likely but not found, timing with too few records, and forecast misses', () => {
  const hour = Array(24).fill(0.05);
  const score = { groups: {}, species: { 'made-up-snake': { group: 'snakes', chance: 0.05 }, 'made-up-frog': { group: 'frogs', chance: 0.8 }, 'made-up-skink': { group: 'dusk', chance: 0.7 } } };
  assert.deepEqual(surprises(score, [], { day: true }).missed.map((m) => m.id), ['made-up-skink']);
  assert.deepEqual(surprises(score, []).missed.map((m) => m.id), ['made-up-frog']);
  assert.equal(timingFor({ hour, records: { timed: 5 } }, 0, 60), null); // too few records to say
  assert.deepEqual(forecastMisses({ tempWindow: 21, gustMax: 20 }, { tempWindow: 18, gustMax: 22 }), ['Cooler than forecast: 18\u00b0, not 21\u00b0']);
});

test('a day walk shows day reptiles only, and anything found anyway', () => {
  const score = { any: 0.9, groups: { frogs: { chance: 0.9 }, dusk: { chance: 0.6 }, snakes: { chance: 0.1 } }, species: { f: { group: 'frogs', chance: 0.9 }, d: { group: 'dusk', chance: 0.6 }, s: { group: 'snakes', chance: 0.1 } } };
  assert.deepEqual(Object.keys(forDay(score, []).species), ['d']);
  assert.deepEqual(Object.keys(forDay(score, []).groups), ['dusk']);
  assert.deepEqual(Object.keys(forDay(score, [{ speciesId: 's', how: 'seen' }]).groups), ['dusk', 'snakes']);
  assert.equal(forDay(null, []), null);
});

test('on a fire trail the bush at its edge counts, and a wide clearing stays cleared', () => {
  const gap = (half) => ([, lng]) => (Math.abs(lng) * 111195 > half ? 'woodland-ridge' : null);
  assert.ok(besideTrack([0, 0], gap(6)));
  assert.deepEqual(besideTrack([0, 0.001], gap(6)), [0, 0.001]);
  assert.equal(besideTrack([0, 0], gap(60)), null);
});

test('each pin is one animal, and a find with one pin keeps its count', () => {
  const at = (speciesId) => ({ speciesId, via: 'gps', at: null });
  const micro = microOf({ date: '2026-12-20', found: [{ speciesId: 'a', how: 'seen', count: 2 }, { speciesId: 'b', how: 'seen', count: 3 }], where: { finds: [at('a'), at('a'), at('b')] } }, null);
  assert.deepEqual(micro.map((m) => m.count), [1, 1, 3]);
});

test('height contours give elevation, slope, aspect and place on the slope', () => {
  // A made-up hillside falling east, 2 m of height every 20 m, crest to floor over 300 m.
  const m = 1 / 111195;
  const lines = [];
  for (let k = 0; k <= 15; k++) lines.push({ elevation: 100 - 2 * k, line: [[-300 * m, k * 20 * m], [300 * m, k * 20 * m]] });
  const t = terrain(lines);
  const mid = t.at([0, 150 * m]);
  assert.deepEqual([mid.elevM, mid.slope, mid.faces, mid.land], [85, 6, 'east', 'mid']);
  assert.equal(t.at([0, 5 * m]).land, 'ridge');
  assert.equal(t.at([0, 295 * m]).land, 'gully');
  assert.equal(t.wallM([0, 150 * m]), null);
  assert.equal(terrain([]).at([0, 0]), null);
  assert.match(heightText(mid, 'gps'), /about 85 m, give or take 2/);
  const cliff = terrain([...Array(9)].map((_, k) => ({ elevation: 50 + 2 * k, line: [[-300 * m, k * 2 * m], [300 * m, k * 2 * m]] })));
  assert.equal(cliff.wallM([0, 5 * m]), 0);
});

test('creeks carry stream order and tide; a creek outside the file has neither', () => {
  const f = (id, x) => ({ properties: { topoid: id, hydroname: 'MADE UP', perenniality: 2 }, geometry: { type: 'LineString', coordinates: [[x, -33.7], [x, -33.71]] } });
  const streams = { box: [150, -34, 152, -33], order: { 3: [2] }, unknown: [3], tidal: [2] };
  const c = creeksOf({ features: [f(1, 151), f(2, 151.01), f(3, 151.02), f(4, 155)] }, streams);
  assert.deepEqual(c.map((x) => [x.order, x.kind]), [[1, 'fresh'], [3, 'tidal'], [null, 'fresh'], [null, null]]);
  assert.equal(c[0].name, 'Made Up');
  const sq = (y) => ({ properties: { FireYear: y, Label: `${y}` }, geometry: { type: 'Polygon', coordinates: [[[151, -34], [152, -34], [152, -33], [151, -33], [151, -34]]] } });
  assert.deepEqual(fireAt([sq(1), sq(2)], [-33.5, 151.5]), { last: '2', count: 2 });
  assert.equal(fireAt([sq(1)], [-33.5, 153]), null);
  assert.equal(fireAt(null, [0, 0]), undefined);
});

test('light at a find, and the quick taps', () => {
  assert.ok(Math.abs(sinceSunset('2026-12-23T11:00:00Z', -33.72, 151.12) - 115) <= 3); // Sydney sunset about 8:05pm
  assert.ok(sinceSunset('2026-12-23T08:50:00Z', -33.72, 151.12) < 0);
  assert.equal(sinceSunset('2026-12-23T02:00:00Z', -33.72, 151.12), null);
  let t = tap({}, 'substrate', 'rock-face');
  t = tap(tap(t, 'substrate', 'crevice'), 'heightBand', 'under-1m');
  assert.equal(tagText(t), 'Rock face or wall, Rock crevice, Under 1 m');
  assert.deepEqual(tap(tap(tap(t, 'heightBand', 'under-1m'), 'substrate', 'rock-face'), 'substrate', 'crevice'), {});
});

test('real stream file: sizes and tide are filled in', () => {
  const s = JSON.parse(readFileSync(new URL('../../data/streams.json', import.meta.url)));
  assert.ok(s.source && s.built && s.box.length === 4);
  assert.ok(Object.keys(s.order).every((k) => k > 1) && s.order[2].length > 1000 && s.tidal.length > 500);
});

const walk = (n, extra = {}) => {
  const date = `2026-12-${String(n).padStart(2, '0')}`;
  return {
    id: `w${n}`, date, spotId: 's', method: 'walk', ...walkTimes(date, '20:00', '22:00', later),
    hourly: [{ hour: 20, temp: 20, rh: 80, rain: 0, gust: 10, moonUp: false, moonLit: 5 }], weather: { rain72: 0 },
    found: [{ speciesId: 'g', how: 'seen', count: 1, pts: [[-33.71234, 151.15678, null, 'placed']] }], notes: 'secret place',
    where: { mix: { 'woodland-ridge': 80, 'heath-rock': 20 }, creekNear: 10, creekMed: 200, roadNear: 0, samples: 40, finds: [{ speciesId: 'g', how: 'seen', at: null, via: 'placed', zone: 'heath-rock', creekM: 20, roadM: 300, community: 'Rare Heath', land: { elevM: 87, slope: 12, faces: 'east', land: 'gully' } }] },
    ...extra
  };
};

test('patterns compare finds with the ground covered, and say how much is behind them', () => {
  const rows = [1, 2, 3].map((n) => walkRow(walk(n), { groupOf: () => 'geckos' }));
  const p = findPatterns(rows, { targets: ['late'], name: () => 'Late Snake', timing: () => ({ best: [23, 25] }) });
  assert.equal(p.enough, false); // 3 walks: ideas only
  const text = (xs) => xs.map((x) => `${x.text} [${x.basis}]`).join('\n');
  assert.match(text(p.habits), /done by 10pm\. Late Snake is recorded past that/);
  assert.match(text(p.habits), /None of your walks followed real rain/);
  assert.match(text(p.habits), /80% of the ground you cover is woodland and ridge/);
  assert.match(text(p.found), /Geckos: 100% of finds were in heath and rock, which was 20% of the ground you covered\. \[3 placed finds over 3 walks\]/);
  assert.match(text(p.found), /within 50 m of a creek, against 10% of the ground/);
  // Finds that only mirror the ground are no pattern.
  const same = [1, 2, 3].map((n) => walkRow(walk(n, { where: { mix: { 'heath-rock': 100 }, finds: walk(1).where.finds } }), { groupOf: () => 'geckos' }));
  assert.deepEqual(findPatterns(same).found, []);
  assert.deepEqual(findPatterns([]).habits, []);
});

test('nothing that leaves the phone carries a position, a line or a note', () => {
  const log = walk(1, { track: [[-33.71234, 151.15678, at(0)], [-33.713, 151.157, at(60)]], drawn: [{ mode: 'walk', path: [[-33.71234, 151.15678]] }], targets: [], modelVersion: 'v', source: 's' });
  const text = handover([walkRow(log, { groupOf: () => 'geckos' })], { threatened: new Set(['g']) });
  assert.match(text, /"habitat":"heath-rock"/);
  assert.doesNotMatch(text, /Rare Heath|elevM|gully"/);
  assert.doesNotMatch(text, /33\.7|151\.1|secret|"creekM"/);
  const schema = loadSchemas()['walk-logs'];
  const micro = (t) => (l, id) => microOf(l, { lat: -33.71, lng: 151.15 }).filter((m) => m.speciesId === id).map((m) => microExport(m, { threatened: t }));
  const open = toSchemaRecord(log, { micro: micro(false) });
  assert.deepEqual(validate(open, schema.$defs.record, schema), []);
  assert.deepEqual([open.found[0].micro[0].elevM, open.found[0].micro[0].landform], [85, 'gully']);
  assert.deepEqual([open.startTime, open.found[0].habitat, open.found[0].creekM], ['20:00', 'heath-rock', 20]);
  const kept = toSchemaRecord(log, { threatened: new Set(['g']), micro: micro(true) });
  assert.deepEqual(validate(kept, schema.$defs.record, schema), []);
  assert.doesNotMatch(JSON.stringify(kept), /elevM|Rare Heath/);
  assert.equal(kept.found[0].creekM, undefined);
  assert.doesNotMatch(JSON.stringify(kept), /33\.7|151\.1/);
});

test('own iNaturalist sightings match by time and place, and wait until he adds them', () => {
  const log = { ...walk(1), drawn: [{ mode: 'walk', path: [[-33.71, 151.15], [-33.712, 151.15]] }] };
  const o = (id, up, x = {}) => ({ id, on: '2026-12-01', at: '2026-12-01T21:00:00+11:00', lat: -33.711, lng: 151.1502, acc: 10, hidden: false, photo: null, ...x, taxon: { id, rank: 'species', name: `T${id}`, common: `T${id}`, up, threatened: false, introduced: false, ...x.taxon } });
  assert.equal(onWalk(o(1, []), log), 'yes');
  assert.equal(onWalk(o(1, [], { at: '2026-12-01T12:00:00+11:00' }), log), null);
  assert.equal(onWalk(o(1, [], { at: null }), log), null);
  assert.equal(onWalk(o(1, [], { lat: -33.75 }), log), null);
  assert.equal(onWalk(o(1, [], { lat: -33.75, hidden: true }), log), 'maybe'); // public place is scrambled
  assert.equal(onWalk(o(1, []), { ...log, startedAt: undefined, endedAt: undefined }), 'maybe');
  const cache = { counts: { 20: 900, 21: 4, 22: 4 }, obs: [o(10, [500]), o(20, [355675]), o(21, [355675]), o(22, [355675], { taxon: { introduced: true } }), o(23, [], { taxon: { threatened: true } }), o(24, [26036]), o(25, [26036]), o(26, [3])] };
  const list = [{ taxonId: 500, why: 'Night hunter' }];
  const species = new Map([[24, 'g'], [25, 'other-gecko']]); // g is already logged
  const s = walkSightings(log, cache, { list, speciesByTaxon: species });
  assert.deepEqual(s.others, []);
  assert.deepEqual(s.waiting.map((x) => [x.id, x.why]), [[10, 'Night hunter'], [21, 'Only 4 records within 30 km'], [23, 'Threatened species'], [20, null], [22, null], [26, null]]); // notable first
  assert.deepEqual(s.herps.map((x) => x.speciesId), ['other-gecko']);
  assert.deepEqual(s.more, []);
  const again = walkSightings(log, cache, { list, speciesByTaxon: species, picks: { 10: 'remove', 26: 'add', 25: 'remove' } });
  assert.deepEqual([again.others, again.more, again.waiting].map((l) => l.map((x) => x.id)), [[26], [10], [21, 23, 20, 22]]);
  assert.deepEqual(walkSightings({ ...log, id: 'w' }, cache, { list, speciesByTaxon: species, walkOf: { 21: 'w' }, walks: [{ log: { ...log, id: 'w' } }] }).others.map((x) => x.id), [21]); // said to be from this walk
  assert.deepEqual(again.herps, []);
  assert.equal(slimObs({ id: 1, captive: true, taxon: {} }), null);
});

test('two walks the same night: GPS settles it, then the times, else it waits on both', () => {
  // Made-up trails 2 km apart that meet at the south end.
  const base = { date: '2026-12-01', found: [], targets: [], hours: 2 };
  const west = { log: { ...base, id: 'west' }, loc: { lat: -33.70, lng: 151.15 }, trails: [[[-33.69, 151.15], [-33.71, 151.15], [-33.72, 151.16]]] };
  const east = { log: { ...base, id: 'east' }, loc: { lat: -33.70, lng: 151.17 }, trails: [[[-33.69, 151.17], [-33.71, 151.17], [-33.72, 151.16]]] };
  const o = (x) => ({ id: 1, at: '2026-12-01T21:00:00+11:00', lat: -33.70, lng: 151.1501, acc: 10, hidden: false, taxon: { id: 1, up: [3], common: 'Owl' }, ...x });
  const both = [west, east];
  assert.equal(walkOf(o(), both).id, 'west');
  assert.equal(walkOf(o({ lng: 151.1698 }), both).id, 'east');
  // Where the trails meet, or with a scrambled position, nobody can tell.
  assert.deepEqual(walkOf(o({ lat: -33.7199, lng: 151.16 }), both).pending.sort(), ['east', 'west']);
  assert.deepEqual(walkOf(o({ hidden: true }), both).pending.sort(), ['east', 'west']);
  // Unless both walks have times and only one was under way.
  const timed = [{ ...west, log: { ...west.log, startedAt: '2026-12-01T19:30:00+11:00', endedAt: '2026-12-01T20:40:00+11:00' } }, { ...east, log: { ...east.log, startedAt: '2026-12-01T20:50:00+11:00', endedAt: '2026-12-01T22:00:00+11:00' } }];
  assert.equal(walkOf(o({ hidden: true }), timed).id, 'east');
  // One walk that night, but well off its trails: ask rather than assume.
  assert.deepEqual(walkOf(o({ lng: 151.17 }), [west]), { pending: ['west'] });
  // His choice wins, and "neither" clears it. A deleted walk's choice is forgotten.
  assert.equal(walkOf(o(), both, 'east').id, 'east');
  assert.equal(walkOf(o(), both, 'none'), null);
  assert.equal(walkOf(o(), both, 'gone').id, 'west');

  const cache = { counts: {}, obs: [o({ lat: -33.7199, lng: 151.16 })] };
  const list = [{ taxonId: 3, why: 'Night hunter' }];
  const see = (w, walkOf = {}) => walkSightings(w.log, cache, { walks: both, walkOf, list });
  for (const w of both) { assert.equal(see(w).others.length, 0); assert.equal(see(w).pending.length, 1); }
  assert.equal(see(east, { 1: 'east' }).others.length, 1);
  assert.deepEqual([see(west, { 1: 'east' }).others.length, see(west, { 1: 'east' }).pending.length], [0, 0]);
});

test('Update from iNaturalist: counts, calls, later uploads and renamed sightings', () => {
  const log = { ...walk(1), found: [{ speciesId: 'tapped', how: 'heard' }], drawn: [{ mode: 'walk', path: [[-33.71, 151.15], [-33.712, 151.15]] }] };
  const at = (m) => `2026-12-01T21:${m}:00+11:00`;
  const o = (id, taxon, x = {}) => ({ id, on: '2026-12-01', at: at(10 + id), lat: -33.711, lng: 151.1502, acc: 10, hidden: false, photo: null, grade: 'needs_id', ...x, taxon: { id: taxon, rank: 'species', name: `T${taxon}`, common: `T${taxon}`, up: [26036], ...x.taxon } });
  const species = new Map([[1, 'tapped'], [2, 'gecko'], [3, 'frog'], [4, 'snake'], [5, 'other']]);
  const see = (l, obs, picks = {}) => walkSightings(l, { obs, counts: {} }, { speciesByTaxon: species, picks });
  const obs = [o(1, 1), o(2, 2), o(3, 2), o(4, 3, { sound: true }), o(5, 4, { hidden: true }), o(6, 99, { taxon: { rank: 'genus' } }), o(7, 5)];
  const s = see(log, obs, { 7: 'remove' });
  assert.deepEqual(s.toAdd.map((x) => x.id), [2, 3, 4, 5]); // not the one he tapped himself, nor the one he took off
  assert.deepEqual(s.unnamed.map((x) => [x.id, x.exact]), [[6, false]]);
  assert.deepEqual(s.toAdd.filter((x) => x.wait).map((x) => x.id), [4]); // a call nobody has agreed on waits for the button
  // Nor is it up for "Add" in the Log until someone agrees.
  const agreed = obs.map((x) => (x.id === 4 ? { ...x, grade: 'research' } : x));
  assert.deepEqual([see(log, obs), see(log, agreed)].map((r) => r.herps.some((x) => x.speciesId === 'frog')), [false, true]);
  const found = addFromInat(log.found, s.toAdd);
  assert.deepEqual(found.map((f) => [f.speciesId, f.how, f.count, f.guess, f.pts?.length, f.inat]), [
    ['tapped', 'heard', undefined, undefined, undefined, undefined], ['gecko', 'seen', 2, undefined, 2, [2, 3]],
    ['frog', 'heard', undefined, undefined, 1, [4]], ['snake', 'seen', 1, undefined, undefined, [5]]]); // a hidden place gives no pin
  assert.equal(log.found.length, 1);
  // Again with nothing new, then with one more upload and one renamed.
  assert.deepEqual(see({ ...log, found }, obs, { 7: 'remove' }).toAdd, []);
  const later = see({ ...log, found }, [...obs.filter((x) => x.id !== 3), o(3, 4), o(8, 2)], { 7: 'remove' });
  assert.deepEqual(addFromInat(found, later.toAdd).slice(1).map((f) => [f.speciesId, f.count, f.pts?.length, f.inat]), [['gecko', 2, 2, [2, 8]], ['frog', undefined, 1, [4]], ['snake', 2, 1, [5, 3]]]);
  // The only sighting behind a find renamed: the find goes with it.
  assert.deepEqual(addFromInat([{ speciesId: 'gecko', how: 'seen', count: 1, inat: [2], tags: { a: 1 } }], [{ id: 2, speciesId: 'snake', at: at(12), pt: null }]).map((f) => [f.speciesId, f.count, f.tags]), [['snake', 1, { a: 1 }]]);
});

test('the weather of a walk runs from lowest to highest, with no moon by day', () => {
  const rows = [{ temp: 18.3, rh: 56, rain: 0, wind: 7.7, gust: 27, moonUp: true, moonLit: 30 }, { temp: 22.1, rh: 44, rain: 0.2, wind: 15.1, gust: 43.2, moonUp: true, moonLit: 30 }];
  assert.equal(weatherSpan(rows, true), '18\u00b0 to 22\u00b0, 44% to 56% humidity, wind 8 to 15 km/h, gusts 27 to 43 km/h, 0.2 mm of rain');
  assert.match(weatherSpan(rows), /moon up, 30% lit$/);
  assert.equal(weatherSpan([{ temp: 20, rain: 0 }], true), '20\u00b0, no rain');
});

test('a walk further back is read from three forecasts, joined the way the shared one is', () => {
  const url = new URL(threeUrl(pastWeatherUrl('https://api.open-meteo.com/v1/forecast?latitude=-33.5', '2026-12-20', '2027-01-02'), '2026-12-20'));
  assert.deepEqual([url.searchParams.get('start_date'), url.searchParams.get('end_date'), url.searchParams.get('past_days')], ['2026-12-10', '2026-12-21', null]);
  assert.equal(threeUrl('https://archive-api.open-meteo.com/v1/archive?latitude=1', '2026-01-01'), null);
  const each = (key, e, i, u) => ({ [`${key}_ecmwf_ifs`]: e, [`${key}_icon_seamless`]: i, [`${key}_ukmo_seamless`]: u });
  const om = { utc_offset_seconds: 39600,
    hourly: { time: ['2026-12-20T13:00', '2026-12-20T22:00'], ...each('temperature_2m', [20, 14], [21, 15], [22, 16]), ...each('relative_humidity_2m', [50, 80], [53, 80], [56, 80]), ...each('precipitation', [0, 0], [0.3, 0], [0, 0]),
      ...each('wind_speed_10m', [10, 4], [1, 1], [14, null]), ...each('wind_gusts_10m', [20, 10], [30, 10], [40, 10]), ...each('cloud_cover', [40, 0], [90, 0], [90, 0]), ...each('weather_code', [1, 1], [2, 2], [3, 3]) },
    daily: { time: ['2026-12-20'], ...each('temperature_2m_min', [12], [13], [14]), ...each('precipitation_sum', [0], [3], [0]), ...each('sunset', ['2026-12-20T20:05'], ['x'], ['x']) } };
  const got = joinThree(om, 150.4);
  assert.deepEqual(got.hourly.temperature_2m, [21.5, 15]); // half a degree warmer by day only
  assert.deepEqual([got.hourly.wind_speed_10m, got.hourly.wind_gusts_10m, got.hourly.cloud_cover], [[12, 4], [34.5, 11.5], [40, 0]]);
  assert.deepEqual([got.hourly.precipitation[0], got.daily.sunset[0], got.daily.precipitation_sum[0]], [0.1, '2026-12-20T20:05', 1]);
  // The two AI forecasts count for the temperature at night only; one alone still helps.
  const ai = (extra) => joinThree({ ...om, hourly: { ...om.hourly, ...extra } }, 150.4).hourly;
  const aicon = { temperature_2m_dwd_aicon_global_native: [30, 17], relative_humidity_2m_dwd_aicon_global_native: [10, 10] };
  assert.deepEqual(ai({ ...aicon, temperature_2m_ecmwf_aifs025_single: [30, 18] }).temperature_2m, [21.5, 16]);
  assert.deepEqual([ai(aicon).temperature_2m, ai(aicon).relative_humidity_2m], [[21.5, 15.5], [53, 80]]);
  assert.match(url.searchParams.get('models'), /^ecmwf_ifs,icon_seamless,ukmo_seamless,dwd_aicon_global_native,ecmwf_aifs025_single$/);
  assert.equal(joinThree({ hourly: { time: [], temperature_2m: [] } }, 150), null);
});
