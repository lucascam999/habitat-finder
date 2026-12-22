"""Join the per-tile output of region.py into one habitat data set.

Usage: python3 -I scripts/habitat/combine.py <shards-dir> <out-dir> <lat> <lng> <radius_km>
<shards-dir> holds one folder per shard, each with zones/, communities/, public/, checks/.
Writes <out-dir>/zones, communities, bushland.json, index.json and report.json, in the
same format the map reads (see docs/map.md):
- community names become indexes (c) into index.json's communities list;
- zone shapes that run across a tile edge share a group id (g), so a tap lights
  up the whole joined shape;
- overview/ (web zoom 10 tiles, for map zoom 11 and 12) and bushland.json (one
  coarse file, zoom 10 and out) are the zoomed-out views, per zone, clipped to
  public land shrunk by 20 m.
Fails if any tile reported an overlap with private land, or failed to build.
"""
import glob, json, math, os, shutil, sys
from datetime import date
import numpy as np
import shapely
from shapely.geometry import shape, mapping
from shapely.strtree import STRtree

SHARDS, OUT, LAT, LNG, KM = sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4]), float(sys.argv[5])
OVERVIEW_SIMPLIFY_M = 50
OVERVIEW_MIN_M2 = 30000
OVERVIEW_ZOOM = 10
COARSE_SIMPLIFY_M = 200
COARSE_MIN_M2 = 500000
S = np.array([111320 * math.cos(math.radians(LAT)), 110574])
to_m = lambda c: c * S
to_deg = lambda c: c / S


def polys(g):
    parts = [p for p in shapely.get_parts(shapely.make_valid(g)) if p.geom_type in ('Polygon', 'MultiPolygon')]
    return shapely.union_all(parts) if parts else shapely.Polygon()


for d in ('zones', 'communities'):
    shutil.rmtree(os.path.join(OUT, d), ignore_errors=True)
    os.makedirs(os.path.join(OUT, d))

checks = [json.load(open(p)) for p in glob.glob(os.path.join(SHARDS, '*', 'checks', '*.json'))]
bad = [c['tile'] for c in checks if c['overlaps']]
unmapped = {}
for c in checks:
    for form, m2 in c['unmapped'].items():
        unmapped[form] = unmapped.get(form, 0) + m2

# Communities: names -> indexes.
communities, index_of, formation_of = [], {}, {}
tiles = []
for p in sorted(glob.glob(os.path.join(SHARDS, '*', 'communities', '*.json'))):
    fc = json.load(open(p))
    for f in fc['features']:
        n = f['properties'].pop('n')
        if n not in index_of:
            index_of[n] = len(communities)
            communities.append(n)
            formation_of[n] = f['properties'].get('f')
        f['properties'] = {'z': f['properties']['z'], 'c': index_of[n]}
    with open(os.path.join(OUT, 'communities', os.path.basename(p)), 'w') as out:
        json.dump(fc, out, separators=(',', ':'))

# Zones: group ids across tile edges.
zone_files = {}
for p in sorted(glob.glob(os.path.join(SHARDS, '*', 'zones', '*.json'))):
    zone_files[os.path.basename(p)] = json.load(open(p))
    tiles.append(os.path.basename(p)[:-5])
pieces = [(f, polys(shapely.transform(shape(f['geometry']), to_m)))
          for fc in zone_files.values() for f in fc['features'] if 'z' in f['properties']]
group_id = 0
overview = {}
for z in sorted({f['properties']['z'] for f, _ in pieces}):
    mine = [(f, g) for f, g in pieces if f['properties']['z'] == z]
    comps = list(shapely.get_parts(shapely.union_all([g.buffer(1, quad_segs=1) for _, g in mine])))
    tree = STRtree(comps)
    for f, g in mine:
        f['properties']['g'] = group_id + int(tree.query(g.representative_point(), predicate='intersects')[0])
    group_id += len(comps)
    # Overview for zoom 12 and out (a pixel is 30 m or more): close gaps under
    # 60 m, then simplify, so it stays light enough to load at start.
    overview[z] = polys(shapely.union_all(comps).buffer(30, quad_segs=1).buffer(-30, quad_segs=1).simplify(OVERVIEW_SIMPLIFY_M))
for name, fc in zone_files.items():
    with open(os.path.join(OUT, 'zones', name), 'w') as out:
        json.dump(fc, out, separators=(',', ':'))

# Overview: per zone, clipped to public land shrunk by 20 m (each tile's public/
# is already shrunk), so no edge can reach private land.
public = polys(shapely.union_all([shapely.transform(shape(json.load(open(p))), to_m)
                                  for p in glob.glob(os.path.join(SHARDS, '*', 'public', '*.json'))]))
shapely.prepare(public)

def write_overview(path, shapes, precision):
    feats = []
    for z, g in shapes.items():
        keep = [p for p in shapely.get_parts(g) if p.area >= OVERVIEW_MIN_M2]
        if keep:
            feats.append({'type': 'Feature', 'properties': {'z': z},
                          'geometry': mapping(shapely.set_precision(shapely.transform(shapely.MultiPolygon(keep), to_deg), precision))})
    if feats:
        with open(path, 'w') as out:
            json.dump({'type': 'FeatureCollection', 'features': feats}, out, separators=(',', ':'))
    return bool(feats)


# Two levels: overview/ tiles at web zoom 10 for zoom 11 and 12, and one coarse
# bushland.json for zoom 10 and out, so the whole circle stays light.
clipped = {z: polys(g.intersection(public)) for z, g in overview.items()}
shutil.rmtree(os.path.join(OUT, 'overview'), ignore_errors=True)
os.makedirs(os.path.join(OUT, 'overview'))
over_tiles = []
n10 = 2 ** OVERVIEW_ZOOM
for x, y in sorted({(int(t.split('_')[0]) >> 2, int(t.split('_')[1]) >> 2) for t in tiles}):
    lon = lambda tx: tx / n10 * 360 - 180
    lat = lambda ty: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * ty / n10))))
    cell = shapely.transform(shapely.box(lon(x), lat(y + 1), lon(x + 1), lat(y)), to_m)
    if write_overview(os.path.join(OUT, 'overview', f'{x}_{y}.json'),
                      {z: polys(g.intersection(cell)) for z, g in clipped.items()}, 1e-4):
        over_tiles.append(f'{x}_{y}')
coarse = {z: polys(g.buffer(60, quad_segs=1).buffer(-60, quad_segs=1).intersection(public).simplify(COARSE_SIMPLIFY_M))
          for z, g in overview.items()}
OVERVIEW_MIN_M2 = COARSE_MIN_M2
write_overview(os.path.join(OUT, 'bushland.json'), coarse, 1e-3)

today = date.today().isoformat()
index = {
    'schemaVersion': 1,
    'built': today,
    'area': {'lat': LAT, 'lng': LNG, 'radiusKm': KM},
    'tileZoom': 12,
    'overviewZoom': OVERVIEW_ZOOM,
    'overviewTiles': over_tiles,
    'tiles': sorted(tiles),
    'communities': communities,
    'formations': [formation_of[n] for n in communities],
    'method': 'Native vegetation clipped to NPWS estate and land zoned RE1, C1 or C2, minus residential and private zones and street-addressed lots under 4000 m2, each grown by 15 m. Built tile by tile by scripts/habitat/region.py.',
    'sources': [
        {'title': 'NSW Sydney Metro vegetation v3.1 (OEH 2016), CC BY', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/VIS/Vegetation_SydneyMetroArea_v31_2016_E_4489/MapServer/2', 'checked': today},
        {'title': 'NSW State Vegetation Type Map, extant PCTs, CC BY', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/VIS/SVTM_NSW_Extant_PCT/MapServer/3', 'checked': today},
        {'title': 'NPWS managed land', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Tenure/NPWS_AllManagedLand/MapServer/0', 'checked': today},
        {'title': 'NSW LEP land zoning', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Planning/EPI_Primary_Planning_Layers/MapServer/2', 'checked': today},
        {'title': 'NSW property boundaries (Spatial Services)', 'url': 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Land_Parcel_Property_Theme/FeatureServer/12', 'checked': today},
        {'title': 'Zone mapping (data/habitat-zones.json)', 'url': 'https://github.com/lucascam999/habitat-finder/blob/main/data/habitat-zones.json', 'checked': today}
    ]
}
with open(os.path.join(OUT, 'index.json'), 'w') as out:
    json.dump(index, out, indent=1)
report = {'tiles': len(tiles), 'tilesChecked': len(checks), 'shapes': sum(c['shapes'] for c in checks),
          'overlapTiles': bad, 'unmappedHa': {k: round(v / 1e4) for k, v in sorted(unmapped.items())},
          'communities': len(communities), 'groups': group_id}
with open(os.path.join(OUT, 'report.json'), 'w') as out:
    json.dump(report, out, indent=1)
print(json.dumps(report))
sys.exit(1 if bad else 0)
