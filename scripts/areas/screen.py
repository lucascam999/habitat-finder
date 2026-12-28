"""Where in Australia is there public bush with tracks or quiet roads, and how much of it have we searched?

Usage: python3 -I scripts/areas/screen.py measure <squares.json>

A first look at the whole country, half a degree (about 50 km) at a time, to decide where the area finder runs next.
For every square: hectares of public conservation land, km of walking track and vehicle track on it, km of quiet public
road, and the spots already live. No limit is applied and nothing is left out: a square with little public land and
many roads is a place for road cruises, not an empty one.

- public land: CAPAD 2024 (DCCEEW, CC BY 4.0), without private land, plus protected areas and forests with a name on
  OpenStreetMap (Overture Maps, ODbL), which holds most state forests.
- tracks and roads: OpenStreetMap through Overture. Remote tracks are often missing there.
"""
import importlib.util, json, math, subprocess, sys, time, urllib.parse, urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as pfs
import shapely
from shapely import STRtree
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[2]
CAPAD = 'https://services1.arcgis.com/gtRkYQyUQLMTM1uS/arcgis/rest/services/CAPAD2024_terrestrial_ExcSensitive_incGAZ_YEAR_20250117/FeatureServer/0/query'
SIZE, BLOCK = 0.5, 4  # degrees in a square; degrees read at once
WALK, WHEELS = ['path', 'footway', 'steps', 'bridleway'], ['track']
QUIET = ['secondary', 'tertiary', 'unclassified']


def module(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def sound(g):
    try: return shapely.make_valid(g)
    except shapely.GEOSException: return shapely.make_valid(g, method='structure', keep_collapsed=False)


def capad(box):
    out = []
    while True:
        q = {'where': "GOVERNANCE IN ('G','J')", 'outFields': 'NAME,TYPE', 'geometry': ','.join(map(str, box)), 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'outSR': 4326,
             'maxAllowableOffset': 0.0005, 'geometryPrecision': 5, 'orderByFields': 'FID', 'resultOffset': len(out), 'resultRecordCount': 500, 'f': 'geojson'}
        for i in range(5):
            try:
                with urllib.request.urlopen(CAPAD, urllib.parse.urlencode(q).encode(), timeout=120) as r: d = json.load(r)
                if 'error' in d: raise OSError(d['error'])
                break
            except (OSError, ValueError):
                if i == 4: raise
                time.sleep(2 ** i)
        out += d['features']
        if not d['features'] or not (d.get('exceededTransferLimit') or (d.get('properties') or {}).get('exceededTransferLimit')): break
    return [sound(shape(f['geometry'])) for f in out if f['geometry']]


def rows(release, path, box, cols, extra):
    f, (w, s, e, n) = pc.field, box
    near = (f('bbox', 'xmin') < e) & (f('bbox', 'xmax') > w) & (f('bbox', 'ymin') < n) & (f('bbox', 'ymax') > s)
    d = ds.dataset(f'overturemaps-us-west-2/release/{release}/{path}/', filesystem=pfs.S3FileSystem(anonymous=True, region='us-west-2'), format='parquet')
    return d.to_table(filter=near & extra, columns=cols)


def block(job):
    """Every square in one block, read together."""
    release, box, coast = job
    w, s, e, n = box
    f = pc.field
    with ThreadPoolExecutor(3) as pool:
        parks = pool.submit(capad, box)
        named = pool.submit(rows, release, 'theme=base/type=land_use', box, ['names', 'class', 'subtype', 'geometry'], f('subtype').isin(['protected', 'managed']) | f('class').isin(['forest']))
        ways = pool.submit(rows, release, 'theme=transportation/type=segment', box, ['class', 'geometry'], f('class').isin(WALK + WHEELS + QUIET))
        parks, named, ways = parks.result(), named.result(), ways.result()
    names = [(x or {}).get('primary') for x in named['names'].to_pylist()]
    osm = [sound(g) for g, k in zip(shapely.from_wkb(np.asarray(named['geometry'].to_pylist(), object)), names) if k and g.geom_type in ('Polygon', 'MultiPolygon')] if len(named) else []
    land = np.array([sound(g) for g in shapely.simplify([g for g in parks + osm if not g.is_empty], 0.0005)], object) if parks or osm else np.array([])
    tree = STRtree(land)
    lines = shapely.from_wkb(np.asarray(ways['geometry'].to_pylist(), object)) if len(ways) else np.array([], object)
    kind = np.asarray(ways['class'].to_pylist(), str)
    k = 111.32 * math.cos(math.radians((s + n) / 2))
    size = shapely.length(shapely.transform(lines, lambda a: a[:, :2] * [k, 110.574])) if len(lines) else np.array([])
    mid = shapely.line_interpolate_point(lines, 0.5, normalized=True) if len(lines) else np.array([])
    xy = shapely.get_coordinates(mid) if len(lines) else np.zeros((0, 2))
    on = np.zeros(len(lines), bool)
    if len(lines) and len(land): on[np.unique(tree.query(mid, predicate='intersects')[0])] = True
    out = []
    for i in range(round((e - w) / SIZE)):
        for j in range(round((n - s) / SIZE)):
            x, y = w + i * SIZE, s + j * SIZE
            here = (xy[:, 0] >= x) & (xy[:, 0] < x + SIZE) & (xy[:, 1] >= y) & (xy[:, 1] < y + SIZE)
            square = shapely.box(x, y, x + SIZE, y + SIZE)
            hit = tree.query(square, predicate='intersects') if len(land) else []
            area = shapely.union_all([g.intersection(square) for g in land[hit]]).intersection(coast).area * k * 110.574 * 100 if len(hit) else 0
            km = lambda m: round(float(size[here & m].sum()), 1)
            if not coast.intersects(square): continue
            r = {'at': [round(y + SIZE / 2, 2), round(x + SIZE / 2, 2)], 'publicHa': round(area), 'walkKm': km(np.isin(kind, WALK) & on), 'trackKm': km(np.isin(kind, WHEELS) & on), 'roadKm': km(np.isin(kind, QUIET))}
            if r['publicHa'] or r['roadKm']: out.append(r)
    return out


def main(out):
    states = module('states', 'scripts/states/states.py')
    release = module('overture', 'scripts/overture.py').latest()
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    land = shapely.union_all(list(states.borders().values()))
    boxes = [(x, y, x + BLOCK, y + BLOCK) for x in range(112, 156, BLOCK) for y in range(-44, -8, BLOCK)]
    boxes = [b for b in boxes if land.intersects(shapely.box(*b))]
    squares = []
    with ThreadPoolExecutor(4) as pool:
        for n, got in enumerate(pool.map(block, [(release, b, land.intersection(shapely.box(*b))) for b in boxes]), 1):
            squares += got
            print(n, 'of', len(boxes), 'blocks,', len(squares), 'squares', flush=True)
    live = defaultdict(lambda: [0, 0])
    for s in json.loads((ROOT / 'data' / 'spots.json').read_text())['spots']:
        key = tuple(math.floor(s['location'][k] / SIZE) for k in ('lat', 'lng'))
        live[key][s['id'].find('cruise') >= 0] += 1
    for q in squares:
        q['state'] = states.state_of(q['at'][1], q['at'][0])
        q['live'] = sum(live.get(tuple(math.floor(v / SIZE) for v in q['at']), [0, 0]))
    Path(out).write_text(json.dumps({'schemaVersion': 1, 'about': 'scripts/areas/screen.py', 'sizeDeg': SIZE, 'squares': squares}, separators=(',', ':')))
    print(sum(q['live'] for q in squares), 'live spots placed')


if __name__ == '__main__':
    main(sys.argv[2])
