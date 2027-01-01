"""Join the per-tile output of region.py into one habitat data set.

Usage: python3 -I scripts/habitat/combine.py <tiles-dir> <out-dir> <lat> <lng> <km> [<lat> <lng> <km> ...]
<tiles-dir> holds one or more folders, each with zones/, communities/, public/, checks/
(the tile store: every tile built so far, a tile appearing once). The circles are
the areas asked for, recorded in index.json.
Writes <out-dir>/zones, communities, overview, bushland.json, index.json and report.json,
in the format the map reads (see docs/map.md):
- community names become indexes (c) into index.json's communities list;
- zone shapes that run across a tile edge share a group id (g), so a tap lights
  up the whole joined shape;
- overview/ (web zoom 10 tiles, for map zoom 11 and 12) and bushland/ (coarse
  web zoom 8 tiles, zoom 10 and out) are the zoomed-out views, per zone, clipped
  to public land shrunk by 20 m.
Work is done one zoom 10 cell at a time, in parallel, so the area can keep growing
(two 100 km circles took 40 minutes as one big union; per cell it scales with area).
Fails if any tile reported an overlap with private land.
"""
import glob, importlib.util, json, math, os, shutil, sys
from datetime import date
from multiprocessing import Pool
import numpy as np
import shapely
from shapely.geometry import shape, mapping
from shapely.strtree import STRtree

SHARDS, OUT = sys.argv[1], sys.argv[2]
NUMS = [float(v) for v in sys.argv[3:]]
AREAS = [{'lat': NUMS[i], 'lng': NUMS[i + 1], 'radiusKm': NUMS[i + 2]} for i in range(0, len(NUMS) - 2, 3)]
OVERVIEW_SIMPLIFY_M = 50
OVERVIEW_MIN_M2 = 30000
OVERVIEW_ZOOM = 10
BUSHLAND_ZOOM = 8
# Zoomed out (map zoom 10 and less). 250 m with coordinates rounded to 0.001
# degrees drew jagged triangles and spikes (Lucas, 26 Dec 2026). Now: gaps under
# 300 m closed, back to public land, simplified at 80 m, rounded to 0.0001.
COARSE_SIMPLIFY_M = 80
COARSE_CLOSE_M = 150
COARSE_MIN_M2 = 500000
TILE_ZOOM = 12
# One metre grid for the whole area (the scale changes by about 1% a degree of latitude).
S = np.array([111320 * math.cos(math.radians(sum(a['lat'] for a in AREAS) / len(AREAS))), 110574])
to_m = lambda c: c * S
to_deg = lambda c: c / S


def polys(g):
    parts = [p for p in shapely.get_parts(shapely.make_valid(g)) if p.geom_type in ('Polygon', 'MultiPolygon')]
    return shapely.union_all(parts) if parts else shapely.Polygon()


def cut(a, b):
    """a clipped to b. Now and then GEOS trips over two edges that nearly touch
    (TopologyException: Border Ranges run, 27 Dec 2026). Those are done again
    snapped to a 1 cm grid, far finer than anything drawn here."""
    try:
        return shapely.intersection(a, b)
    except shapely.errors.GEOSException:
        return shapely.intersection(shapely.make_valid(a), shapely.make_valid(b), grid_size=0.01)


spec = importlib.util.spec_from_file_location('states', os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'states', 'states.py'))
states = importlib.util.module_from_spec(spec)
spec.loader.exec_module(states)


def state_credits(tiles):
    """The maps of every other state these tiles reach."""
    found = {s for t in tiles for s in states.states_in(shapely.transform(cell_box(*map(int, t.split('_')), TILE_ZOOM), to_deg).bounds)}
    return [c for s in sorted(found - {'NSW'}) if states.set_up(s) for c in states.adapter(s).CREDITS]


def cell_box(x, y, z):
    n = 2 ** z
    lon = lambda tx: tx / n * 360 - 180
    lat = lambda ty: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * ty / n))))
    return shapely.transform(shapely.box(lon(x), lat(y + 1), lon(x + 1), lat(y)), to_m)


def find(name):
    """Path of a tile file in the tile store, or None."""
    for d in DIRS:
        p = os.path.join(d, name)
        if os.path.exists(p):
            return p
    return None


def load_zone_shapes(tile):
    p = find(os.path.join('zones', f'{tile}.json'))
    if not p:
        return []
    return [(f['properties']['z'], polys(shapely.transform(shape(f['geometry']), to_m)))
            for f in json.load(open(p))['features'] if 'z' in f['properties']]


def load_public(tile):
    p = find(os.path.join('public', f'{tile}.json'))
    return polys(shapely.transform(shape(json.load(open(p))), to_m)) if p else None


def seamless(public, x, y, k):
    """Each tile's public land was shrunk by 20 m on its own, so the shrink also
    ran along every tile edge and left a 40 m strip of nothing on each one: thin
    dark lines dead straight across the overview (Lucas, 26 Dec 2026). Close
    gaps under 60 m, but only within 30 m of a tile edge."""
    edges = [cell_box(tx, ty, TILE_ZOOM).boundary for tx in range(x * k, x * k + k) for ty in range(y * k, y * k + k)]
    strips = shapely.union_all(edges).buffer(30, cap_style='flat')
    closed = public.buffer(30, quad_segs=2).buffer(-30, quad_segs=2)
    return polys(shapely.union(public, cut(closed, strips)))


def overview_cell(cell):
    """Zone shapes of one zoom 10 cell, gaps under 60 m closed and simplified,
    clipped to the cell and to public land shrunk by 20 m."""
    x, y = cell
    box = cell_box(x, y, OVERVIEW_ZOOM)
    k = 2 ** (TILE_ZOOM - OVERVIEW_ZOOM)
    inner = [f'{tx}_{ty}' for tx in range(x * k, x * k + k) for ty in range(y * k, y * k + k)]
    pub = [g for g in (load_public(t) for t in inner) if g is not None]
    if not pub:
        return cell, {}, None
    # Neighbouring tiles' public land too, so the seams on the cell's own edge close.
    around = [g for g in (load_public(f'{tx}_{ty}') for tx in range(x * k - 1, x * k + k + 1) for ty in range(y * k - 1, y * k + k + 1)
                          if not (x * k <= tx < x * k + k and y * k <= ty < y * k + k)) if g is not None]
    public = cut(seamless(polys(shapely.union_all(pub + around)), x, y, k), cell_box(x, y, OVERVIEW_ZOOM).buffer(1))
    # One ring of neighbouring tiles, so closing works across the cell edge.
    ring = [f'{tx}_{ty}' for tx in range(x * k - 1, x * k + k + 1) for ty in range(y * k - 1, y * k + k + 1)]
    by_zone = {}
    for t in ring:
        for z, g in load_zone_shapes(t):
            by_zone.setdefault(z, []).append(g)
    out = {}
    for z, gs in by_zone.items():
        g = shapely.union_all(gs).buffer(30, quad_segs=1).buffer(-30, quad_segs=1).simplify(OVERVIEW_SIMPLIFY_M)
        g = polys(cut(cut(g, box), public))
        if not g.is_empty:
            out[z] = shapely.to_wkb(g)
    return cell, out, shapely.to_wkb(public)


def coarse_cell(args):
    cell, public_wkb = args
    box = cell_box(*cell, OVERVIEW_ZOOM)
    public = shapely.from_wkb(public_wkb)
    out = {}
    for z, g in CLOSED.items():
        part = polys(cut(cut(g, box), public))
        if not part.is_empty:
            out[z] = shapely.to_wkb(part)
    return out


def snap(g, precision):
    """Round a shape's points to a grid. Now and then the whole shape trips the geometry library
    (one speck near 146.25, -34.25 stopped the job on 28 Dec 2026), so then each piece is done alone,
    and one that still fails is first drawn in by a fiftieth of the grid."""
    try:
        return shapely.set_precision(g, precision)
    except shapely.errors.GEOSException:
        pieces = []
        for p in shapely.get_parts(g):
            try:
                q = shapely.set_precision(p, precision)
            except shapely.errors.GEOSException:
                q = shapely.set_precision(p.buffer(-precision / 50), precision)
            pieces += [x for x in shapely.get_parts(q) if x.geom_type == 'Polygon' and not x.is_empty]
        print('snapped in', len(pieces), 'pieces', flush=True)
        return shapely.MultiPolygon(pieces)


def write_fc(path, shapes, precision, min_m2):
    feats = []
    for z, g in sorted(shapes.items()):
        keep = [p for p in shapely.get_parts(g) if p.area >= min_m2]
        if keep:
            feats.append({'type': 'Feature', 'properties': {'z': z},
                          'geometry': mapping(snap(shapely.transform(shapely.MultiPolygon(keep), to_deg), precision))})
    if feats:
        with open(path, 'w') as out:
            json.dump({'type': 'FeatureCollection', 'features': feats}, out, separators=(',', ':'))
    return bool(feats)


DIRS = sorted(d for d in glob.glob(os.path.join(SHARDS, '*')) if os.path.isdir(d))
CLOSED = {}

if __name__ == '__main__':
    for d in ('zones', 'communities', 'overview', 'private'):
        shutil.rmtree(os.path.join(OUT, d), ignore_errors=True)
        os.makedirs(os.path.join(OUT, d))

    checks = {}
    for p in sorted(glob.glob(os.path.join(SHARDS, '*', 'checks', '*.json'))):
        c = json.load(open(p))
        checks[c['tile']] = c
    bad = sorted(t for t, c in checks.items() if c['overlaps'])
    unmapped = {}
    for c in checks.values():
        for form, m2 in c['unmapped'].items():
            unmapped[form] = unmapped.get(form, 0) + m2

    tiles = sorted({os.path.basename(p)[:-5] for p in glob.glob(os.path.join(SHARDS, '*', 'zones', '*.json'))})
    print(len(tiles), 'tiles with habitat,', len(checks), 'checked', flush=True)

    # Overview, one zoom 10 cell at a time.
    cells = sorted({(int(t.split('_')[0]) >> 2, int(t.split('_')[1]) >> 2) for t in tiles})
    with Pool() as pool:
        done = pool.map(overview_cell, cells, chunksize=1)
    over_tiles, cell_shapes, cell_public = [], {}, {}
    for cell, shapes, pub in done:
        if pub is None:
            continue
        cell_public[cell] = pub
        geoms = {z: shapely.from_wkb(w) for z, w in shapes.items()}
        cell_shapes[cell] = geoms
        if write_fc(os.path.join(OUT, 'overview', f'{cell[0]}_{cell[1]}.json'), geoms, 1e-4, OVERVIEW_MIN_M2):
            over_tiles.append(f'{cell[0]}_{cell[1]}')
    print(len(over_tiles), 'overview cells', flush=True)

    # Coarse bushland.json for zoom 10 and out: the overview joined, gaps under
    # 120 m closed, clipped back to public land cell by cell, then simplified.
    for z in sorted({z for g in cell_shapes.values() for z in g}):
        joined = shapely.union_all([g[z] for g in cell_shapes.values() if z in g])
        CLOSED[z] = joined.buffer(60, quad_segs=1).buffer(-60, quad_segs=1)
    cells_pub = list(cell_public.items())
    with Pool() as pool:
        parts = pool.map(coarse_cell, cells_pub, chunksize=1)
    # Written as web zoom 8 tiles (bushland/), so a phone loads only the part
    # in view, however big the covered area grows. bushland.json stays as an
    # empty collection for older pages.
    shutil.rmtree(os.path.join(OUT, 'bushland'), ignore_errors=True)
    os.makedirs(os.path.join(OUT, 'bushland'))
    shift = OVERVIEW_ZOOM - BUSHLAND_ZOOM
    groups, group_pub = {}, {}
    for (cell, pub), part in zip(cells_pub, parts):
        key = (cell[0] >> shift, cell[1] >> shift)
        groups.setdefault(key, []).append(part)
        group_pub.setdefault(key, []).append(shapely.from_wkb(pub))
    bush_tiles, bush_bytes = [], 0
    for (bx, by), group in sorted(groups.items()):
        public = polys(shapely.union_all(group_pub[(bx, by)]))
        coarse = {}
        for z in CLOSED:
            pieces = [shapely.from_wkb(p[z]) for p in group if z in p]
            if pieces:
                g = shapely.union_all(pieces).buffer(COARSE_CLOSE_M, quad_segs=2).buffer(-COARSE_CLOSE_M, quad_segs=2)
                g = polys(cut(g, public)).simplify(COARSE_SIMPLIFY_M, preserve_topology=True)
                coarse[z] = polys(cut(g, public))
        path = os.path.join(OUT, 'bushland', f'{bx}_{by}.json')
        if write_fc(path, coarse, 1e-4, COARSE_MIN_M2):
            bush_tiles.append(f'{bx}_{by}')
            bush_bytes += os.path.getsize(path)
    with open(os.path.join(OUT, 'bushland.json'), 'w') as out:
        out.write('{"type":"FeatureCollection","features":[]}')
    print(len(bush_tiles), 'bushland tiles,', bush_bytes // 1024, 'KB', flush=True)

    # Communities: names -> indexes.
    communities, index_of, formation_of = [], {}, {}
    for t in tiles:
        p = find(os.path.join('communities', f'{t}.json'))
        if not p:
            continue
        fc = json.load(open(p))
        for f in fc['features']:
            n = f['properties'].pop('n')
            if n not in index_of:
                index_of[n] = len(communities)
                communities.append(n)
                formation_of[n] = f['properties'].get('f')
            f['properties'] = {'z': f['properties']['z'], 'c': index_of[n]}
        with open(os.path.join(OUT, 'communities', f'{t}.json'), 'w') as out:
            json.dump(fc, out, separators=(',', ':'))

    # Zones: one group id for shapes that touch across tile edges (union-find on
    # shapes of the same zone within 2 m of each other).
    zone_files = {t: json.load(open(find(os.path.join('zones', f'{t}.json')))) for t in tiles}
    feats = [f for fc in zone_files.values() for f in fc['features'] if 'z' in f['properties']]
    geoms = [polys(shapely.transform(shape(f['geometry']), to_m)) for f in feats]
    zone_of = np.array([f['properties']['z'] for f in feats])
    parent = list(range(len(feats)))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for z in sorted(set(zone_of)):
        idx = np.flatnonzero(zone_of == z)
        mine = [geoms[i] for i in idx]
        tree = STRtree(mine)
        a, b = tree.query(mine, predicate='dwithin', distance=2)
        for i, j in zip(idx[a], idx[b]):
            ri, rj = root(int(i)), root(int(j))
            if ri != rj:
                parent[ri] = rj
    ids = {}
    for i, f in enumerate(feats):
        f['properties']['g'] = ids.setdefault(root(i), len(ids))
    for t, fc in zone_files.items():
        with open(os.path.join(OUT, 'zones', f'{t}.json'), 'w') as out:
            json.dump(fc, out, separators=(',', ':'))

    # Shade tiles (private or closed bush, and bush where access is not confirmed), copied as built.
    private_tiles = sorted({os.path.basename(p)[:-5] for p in glob.glob(os.path.join(SHARDS, '*', 'private', '*.json'))})
    for t in private_tiles:
        shutil.copyfile(find(os.path.join('private', f'{t}.json')), os.path.join(OUT, 'private', f'{t}.json'))

    today = date.today().isoformat()
    index = {
        'schemaVersion': 1,
        'built': today,
        'area': AREAS[0],
        'areas': AREAS,
        'tileZoom': TILE_ZOOM,
        'overviewZoom': OVERVIEW_ZOOM,
        'overviewTiles': over_tiles,
        'bushlandZoom': BUSHLAND_ZOOM,
        'bushlandTiles': bush_tiles,
        'tiles': tiles,
        'privateTiles': private_tiles,
        'communities': communities,
        'formations': [formation_of[n] for n in communities],
        'method': 'Native vegetation clipped to land the public may use (NPWS estate, state forest, Crown land nobody leases, council green space, land zoned RE1, C1 or C2), minus no-entry water catchments, residential and private zones and street-addressed lots under 4000 m2, each grown by 15 m. Built tile by tile by scripts/habitat/region.py.',
        'sources': [
            {'title': 'NSW Sydney Metro vegetation v3.1 (OEH 2016), CC BY', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/VIS/Vegetation_SydneyMetroArea_v31_2016_E_4489/MapServer/2', 'checked': today},
            {'title': 'NSW State Vegetation Type Map, extant PCTs, CC BY', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/VIS/SVTM_NSW_Extant_PCT/MapServer/3', 'checked': today},
            {'title': 'NPWS managed land', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Tenure/NPWS_AllManagedLand/MapServer/0', 'checked': today},
            {'title': 'NSW Crown land: reserves, leases, licences and enclosures', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/ePlanning/Planning_Portal_Crown_Land/MapServer', 'checked': today},
            {'title': 'WaterNSW special and controlled areas', 'url': 'https://portal.data.nsw.gov.au/arcgis/rest/services/Hosted/SpecialAndControlled/FeatureServer/0', 'checked': today},
            {'title': 'NSW LEP land zoning', 'url': 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Planning/EPI_Primary_Planning_Layers/MapServer/2', 'checked': today},
            {'title': 'NSW property boundaries (Spatial Services)', 'url': 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Land_Parcel_Property_Theme/FeatureServer/12', 'checked': today},
            *({**c, 'checked': today} for c in state_credits(tiles)),
            {'title': 'Zone mapping (data/habitat-zones.json)', 'url': 'https://github.com/lucascam999/habitat-finder/blob/main/data/habitat-zones.json', 'checked': today}
        ]
    }
    with open(os.path.join(OUT, 'index.json'), 'w') as out:
        json.dump(index, out, indent=1)
    report = {'tiles': len(tiles), 'tilesChecked': len(checks), 'shapes': sum(c['shapes'] for c in checks.values()),
              'overlapTiles': bad, 'unmappedHa': {k: round(v / 1e4) for k, v in sorted(unmapped.items())},
              'communities': len(communities), 'groups': len(ids), 'privateTiles': len(private_tiles), 'areas': AREAS}
    with open(os.path.join(OUT, 'report.json'), 'w') as out:
        json.dump(report, out, indent=1)
    print(json.dumps(report))
    sys.exit(1 if bad else 0)
