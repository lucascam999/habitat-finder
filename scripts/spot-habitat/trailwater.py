"""Water you can search from the trail itself, for frogs and water species.

Usage: python3 -I scripts/spot-habitat/trailwater.py <cacheDir> [<spotId> ...]
(no ids = every spot). check.py calls trail_water() too.

Lucas (26 Dec 2026): he stays on the trail, so what counts is water beside or
across it, small tributaries more than full rivers, and gullies, swales and
dips that hold water after rain even where no creek is mapped.

For every route option, sampled every 10 m along the line:
- near: how much of the walk runs beside fresh water, worth 1 within NEAR_FULL
  of it (the map's 10 m accuracy plus the trail edge) falling to 0 at
  NEAR_ZERO, times the water's size weight (small streams, soaks, ponds and
  swamps 1, named creeks 0.7, rivers 0.3); nearAll and wideAll also count
  tidal creeks and estuary water; nearAny the same with every water
  worth 1 (for species that use rivers too);
- wide, wideAny: the same within WIDE_FULL to WIDE_ZERO (species that live a
  few hundred metres from water);
- gully: the share of the walk within GULLY_M of an unmapped gully (5 m
  ground model, flow from at least GULLY_HA of land) or closed dip (at least
  DIP_M deep), and not already beside mapped water, fresh or tidal: likely
  wet after rain, never mapped water.
Fresh water as in water.py (tidal water left out). All distances and weights
are judgement calls, written down in docs/research/spot-habitat.md.

Sources: NSW Water Theme and NSW 5 m Elevation (NSW Spatial Services,
CC BY 4.0), DCCEEW Estuaries, the app's habitat tiles.
"""
import hashlib, importlib.util, json, math, subprocess, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

import numpy as np
import rasterio
from rasterio.features import rasterize
from scipy.ndimage import distance_transform_edt

if not hasattr(np, 'in1d'):  # pysheds still calls the old name
    np.in1d = np.isin
from pyproj import Transformer
from shapely import STRtree, transform
from shapely.geometry import LineString, Point, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('streams', ROOT / 'scripts' / 'streams' / 'build.py')
streams = importlib.util.module_from_spec(spec)
spec.loader.exec_module(streams)
spec = importlib.util.spec_from_file_location('landform', ROOT / 'scripts' / 'spot-habitat' / 'landform.py')
landform = importlib.util.module_from_spec(spec)
spec.loader.exec_module(landform)
spec = importlib.util.spec_from_file_location('water', ROOT / 'scripts' / 'spot-habitat' / 'water.py')
water = importlib.util.module_from_spec(spec)
spec.loader.exec_module(water)

DEM = 'https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_5M_Elevation/ImageServer/exportImage'
NEAR_FULL, NEAR_ZERO = 15, 50
WIDE_FULL, WIDE_ZERO = 100, 300
GULLY_M, GULLY_HA, DIP_M = 15, 1.0, 0.3
STEP = 10
CHECK = []  # filled by check_method(): mapped samples caught by the ground model
PAD = 0.006
SIZE = {'small': 1.0, 'creek': 0.7, 'river': 0.3}
to_grid = lru_cache(None)(lambda epsg: Transformer.from_crs(4326, epsg, always_xy=True))
TO = to_grid(28356)  # trail_water() swaps in the local grid in the far west


def proj(g):
    return transform(g, lambda xy: np.column_stack(TO.transform(xy[:, 0], xy[:, 1])))


def size_of(f, order):
    p = f['properties']
    o = order.get(p['topoid'])
    if (p.get('hydronametype') or '').upper() == 'RIVER' or (o or 0) >= 6:
        return 'river'
    if (o or 0) >= 4 or (o is None and p.get('hydroname')):
        return 'creek'
    return 'small'


def dem(box, cache):
    """The 5 m ground model for a box (coarser when the box is big), cached. None where it can't be read."""
    f = Path(cache) / ('dem_%s.tif' % hashlib.sha1(repr(box).encode()).hexdigest()[:12])
    if f.exists():
        return f
    state = streams.states.state_of((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)
    if state != 'NSW':
        return f if streams.states.adapter(state).dem(box, f) else None
    x0, y0 = TO.transform(box[0], box[1])
    x1, y1 = TO.transform(box[2], box[3])
    for cell in (5, 10, 20):
        w, h = int((x1 - x0) / cell), int((y1 - y0) / cell)
        if max(w, h) > 4000:
            continue
        url = f'{DEM}?bbox={x0},{y0},{x1},{y1}&bboxSR=28356&imageSR=28356&size={w},{h}&format=tiff&pixelType=F32&noData=-9999&interpolation=RSP_BilinearInterpolation&f=image'
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'herp-data/0.1'})
            f.write_bytes(urllib.request.urlopen(req, timeout=180).read())
            with rasterio.open(f) as d:
                if (d.read(1) > -9000).mean() > 0.5:
                    return f
        except Exception:
            pass
    f.unlink(missing_ok=True)
    return None


def gullies(path):
    """Unmapped gully and dip cells on the ground model's grid: flow from GULLY_HA or more, or closed dips DIP_M deep."""
    from pysheds.grid import Grid
    grid = Grid.from_raster(str(path))
    z = grid.read_raster(str(path))
    filled = grid.fill_depressions(grid.fill_pits(z))
    fdir = grid.flowdir(grid.resolve_flats(filled))
    acc = np.asarray(grid.accumulation(fdir))
    with rasterio.open(path) as d:
        cell = abs(d.res[0] * d.res[1])
    zz = np.asarray(z)
    return ((acc * cell >= GULLY_HA * 10000) | ((np.asarray(filled) - zz) >= DIP_M)) & (zz > -9000)


def trail_water(route, cache):
    paths = [o['path'] for o in route['options'] if len(o['path']) > 1]
    if not paths:
        return {}
    ys, xs = zip(*(p for path in paths for p in path))
    box = (round(min(xs) - PAD, 4), round(min(ys) - PAD, 4), round(max(xs) + PAD, 4), round(max(ys) + PAD, 4))
    global TO
    TO = to_grid(streams.states.adapter('SA').national.grid(box[0]))
    tag = hashlib.sha1(repr(box).encode()).hexdigest()[:10]
    lines = {f['properties']['topoid']: f for f in streams.query(streams.HYDRO, box, 'classsubtype in (1,2)', 'topoid,hydroname,hydronametype,perenniality', cache, f'tl_{tag}') if f['geometry']}
    tidal = set(streams.tidal_lines(lines, box, cache, f'we_{tag}'))
    st = json.loads((ROOT / 'data' / 'streams.json').read_text())
    order = {int(i): int(k) for k, v in st['order'].items() for i in v}
    areas = [f for f in streams.query(water.AREAS, box, 'classsubtype = 1', 'topoid', cache, f'wa_{tag}') if f['geometry']]
    est = [shape(f['geometry']).buffer(0) for f in streams.query(streams.ESTUARY, box, "TYPE='ESTUARY'", 'TYPE', cache, f'we_{tag}') if f['geometry']]
    salt = unary_union(est) if est else None
    feats = [(proj(shape(f['geometry'])), SIZE[size_of(f, order)]) for i, f in lines.items() if i not in tidal]
    # Tidal creeks and estuary water, kept apart: only species shown to use
    # brackish water (profile needs.brackish) count them (27 Dec).
    salty = [proj(shape(f['geometry'])) for i, f in lines.items() if i in tidal] + [proj(g) for g in est]
    for f in areas:
        g = shape(f['geometry']).buffer(0)
        if salt is None or g.intersection(salt).area < 0.5 * g.area:
            feats.append((proj(g), 1.0))
        else:
            salty.append(proj(g))
    ident = lambda g: g
    feats += [(proj(transform(g, lambda xy: xy / np.array([111320 * math.cos(math.radians((box[1] + box[3]) / 2)), 110574]))), 1.0) for g in water.wetland(box, lambda g: transform(g, lambda xy: xy * np.array([111320 * math.cos(math.radians((box[1] + box[3]) / 2)), 110574])))]
    path = dem(box, cache)
    wet = None
    surf = None
    if path:
        try:
            surf = landform.surfaces(path)
        except Exception as e:
            print(f"{route['id']}: land shape unreadable ({e})")
        with rasterio.open(path) as d:
            t, shp, res = d.transform, d.shape, abs(d.res[0])
        try:
            wet = gullies(path)
        except Exception as e:  # gullies unknown here, never none
            print(f"{route['id']}: ground model unreadable ({e})")
    else:  # no ground model: a 10 m grid for the water, gullies unknown
        x0, y0 = TO.transform(box[0], box[1])
        x1, y1 = TO.transform(box[2], box[3])
        res = 10
        shp = (int((y1 - y0) / res), int((x1 - x0) / res))
        t = rasterio.transform.from_origin(x0, y1, res, res)
    # Distance in metres from every cell to water of each size, and to wet ground.
    def dist(geoms):
        if not geoms:
            return np.full(shp, 1e9)
        r = rasterize(((g, 1) for g in geoms), out_shape=shp, transform=t, all_touched=True, dtype='uint8')
        return distance_transform_edt(r == 0) * res if r.any() else np.full(shp, 1e9)
    by = {}
    for g, size in feats:
        by.setdefault(size, []).append(g)
    dists = {size: dist(gs) for size, gs in by.items()}
    salt_d = dist(salty) if salty else None
    wet_d = distance_transform_edt(~wet) * res if wet is not None and wet.any() else None
    ramp = lambda d, full, zero: np.clip((zero - d) / (zero - full), 0, 1)
    inv = ~t
    out = {}
    for o in route['options']:
        if len(o['path']) < 2:
            continue
        line = proj(LineString([(b, a) for a, b in o['path']]))
        n = max(2, int(line.length / STEP) + 1)
        pts = [line.interpolate(i / (n - 1), normalized=True) for i in range(n)]
        cols, rows = zip(*(inv * (p.x, p.y) for p in pts))
        rows = np.clip(np.array(rows).astype(int), 0, shp[0] - 1)
        cols = np.clip(np.array(cols).astype(int), 0, shp[1] - 1)
        z = np.zeros(n)
        near, nearAny, wide, wideAny = z.copy(), z.copy(), z.copy(), z.copy()
        for size, dd in dists.items():
            d = dd[rows, cols]
            a, b = ramp(d, NEAR_FULL, NEAR_ZERO), ramp(d, WIDE_FULL, WIDE_ZERO)
            near, nearAny = np.maximum(near, a * size), np.maximum(nearAny, a)
            wide, wideAny = np.maximum(wide, b * size), np.maximum(wideAny, b)
        res_o = {'near': near, 'nearAny': nearAny, 'wide': wide, 'wideAny': wideAny}
        if salt_d is not None:
            d = salt_d[rows, cols]
            res_o['nearAll'] = np.maximum(nearAny, ramp(d, NEAR_FULL, NEAR_ZERO))
            res_o['wideAll'] = np.maximum(wideAny, ramp(d, WIDE_FULL, WIDE_ZERO))
        else:
            res_o['nearAll'], res_o['wideAll'] = nearAny, wideAny
        res_o = {k: round(100 * float(v.mean())) for k, v in res_o.items()}
        if wet_d is not None and CHECK:
            mapped = nearAny >= 1
            CHECK.append((int(mapped.sum()), int((mapped & (wet_d[rows, cols] <= GULLY_M)).sum()), int((~mapped).sum()), int(((~mapped) & (wet_d[rows, cols] <= GULLY_M)).sum())))
        if wet_d is not None:
            # Beside tidal water a dip or flow line is the tidal flat or creek
            # itself, salty, so it is never counted as a fresh gully (27 Dec).
            salty = ramp(salt_d[rows, cols], NEAR_FULL, NEAR_ZERO) >= 1 if salt_d is not None else np.zeros(n, bool)
            res_o['gully'] = round(100 * float(((wet_d[rows, cols] <= GULLY_M) & (nearAny < 1) & ~salty).mean()))
        elif wet is not None:
            res_o['gully'] = 0
        if surf:
            res_o['land'] = landform.landform(path, line, surf)
        out[o['id']] = res_o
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
        found = list(pool.map(lambda c: trail_water(routes[c['id']], cache), todo))
    for c, w in zip(todo, found):
        for o in c['options']:
            if o['id'] in w:
                land = w[o['id']].pop('land', None)
                o['trailWater'] = w[o['id']]
                if land:
                    o['trailLand'] = land
    head = '{"schemaVersion":1,"source":"%s","checks":[\n' % d['source']
    out.write_text(head + ',\n'.join(json.dumps(c, separators=(',', ':')) for c in d['checks']) + '\n]}\n')
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    print(f'{len(todo)} spots')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2:])
