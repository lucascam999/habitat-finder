"""How much of a walk runs beside houses, and how far from the car the real bush starts.

Usage: python3 -I scripts/feasibility/houses.py [<spotId> ...]
(no ids = every spot). Prints a table. check.py runs the same measure and
saves it, and src/feasibility.js holds the limits. Needs pyarrow and shapely.

A home is a lot of 150 to 2,500 square metres on land zoned for housing (NSW
cadastre and planning zones) or any other building of 60 square metres or more
(Overture Maps). Both are needed: building maps miss houses under trees, and
lots miss farm houses and schools. Every 10 m along the route is counted as
beside houses when either is true:
- two or more homes are within 50 m, or one building of 1,500 square metres or more
  (a shopping centre, school or factory)
- it is in a strip: homes on both sides, 150 m or less apart across the track
The real bush starts at the first point with 150 m of track ahead clear of both.
Outside NSW the lots and housing land come from that state's maps (scripts/states).
"""
import importlib.util, json, math, runpy, subprocess, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as pfs
from shapely import wkb, transform
from shapely.geometry import LineString, shape
from shapely.ops import nearest_points, unary_union
from shapely.prepared import prep
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
RELEASE = runpy.run_path(str(ROOT / 'scripts' / 'overture.py'))['latest']()
LOTS = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Land_Parcel_Property_Theme/MapServer/8'
ZONES = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Planning/EPI_Primary_Planning_Layers/MapServer/2'
HOUSING = "SYM_CODE IN ('R1','R2','R3','R4','R5','C4','RU5')"
NOT_HOMES = {'shed', 'garage', 'garages', 'carport', 'roof', 'toilets', 'greenhouse', 'hut', 'barn'}
STEP, BESIDE_M, STRIP_M, CLEAR_M = 10, 50, 150, 150
BIG_M2 = 1500
PAD = 0.0025


def box_of(paths):
    pts = [p for path in paths for p in path]
    return (min(p[1] for p in pts) - PAD, min(p[0] for p in pts) - PAD, max(p[1] for p in pts) + PAD, max(p[0] for p in pts) + PAD)


def within(box):
    w, s, e, n = box
    return (pc.field('bbox', 'xmin') < e) & (pc.field('bbox', 'xmax') > w) & (pc.field('bbox', 'ymin') < n) & (pc.field('bbox', 'ymax') > s)


spec = importlib.util.spec_from_file_location('states', ROOT / 'scripts' / 'states' / 'states.py')
states = importlib.util.module_from_spec(spec)
spec.loader.exec_module(states)


def query(url, box, where, field):
    """Every feature in a box from a government map layer. Fails loudly: a gap would read as no houses."""
    extra, nsw = states.other(url, box, where)
    if not nsw: return extra
    out = []
    while True:
        q = urllib.parse.urlencode({'where': where, 'geometry': ','.join(map(str, box)), 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'outSR': 4326,
                                    'outFields': field, 'geometryPrecision': 6, 'resultOffset': len(out), 'resultRecordCount': 1000, 'f': 'geojson'})
        for attempt in range(5):
            try:
                with urllib.request.urlopen(f'{url}/query?{q}', timeout=60) as r:
                    page = json.load(r)
                if 'error' in page: raise OSError(page['error'])
                break
            except OSError:
                if attempt == 4: raise
                time.sleep(2 ** attempt)
        out += page['features']
        if len(page['features']) < 1000: return [f for f in out if f['geometry']] + extra


class Homes:
    """Homes around any walk. Make one and reuse it: opening the building map takes a few seconds."""

    def __init__(self, box):
        s3 = pfs.S3FileSystem(anonymous=True, region='us-west-2')
        data = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/theme=buildings/type=building/', filesystem=s3, format='parquet')

        def trim(piece):
            piece = piece.subset(within(box))
            return piece if piece.row_groups else None
        with ThreadPoolExecutor(32) as pool:
            self.pieces = [p for p in pool.map(trim, data.get_fragments(filter=within(box))) if p]

    def near(self, paths):
        """Shapes, in metres, of every home around these paths."""
        box = box_of(paths)
        k = [111320 * math.cos(math.radians((box[1] + box[3]) / 2)), 110574]
        metres = lambda g: transform(g, lambda a: a[:, :2] * k)
        lots = [metres(shape(f['geometry'])) for f in query(LOTS, box, 'shape_Area>150 AND shape_Area<4000', 'shape_Area')]
        zoned = prep(unary_union([metres(shape(f['geometry'])).buffer(0) for f in query(ZONES, box, HOUSING, 'SYM_CODE')]))
        lots = [g for g in lots if 150 <= g.area <= 2500 and zoned.contains(g.representative_point())]
        rows = []
        for piece in self.pieces:
            here = piece.subset(within(box))
            if here.row_groups: rows += here.to_table(filter=within(box), columns=['geometry', 'class']).to_pylist()
        buildings = [g for g in (metres(wkb.loads(r['geometry'])) for r in rows if r['class'] not in NOT_HOMES) if g.area >= 60]
        tree = STRtree(lots)
        homes = lots + [g for g in buildings if not len(tree.query(g.centroid, predicate='within'))]
        return k, homes, {n for n, g in enumerate(homes) if n >= len(lots) and g.area >= BIG_M2}


def opposite(a, b):
    return abs((a - b + math.pi) % (2 * math.pi) - math.pi) > math.radians(120)


def measure(path, k, homes, large=frozenset()):
    """{housesPct, bushStartM} for one walk. bushStartM is the whole length when the bush never starts."""
    line, tree = LineString([(lng * k[0], lat * k[1]) for lat, lng in path]), STRtree(homes)
    beside = []
    for i in range(int(line.length // STEP) + 1):
        p, seen, big = line.interpolate(i * STEP), [], False
        for j in tree.query(p, predicate='dwithin', distance=STRIP_M):
            d = homes[j].distance(p)
            c = homes[j].centroid if d < 1 else nearest_points(homes[j], p)[0]
            seen.append((d, math.atan2(c.y - p.y, c.x - p.x)))
            big = big or (d <= BESIDE_M and j in large)
        strip = len(seen) >= 4 and any(d + e <= STRIP_M and opposite(a, b) for n, (d, a) in enumerate(seen) for e, b in seen[n + 1:])
        beside.append(strip or big or sum(d <= BESIDE_M for d, _ in seen) >= 2)
    clear = next((i * STEP for i in range(len(beside)) if not any(beside[i:i + CLEAR_M // STEP])), None)
    return {'housesPct': round(100 * sum(beside) / len(beside)), 'bushStartM': round(line.length) if clear is None else clear}


def measure_all(routes):
    """{spot id: {option id: measure}} for the walks in these route records."""
    walks = {r['id']: [o for o in r.get('options', []) if o['mode'] == 'walk'] for r in routes}
    walks = {i: os for i, os in walks.items() if os}
    if not walks: return {}
    homes = Homes(box_of([o['path'] for os in walks.values() for o in os]))

    def one(options):
        k, near, large = homes.near([o['path'] for o in options])
        return {o['id']: measure(o['path'], k, near, large) for o in options}
    with ThreadPoolExecutor(6) as pool:
        return dict(zip(walks, pool.map(one, walks.values())))


if __name__ == '__main__':
    subprocess.run(['node', str(ROOT / 'scripts/records/sync.mjs')], check=True)  # data/routes.json, from records/
    todo = set(sys.argv[1:])
    routes = json.loads((ROOT / 'data' / 'routes.json').read_text())['routes']
    found = measure_all([r for r in routes if not todo or r['id'] in todo])
    for i, options in sorted(found.items(), key=lambda kv: -max(m['housesPct'] for m in kv[1].values())):
        for o, m in options.items(): print(f"{m['housesPct']:4d}% beside houses, real bush from {m['bushStartM']:5d} m  {i} / {o}")
