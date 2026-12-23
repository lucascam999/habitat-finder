import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addTrackFix, coveredKm, findPoints, forecastMisses, gapCount, hourlyRows, lessons, localIso, localTime, metresToPath, nightDate,
  pastWeatherUrl, positionAt, stopsReached, surprises, timingFor, trackRuns, walkTimes, walkWindows
} from '../../src/walk-core.js';
import { distText, lookupBox, samplePath } from '../../src/walk-place.js';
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

test('review lines: weather, timing, missed stops, long shots, forecast misses', () => {
  const hour = Array(24).fill(0.05);
  hour[23] = 1; hour[0] = 1;
  const { startedAt, endedAt } = walkTimes('2026-12-20', '20:00', '22:00', later);
  const score = { groups: { snakes: { chance: 0.05, factors: [{ input: 'tempWindow', value: 14, x: 0.3 }] } }, species: { 'made-up-snake': { group: 'snakes', chance: 0.05 }, 'made-up-frog': { group: 'frogs', chance: 0.8 } } };
  const lines = lessons({
    log: { date: '2026-12-20', startedAt, endedAt, hours: 2, found: [{ speciesId: 'odd-gecko', how: 'seen' }], drawn: [{ mode: 'walk', path: [[-33.7, 151.1], [-33.705, 151.1]] }] },
    score, spot: { zones: [{ habitat: 'heath-rock', targets: [{ speciesId: 'made-up-snake', group: 'snakes' }] }] },
    stops: [{ n: 1, at: [-33.7, 151.1], title: 'Creekside stretch' }, { n: 2, at: [-33.8, 151.1], title: 'Rock walls' }],
    targets: ['made-up-snake'], profiles: new Map([['made-up-snake', { hour, records: { timed: 80 } }]]), name: (x) => x
  }).map((l) => l.text).join('\n');
  assert.match(lines, /14\u00b0 cut the chances for night snakes to 30% of ideal/);
  assert.match(lines, /made-up-snake is recorded most from about 11pm to 1am/);
  assert.match(lines, /Stop 2 not reached \(rock walls\)/);
  assert.match(lines, /odd-gecko was a long shot/);
  assert.deepEqual(surprises(score, []).missed.map((m) => m.id), ['made-up-frog']);
  assert.equal(timingFor({ hour, records: { timed: 5 } }, 0, 60), null); // too few records to say
  assert.deepEqual(forecastMisses({ tempWindow: 21, gustMax: 20 }, { tempWindow: 18, gustMax: 22 }), ['Cooler than forecast: 18\u00b0, not 21\u00b0']);
});

const walk = (n, extra = {}) => {
  const date = `2026-12-${String(n).padStart(2, '0')}`;
  return {
    id: `w${n}`, date, spotId: 's', method: 'walk', ...walkTimes(date, '20:00', '22:00', later),
    hourly: [{ hour: 20, temp: 20, rh: 80, rain: 0, gust: 10, moonUp: false, moonLit: 5 }], weather: { rain72: 0 },
    found: [{ speciesId: 'g', how: 'seen', count: 1, pts: [[-33.71234, 151.15678, null, 'placed']] }], notes: 'secret place',
    where: { mix: { 'woodland-ridge': 80, 'heath-rock': 20 }, creekNear: 10, creekMed: 200, roadNear: 0, samples: 40, finds: [{ speciesId: 'g', how: 'seen', at: null, via: 'placed', zone: 'heath-rock', creekM: 20, roadM: 300 }] },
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
  assert.doesNotMatch(text, /33\.7|151\.1|secret|"creekM"/);
  const schema = loadSchemas()['walk-logs'];
  const open = toSchemaRecord(log);
  assert.deepEqual(validate(open, schema.$defs.record, schema), []);
  assert.deepEqual([open.startTime, open.found[0].habitat, open.found[0].creekM], ['20:00', 'heath-rock', 20]);
  const kept = toSchemaRecord(log, { threatened: new Set(['g']) });
  assert.equal(kept.found[0].creekM, undefined);
  assert.doesNotMatch(JSON.stringify(kept), /33\.7|151\.1/);
});
