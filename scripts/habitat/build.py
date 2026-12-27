"""Build the habitat map layers from the raw downloads made by fetch.py.

Usage: python3 -I scripts/habitat/build.py <raw-dir> <zone-mapping.json> <out-dir>

Method (see docs/map.md):
Vegetation comes from the Sydney Metro map, with the statewide SVTM map filling
cells it leaves out (Berowra Valley, north of the Hawkesbury).
1. Public land = NPWS estate + land zoned RE1 (Public Recreation), C1 (National
   Parks and Nature Reserves) or C2 (Environmental Conservation).
2. Remove every street-addressed property under 4000 m2 (house lots) and every
   residential or private zone, each grown by 15 m, so no polygon touches them.
3. Habitat zones = mapped native vegetation clipped to that public land with
   true polygon intersection, sorted into the 4 zones by data/habitat-zones.json.
4. Cut into web map tiles at zoom 12 (communities/, one shape per community;
   dissolve.py then joins them into zones/), plus a lighter overview in the same 4 zone colours.
Requires shapely 2.
"""
import glob, json, math, os, sys
from datetime import date
import shapely
from shapely.geometry import shape, mapping, box
from shapely.ops import unary_union
import numpy as np
from shapely.strtree import STRtree

RAW, MAPPING, OUT = sys.argv[1:4]
TILE_ZOOM = 12
BUFFER_M = 15
# Zones that are never public bushland. Everything not listed in PUBLIC_ZONES is
# ignored anyway; this list is what gets the 15 m keep-away buffer.
PRIVATE_PREFIXES = ('R', 'E', 'MU', 'B', 'IN', 'RU', 'C3', 'C4', 'SP1', 'SP3', 'RE2')
PUBLIC_ZONES = {'RE1', 'C1', 'C2'}
SMALL_WATER_HA = 2
SIMPLIFY_M = 4  # vertex spacing tolerance, well under the 15 m keep-away buffer
MIN_AREA_M2 = 150
OVERVIEW_MIN_M2 = 2000  # about two screen pixels at zoom 12  # drop specks too small to see or walk  # open water counts only as ponds and dams, not estuaries

# Local metre grid around Sydney (equirectangular), accurate to well under 1%.
LAT0 = math.radians(-33.75)
KX, KY = 111320 * math.cos(LAT0), 110574
SCALE = np.array([KX, KY])
to_m = lambda c: c * SCALE
to_deg = lambda c: c / SCALE


def transform(fn, g):
    return shapely.transform(g, fn)


def load(prefix):
    feats = []
    for p in sorted(glob.glob(os.path.join(RAW, f'{prefix}_*.json'))):
        feats += [f for f in json.load(open(p)).get('features', []) if f.get('geometry')]
    return feats


def geom_m(f):
    return shapely.make_valid(transform(to_m, shape(f['geometry'])))


def polys(g):
    # Keep only polygon parts of a geometry collection.
    parts = [p for p in shapely.get_parts(g) if p.geom_type in ('Polygon', 'MultiPolygon')]
    return unary_union(parts) if parts else shapely.Polygon()


print('loading', flush=True)
zoning = load('zoning')
npws = [geom_m(f) for f in load('npws')]
public_zone = [geom_m(f) for f in zoning if f['properties'].get('SYM_CODE') in PUBLIC_ZONES]
private_zone = [geom_m(f) for f in zoning
                if str(f['properties'].get('SYM_CODE') or '').startswith(PRIVATE_PREFIXES)
                and f['properties'].get('SYM_CODE') not in PUBLIC_ZONES]
house_lots = []
for p in glob.glob(os.path.join(RAW, 'props', '*.json')):
    house_lots += [geom_m(f) for f in json.load(open(p)).get('features', []) if f.get('geometry')]
print(f'npws {len(npws)} public zones {len(public_zone)} private zones {len(private_zone)} house lots {len(house_lots)}', flush=True)

mapping_doc = json.load(open(MAPPING))
by_form, by_unit = {}, {}
for z in mapping_doc['zones']:
    for f in z['formations']:
        by_form[f] = z['id']
    for u in z['mapUnits']:
        by_unit[u] = z['id']


def zone_of(p):
    return by_unit.get(p.get('MapUnitCod')) or by_form.get(p.get('StateForm'))


veg = []
for f in load('veg') + load('vegx'):
    p = f['properties']
    z = zone_of(p)
    if not z:
        continue
    g = polys(geom_m(f))
    if p.get('MapUnitCod') == 'Water' and g.area > SMALL_WATER_HA * 10000:
        continue
    name = (p.get('PCTName') or '').strip() or (p.get('MapUnitNam') or '').split(': ', 1)[-1].strip()
    veg.append((g, z, name))
# Statewide vegetation map (SVTM) fills what the Sydney Metro map leaves out:
# whole 0.02 degree cells with no Sydney Metro polygon (Berowra Valley, north of
# the Hawkesbury), plus park land it leaves blank inside mapped cells (eg Lyrebird
# Gully). fetch.py holds both rules, so fetching and building always agree.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch as habitat_fetch  # noqa: E402
GAP_CELL = habitat_fetch.GAP_CELL
# Whole empty cells are kept as fetched (some run just past the study box, north
# of the Hawkesbury); park land blanks are kept inside the box, since parks run
# far beyond it.
gap = unary_union([box(i * GAP_CELL, j * GAP_CELL, (i + 1) * GAP_CELL, (j + 1) * GAP_CELL)
                   for i, j in habitat_fetch.empty_cells(RAW)]
                  + [habitat_fetch.park_gap(RAW).intersection(box(*habitat_fetch.BBOX))])
print('gap area ha', round(gap.area * 1.03e10 / 1e4), flush=True)
gap = transform(to_m, gap) if not gap.is_empty else gap
# Cut the gap into 0.02 degree pieces so each statewide polygon is only
# intersected with the few pieces it touches (one huge shape is very slow).
gx0, gy0, gx1, gy1 = transform(to_deg, gap).bounds if not gap.is_empty else (0, 0, 0, 0)
gap_cells_m = [transform(to_m, box(i * GAP_CELL, j * GAP_CELL, (i + 1) * GAP_CELL, (j + 1) * GAP_CELL))
               for i in range(int(gx0 // GAP_CELL), int(gx1 // GAP_CELL) + 1)
               for j in range(int(gy0 // GAP_CELL), int(gy1 // GAP_CELL) + 1)]
gap_pieces = [x for x in (polys(gap.intersection(c)) for c in gap_cells_m) if not x.is_empty]
for x in gap_pieces:
    shapely.prepare(x)
gap_tree = STRtree(gap_pieces)
seen = set()
for p in sorted(glob.glob(os.path.join(RAW, 'svtm', '*.json'))):
    for f in json.load(open(p)).get('features', []):
        oid = f['properties'].get('OBJECTID')
        if oid in seen or not f.get('geometry'):
            continue
        seen.add(oid)
        form = (f['properties'].get('vegForm') or '').split(' (')[0]
        if form == 'Alpine Complex':  # heath, grassland and bog in one formation: the class picks the zone
            form = f['properties'].get('vegClass') or form
        z = by_form.get(form)
        if not z:
            continue
        gm = geom_m(f)
        hits = [gap_pieces[i] for i in gap_tree.query(gm, predicate='intersects')]
        if not hits:
            continue
        g = polys(unary_union([gm.intersection(x) for x in hits]))
        if g.is_empty:
            continue
        veg.append((g, z, (f['properties'].get('PCTName') or '').strip()))
print('veg features', len(veg), flush=True)


def tile_box(x, y, z=TILE_ZOOM):
    n = 2 ** z
    lon = lambda tx: tx / n * 360 - 180
    lat = lambda ty: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * ty / n))))
    return transform(to_m, box(lon(x), lat(y + 1), lon(x + 1), lat(y)))


def tile_of(lon, lat, z=TILE_ZOOM):
    n = 2 ** z
    r = math.radians(lat)
    return int((lon + 180) / 360 * n), int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n)


pub_tree = STRtree(npws + public_zone)
pub_all = npws + public_zone
priv_all = private_zone + house_lots
priv_tree = STRtree(priv_all)
veg_tree = STRtree([v[0] for v in veg])

minx, miny, maxx, maxy = transform(to_deg, unary_union([v[0].envelope for v in veg]).envelope).bounds
x0, y0 = tile_of(minx, maxy)
x1, y1 = tile_of(maxx, miny)

communities, comm_index = [], {}
tiles, overview, public_parts = [], [], []
os.makedirs(os.path.join(OUT, 'communities'), exist_ok=True)
for old in glob.glob(os.path.join(OUT, 'communities', '*.json')):
    os.remove(old)

for tx in range(x0, x1 + 1):
    for ty in range(y0, y1 + 1):
        tb = tile_box(tx, ty)
        pub = [pub_all[i] for i in pub_tree.query(tb)]
        if not pub:
            continue
        public = unary_union([g.intersection(tb) for g in pub])
        near = [priv_all[i] for i in priv_tree.query(tb.buffer(BUFFER_M * 2))]
        if near:
            public = public.difference(unary_union(near).buffer(BUFFER_M, quad_segs=4))
        public = polys(public)
        if public.is_empty:
            continue
        shapely.prepare(public)
        public_parts.append(public)
        parts = {}
        for i in veg_tree.query(tb):
            g, z, name = veg[i]
            if not public.intersects(g):
                continue
            part = polys(g.intersection(tb).intersection(public))
            if part.is_empty or part.area < 50:
                continue
            if name not in comm_index:
                comm_index[name] = len(communities)
                communities.append(name)
            parts.setdefault((z, comm_index[name]), []).append(part)
        # Merge touching pieces of the same zone and community, so shared edges
        # (the statewide map comes from 5 m raster cells) cost no vertices.
        feats = []
        for (z, c), group in parts.items():
            merged = polys(unary_union(group).simplify(SIMPLIFY_M, preserve_topology=True))
            for piece in shapely.get_parts(merged):
                if piece.area < MIN_AREA_M2:
                    continue
                overview.append((z, piece))
                gj = mapping(shapely.set_precision(transform(to_deg, piece), 1e-5))
                feats.append({'type': 'Feature', 'properties': {'z': z, 'c': c}, 'geometry': gj})
        if feats:
            key = f'{tx}_{ty}'
            tiles.append(key)
            with open(os.path.join(OUT, 'communities', f'{key}.json'), 'w') as f:
                json.dump({'type': 'FeatureCollection', 'features': feats}, f, separators=(',', ':'))
            print('tile', key, len(feats), flush=True)

print('overview', flush=True)
# The overview is for zoom 12 and out, where a pixel is about 30 m. Keep it light:
# clip to public land shrunk by 20 m and tidied by at most 15 m, so no edge can
# reach private land (it stays at least 5 m inside public land), and drop
# pieces too small to see.
public_inner = polys(unary_union(public_parts).buffer(-20, quad_segs=2).simplify(15))
shapely.prepare(public_inner)
# Lucas (19 Dec 2026): habitat shows in the zone colours at every zoom, never flat green.
over_feats = []
for z in sorted({z for z, _ in overview}):
    shape = unary_union([g.buffer(6, quad_segs=2) for zz, g in overview if zz == z]).buffer(-6, quad_segs=2).simplify(20)
    shape = polys(shape.intersection(public_inner))
    shape = polys(shapely.MultiPolygon([g for g in shapely.get_parts(shape) if g.area >= OVERVIEW_MIN_M2]) if not shape.is_empty else shape)
    if shape.is_empty:
        continue
    over_feats.append({'type': 'Feature', 'properties': {'z': z},
                       'geometry': mapping(shapely.set_precision(transform(to_deg, shape), 1e-4))})
with open(os.path.join(OUT, 'bushland.json'), 'w') as f:
    json.dump({'type': 'FeatureCollection', 'features': over_feats}, f, separators=(',', ':'))

today = date.today().isoformat()
index = {
    'schemaVersion': 1,
    'built': today,
    'tileZoom': TILE_ZOOM,
    'tiles': sorted(tiles),
    'communities': communities,
    'method': 'Native vegetation clipped to NPWS estate and land zoned RE1, C1 or C2, minus residential and private zones and street-addressed lots under 4000 m2, each grown by 15 m.',
    'sources': [
        {'title': 'NSW Sydney Metro vegetation v3.1 (OEH 2016), CC BY', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/VIS/Vegetation_SydneyMetroArea_v31_2016_E_4489/MapServer/2', 'checked': today},
        {'title': 'NSW State Vegetation Type Map, extant PCTs (fills gaps in the Sydney Metro map), CC BY', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/VIS/SVTM_NSW_Extant_PCT/MapServer/3', 'checked': today},
        {'title': 'NPWS managed land', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Tenure/NPWS_AllManagedLand/MapServer/0', 'checked': today},
        {'title': 'NSW LEP land zoning', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Planning/EPI_Primary_Planning_Layers/MapServer/2', 'checked': today},
        {'title': 'NSW property boundaries (Spatial Services)', 'url': 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Land_Parcel_Property_Theme/FeatureServer/12', 'checked': today},
        {'title': 'Zone mapping (data/habitat-zones.json)', 'url': 'https://github.com/lucascam999/habitat-finder/blob/main/data/habitat-zones.json', 'checked': today}
    ]
}
with open(os.path.join(OUT, 'index.json'), 'w') as f:
    json.dump(index, f, indent=1)
print('done', len(tiles), 'tiles', len(communities), 'communities', flush=True)
print('next: python3 -I scripts/habitat/dissolve.py', OUT, 'to join shapes into zones/')
