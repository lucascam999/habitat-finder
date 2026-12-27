"""How much of each walk is within reach of fresh water, for frogs.

Usage: python3 -I scripts/spot-habitat/water.py <cacheDir> [<spotId> ...]
(no ids = every spot). check.py calls water() too, for the spots it checks.

For every route option: the share of the line within 100 m and within 300 m
of fresh water, meaning any of
- a mapped creek or river (NSW Water Theme HydroLine) not in tidal water
  (DCCEEW Estuaries, the same test as scripts/streams/build.py);
- a mapped lake, pond, dam or swamp (HydroArea water bodies) not in tidal water;
- freshwater wetland in the app's vegetation tiles (zone wetland-creek; the
  map keeps saltmarsh and mangrove apart).
Soaks and seeps too small for any map are missed, so the scores treat these
as a floor, never as proof of no water.

Sources: NSW Water Theme (NSW Spatial Services, CC BY 4.0), DCCEEW Estuaries,
the app's habitat tiles (NSW vegetation maps).
"""
import hashlib, importlib.util, json, math, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from shapely import transform
from shapely.geometry import LineString, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('streams', ROOT / 'scripts' / 'streams' / 'build.py')
streams = importlib.util.module_from_spec(spec)
spec.loader.exec_module(streams)

AREAS = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Water_Theme/MapServer/6'
NEAR, WIDE = 100, 300
PAD = 0.005  # degrees past the route: a little over 300 m


def metres(lat):
    k = (111320 * math.cos(math.radians(lat)), 110574)
    return lambda g: transform(g, lambda xy: xy * k)


HABITAT = Path(os.environ.get('HABITAT_DIR') or ROOT / 'data' / 'habitat')


def wetland(box, m):
    """Freshwater wetland polygons from the habitat map's zone tiles (zoom 12).

    The repo holds only the 30 km build; the full map is habitat.tar.gz on the
    habitat-data release. Unpack it and set HABITAT_DIR to its folder. A box
    reaching tiles the map in use never built stops the run, so missing tiles
    never read as no wetland (26 Dec 2026)."""
    n = 2 ** 12
    tx = lambda x: int((x + 180) / 360 * n)
    ty = lambda y: int((1 - math.asinh(math.tan(math.radians(y))) / math.pi) / 2 * n)
    built = set(json.loads((HABITAT / 'index.json').read_text())['tiles'])
    full = os.environ.get('HABITAT_DIR') is not None
    out = []
    for x in range(tx(box[0]), tx(box[2]) + 1):
        for y in range(ty(box[3]), ty(box[1]) + 1):
            key = f'{x}_{y}'
            f = HABITAT / 'zones' / f'{key}.json'
            if key in built and not f.exists():
                raise SystemExit(f'habitat tile {key} is listed but missing in {HABITAT}')
            if key not in built and not full:
                raise SystemExit(f'habitat tile {key} is outside the repo build: unpack habitat.tar.gz from the habitat-data release and set HABITAT_DIR')
            if f.exists():
                out += [m(shape(p['geometry']).buffer(0)) for p in json.loads(f.read_text())['features'] if p['properties'].get('z') == 'wetland-creek']
    return out


def water(route, cache):
    paths = [o['path'] for o in route['options'] if len(o['path']) > 1]
    ys, xs = zip(*(p for path in paths for p in path))
    box = (round(min(xs) - PAD, 4), round(min(ys) - PAD, 4), round(max(xs) + PAD, 4), round(max(ys) + PAD, 4))
    tag = hashlib.sha1(repr(box).encode()).hexdigest()[:10]
    m = metres((box[1] + box[3]) / 2)
    lines = {f['properties']['topoid']: f for f in streams.query(streams.HYDRO, box, 'classsubtype in (1,2)', 'topoid', cache, f'wl_{tag}') if f['geometry']}
    tidal = set(streams.tidal_lines(lines, box, cache, f'we_{tag}'))
    areas = {f['properties']['topoid']: f for f in streams.query(AREAS, box, 'classsubtype = 1', 'topoid', cache, f'wa_{tag}') if f['geometry']}
    est = [shape(f['geometry']).buffer(0) for f in streams.query(streams.ESTUARY, box, "TYPE='ESTUARY'", 'TYPE', cache, f'we_{tag}') if f['geometry']]
    salt = STRtree(est)
    fresh = [m(shape(f['geometry'])) for i, f in lines.items() if i not in tidal]
    for f in areas.values():
        g = shape(f['geometry']).buffer(0)
        if g.intersection(unary_union([est[k] for k in salt.query(g)])).area < 0.5 * g.area:
            fresh.append(m(g))
    fresh += wetland(box, m)
    near = unary_union(fresh).buffer(NEAR) if fresh else None
    wide = unary_union(fresh).buffer(WIDE) if fresh else None
    out = {}
    for o in route['options']:
        if len(o['path']) < 2:
            continue
        line = m(LineString([(b, a) for a, b in o['path']]))
        pct = lambda z: 0 if z is None else round(100 * line.intersection(z).length / line.length)
        out[o['id']] = {'freshNearPct': pct(near), 'freshWidePct': pct(wide)}
    return out


def main(cache, ids):
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    routes = {r['id']: r for r in json.loads((ROOT / 'data/routes.json').read_text())['routes']}
    out = ROOT / 'data' / 'spot-habitat.json'
    d = json.loads(out.read_text())
    todo = [c for c in d['checks'] if (not ids or c['id'] in ids) and c['id'] in routes]
    with ThreadPoolExecutor(6) as pool:
        found = list(pool.map(lambda c: water(routes[c['id']], cache), todo))
    for c, w in zip(todo, found):
        for o in c['options']:
            o.update(w.get(o['id'], {}))
    head = '{"schemaVersion":1,"source":"%s","checks":[\n' % d['source']
    out.write_text(head + ',\n'.join(json.dumps(c, separators=(',', ':')) for c in d['checks']) + '\n]}\n')
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    print(f'{len(todo)} spots')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2:])
