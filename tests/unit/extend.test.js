import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';

// The unit job on GitHub has no map libraries, so this one runs where the map scripts can.
const canRun = spawnSync('python3', ['-I', '-c', 'import numpy, pyarrow, shapely']).status === 0;
test('a trail cut in pieces counts as one, and is a loop only when it meets the walk in two places', { skip: !canRun && 'needs numpy, pyarrow and shapely' }, () => {
  const out = JSON.parse(execFileSync('python3', ['-I', '-c', `
import json, runpy, sys
from shapely import LineString, MultiLineString
x = runpy.run_path(sys.argv[1])
walk = LineString([(0, 0), (1000, 0)])
a, b, far = LineString([(100, 25), (100, 300)]), LineString([(105, 310), (700, 300), (700, 25)]), LineString([(5000, 0), (5000, 900)])
print(json.dumps([sorted(map(len, x['joined']([a, b, far]))), len(x['meets'](walk, MultiLineString([a, b]))), len(x['meets'](walk, a)), len(x['meets'](walk, far))]))
`, new URL('../../scripts/areas/extend.py', import.meta.url).pathname], { encoding: 'utf8' }));
  assert.deepEqual(out, [[1, 2], 2, 1, 0]);
});
