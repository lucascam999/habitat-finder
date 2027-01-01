"""How much real bush surrounds every walk option (27 Dec 2026).

Usage: python3 -I scripts/spot-habitat/cover.py <cacheDir> [<spotId> ...]

Lucas questioned Duck River, a thin strip of bush in the suburbs, ranking
above Gibberagong by day. Many reptiles and frogs depend on how much habitat
there is in the landscape around a site, not only on the strip a walk follows
(the habitat amount hypothesis, Fahrig 2013, J Biogeogr 40:1649). This stores
for each walk option in data/spot-habitat.json, as `bushCover`, the share of
land within 500 m, 1 km and 2 km of the walk line that is bush:

- bush is a 10 m pixel of tree cover, shrubland, herbaceous wetland or
  mangrove in ESA WorldCover 2021 (CC BY 4.0) with less than 10% built-up
  pixels within about 100 m of it. Street trees and leafy gardens sit among
  buildings, so they drop out (judgement call on the 10% and 100 m).
- grassland and cropland are not bush. Open water counts as neither, but it
  stays in the area the share is taken over.

`natural3000` is the share of the dry land within 3 km that is natural habitat of
any kind, and `joined3000` the part of it joined up with the walk (Lucas, 1 Jan
2027: "real bush" is potential habitat, open arid country too, not towns and
backyards). src/spot-habitat.js bushAround() turns them into the big bush part of
every score out of 100. Built from WorldCover and the national land use map
(ABARES, Catchment Scale Land Use of Australia, December 2023, CC BY 4.0, 50 m):

- trees, shrubs, wetland and mangrove count, except tree plantations and orchards;
- grass and bare ground (spinifex, native grassland, dunes, rock, salt lakes)
  count where the land use map says conservation, other minimal use, grazing on
  native vegetation, native forest or wetland;
- crops, sown pasture, mown parks and anything among buildings do not;
- open water is left out of the area. Wide water, houses and farmland cut habitat
  up; a road does not (40 m pixels).

src/spot-habitat.js coverShare() turns `bushCover` into a factor for each species from
how its records follow bush cover across Sydney walks (scripts/fit-bush-cover.py).
Beside the trail (Lucas, 27 Dec: "how much actual bush there is either side of
the trail"; mown parkland with trees is not bush), `bushBeside` stores the share
within 30 m and 100 m of the line that is real bush: mapped native vegetation
on public land (the habitat map's zone tiles,
from Sydney Metro vegetation v3.1 and the State Vegetation Type Map), and not
in a Sydney Metro vegetation v3.1 polygon (OEH 2016, CC BY) recorded as
parkland with an open understorey, urban mixed use, bare earth or hard
surfaces, rural land or cultivation, an understorey of weeds and exotics or
urban hard surface, or weeds, clearing or soil disturbance over 70% of the
polygon (judgement call on which classes; fire, regrowth and land cleared
before 1943 that has grown back are never counted as damage), and not a
WorldCover built-up or cropland pixel or near built-up ones. Open water is left
out of the area. Where
the Sydney Metro map has no polygons, `condition` is false: the share then
rests on the maps without condition, so mown parkland can still count.

check.py runs this for every new or changed spot. Outside the repo's habitat
build it needs HABITAT_DIR, as water.py does.
"""
import importlib.util, json, math, os, subprocess, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.features import geometry_mask, rasterize
from rasterio.merge import merge
from rasterio.vrt import WarpedVRT
from rasterio.windows import Window, transform as window_transform
from scipy.ndimage import distance_transform_edt, label, uniform_filter
from shapely import transform
from shapely.geometry import LineString, mapping, shape

ROOT = Path(__file__).resolve().parents[2]
COVER = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_%s_Map.tif'
BUSH = (10, 20, 90, 95)   # tree cover, shrubland, herbaceous wetland, mangroves
BUILT = 50
OPEN = (30, 60, 100)      # grass, bare ground, moss and lichen: natural only by the land use map
CROP, WATER = 40, 80
LAND_USE = '/vsicurl/https://dea-public-data.s3.ap-southeast-2.amazonaws.com/projects/abares_clum_2023/clum_50m_2023.tiff'
AROUND = 3000             # metres: did best of 500 m to 10 km near Sydney (docs/research/scoring-model.md)
AROUND_PX = 40.0          # metres a pixel, for the ground around
AROUND_PAD = 10300        # metres read around a walk, to see what is joined up past the ring
NEAR_PX = 21              # built-up share is read over 21 x 21 pixels (about 200 m across)
BUILT_MAX = 0.1
RINGS = (500, 1000, 2000)
PAD = 0.03                # degrees around a walk, more than the widest ring
BESIDE = (30, 100)        # metres either side of the line
HABITAT = Path(os.environ.get('HABITAT_DIR') or ROOT / 'data' / 'habitat')
METRO = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/VIS/Vegetation_SydneyMetroArea_v31_2016_E_4489/MapServer/2'
DEGRADED = ("DistName IN ('31: Parkland open understorey','24: Urban mixed use','28: Bare earth','50: Hard surfaces present','29: Urban rural landuse',"
            "'51: Evidence of cultivation') OR UstorName IN ('20: Weeds and exotics','24: Urban and hard surface') "
            "OR (DiSevName LIKE '4:%' AND DistName IN ('13: Weeds','19: Clearing/Part clearing','30: Soil disturbance','32: African Olive','27: Pittosporum'))")
NOT_BUSH = (40, 50)       # cropland, built-up: never bush, whatever a vegetation map says


spec = importlib.util.spec_from_file_location('states', ROOT / 'scripts' / 'states' / 'states.py')
states = importlib.util.module_from_spec(spec)
spec.loader.exec_module(states)


def tiles(box):
    w, s, e, n = box
    return [f'S{-y:02d}E{x:03d}' for y in range(math.floor(s / 3) * 3, math.ceil(n / 3) * 3, 3) for x in range(math.floor(w / 3) * 3, math.ceil(e / 3) * 3, 3)]


def land(box, cache):
    """WorldCover for a box, kept in the cache."""
    f = Path(cache) / ('worldcover_%s.tif' % '_'.join('%.3f' % v for v in box))
    if not f.exists():
        srcs = [rasterio.open(COVER % name) for name in tiles(box)]
        a, t = merge(srcs, bounds=box)
        with rasterio.open(f, 'w', driver='GTiff', height=a.shape[1], width=a.shape[2], count=1, dtype='uint8', crs=srcs[0].crs, transform=t, compress='deflate') as o:
            o.write(a[0], 1)
    with rasterio.open(f) as d:
        return d.read(1), d.transform


def around(path):
    """{natural3000, joined3000} in percent of the dry land within 3 km of a line, or {} where it is all sea."""
    kx, ky = 111320 * math.cos(math.radians(sum(p[0] for p in path) / len(path))), 110574
    box = (min(p[1] for p in path) - AROUND_PAD / kx, min(p[0] for p in path) - AROUND_PAD / ky, max(p[1] for p in path) + AROUND_PAD / kx, max(p[0] for p in path) + AROUND_PAD / ky)
    srcs = []
    for name in tiles(box):
        try:
            srcs.append(rasterio.open(COVER % name))
        except rasterio.errors.RasterioIOError as err:
            if '404' not in str(err) and 'does not exist' not in str(err):
                raise   # no tile is open sea; anything else would read as sea
    res = AROUND_PX / ky
    a, t = merge(srcs, bounds=box, res=(res, res))
    a = a[0]
    with rasterio.open(os.environ.get('LAND_USE') or LAND_USE) as d, WarpedVRT(d, crs='EPSG:4326', transform=t, width=a.shape[1], height=a.shape[0], resampling=Resampling.nearest) as v:
        use = v.read(1)
    within = lambda *spans: np.logical_or.reduce([(use >= lo) & (use <= hi) for lo, hi in spans])
    clear = uniform_filter((a == BUILT).astype('f4'), size=5) < BUILT_MAX
    planted = within((310, 314), (340, 349), (410, 414), (440, 449))
    wild = within((110, 222), (610, 614), (630, 633), (650, 663))
    natural = clear & ((np.isin(a, BUSH) & ~planted) | (np.isin(a, OPEN) & wild) | ((a == CROP) & within((110, 134))))
    line = {'type': 'LineString', 'coordinates': [(p[1], p[0]) for p in path]} if len(path) > 1 else {'type': 'Point', 'coordinates': (path[0][1], path[0][0])}
    off = distance_transform_edt(rasterize([(line, 1)], out_shape=a.shape, transform=t, all_touched=True) == 0, sampling=(res * ky, res * kx))
    ring = (off <= AROUND) & (a != WATER) & (a > 0)
    if not ring.any():
        return {}
    patches, _ = label(natural, np.ones((3, 3)))
    own = np.unique(patches[(off <= 60) & natural])
    share = lambda m: round(100 * float(m[ring].mean()))
    return {'natural3000': share(natural), 'joined3000': share(np.isin(patches, own))}


def cover(route, cache):
    """{optionId: {m500, m1000, m2000}} in percent, for every option of a route."""
    pts = [p for o in route['options'] for p in o['path']]
    box = (round(min(p[1] for p in pts) - PAD, 3), round(min(p[0] for p in pts) - PAD, 3), round(max(p[1] for p in pts) + PAD, 3), round(max(p[0] for p in pts) + PAD, 3))
    a, t = land(box, cache)
    if not a.any():
        return {}
    built = uniform_filter((a == BUILT).astype('f4'), size=NEAR_PX)
    bush = np.isin(a, BUSH) & (built < BUILT_MAX)
    known = a > 0
    out = {}
    for o in route['options']:
        lat0 = sum(p[0] for p in o['path']) / len(o['path'])
        kx, ky = 111320 * math.cos(math.radians(lat0)), 110574
        line = LineString([(p[1] * kx, p[0] * ky) for p in o['path']]) if len(o['path']) > 1 else LineString([(o['path'][0][1] * kx, o['path'][0][0] * ky)] * 2)
        res = {}
        for m in RINGS:
            ring = transform(line.buffer(m), lambda c: c / np.array([kx, ky]))
            w, s, e, n = ring.bounds
            r0, c0 = rasterio.transform.rowcol(t, w, n)
            r1, c1 = rasterio.transform.rowcol(t, e, s)
            r0, c0 = max(r0, 0), max(c0, 0)
            win = Window(c0, r0, c1 - c0 + 1, r1 - r0 + 1)
            sub, ok = bush[r0:r1 + 1, c0:c1 + 1], known[r0:r1 + 1, c0:c1 + 1]
            mask = geometry_mask([mapping(ring)], sub.shape, window_transform(win, t), invert=True) & ok
            if mask.sum() == 0:
                break
            res[f'm{m}'] = round(100 * float(sub[mask].mean()))
        if len(res) == len(RINGS):
            res.update(around(o['path']))
            out[o['id']] = res
    return out


def metro(box, where, cache, geometry=True):
    """Sydney Metro vegetation polygons in a box (cached). Fails loudly: a gap would read as good bush."""
    name = Path(cache) / ('metro_%s_%d.json' % ('_'.join('%.4f' % v for v in box), hash(where) % 10 ** 8 if geometry else 0))
    if name.exists():
        return json.loads(name.read_text())
    if 'NSW' not in states.states_in(box):
        return []  # no map of bush condition there: `condition` is saved as false
    out = []
    while True:
        q = urllib.parse.urlencode({'where': where, 'geometry': ','.join(map(str, box)), 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'outSR': 4326,
                                    'spatialRel': 'esriSpatialRelIntersects', 'outFields': 'OBJECTID', 'returnGeometry': str(geometry).lower(), 'geometryPrecision': 6,
                                    'resultOffset': len(out), 'resultRecordCount': 1000, 'f': 'geojson'})
        for attempt in range(6):
            try:
                with urllib.request.urlopen(f'{METRO}/query?{q}', timeout=90) as r:
                    page = json.load(r)
                if 'error' in page:
                    raise OSError(page['error'])
                break
            except (OSError, ValueError):
                if attempt == 5:
                    raise
                time.sleep(2 ** attempt)
        out += page['features']
        if len(page['features']) < 1000 or not geometry:
            break
    name.write_text(json.dumps(out))
    return out


def native(box):
    """Mapped native vegetation on public land in a box: the habitat map's zone tiles."""
    n = 2 ** 12
    tx = lambda x: int((x + 180) / 360 * n)
    ty = lambda y: int((1 - math.asinh(math.tan(math.radians(y))) / math.pi) / 2 * n)
    w, s, e, nn = box
    shapes = []
    for x in range(tx(w), tx(e) + 1):
        for y in range(ty(nn), ty(s) + 1):
            f = HABITAT / 'zones' / f'{x}_{y}.json'
            if not f.exists():
                if os.environ.get('HABITAT_DIR') is None:
                    raise SystemExit(f'habitat tile {x}_{y} is not in the repo build: unpack habitat.tar.gz from the habitat-data release and set HABITAT_DIR')
                continue
            shapes += [p['geometry'] for p in json.loads(f.read_text())['features'] if 'z' in p['properties']]
    return shapes


def beside(route, cache):
    """{optionId: {m30, m100, condition}}: real bush either side of the line, in percent."""
    pts = [p for o in route['options'] for p in o['path']]
    pad = 0.003
    box = (round(min(p[1] for p in pts) - pad, 4), round(min(p[0] for p in pts) - pad, 4), round(max(p[1] for p in pts) + pad, 4), round(max(p[0] for p in pts) + pad, 4))
    a, t = land(tuple(round(v, 3) for v in (box[0] - 0.01, box[1] - 0.01, box[2] + 0.01, box[3] + 0.01)), cache)
    if not a.any():
        return {}
    built = uniform_filter((a == BUILT).astype('f4'), size=NEAR_PX)
    bush = np.isin(a, BUSH) & (built < BUILT_MAX)
    nat = native(box)
    nat_mask = geometry_mask(nat, a.shape, t, invert=True) if nat else np.zeros(a.shape, bool)
    covered = len(metro(box, '1=1', cache, geometry=False)) > 0
    bad = [f['geometry'] for f in metro(box, DEGRADED, cache)] if covered else []
    bad_mask = geometry_mask(bad, a.shape, t, invert=True) if bad else np.zeros(a.shape, bool)
    real = ~np.isin(a, NOT_BUSH) & (built < BUILT_MAX) & nat_mask & ~bad_mask
    out = {}
    for o in route['options']:
        lat0 = sum(p[0] for p in o['path']) / len(o['path'])
        kx, ky = 111320 * math.cos(math.radians(lat0)), 110574
        line = LineString([(p[1] * kx, p[0] * ky) for p in o['path']]) if len(o['path']) > 1 else LineString([(o['path'][0][1] * kx, o['path'][0][0] * ky)] * 2)
        res = {}
        for m in BESIDE:
            ring = transform(line.buffer(m), lambda c: c / np.array([kx, ky]))
            mask = geometry_mask([mapping(ring)], a.shape, t, invert=True) & (a > 0) & (a != 80)  # open water is neither
            if mask.sum() == 0:
                break
            res[f'm{m}'] = round(100 * float(real[mask].mean()))
        if len(res) == len(BESIDE):
            out[o['id']] = {**res, 'condition': covered}
    return out


def main(cache, ids):
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    routes = {r['id']: r for r in json.loads((ROOT / 'data/routes.json').read_text())['routes']}
    out = ROOT / 'data' / 'spot-habitat.json'
    d = json.loads(out.read_text())
    todo = [c for c in d['checks'] if (not ids or c['id'] in ids) and c['id'] in routes]
    with ThreadPoolExecutor(4) as pool:
        found = list(pool.map(lambda c: cover(routes[c['id']], cache), todo))
        near = list(pool.map(lambda c: beside(routes[c['id']], cache), todo))
    missing = []
    for c, f, b in zip(todo, found, near):
        for o in c['options']:
            if o['id'] in f and o['id'] in b:
                o['bushCover'] = f[o['id']]
                o['bushBeside'] = b[o['id']]
            else:
                missing.append(f"{c['id']}/{o['id']}")
    head = '{"schemaVersion":1,"source":"%s","checks":[\n' % d['source']
    out.write_text(head + ',\n'.join(json.dumps(c, separators=(',', ':')) for c in d['checks']) + '\n]}\n')
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    print(f'{len(todo)} spots' + (f', no land cover for {", ".join(missing)}' if missing else ''))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2:])
