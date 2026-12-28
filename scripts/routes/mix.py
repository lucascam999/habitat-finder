#!/usr/bin/env python3
"""Fill in a route's habitat mix from the finished habitat map.

    python3 -I scripts/routes/mix.py <habitatDir> [spotId ...]

Routes in a new area are often built before the area's habitat map, so their
habitatMix says "none" all the way. Run this once the map is out (unpack
habitat.tar.gz from the habitat-data release into habitatDir). With no ids it
does every route whose mix is empty. Sampling matches build.py: every 20 m,
a zone within 10 m counts. A night drive whose road reserve is too wide for
that takes the nearest zone within 40 m, or 60 m
beside an outback highway: the bush on the verge.

The habitat map stops at public land, so a public road between cattle leases can
be blank all the way. Where half or more of a drive or a road walk is blank, the bush beside
it comes straight from the state's vegetation map instead, whoever owns it (states
whose adapter has vegetation()). That sets the mix only: nothing extra is drawn.
"""
import json, math, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from shapely import STRtree, affinity, make_valid
from shapely.geometry import LineString, box, shape

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts' / 'states'))
import states
ZONE_FILE = Path(__file__).resolve().parents[2] / 'data' / 'habitat-zones.json'
BLANK_FROM = 50  # % of a drive with no habitat drawn beside it
CELL = 0.03      # degrees: the vegetation is asked for in boxes this big along the road
KY = 110574
habitat = Path(sys.argv[1])
only = set(sys.argv[2:])
TILES = {}


def tile_zones(t):
    """[(shape, zone)] of one tile, in degrees."""
    if t not in TILES:
        fs = json.loads((habitat / 'zones' / f'{t}.json').read_text())['features']
        TILES[t] = [(shape(f['geometry']), f['properties']['z']) for f in fs if 'z' in f['properties']]
    return TILES[t]


def bounds(t, zoom):
    """west, south, east, north of a web map tile "x_y"."""
    x, y = map(int, t.split('_'))
    n = 2 ** zoom
    lat = lambda v: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * v / n))))
    return x / n * 360 - 180, lat(y + 1), (x + 1) / n * 360 - 180, lat(y)


def bush(part):
    """[(shape, zone)] from what a state's vegetation() gives: ready-made rows (Queensland) or map features (the rest)."""
    if part and isinstance(part[0], dict):
        zone = {f: z['id'] for z in json.loads(ZONE_FILE.read_text())['zones'] for f in z['formations']}
        return [(make_valid(shape(f['geometry'])), zone.get(f['properties']['formation'])) for f in part]
    return [row[:2] for row in part]


def verge_zones(path):
    """[(shape, zone)] of the vegetation beside a road, public land or not. None where the state has no such map here."""
    lat, lng = path[0]
    state = states.state_of(lng, lat)
    veg = None if state == 'NSW' else getattr(states.adapter(state), 'vegetation', None)
    if not veg: return None
    line = LineString([(b, a) for a, b in path]).segmentize(0.002)
    cells = {(math.floor(x / CELL), math.floor(y / CELL)) for x, y in line.buffer(0.0006).exterior.coords} | {(math.floor(x / CELL), math.floor(y / CELL)) for x, y in line.coords}
    near = line.buffer(0.0008)
    with ThreadPoolExecutor(3) as pool:
        found = pool.map(lambda c: veg((c[0] * CELL, c[1] * CELL, (c[0] + 1) * CELL, (c[1] + 1) * CELL)), sorted(cells))
        return [(g.intersection(near), z) for part in found for g, z in bush(part) if z and g.intersects(near)]


def mix_of(path, tiles, zoom, reach=10, extra=None):
    kx = 111320 * math.cos(math.radians(path[0][0]))
    line = LineString([(lng * kx, lat * KY) for lat, lng in path])
    lats, lngs = [p[0] for p in path], [p[1] for p in path]
    near = box(min(lngs) - 0.001, min(lats) - 0.001, max(lngs) + 0.001, max(lats) + 0.001)
    here = [t for t in tiles if box(*bounds(t, zoom)).intersects(near)]
    drawn = extra if extra is not None else [(g, z) for t in here for g, z in tile_zones(t) if g.intersects(near)]
    zones = [(affinity.scale(g, xfact=kx, yfact=KY, origin=(0, 0)), z) for g, z in drawn]
    tree, n, mix = STRtree([g for g, _ in zones]), 0, {}
    d = 0.0
    while d <= line.length:
        p = line.interpolate(d)
        near_p = [(zones[i][0].distance(p), zones[i][1]) for i in tree.query(p.buffer(reach))]
        hit = next((z for d_, z in (near_p if reach == 10 else sorted(near_p)) if d_ <= reach), 'none')
        mix[hit] = mix.get(hit, 0) + 1
        n += 1
        d += 20
    return {k: round(v * 100 / n) for k, v in sorted(mix.items(), key=lambda kv: -kv[1])}


def main():
    index = json.loads((habitat / 'index.json').read_text())
    file = ROOT / 'data' / 'routes.json'
    data = json.loads(file.read_text())
    roads = {s['id'] for s in json.loads((ROOT / 'data' / 'spots.json').read_text())['spots'] if s['route']['kind'] == 'public-road'}
    changed = 0
    for r in data['routes']:
        for o in r['options']:
            if (r['id'] not in only) if only else (o.get('habitatMix') != {'none': 100}): continue
            mix = mix_of(o['path'], index['tiles'], index['tileZoom'])
            for reach in (40, 60):
                if mix.get('none', 0) >= 80 and o['mode'] == 'cruise': mix = mix_of(o['path'], index['tiles'], index['tileZoom'], reach)
            if mix.get('none', 0) >= BLANK_FROM and (o['mode'] == 'cruise' or r['id'] in roads):
                verge = verge_zones(o['path'])
                if verge: mix = mix_of(o['path'], [], index['tileZoom'], 40, verge)
            print(r['id'], o['id'], mix)
            if mix != o.get('habitatMix'):
                o['habitatMix'] = mix
                changed += 1
    file.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')))
    print(changed, 'changed')


if __name__ == '__main__':
    main()
