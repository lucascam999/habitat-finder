"""Check what the ground and water at a spot are really like, against government maps.

Usage: python3 -I scripts/spot-habitat/check.py <cacheDir> [<spotId> ...]
(no ids = every spot). Needs numpy, scipy, rasterio and shapely. The first run
with an empty cacheDir takes about 3 minutes (creek lines for greater Sydney).
Spots inside BOX are measured together. A spot outside it gets its own box,
PAD degrees past its route on every side. Outside NSW the maps come from
scripts/states/<state>.py. Rivers that rise outside that box are measured on the
part inside it.

For every route option it measures:
- water: mapped creeks within 100 m, whether they are fresh or tidal, and how
  much of the land draining to each one is built up. Built-up land means
  stormwater: every creek the councils measured with 5% or more built up was
  outside the clean, slightly acid range (docs/research/spot-habitat.md).
- headwaters: small creeks (stream order 1 and 2) within 100 m and 300 m, and
  how many have a clean catchment. Red-crowned Toadlets and Giant Burrowing
  Frogs breed in these, not in the big creek.
- habitat: which of the 4 mapped habitats lie within 100 m of the route.
- rock: share of the route on sandstone, and the ground within 100 m (ground.py).
- fresh water: share of the route within 100 m and 300 m of fresh water (water.py).
- pollution: EPA-listed sources beside the route or upstream of its creek (pollution.py).
- fire: share of the route burnt in the last 10 years (NPWS map, parks only).

Results go to data/spot-habitat.json. tests/unit/spot-habitat.test.js applies
the limits and fails when a route changed after its last check. "reviewed"
reasons are kept until the route changes.

Sources: NSW Water Theme HydroLine, NSW Seamless Geology, DCCEEW Estuaries, NPWS Fire History (NSW
Government, CC BY); ESA WorldCover 2021 v200 (CC BY 4.0, 10 m satellite land
cover); the app's own habitat and rock tiles.
"""
import hashlib, importlib.util, json, math, os, subprocess, sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from functools import lru_cache
from pathlib import Path

import numpy as np
import rasterio
from rasterio.features import rasterize
from rasterio.merge import merge
from scipy.ndimage import distance_transform_edt
import shapely
from shapely import STRtree, transform
from shapely.geometry import LineString, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
SYNC = ['node', ROOT / 'scripts/records/sync.mjs']
subprocess.run(SYNC, check=True)  # data/spots.json and the like, from records/
OUT = ROOT / 'data' / 'spot-habitat.json'
BOX = (150.12, -33.95, 151.55, -33.28)  # spots in here share one land cover read; others get their own box
PAD = 0.15
COVER = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_%s_Map.tif'
FIRES = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Fire/NPWS_Fire_History/MapServer/0'
GEOLOGY = 'https://spatial.industry.nsw.gov.au/arcgis/rest/services/Minerals/NSW_SeamlessGeology_Zone56_%s/MapServer/%d'
ROCK_BOX = (150.78, -33.99, 151.45, -33.44)  # what data/geology/rock.json covers
LAT = -33.65  # the scale NSW is measured with; other states use their own latitude
K = np.array([111320 * math.cos(math.radians(LAT)), 110574])
NEAR, WIDE = 100, 300
CLEAN_PCT = 5  # effective imperviousness of a lightly built catchment, Tippler et al. 2012
FARM_PCT = 10  # cleared land; Tunks and Colah Creeks (11 and 17%) measured off the clean range
FIRE_YEARS = 10
HABITATS = ('wet-forest-gully', 'woodland-ridge', 'heath-rock', 'wetland-creek', 'grassy-woodland', 'mallee-woodland', 'saltbush-mulga', 'spinifex')

spec = importlib.util.spec_from_file_location('streams', ROOT / 'scripts' / 'streams' / 'build.py')
streams = importlib.util.module_from_spec(spec)
spec.loader.exec_module(streams)
spec = importlib.util.spec_from_file_location('ground', ROOT / 'scripts' / 'spot-habitat' / 'ground.py')
ground = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ground)
spec = importlib.util.spec_from_file_location('bushcover', ROOT / 'scripts' / 'spot-habitat' / 'cover.py')
bushcover = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bushcover)
spec = importlib.util.spec_from_file_location('firehistory', ROOT / 'scripts' / 'spot-habitat' / 'fire.py')
firehistory = importlib.util.module_from_spec(spec)
spec.loader.exec_module(firehistory)
spec = importlib.util.spec_from_file_location('pollution', ROOT / 'scripts' / 'spot-habitat' / 'pollution.py')
known_pollution = importlib.util.module_from_spec(spec)
spec.loader.exec_module(known_pollution)
spec = importlib.util.spec_from_file_location('trailwater', ROOT / 'scripts' / 'spot-habitat' / 'trailwater.py')
trailwater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trailwater)
spec = importlib.util.spec_from_file_location('water', ROOT / 'scripts' / 'spot-habitat' / 'water.py')
water = importlib.util.module_from_spec(spec)
spec.loader.exec_module(water)

load = lambda name: json.loads((ROOT / 'data' / name).read_text())
metres = lambda g: transform(g, lambda a: a[:, :2] * K)


def signature(option):
    """Changes whenever the drawn line does. Same in the unit test."""
    return hashlib.sha1(';'.join(f'{a:.5f},{b:.5f}' for a, b in option['path']).encode()).hexdigest()[:12]


def creek_lines(cache, box):
    w, s, e, n = box
    cells = [(round(w + i * streams.STEP, 2), round(s + j * streams.STEP, 2)) for i in range(round((e - w) / streams.STEP)) for j in range(round((n - s) / streams.STEP))]
    get = lambda c: streams.query(streams.HYDRO, (*c, round(c[0] + streams.STEP, 2), round(c[1] + streams.STEP, 2)), 'classsubtype in (1,2)', 'topoid,hydroname', cache, f'hydro_{c[0]}_{c[1]}')
    with ThreadPoolExecutor(4) as pool:
        return {f['properties']['topoid']: f for tile in pool.map(get, cells) for f in tile if f['geometry']}


def cover_tiles(box):
    """Names of the 3 degree land cover tiles a box touches, by south-west corner."""
    w, s, e, n = box
    return [f'S{-y:02d}E{x:03d}' for y in range(math.floor(s / 3) * 3, math.ceil(n / 3) * 3, 3) for x in range(math.floor(w / 3) * 3, math.ceil(e / 3) * 3, 3)]


def land_cover(cache, box):
    f = cache / ('cover_%s.tif' % '_'.join(map(str, box)))  # named by box: an old file for a smaller box reads as nothing built up
    if not f.exists():
        srcs = [rasterio.open(COVER % name) for name in cover_tiles(box)]
        a, t = merge(srcs, bounds=box)
        with rasterio.open(f, 'w', driver='GTiff', height=a.shape[1], width=a.shape[2], count=1, dtype='uint8', crs=srcs[0].crs, transform=t, compress='deflate') as o:
            o.write(a[0], 1)
    with rasterio.open(f) as d:
        a, t = d.read(1), d.transform
    h, w = a.shape[0] // 2 * 2, a.shape[1] // 2 * 2
    part = lambda m: m[:h, :w].reshape(h // 2, 2, w // 2, 2).mean((1, 3)).astype('f4')
    return part(a == 50), part((a == 30) | (a == 40)), part(a == 80), t * t.scale(2, 2)


def creeks(cache, box):
    """Every mapped creek line with the share of its catchment built up and cleared.

    Each 20 m cell of land drains to its nearest creek line (an estimate: no
    height model), then flows are added up downstream along the lines."""
    lines = creek_lines(cache, streams.BOX if box == BOX else box)
    built, farm, water, t = land_cover(cache, box)
    key = lambda p: (round(p[0], 6), round(p[1], 6))
    ids, geo, ends = [], [], []
    for i, f in lines.items():
        g = f['geometry']
        parts = [g['coordinates']] if g['type'] == 'LineString' else g['coordinates']
        x0, y0, x1, y1 = shape(g).bounds
        if x1 < box[0] or x0 > box[2] or y1 < box[1] or y0 > box[3]:
            continue
        ids.append(i); geo.append(g); ends.append((key(parts[0][0]), key(parts[-1][-1])))
    dy, dx = abs(t.e) * K[1], t.a * K[0]
    r = rasterize(((g, n + 1) for n, g in enumerate(geo)), out_shape=built.shape, transform=t, dtype='int32', all_touched=True)
    ix = distance_transform_edt(r == 0, sampling=(dy, dx), return_distances=False, return_indices=True)
    near = r[ix[0], ix[1]].ravel()
    land = 1 - water
    total = lambda v: np.bincount(near, v.ravel(), len(ids) + 1)[1:]
    sums = [total(land), total(built * land), total(farm * land)]
    starts = defaultdict(list)
    for n, (a, _) in enumerate(ends):
        starts[a].append(n)
    down = [[m for m in starts[b] if m != n] for n, (_, b) in enumerate(ends)]
    waiting = np.zeros(len(ids), int)
    for d in down:
        for m in d:
            waiting[m] += 1
    todo = [n for n in range(len(ids)) if waiting[n] == 0]
    done, looped = np.zeros(len(ids), bool), set()
    while not done.all():
        if not todo:
            # A few lines on the government map are drawn upstream and close a
            # loop. Open it at the line with least land of its own, and call
            # that line's size unknown so it never counts as a small stream.
            if box == BOX:
                raise SystemExit(f'{(~done).sum()} creek lines form a loop')
            n = min(np.flatnonzero(~done), key=lambda k: sums[0][k])
            looped.add(ids[n])
            todo.append(n)
        n = todo.pop()
        done[n] = True
        for m in down[n]:
            if done[m]:
                continue
            for s in sums:
                s[m] += s[n] / len(down[n])
            waiting[m] -= 1
            if waiting[m] == 0:
                todo.append(m)
    if box == BOX:
        st = load('streams.json')
        order = {i: int(k) for k, v in st['order'].items() for i in v}
        unknown, tidal = set(st['unknown']), set(st['tidal'])
    else:
        order = streams.orders(lines, box)[1]
        unknown = {i for i, o in order.items() if o is None} | looped
        tidal = set(streams.tidal_lines(lines, box, cache, 'estuary_%s' % '_'.join(map(str, box))))
    out = []
    for n, i in enumerate(ids):
        a = max(sums[0][n], 1e-6)
        name = lines[i]['properties']['hydroname']
        out.append({'g': metres(shape(geo[n])), 'name': name.title() if name else None, 'tidal': i in tidal,
                    'order': None if i in unknown else order.get(i, 1), 'area': float(a), 'built': 100 * sums[1][n] / a, 'farm': 100 * sums[2][n] / a})
    return out


def is_clean(c):
    return bool(c['built'] < CLEAN_PCT and c['farm'] < FARM_PCT)


@lru_cache(None)
def habitat_tile(x, y):
    f = Path(os.environ.get('HABITAT_DIR') or ROOT / 'data' / 'habitat') / 'zones' / f'{x}_{y}.json'
    # Features without "z" are tidal swamp shapes, not one of the 4 habitats.
    return [(p['properties']['z'], metres(shape(p['geometry']).buffer(0))) for p in json.loads(f.read_text())['features'] if 'z' in p['properties']] if f.exists() else []


def habitat_near(line):
    """Mapped habitats within 100 m, as a share of the mapped ground there."""
    lng, lat = [np.array(v) / k for v, k in zip(line.buffer(NEAR).envelope.exterior.xy, K)]
    n = 2 ** 12
    tx = lambda x: int((x + 180) / 360 * n)
    ty = lambda y: int((1 - math.asinh(math.tan(math.radians(y))) / math.pi) / 2 * n)
    zone, buf = defaultdict(list), line.buffer(NEAR)
    for x in range(tx(lng.min()), tx(lng.max()) + 1):
        for y in range(ty(lat.max()), ty(lat.min()) + 1):
            for z, g in habitat_tile(x, y):
                if g.intersects(buf):
                    zone[z].append(g.intersection(buf))
    return {h: round(100 * unary_union(zone[h]).area / buf.area) for h in HABITATS if zone.get(h)}


@lru_cache(None)
def mapped_rock():  # called from several threads: worst case it is read twice
    return unary_union([metres(shape(f['geometry']).buffer(0)) for f in load('geology/rock.json')['features'] if f['properties']['rock'] == 'sandstone'])


def sandstone(route, cache):
    """Hawkesbury Sandstone at the surface. From the app's rock layer, or outside
    it from the same government map, less the loose cover drawn over it."""
    ys, xs = zip(*(p for o in route['options'] for p in o['path']))
    box = (min(xs) - 0.002, min(ys) - 0.002, max(xs) + 0.002, max(ys) + 0.002)
    if box[0] > ROCK_BOX[0] and box[1] > ROCK_BOX[1] and box[2] < ROCK_BOX[2] and box[3] < ROCK_BOX[3]:
        return mapped_rock()
    tag = hashlib.sha1(repr(box).encode()).hexdigest()[:8]
    get = lambda kind, layer: [f for f in streams.query(GEOLOGY % (kind, layer), box, '1=1', 'Unit_Name', cache, f'rock_{kind}_{tag}') if f['geometry']]
    join = lambda fs: unary_union([metres(shape(f['geometry']).buffer(0)) for f in fs])
    return join([f for f in get('PTB', 5) if (f['properties']['Unit_Name'] or '').startswith('Hawkesbury Sandstone')]).difference(join(get('CSP', 2) + get('MIP', 2)))


def measure(option, net, tree, rock, fires):
    line = LineString([(b * K[0], a * K[1]) for a, b in option['path']])
    within = lambda d: [net[i] for i in tree.query(line.buffer(d)) if net[i]['g'].distance(line) <= d]
    near, wide = within(NEAR), within(WIDE)
    fresh = [c for c in near if not c['tidal']]
    small = lambda cs: [c for c in cs if not c['tidal'] and (c['order'] or 3) <= 2]
    named = {}
    for c in sorted(near, key=lambda c: c['area']):
        if c['name']:
            was = named.get(c['name'], {})
            named[c['name']] = {'name': c['name'], 'fresh': was.get('fresh', False) or not c['tidal'], 'tidal': was.get('tidal', False) or c['tidal'], 'builtPct': round(c['built']), 'clearedPct': round(c['farm'])}
    # Only the fires the walk goes through: joining every fire in the state took a minute a walk.
    # Snapped to 10 cm: Queensland's fire shapes share edges that miss by a hair, which stops a plain union.
    burnt = shapely.union_all([g.buffer(0) for y, g in fires if y // 100 >= date.today().year - FIRE_YEARS and g.intersects(line)], grid_size=0.1)
    return {'id': option['id'], 'sig': signature(option),
            'freshM': round(sum(c['g'].intersection(line.buffer(NEAR)).length for c in fresh)),
            'tidalM': round(sum(c['g'].intersection(line.buffer(NEAR)).length for c in near if c['tidal'])),
            'builtPct': round(max(fresh, key=lambda c: c['area'])['built']) if fresh else None,
            'creeks': sorted(named.values(), key=lambda c: c['name']),
            'headwaters': {'near': len(small(near)), 'nearClean': sum(map(is_clean, small(near))), 'wide': len(small(wide)), 'wideClean': sum(map(is_clean, small(wide)))},
            'habitatNear': habitat_near(line),
            'sandstonePct': round(100 * line.intersection(rock).length / line.length),
            'burntPct': round(100 * line.intersection(burnt).length / line.length)}


def box_for(route):
    """BOX when the whole route sits well inside it, else a box of its own on the creek grid."""
    ys, xs = zip(*(p for o in route['options'] for p in o['path']))
    if BOX[0] + 0.03 < min(xs) and max(xs) < BOX[2] - 0.03 and BOX[1] + 0.03 < min(ys) and max(ys) < BOX[3] - 0.03:
        return BOX
    down, up = lambda v: round(math.floor((v - PAD) * 10) / 10, 1), lambda v: round(math.ceil((v + PAD) * 10) / 10, 1)
    return down(min(xs)), down(min(ys)), up(max(xs)), up(max(ys))


def scale(lat):
    """Measure in metres at this latitude from here on."""
    K[0] = 111320 * math.cos(math.radians(lat))
    habitat_tile.cache_clear()
    mapped_rock.cache_clear()


def main(cache, ids):
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    spots = {s['id']: s for s in load('spots.json')['spots']}
    routes = {r['id']: r for r in load('routes.json')['routes']}
    old = {r['id']: r for r in json.loads(OUT.read_text())['checks']} if OUT.exists() else {}
    todo = ids or list(spots)
    for lat, band in streams.states.bands(todo, lambda i: tuple(routes[i]['options'][0]['path'][0]), LAT):
        scale(lat)
        check_band(cache, band, spots, routes, old)
    head = ('{"schemaVersion":1,"source":"NSW Water Theme, DCCEEW Estuaries, NPWS Fire History, ESA WorldCover 2021","checks":[\n')
    OUT.write_text(head + ',\n'.join(json.dumps(old[i], separators=(',', ':')) for i in spots if i in old) + '\n]}\n')
    subprocess.run(SYNC, check=True)  # save the records that changed
    print(f'{len(todo)} spots checked. Now run: node --test tests/unit/spot-habitat.test.js')


def check_band(cache, todo, spots, routes, old):
    """Measure these spots, which share one scale, into old."""
    groups = defaultdict(list)
    for i in todo:
        groups[box_for(routes[i])].append(i)
    pts = [p for i in todo for o in routes[i]['options'] for p in o['path']]
    box = (min(p[1] for p in pts), min(p[0] for p in pts), max(p[1] for p in pts), max(p[0] for p in pts))
    since = date.today().year - FIRE_YEARS
    # FireYear is written 201920 for the 2019-20 season.
    name = 'fires_%s_from%d' % (hashlib.sha1(repr(box).encode()).hexdigest()[:8], since)
    fires = [(f['properties']['FireYear'], metres(shape(f['geometry']).buffer(0))) for f in streams.query(FIRES, box, f'FireYear >= {since}00', 'FireYear', cache, name) if f['geometry']]
    with ThreadPoolExecutor(4) as pool:  # the rock map is slow to download: get every spot's piece at once
        rocks = dict(zip(todo, pool.map(lambda i: sandstone(routes[i], cache), todo)))
        grounds = dict(zip(todo, pool.map(lambda i: ground.ground(routes[i], cache), todo)))
        waters = dict(zip(todo, pool.map(lambda i: water.water(routes[i], cache), todo)))
        trails = dict(zip(todo, pool.map(lambda i: trailwater.trail_water(routes[i], cache), todo)))
        burns = dict(zip(todo, pool.map(lambda i: firehistory.fire(routes[i], cache), todo)))
        around = dict(zip(todo, pool.map(lambda i: bushcover.cover(routes[i], cache), todo)))
        beside = dict(zip(todo, pool.map(lambda i: bushcover.beside(routes[i], cache), todo)))
    dirty = known_pollution.pollution([routes[i] for i in todo], cache)
    for area, members in groups.items():
        net = creeks(cache, area)
        tree = STRtree([c['g'] for c in net])
        for i in members:
            rec = {'id': i, 'checked': date.today().isoformat(), 'options': [measure(o, net, tree, rocks[i], fires) for o in routes[i]['options']]}
            for o in rec['options']:
                o.update(waters[i].get(o['id'], {}))
                tw = dict(trails[i].get(o['id'], {}))
                land = tw.pop('land', None)
                if tw:
                    o['trailWater'] = tw
                if land:
                    o['trailLand'] = land
                o['pollution'] = dirty[i][o['id']]
                if o['id'] in burns[i]:
                    o['fire'] = burns[i][o['id']]
                if o['id'] in around[i] and o['id'] in beside[i]:
                    o['bushCover'] = around[i][o['id']]
                    o['bushBeside'] = beside[i][o['id']]
            if grounds[i]:
                rec['ground'] = grounds[i]
            was = old.get(i, {})
            if was.get('reviewed'):
                if [o['sig'] for o in was['options']] == [o['sig'] for o in rec['options']]:
                    rec['reviewed'] = was['reviewed']
                else:
                    print(f"{i}: the route changed, so its reviews were dropped. Look again and write new ones: {json.dumps(was['reviewed'])}")
            old[i] = rec


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2:])
