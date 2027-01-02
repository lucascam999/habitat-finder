import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canHear, hoursBetween, logId, logsToCsv, nextHow, readStore, spotTargets, toSchemaRecord, weatherLine, writeStore } from '../../src/log-core.js';
import { validate } from '../../src/validate.js';
import { loadSchemas } from './helpers.js';

test('tap cycle: not found, heard, seen, back to not found', () => {
  assert.equal(nextHow(undefined), 'heard');
  assert.equal(nextHow('heard'), 'seen');
  assert.equal(nextHow('seen'), undefined);
  // Snakes, lizards and turtles are never heard. One logged as heard before this can still be changed.
  assert.deepEqual([nextHow(undefined, false), nextHow('seen', false), nextHow('heard', false)], ['seen', undefined, 'seen']);
  assert.deepEqual(['frog', 'snake', 'lizard', 'turtle'].map((taxon) => canHear({ taxon })), [true, false, false, false]);
});

test('spot targets are unique, best likelihood wins, frogs first', () => {
  const spot = { zones: [
    { targets: [{ speciesId: 'b', group: 'snakes', likelihood: 'occasional' }, { speciesId: 'a', group: 'frogs', likelihood: 'possible' }] },
    { targets: [{ speciesId: 'b', group: 'snakes', likelihood: 'likely' }] }
  ] };
  assert.deepEqual(spotTargets(spot).map((t) => [t.speciesId, t.likelihood]), [['a', 'possible'], ['b', 'likely']]);
  assert.deepEqual(spotTargets(undefined), []);
});

test('hours round to a quarter, clamp to 0.25 to 12', () => {
  assert.equal(hoursBetween('2026-12-19T09:00:00Z', '2026-12-19T10:40:00Z'), 1.75);
  assert.equal(hoursBetween('2026-12-19T09:00:00Z', '2026-12-19T09:01:00Z'), 0.25);
});

test('log ids are unique per date and spot', () => {
  assert.equal(logId('2026-12-19', 'x', new Set()), '2026-12-19-x');
  assert.equal(logId('2026-12-19', 'x', new Set(['2026-12-19-x', '2026-12-19-x-2'])), '2026-12-19-x-3');
});

test('weather line is plain and skips missing values', () => {
  assert.equal(weatherLine({ tempWindow: 21.6, rhWindow: 88, rain24: 0, gustMax: 18.2, moonlight: 0.41 }), '22°, 88% humidity, dry 24 h, gusts 18 km/h, moonlight 41%');
  assert.equal(weatherLine({ tempWindow: 20, moonlight: 0.08 }, true), '20°'); // a day walk has no moon
  assert.equal(weatherLine({ tempWindow: null, rain24: 3.2 }), '3.2 mm rain in 24 h');
  assert.equal(weatherLine(null), '');
});

test('calibration export matches the walk-logs schema exactly', () => {
  const schema = loadSchemas()['walk-logs'];
  const record = toSchemaRecord({
    id: '2026-12-19-darri-track', date: '2026-12-19', spotId: 'darri-track', hours: 2, method: 'walk',
    found: [{ speciesId: 'red-crowned-toadlet', how: 'heard', at: '2026-12-19T10:00:00Z' }, { speciesId: 'broad-tailed-gecko', how: 'seen', count: 1 }],
    targets: [], modelVersion: 'pending', weather: { tempWindow: 20 }, startedAt: 'x', endedAt: 'y', notes: 'n'
  });
  assert.deepEqual(validate(record, schema.$defs.record, schema), []);
  assert.equal(record.weatherNote, '20°');
  assert.equal('startedAt' in record, false);
});

test('CSV lists seen, heard and blanks, and quotes commas', () => {
  const csv = logsToCsv([{ date: '2026-12-19', spotId: 's', method: 'walk', hours: 2, found: [{ speciesId: 'a', how: 'seen', count: 2 }], otherFinds: 'Owl, echidna', source: 'app' }], {
    spotName: () => 'Spot', speciesName: (id) => id.toUpperCase(), targetsFor: () => ['a', 'b']
  });
  const [head, row] = csv.trim().split('\n');
  assert.equal(head, 'date,spot,method,hours,seen,heard,blanks,other animals,weather,notes,source');
  assert.equal(row, '2026-12-19,Spot,walk,2,A x2,,B,"Owl, echidna",,,app');
});

test('storage helpers survive broken JSON and blocked storage', () => {
  const broken = { getItem: () => '{nope', setItem: () => { throw new Error('full'); }, removeItem: () => {} };
  assert.deepEqual(readStore(broken, 'k', []), []);
  assert.equal(writeStore(broken, 'k', [1]), false);
});

import { addFix, toGpx, trackKm } from '../../src/log-core.js';

test('GPS track keeps fixes 10 m apart, drops inaccurate ones, measures km', () => {
  const pts = [];
  assert.equal(addFix(pts, -33.7, 151.1, 5, 't1'), true);
  assert.equal(addFix(pts, -33.70001, 151.1, 5, 't2'), false); // about 1 m
  assert.equal(addFix(pts, -33.701, 151.1, 80, 't3'), false); // poor accuracy
  assert.equal(addFix(pts, -33.709, 151.1, 5, 't4'), true); // about 1 km
  assert.equal(trackKm(pts), 1);
  const gpx = toGpx({ date: '2026-12-19', track: pts }, 'Darri & co');
  assert.match(gpx, /<trkpt lat="-33.709" lon="151.1"><time>t4<\/time><\/trkpt>/);
  assert.match(gpx, /Darri &amp; co 2026-12-19/);
});
