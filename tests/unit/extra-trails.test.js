import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

test('every job that measures walks fetches the trails OpenStreetMap lacks, or walks on them would look unmapped', () => {
  for (const f of ['area-shortlist.yml', 'upkeep.yml']) assert.match(read(`.github/workflows/${f}`), /scripts\/trails\/get\.sh/, f);
});

// The unit job on GitHub has no map libraries, so this one runs where the map scripts can.
const canRun = spawnSync('python3', ['-I', '-c', 'import numpy, pyarrow, shapely']).status === 0;
test('an extra trail shares a corner with each line it meets, and one that is not public is refused', { skip: !canRun && 'needs numpy, pyarrow and shapely' }, () => {
  const out = JSON.parse(execFileSync('python3', ['-I', '-c', `
import json, os, runpy, sys, tempfile
import pyarrow as pa, pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import LineString
d = tempfile.mkdtemp(); os.environ['TRAILS'] = d
extra = runpy.run_path(sys.argv[1])
KX, KY = 111320 * 0.8386705679454239, 110574
line = lambda *c: wkb.dumps(LineString([(150 + x / KX, -33 + y / KY) for x, y in c]))
def row(i, g, public, trust='high'):
    b = wkb.loads(g).bounds
    return {'id': i, 'name': i, 'type': 'track', 'public': public, 'cars': 'no', 'source': 's', 'sourceUrl': 'u', 'licence': 'l', 'sourceDate': '', 'trust': trust, 'xmin': b[0], 'ymin': b[1], 'xmax': b[2], 'ymax': b[3], 'geometry': g}
rows = [row('made up', line((0, 20), (0, 500)), 'unknown'), row('shut', line((-100, 300), (-20, 300), (-20, 600)), 'no'), row('far', line((9000, 0), (9000, 90)), 'yes'), row('named', line((-250, 0), (-250, -200)), 'unknown', 'medium'), row('grown over', line((50, 0), (50, 400)), 'yes', 'low')]
pq.write_table(pa.Table.from_pylist(rows), d + '/trails-NSW.parquet')
street = {'names': None, 'class': 'residential', 'subclass': None, 'access_restrictions': None, 'speed_limits': None, 'geometry': line((-300, 0), (300, 0))}
got = extra['join']([street], (149.99, -33.01, 150.01, -32.99))
print(json.dumps([[r.get('extra', {}).get('id'), r['access_restrictions'], list(wkb.loads(r['geometry']).coords)] for r in got]))
`, new URL('../../scripts/trails/extra.py', import.meta.url).pathname], { encoding: 'utf8' }));
  assert.deepEqual(out.map((r) => r[0]), [null, 'made up', 'shut', 'named']);
  const [street, trail, shut] = out;
  assert.equal(street[2].length, 4);
  assert.deepEqual(trail[2][0], street[2][2]);
  assert.deepEqual(shut[1], [{ access_type: 'denied', when: null }]);
});
