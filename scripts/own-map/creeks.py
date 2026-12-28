"""The state governments' own creek lines around every walk, for our own map.

Usage: python3 -I scripts/own-map/creeks.py <workDir>

OpenStreetMap has only about 4 in 10 of the mapped creeks near our walks
(measured on 66 walks, 28 Dec 2026), and it is the small ones frogs use that
are missing. Reads <workDir>/near.json (near.mjs) and writes
<workDir>/creeks.gpkg and creeks-done.json: the squares it answered for, where
these lines take the place of OpenStreetMap's. A square that can't be read keeps OpenStreetMap's.
Answers are kept in <workDir>/creeks/, so the monthly job asks only for new squares.
"""
import importlib.util, json, math, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import geopandas as gpd
import shapely
from shapely.geometry import box, shape

spec = importlib.util.spec_from_file_location('streams', Path(__file__).resolve().parents[1] / 'streams' / 'build.py')
streams = importlib.util.module_from_spec(spec)
spec.loader.exec_module(streams)
SPARE = 0.0015  # past the square's edge, so lines run on into the next


def square(key):
    x, y = map(int, key.split('_'))
    lat = lambda t: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * t / 4096))))
    return (x / 4096 * 360 - 180, lat(y + 1), (x + 1) / 4096 * 360 - 180, lat(y))


def main(work):
    cache = work / 'creeks'
    cache.mkdir(parents=True, exist_ok=True)

    def one(key):
        w, s, e, n = (round(v, 5) for v in square(key))
        try:
            got = streams.query(streams.HYDRO, (w - SPARE, s - SPARE, e + SPARE, n + SPARE), 'classsubtype in (1,2)', 'topoid,hydroname,hydronametype,perenniality,classsubtype', cache, key)
        except (OSError, SystemExit, ValueError, KeyError) as err:
            print(f'{key}: {str(err)[:120]}', flush=True)
            return key, None
        return key, got

    keys = json.loads((work / 'near.json').read_text())
    with ThreadPoolExecutor(6) as p: answers = list(p.map(one, keys))
    done = [k for k, got in answers if got]
    failed = sum(got is None for _, got in answers)
    print(f'{len(keys)} squares: {len(done)} with creeks, {failed} could not be read')
    if failed > len(keys) / 10: raise SystemExit('Too many squares failed: the creek maps may be down, try again later')
    rows, shapes = [], []
    for k, got in answers:
        cell = box(*square(k))
        for f in got or []:
            if not f.get('geometry'): continue
            g = shapely.clip_by_rect(shape(f['geometry']), *cell.buffer(SPARE).bounds)
            if g.is_empty: continue
            p = f['properties']
            name = ' '.join(w for w in (p.get('hydroname'), p.get('hydronametype')) if w).title()
            rows.append((k, name or None, 'drain' if p.get('classsubtype') == 2 else 'river' if name.endswith('River') else 'creek', 0 if p.get('perenniality') == 1 else 1))
            shapes.append(g)
    gpd.GeoDataFrame(rows, columns=['sq', 'n', 'k', 'dry'], geometry=shapes, crs=4326).to_file(work / 'creeks.gpkg', layer='creeks', driver='GPKG', engine='pyogrio')
    (work / 'creeks-done.json').write_text(json.dumps(done))


if __name__ == '__main__': main(Path(sys.argv[1]))
