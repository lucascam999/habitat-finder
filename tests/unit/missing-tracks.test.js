// The official tracks OpenStreetMap lacks (scripts/own-map/missing.py), on made-up lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const python = (code) => spawnSync('python3', ['-I', '-c', code], { encoding: 'utf8', cwd: new URL('../..', import.meta.url).pathname });
const ready = python('import geopandas, shapely').status === 0;

test('only what OpenStreetMap lacks is added, joined to the track it meets', { skip: !ready && 'needs geopandas' }, () => {
  const run = python(`
import importlib.util, json, sys
import numpy as np, shapely
for name in ('official', 'missing'):
    spec = importlib.util.spec_from_file_location(name, f'scripts/own-map/{name}.py')
    sys.modules[name] = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sys.modules[name])
m = sys.modules['missing']
y = 256 * 2458.0  # about Sydney
dot = float(m.metres(y))
line = lambda *p: shapely.LineString([(9e5 + a / dot, y + b / dot) for a, b in p])
osm = [line((0, 0), (2000, 0))]
m.OLD = shapely.STRtree(osm), np.array(osm, dtype=object)
official = [
    (0, line((0, 40), (2000, 40))),       # the same track, drawn 40 m off
    (0, line((1000, 30), (1000, 900))),   # a side track that stops short of it
    (1, line((1010, 60), (1010, 900))),   # the side track again, on a second map
    (0, line((1500, 10), (1500, 60))),    # too short to matter
    (0, line((0, 0), (600, 0), (600, 700))),  # half on the mapped track, half new
]
m.WAYS = official
box = shapely.total_bounds([l for _, l in official])
out = m.pieces((list(range(len(official))), tuple(box)))
print(json.dumps([[i, round(g.length * dot), round(min(g.distance(o) for o in osm) * dot, 1)] for i, g in out]))
`);
  assert.equal(run.status, 0, run.stderr);
  const got = JSON.parse(run.stdout);
  assert.deepEqual(got.map(([i]) => i).sort(), [1, 4]);
  for (const [i, metres, gap] of got) {
    assert.equal(gap, 0, 'it reaches the mapped track');
    const want = i === 1 ? 900 : 700;
    assert.ok(Math.abs(metres - want) < 30, `piece ${i} is ${metres} m`);
  }
});

test('a track is trusted by who mapped it and what the photo shows', { skip: python('import geopandas, shapely, scipy, requests, PIL').status !== 0 && 'needs geopandas, scipy, requests and pillow' }, () => {
  const run = python(`
import importlib.util, json
import pandas as pd
spec = importlib.util.spec_from_file_location('photos', 'scripts/own-map/photos.py')
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)
rows = [('path', True, 'nsw-parks', None, ''), ('track', False, 'nsw-fire-trails', None, ''), ('track', False, 'nsw-fire-trails', None, 'not seen'),
        ('track', False, 'nsw-fire-trails', None, 'part'), ('track', False, 'nsw', None, ''), ('track', False, 'nsw', None, 'seen'), ('track', True, 'qld-park-roads', None, 'not seen')]
print(json.dumps(p.judge(pd.DataFrame(rows, columns=['type', 'sure', 'src', 'name', 'photo'])).tolist()))
`);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), ['high', 'medium', 'low', 'medium', 'low', 'high', 'medium']);
});
