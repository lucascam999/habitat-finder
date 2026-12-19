"""Download the source layers for the habitat map from NSW government ArcGIS services.

Usage: python3 -I scripts/habitat/fetch.py <raw-dir>
Writes one GeoJSON file per layer page into <raw-dir>. Sources and licences are listed
in data/habitat/sources.json.
"""
import json, os, sys, time, urllib.parse, urllib.request

BASE = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services'
# 30 km around Wahroonga, plus a margin. Wahroonga is about -33.718, 151.116.
BBOX = (150.78, -33.99, 151.45, -33.44)
LAYERS = {
    'veg': ('VIS/Vegetation_SydneyMetroArea_v31_2016_E_4489/MapServer/2',
            "StateForm<>'N/A'", 'OBJECTID,StateForm,StateClass,PCTName,PCT_code,MapUnitCod,MapUnitNam'),
    # Unclassified map units that still count: rock, open water and artificial wetlands.
    'vegx': ('VIS/Vegetation_SydneyMetroArea_v31_2016_E_4489/MapServer/2',
             "MapUnitCod IN ('Rock','Water','Art_WL')", 'OBJECTID,StateForm,StateClass,PCTName,PCT_code,MapUnitCod,MapUnitNam'),
    'zoning': ('Planning/EPI_Primary_Planning_Layers/MapServer/2', '1=1', 'OBJECTID,SYM_CODE,LGA_NAME'),
    'npws': ('Tenure/NPWS_AllManagedLand/MapServer/0', '1=1', 'OBJECTID,NAME,TYPE'),
    'crown': ('ePlanning/Planning_Portal_Crown_Land/MapServer/312', '1=1', 'OBJECTID,reserve_name,reserve_type'),
}

def get(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=180) as r:
                return json.load(r)
        except Exception as e:  # network hiccup: back off and retry
            if i == tries - 1:
                raise
            time.sleep(3 * (i + 1))

def save(path, data):
    # Write then rename, so an interrupted run never leaves a half file behind.
    with open(path + '.part', 'w') as f:
        json.dump(data, f)
    os.replace(path + '.part', path)


def main(raw):
    os.makedirs(raw, exist_ok=True)
    for name, (path, where, fields) in LAYERS.items():
        offset = 0
        while True:
            out = os.path.join(raw, f'{name}_{offset:06d}.json')
            if not os.path.exists(out):
                q = urllib.parse.urlencode({
                    'where': where, 'outFields': fields, 'returnGeometry': 'true',
                    'geometry': ','.join(map(str, BBOX)), 'geometryType': 'esriGeometryEnvelope',
                    'inSR': 4326, 'outSR': 4326, 'spatialRel': 'esriSpatialRelIntersects',
                    'orderByFields': 'OBJECTID', 'resultOffset': offset, 'resultRecordCount': 1000,
                    'f': 'geojson'})
                data = get(f'{BASE}/{path}/query?{q}')
                save(out, data)
            data = json.load(open(out))
            n = len(data.get('features', []))
            print(name, offset, n, flush=True)
            if n < 1000 and not data.get('exceededTransferLimit'):
                break
            offset += 1000

PROPS = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Land_Parcel_Property_Theme/FeatureServer/12'
CELL = 0.01  # degrees, about 1 km


def c2_cells(raw):
    # Grid cells that touch any C2 (Environmental Conservation) zone.
    import glob
    cells = set()
    for p in glob.glob(os.path.join(raw, 'zoning_*.json')):
        for f in json.load(open(p))['features']:
            if f['properties'].get('SYM_CODE') != 'C2' or not f.get('geometry'):
                continue
            xs, ys = [], []
            def walk(c):
                if isinstance(c[0], (int, float)):
                    xs.append(c[0]); ys.append(c[1])
                else:
                    for k in c: walk(k)
            walk(f['geometry']['coordinates'])
            for i in range(int(min(xs) // CELL), int(max(xs) // CELL) + 1):
                for j in range(int(min(ys) // CELL), int(max(ys) // CELL) + 1):
                    cells.add((i, j))
    return sorted(cells)


def fetch_props(raw):
    # Street-addressed properties under 4000 m2: treated as private house lots,
    # so C2 land inside them is never drawn as public bushland.
    out_dir = os.path.join(raw, 'props'); os.makedirs(out_dir, exist_ok=True)
    cells = c2_cells(raw)
    print('C2 cells', len(cells), flush=True)
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda c: fetch_cell(out_dir, *c), cells))


def fetch_cell(out_dir, i, j):
    offset = 0
    while True:
        out = os.path.join(out_dir, f'{i}_{j}_{offset}.json')
        if not os.path.exists(out):
            q = urllib.parse.urlencode({
                'where': 'housenumber IS NOT NULL AND Shape__Area < 4000', 'outFields': 'housenumber',
                'geometry': f'{i*CELL},{j*CELL},{(i+1)*CELL},{(j+1)*CELL}', 'geometryType': 'esriGeometryEnvelope',
                'inSR': 4326, 'outSR': 4326, 'spatialRel': 'esriSpatialRelIntersects', 'returnGeometry': 'true',
                'orderByFields': 'RID', 'resultOffset': offset, 'resultRecordCount': 2000, 'f': 'geojson'})
            save(out, get(f'{PROPS}/query?{q}'))
        data = json.load(open(out))
        n = len(data.get('features', []))
        if n < 2000 and not data.get('exceededTransferLimit'):
            break
        offset += 2000


SVTM = BASE + '/VIS/SVTM_NSW_Extant_PCT/MapServer/3'
GAP_CELL = 0.02  # degrees, about 2 km


PARK_GAP_MIN_HA = 2
PARK_GAP_EDGE = 0.0005  # about 50 m: Sydney Metro polygons this close count as mapped


def park_gap(raw):
    # Park land (NPWS estate or zone C1) with no Sydney Metro vegetation within
    # about 50 m, in pieces of 2 ha or more. Cleared land inside parks is rare,
    # and the statewide map only holds native vegetation, so filling these with
    # it adds no habitat where there is none. Needs shapely.
    import glob
    import shapely
    from shapely.geometry import shape
    from shapely.ops import unary_union
    def geoms(prefix, keep=lambda f: True):
        return [shapely.make_valid(shape(f['geometry'])) for p in glob.glob(os.path.join(raw, f'{prefix}_*.json'))
                for f in json.load(open(p))['features'] if f.get('geometry') and keep(f)]
    park = unary_union(geoms('npws') + geoms('zoning', lambda f: f['properties'].get('SYM_CODE') == 'C1'))
    veg = unary_union([g.buffer(PARK_GAP_EDGE) for g in geoms('veg')])
    ha = 1.03e10 / 1e4  # square degrees to hectares near Sydney
    return unary_union([g for g in shapely.get_parts(park.difference(veg)) if g.area * ha >= PARK_GAP_MIN_HA])


def empty_cells(raw):
    # Cells holding national park or conservation land but no Sydney Metro
    # vegetation polygon. The Sydney Metro map leaves out parts of Hornsby
    # (Berowra Valley) and everything north of the Hawkesbury, so the statewide
    # map fills those cells. Needs shapely.
    import glob
    import shapely
    from shapely.geometry import shape, box
    from shapely.strtree import STRtree
    def geoms(prefix, keep=lambda f: True):
        return [shape(f['geometry']) for p in glob.glob(os.path.join(raw, f'{prefix}_*.json'))
                for f in json.load(open(p))['features'] if f.get('geometry') and keep(f)]
    public = STRtree(geoms('npws') + geoms('zoning', lambda f: f['properties'].get('SYM_CODE') in ('C1', 'C2')))
    veg = STRtree(geoms('veg'))
    x0, y0, x1, y1 = BBOX
    cells = []
    for i in range(int(x0 // GAP_CELL), int(x1 // GAP_CELL) + 1):
        for j in range(int(y0 // GAP_CELL), int(y1 // GAP_CELL) + 1):
            c = box(i * GAP_CELL, j * GAP_CELL, (i + 1) * GAP_CELL, (j + 1) * GAP_CELL)
            if len(public.query(c, predicate='intersects')) and not len(veg.query(c, predicate='intersects')):
                cells.append((i, j))
    return cells


def gap_cells(raw):
    import shapely
    from shapely.geometry import box
    cells = empty_cells(raw)
    # Also cells touching park land (NPWS or C1) that the Sydney Metro map
    # leaves blank, eg Lyrebird Gully in Berowra Valley. Same rule as build.py.
    seen = set(cells)
    for g in shapely.get_parts(park_gap(raw)):
        x0, y0, x1, y1 = g.bounds
        for i in range(int(x0 // GAP_CELL), int(x1 // GAP_CELL) + 1):
            for j in range(int(y0 // GAP_CELL), int(y1 // GAP_CELL) + 1):
                if (i, j) not in seen and box(i * GAP_CELL, j * GAP_CELL, (i + 1) * GAP_CELL, (j + 1) * GAP_CELL).intersects(g):
                    seen.add((i, j)); cells.append((i, j))
    return cells


def fetch_svtm(raw):
    out_dir = os.path.join(raw, 'svtm'); os.makedirs(out_dir, exist_ok=True)
    cells = gap_cells(raw)
    print('gap cells', len(cells), flush=True)
    def one(c):
        i, j = c
        offset = 0
        while True:
            out = os.path.join(out_dir, f'{i}_{j}_{offset}.json')
            if not os.path.exists(out):
                q = urllib.parse.urlencode({
                    'where': "vegForm <> 'Not classified'", 'outFields': 'OBJECTID,PCTName,vegForm,vegClass',
                    'geometry': f'{i*GAP_CELL},{j*GAP_CELL},{(i+1)*GAP_CELL},{(j+1)*GAP_CELL}',
                    'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'outSR': 4326,
                    'spatialRel': 'esriSpatialRelIntersects', 'returnGeometry': 'true',
                    'orderByFields': 'OBJECTID', 'resultOffset': offset, 'resultRecordCount': 1000, 'f': 'geojson'})
                save(out, get(f'{SVTM}/query?{q}'))
            data = json.load(open(out))
            if len(data.get('features', [])) < 1000 and not data.get('exceededTransferLimit'):
                break
            offset += 1000
    def safe(c):
        try:
            one(c)
        except Exception as e:  # the server sometimes fails one heavy cell: report it, keep going
            print('failed cell', c, e, flush=True)
            return c
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(6) as pool:
        failed = [c for c in pool.map(safe, cells) if c]
    print('svtm failed cells', failed, flush=True)


if __name__ == '__main__':
    main(sys.argv[1])
    fetch_props(sys.argv[1])
    fetch_svtm(sys.argv[1])
