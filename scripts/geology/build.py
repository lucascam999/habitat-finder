"""Build the rock type layer from NSW Seamless Geology.

Usage: python3 -I scripts/geology/build.py <raw-dir> <out.json>
<raw-dir> holds GeoJSON downloads (outSR=4326) of these Seamless Geology layers,
clipped by envelope to BBOX (see fetch.sh):
  PTB.json   Permian-Triassic basins, bedrock (Hawkesbury Sandstone, Wianamatta shales, Narrabeen Group)
  CSP_*.json Cenozoic sedimentary provinces, surface cover (alluvium, coastal sand, estuarine)
  MIP.json   Mesozoic igneous province (diatreme breccia, basalt, picrite, teschenite)
Units are sorted into 6 rock classes by unit name and lithology. Surface cover
(CSP) is drawn over bedrock; made ground and reservoirs are left out, so the
bedrock under them shows. Rock maps cover all land: this is a reference layer,
not habitat, so it is not clipped to public land.
"""
import glob, json, math, os, sys
import numpy as np
import shapely
from shapely.geometry import shape, mapping, box

RAW, OUT = sys.argv[1:3]
BBOX = (150.78, -33.99, 151.45, -33.44)
SIMPLIFY_M = 12
MIN_AREA_M2 = 2000
LAT0 = math.radians(-33.75)
SCALE = np.array([111320 * math.cos(LAT0), 110574])

CLASSES = {
    'sandstone': 'Hawkesbury Sandstone',
    'narrabeen': 'Narrabeen sandstone and claystone',
    'shale': 'Wianamatta shale',
    'volcanic': 'Volcanic breccia and basalt',
    'alluvium': 'Creek and river alluvium',
    'sand': 'Coastal sand and estuarine mud',
}


def rock_class(p):
    name = (p.get('Unit_Name') or '')
    group = (p.get('Group_Suite') or '')
    lith = (p.get('Dominant_Lithology') or '')
    if name.startswith('Anthropogenic') or 'Hole in Dataset' in name:
        return None
    if name.startswith('Hawkesbury Sandstone'):
        return 'sandstone'
    if group == 'Narrabeen Group' or name in ('Terrigal Formation', 'Bald Hill Claystone', 'Burralow Formation'):
        return 'narrabeen'
    if group == 'Wianamatta Group' or name in ('Mittagong Formation', 'Minchinbury Sandstone', 'Ashfield Shale', 'Bringelly Shale'):
        return 'shale'
    if 'igneous' in name.lower() or name == 'Prospect Picrite' or lith in ('Breccia', 'Basalt', 'Dolerite', 'Ultrabasic igneous rock'):
        return 'volcanic'
    if name.startswith('Alluvi') or 'Gravel' in name:
        return 'alluvium'
    if name.startswith(('Coastal', 'Estuar')):
        return 'sand'
    return None


def load(pattern):
    out = []
    for p in sorted(glob.glob(os.path.join(RAW, pattern))):
        out += [f for f in json.load(open(p)).get('features', []) if f.get('geometry')]
    return out


to_m = lambda c: c * SCALE
to_deg = lambda c: c / SCALE
frame = shapely.transform(box(*BBOX), to_m)
layers = {'bedrock': load('PTB.json'), 'cover': load('CSP_*.json'), 'igneous': load('MIP.json')}
shapes, unknown = {k: [] for k in CLASSES}, set()
for layer in ('bedrock', 'cover', 'igneous'):
    for f in layers[layer]:
        c = rock_class(f['properties'])
        if not c:
            unknown.add(f['properties'].get('Unit_Name'))
            continue
        g = shapely.make_valid(shapely.transform(shape(f['geometry']), to_m)).intersection(frame)
        shapes[c].append((layer, g, f['properties']))

# Cover sits on bedrock and dykes cut through both: later layers win.
cover = shapely.union_all([g for c in shapes for layer, g, _ in shapes[c] if layer != 'bedrock'])
igneous = shapely.union_all([g for c in shapes for layer, g, _ in shapes[c] if layer == 'igneous'])
feats = []
for c, items in shapes.items():
    g = shapely.union_all([g for layer, g, _ in items])
    if c in ('sandstone', 'narrabeen', 'shale'):
        g = g.difference(cover)
    elif c != 'volcanic':
        g = g.difference(igneous)
    g = g.simplify(SIMPLIFY_M, preserve_topology=True)
    parts = [p for p in shapely.get_parts(shapely.make_valid(g)) if p.geom_type == 'Polygon' and p.area >= MIN_AREA_M2]
    if not parts:
        continue
    units = sorted({p.get('Unit_Name') for _, _, p in items})
    feats.append({'type': 'Feature', 'properties': {'rock': c, 'label': CLASSES[c], 'units': units},
                  'geometry': mapping(shapely.set_precision(shapely.transform(shapely.MultiPolygon(parts), to_deg), 1e-4))})
    print(c, len(parts), 'shapes from', len(items), 'map units')
out = {'type': 'FeatureCollection', 'features': feats}
json.dump(out, open(OUT, 'w'), separators=(',', ':'))
print('left out:', sorted(u for u in unknown if u))
print(os.path.getsize(OUT) // 1024, 'KB')
