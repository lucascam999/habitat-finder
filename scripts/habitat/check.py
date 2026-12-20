"""Check the built habitat layers never touch private land.

Usage: python3 -I scripts/habitat/check.py <raw-dir> <built-dir>
Checks the zone tiles and the zoomed-out overview. Fails if any polygon overlaps a residential or private zone, or a
street-addressed lot under 4000 m2, by more than 1 m2 (rounding).
"""
import glob, json, os, sys
import shapely
from shapely.geometry import shape
from shapely.strtree import STRtree

RAW, BUILT = sys.argv[1:3]
PRIVATE_PREFIXES = ('R', 'E', 'MU', 'B', 'IN', 'RU', 'C3', 'C4', 'SP1', 'SP3', 'RE2')
private = []
for p in glob.glob(os.path.join(RAW, 'zoning_*.json')):
    for f in json.load(open(p))['features']:
        c = str(f['properties'].get('SYM_CODE') or '')
        if f.get('geometry') and c.startswith(PRIVATE_PREFIXES) and c not in ('RE1', 'C1', 'C2'):
            private.append(shapely.make_valid(shape(f['geometry'])))
for p in glob.glob(os.path.join(RAW, 'props', '*.json')):
    private += [shapely.make_valid(shape(f['geometry'])) for f in json.load(open(p))['features'] if f.get('geometry')]
tree = STRtree(private)
M2 = 1 / (111320 * 0.83 * 110574)  # one square metre in square degrees near Sydney
bad = 0
n = 0
for p in sorted(glob.glob(os.path.join(BUILT, 'zones', '*.json')) + glob.glob(os.path.join(BUILT, 'communities', '*.json'))) + [os.path.join(BUILT, 'bushland.json')]:
    for f in json.load(open(p))['features']:
        n += 1
        g = shapely.make_valid(shape(f['geometry']))
        for i in tree.query(g, predicate='intersects'):
            a = g.intersection(private[i]).area
            if a > M2:
                bad += 1
                print('OVERLAP', os.path.basename(p), round(a / M2), 'm2', g.representative_point())
print(n, 'zone polygons checked,', bad, 'overlaps')
sys.exit(1 if bad else 0)
