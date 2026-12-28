#!/usr/bin/env python3
"""Fill in a route's habitat mix from the finished habitat map.

    python3 -I scripts/routes/mix.py <habitatDir> [spotId ...]

Routes in a new area are often built before the area's habitat map, so their
habitatMix says "none" all the way. Run this once the map is out (unpack
habitat.tar.gz from the habitat-data release into habitatDir). With no ids it
does every route whose mix is empty. Sampling matches build.py: every 20 m,
a zone within 10 m counts. A night drive whose road reserve is too wide for
that takes the nearest zone within 40 m, or 60 m beside an outback highway:
the bush on the verge.
"""
import json, math, sys
from pathlib import Path
from shapely import STRtree, affinity
from shapely.geometry import LineString, box, shape

ROOT = Path(__file__).resolve().parents[2]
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


def mix_of(path, tiles, zoom, reach=10):
    kx = 111320 * math.cos(math.radians(path[0][0]))
    line = LineString([(lng * kx, lat * KY) for lat, lng in path])
    lats, lngs = [p[0] for p in path], [p[1] for p in path]
    near = box(min(lngs) - 0.001, min(lats) - 0.001, max(lngs) + 0.001, max(lats) + 0.001)
    here = [t for t in tiles if box(*bounds(t, zoom)).intersects(near)]
    zones = [(affinity.scale(g, xfact=kx, yfact=KY, origin=(0, 0)), z) for t in here for g, z in tile_zones(t) if g.intersects(near)]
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
    changed = 0
    for r in data['routes']:
        for o in r['options']:
            if (r['id'] not in only) if only else (o.get('habitatMix') != {'none': 100}): continue
            mix = mix_of(o['path'], index['tiles'], index['tileZoom'])
            for reach in (40, 60):
                if mix.get('none', 0) >= 80 and o['mode'] == 'cruise': mix = mix_of(o['path'], index['tiles'], index['tileZoom'], reach)
            print(r['id'], o['id'], mix)
            if mix != o.get('habitatMix'):
                o['habitatMix'] = mix
                changed += 1
    file.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')))
    print(changed, 'changed')


if __name__ == '__main__':
    main()
