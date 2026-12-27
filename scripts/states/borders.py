"""Make scripts/states/borders.json: the outline of each state, for states.py.

Usage: python3 -I scripts/states/borders.py
Needs pyarrow and shapely 2.1. Run again only if a border looks wrong.

Source: OpenStreetMap (ODbL) through Overture Maps divisions, land outlines.
Shared borders are simplified together, about 40 m out at most, so no gap or
overlap opens between two states. Jervis Bay Territory counts as NSW: the NSW
map layers cover it.
"""
import json, runpy
from pathlib import Path
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as pfs
import shapely
from shapely import wkb

TOLERANCE = 0.0004  # degrees
SEA = 0.05  # degrees
OUT = Path(__file__).with_name('borders.json')
RELEASE = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'overture.py'))['latest']()

fs = pfs.S3FileSystem(anonymous=True, region='us-west-2')
data = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/theme=divisions/type=division_area/', filesystem=fs, format='parquet')
rows = data.to_table(filter=(pc.field('country') == 'AU') & (pc.field('subtype') == 'region') & (pc.field('class') == 'land'), columns=['region', 'names', 'geometry']).to_pylist()
shapes = {}
for r in rows:
    state = (r['region'] or '')[3:] or ('NSW' if r['names']['primary'] == 'Jervis Bay Territory' else None)
    if state: shapes.setdefault(state, []).append(wkb.loads(r['geometry']))
names = sorted(shapes)
whole = [shapely.union_all(shapes[n]) for n in names]
# Reach a little way out to sea, so a pin on the shore has a state and the ragged
# coast itself is not stored. Land borders are kept as they are.
grown, taken = [], shapely.Polygon()
for i, g in enumerate(whole):
    others = shapely.union_all([o for j, o in enumerate(whole) if j != i])
    big = g.buffer(SEA, quad_segs=1).difference(others).difference(taken)
    grown.append(shapely.multipolygons([p for p in shapely.get_parts(big) if p.geom_type == 'Polygon' and p.area > 1e-3]))
    taken = taken.union(big)
slim = shapely.coverage_simplify(grown, TOLERANCE)
OUT.write_text(json.dumps({'source': f'OpenStreetMap contributors, ODbL, via Overture Maps {RELEASE}',
                           'states': {n: json.loads(shapely.to_geojson(shapely.set_precision(g, 1e-5))) for n, g in zip(names, slim)}}, separators=(',', ':')) + '\n')
for n, g in zip(names, slim): print(n, shapely.get_num_coordinates(g))
print(OUT.stat().st_size // 1024, 'KB')
