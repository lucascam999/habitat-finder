// The daily check of forecasts against real weather stations (scripts/weather-check). Reports and places are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../../scripts/weather-check', import.meta.url));
const py = (code) => JSON.parse(execFileSync('python3', ['-I', '-B', '-c', `import sys, json, math; sys.path.insert(0, ${JSON.stringify(DIR)})\n${code}`], { encoding: 'utf8' }));
const parse = (text) => py(`from readings import parse\nfrom datetime import datetime\nprint(json.dumps({' '.join(k): [None if x != x else round(x, 1) for x in v] for k, v in parse(${JSON.stringify(text)}, datetime(2027, 1, 2, 4, 6)).items()}))`);

test('a station report gives temperature, humidity and steady wind', () => {
  // Wind in knots (4 after the hour), and what follows 333 is the day's low, not the temperature now.
  assert.deepEqual(parse('SMAU01 AMMC 020400\r\r\nAAXX 02044\r\r\n94001 46/// /0705 10199 20106 333 20098=\r\r\n94002 46/// /2510 11021 21035='), {
    '94001 2027-01-02T04': [19.9, 55, 9.3], '94002 2027-01-02T04': [-2.1, 90.1, 18.5]
  });
});

test('wind in metres a second, a missing wind, and a report from just before midnight', () => {
  assert.deepEqual(parse('AAXX 01231\n95001 46/// /0703 10100 20100=\n95002 46/// ///// 10100='), {
    '95001 2027-01-01T23': [10, 100, 10.8], '95002 2027-01-01T23': [10, null, null]
  });
});

test('only Australian stations with a temperature are kept', () => {
  assert.deepEqual(parse('AAXX 02044\n72001 46/// /0705 10199 20106=\n94003 46/// /0705 NIL=\n94004 NIL='), {});
});

test('the app\'s mix in the check is the app\'s own: ICON wind left out, AI forecasts at night only', () => {
  const mix = py(`from score import app_mix
m = lambda t, w: {'temp': [t] * 2, 'humid': [50.0] * 2, 'wind': [w] * 2, 'gust': [20.0] * 2}
b = app_mix({'ECMWF': m(20.0, 10.0), 'ICON': m(20.0, 90.0), 'UK': m(20.0, 20.0), 'AICON': m(25.0, 0.0), 'AIFS': m(25.0, 0.0), 'GFS': m(99.0, 0.0)}, [21.0, 12.0])
print(json.dumps([b['temp'], b['wind']]))`);
  assert.deepEqual(mix, [[22, 20.5], [15, 15]]);
});

test('every station has a place in Australia, a height, a state and a kind', () => {
  const list = JSON.parse(readFileSync(`${DIR}/stations.json`, 'utf8'));
  assert.ok(list.length > 500);
  assert.equal(new Set(list.map((s) => s[0])).size, list.length);
  for (const [id, lat, lng, height, state, kind] of list) {
    assert.ok(/^9[45]\d{3}$/.test(id) && lat > -44.5 && lat < -9 && lng > 112 && lng < 155 && height > -20 && height < 2230, id);
    assert.ok(['NSW', 'ACT', 'QLD', 'VIC', 'SA', 'WA', 'NT', 'TAS'].includes(state), id);
    assert.ok(['Coast', 'Inland', 'Dry country', 'Mountains', 'Tropics'].includes(kind), id);
  }
});

const numpy = spawnSync('python3', ['-I', '-c', 'import numpy']).status === 0;
test('a better mix is called only when it is really better', { skip: !numpy && 'needs numpy' }, () => {
  const sure = (good) => py(`import numpy as np
from common import MODELS
from report import better_mix
r = np.random.default_rng(3); n = 40 * 50
t = {'day': np.repeat([f'2027-01-{i:02d}' if i < 32 else f'2027-02-{i - 31:02d}' for i in range(1, 41)], 50)}
for m in MODELS: t[m + ' temp'] = r.normal(0, 1.5, n)
t['app temp'] = ${good ? "r.normal(0, 1.5, n)" : "np.mean([t[m + ' temp'] for m in MODELS], 0)"}
print(json.dumps(bool(better_mix(t, 'temp')['sure'])))`);
  assert.equal(sure(true), true);
  assert.equal(sure(false), false);
});

test('a mix that only suits one kind of place, and a steady lean in one, are both found', { skip: !numpy && 'needs numpy' }, () => {
  const got = py(`import numpy as np, tempfile, pathlib
import report
from common import MODELS, stations, write_rows
r = np.random.default_rng(5); d = pathlib.Path(tempfile.mkdtemp())
some = [s for k in ('Coast', 'Inland', 'Dry country', 'Tropics', 'Mountains') for s in [s for s in stations() if s[5] == k][:12]]
who = ['app', *MODELS]
head = ['station', 'part', 'lead', 'real gusty', 'real light', *(f'{w} {q}' for w in who for q in ('temp', 'humid', 'wind', 'gust'))]
for day in range(1, 41):
    rows = []
    for s in some:
        e = {m: r.normal(0, 1.5) for m in MODELS}
        if s[5] == 'Tropics': e['GFS'] = r.normal(0, 0.2)
        if s[5] == 'Mountains': e = {m: x * 0.5 - 1.5 for m, x in e.items()}
        e['app'] = np.mean([e[m] for m in MODELS])
        rows.append([s[0], 'evening', '1', '', '1', *(x for w in who for x in (f'{e[w]:.2f}', '', '', '10'))])
    write_rows(d / 'scores' / f"2027-{1 if day < 32 else 2:02d}-{day if day < 32 else day - 31:02d}.csv.gz", [head, *rows])
import contextlib, io
with contextlib.redirect_stdout(io.StringIO()): report.write(d, d / 'issue.md')
print(json.dumps((d / 'issue.md').read_text()))`);
  assert.match(got, /Tropics: temperature, evening, 1 day ahead: GFS misses/);
  assert.match(got, /Mountains: temperature, evening, 1 day ahead: the app keeps reading 1\.\d+ C too low/);
  assert.doesNotMatch(got, /(Coast|Inland|Dry country):/);
});

test('stations that report every 6 hours still get an afternoon and an evening, in every state', () => {
  const none = py(`from common import PARTS, stations
print(json.dumps([[s[0], p] for s in stations() for p in ('afternoon', 'evening') if not any(round(h + s[2] / 15) % 24 in PARTS[p] for h in (0, 6, 12))]))`);
  assert.deepEqual(none, []);
});
