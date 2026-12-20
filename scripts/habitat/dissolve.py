"""Join touching shapes of the same zone into one shape per tile (Lucas, 20 Dec 2026).

Usage: python3 -I scripts/habitat/dissolve.py <built-dir>
Reads communities/{x}_{y}.json (one shape per vegetation community, from build.py)
and writes zones/{x}_{y}.json: one joined shape per zone, plus outline-only shapes
for hanging swamps and soaks. The map draws zones/ and only fetches communities/
when a zone is tapped, to name the community under the finger.

Gaps under 10 m between shapes of the same zone (left by simplifying each
community on its own) are closed. That adds at most 5 m at any edge, well inside
the 15 m keep-away from private land, and check.py checks the result anyway.
"""
import glob, json, math, os, re, sys
import numpy as np
import shapely
from shapely.geometry import shape, mapping
from shapely.strtree import STRtree

BUILT = sys.argv[1]
CLOSE_M = 5
SIMPLIFY_M = 4
MIN_AREA_M2 = 150
# Same rule as SWAMP_COMMUNITY in src/map.js.
SWAMP = re.compile(r'upland swamp|heath swamps|cliff-face soak|seepage|button grass', re.I)
LAT0 = math.radians(-33.75)
SCALE = np.array([111320 * math.cos(LAT0), 110574])
to_m = lambda c: c * SCALE
to_deg = lambda c: c / SCALE

communities = json.load(open(os.path.join(BUILT, 'index.json')))['communities']
os.makedirs(os.path.join(BUILT, 'zones'), exist_ok=True)
for old in glob.glob(os.path.join(BUILT, 'zones', '*.json')):
    os.remove(old)


def polys(g):
    parts = [p for p in shapely.get_parts(shapely.make_valid(g)) if p.geom_type in ('Polygon', 'MultiPolygon')]
    return shapely.union_all(parts) if parts else shapely.Polygon()


def feature(props, g, precision=1e-5):
    return {'type': 'Feature', 'properties': props,
            'geometry': mapping(shapely.set_precision(shapely.transform(g, to_deg), precision))}


before = 0
tiles = {}  # tile file -> list of (props, metre geometry)
for p in sorted(glob.glob(os.path.join(BUILT, 'communities', '*.json'))):
    feats = json.load(open(p))['features']
    before += len(feats)
    by_zone, swamps = {}, []
    for f in feats:
        g = shapely.make_valid(shapely.transform(shape(f['geometry']), to_m))
        by_zone.setdefault(f['properties']['z'], []).append(g)
        if SWAMP.search(communities[f['properties']['c']]):
            swamps.append(g)
    out = []
    for z, group in by_zone.items():
        joined = polys(shapely.union_all(group).buffer(CLOSE_M, quad_segs=2).buffer(-CLOSE_M, quad_segs=2)
                       .simplify(SIMPLIFY_M, preserve_topology=True))
        out += [({'z': z}, g) for g in shapely.get_parts(joined) if g.area >= MIN_AREA_M2]
    if swamps:
        joined = polys(shapely.union_all(swamps).simplify(SIMPLIFY_M, preserve_topology=True))
        out += [({'s': 1}, g) for g in shapely.get_parts(joined) if g.area >= MIN_AREA_M2]
    tiles[p] = out

# Pieces of one zone that run on across a tile edge share a group id (g), so a
# tap lights up the whole joined shape, not just the part in one tile.
group_id = 0
for z in sorted({props['z'] for out in tiles.values() for props, _ in out if 'z' in props}):
    pieces = [(props, g) for out in tiles.values() for props, g in out if props.get('z') == z]
    comps = list(shapely.get_parts(shapely.union_all([g.buffer(1, quad_segs=1) for _, g in pieces])))
    tree = STRtree(comps)
    for props, g in pieces:
        hit = tree.query(g.representative_point(), predicate='intersects')
        props['g'] = group_id + int(hit[0])
    group_id += len(comps)

after = 0
for p, out in tiles.items():
    after += len(out)
    with open(os.path.join(BUILT, 'zones', os.path.basename(p)), 'w') as f:
        json.dump({'type': 'FeatureCollection', 'features': [feature(props, g) for props, g in out]}, f, separators=(',', ':'))
print(before, 'community shapes joined into', after, 'zone and swamp shapes,', group_id, 'joined zone areas')
