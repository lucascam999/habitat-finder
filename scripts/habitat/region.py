"""Build habitat tiles for any area, one web map tile at a time.

Usage:
  python3 -I scripts/habitat/region.py tiles <lat> <lng> <radius_km> [<lat> <lng> <radius_km> ...]
      Print the zoom 12 tiles that touch any of the circles, one "x_y" per line.
  python3 -I scripts/habitat/region.py build <zone-mapping.json> <out-dir> [--reserves <file>] <x_y> [<x_y> ...]
      Download, clip and write each tile. Nothing is kept on disk but the output,
      so this runs on a GitHub Actions runner for areas far bigger than its disk.
      State Forests are always mapped now (--forests is still accepted and does nothing).
      --reserves <file> also maps the named reserves in that file (scripts/areas/reserves.py).
      For the private shortlist only: their outlines are not clipped against private lots.

Same method as build.py (docs/map.md), per tile:
1. Public land = NPWS estate + land zoned RE1, C1 or C2, minus residential and
   private zones and street-addressed lots under 4000 m2, each grown by 15 m;
   plus NPWS estate, State Forests and council-managed Crown reserves for recreation or nature,
   whatever their zoning, minus homes, business land and street-addressed lots
   (grown 15 m). Crown land nobody has a lease, licence or permit on counts too,
   and so does council bush on the state's public green space map (1 Jan 2027).
   Beside a walk in the app, public ground too thin to keep 15 m clear, such as a
   Crown road between two farms, is mapped right up to 4 m inside its own boundary.
2. Vegetation: the Sydney Metro map where it exists; the statewide SVTM map fills
   tiles it leaves out, and public land it leaves blank (no Sydney Metro polygon
   within about 50 m, pieces of 2 ha or more).
3. Clip to public land with true polygon intersection, sort into zones by the
   vegetation formation (data/habitat-zones.json), write one shape per community.
Outside NSW, steps 1 and 2 come from ground() in scripts/states/<state>.py: public
land, private land, house lots and vegetation already sorted into zones. A tile on
a border uses both.
4. Check every written shape against the private land fetched for that tile.

Writes per tile, under <out-dir>:
  zones/x_y.json        drawn shapes: one joined shape per zone {z}, swamp outlines {s: 1}
  communities/x_y.json  coarse lookup shapes {z, n: community name, f: formation}
  public/x_y.json       public land shrunk by 20 m (for the zoomed-out overview)
  checks/x_y.json       {"tile", "shapes", "overlaps", "unmapped": {formation: m2}}
combine.py then numbers the communities, links zone shapes across tiles and writes the overview.
"""
import glob, importlib.util, json, math, os, re, sys, time, urllib.error, urllib.parse, urllib.request
import numpy as np
import shapely
from shapely.geometry import shape, mapping, box
from shapely.strtree import STRtree

TILE_ZOOM = 12
BUFFER_M = 15
PRIVATE_PREFIXES = ('R', 'E', 'MU', 'B', 'IN', 'RU', 'C3', 'C4', 'SP1', 'SP3', 'RE2')
PUBLIC_ZONES = {'RE1', 'C1', 'C2'}
SMALL_WATER_M2 = 2 * 10000
SIMPLIFY_M = 4
MIN_AREA_M2 = 150
GAP_EDGE_M = 50
GAP_MIN_M2 = 2 * 10000
CLOSE_M = 5
LOOKUP_SIMPLIFY_M = 15
# Private bush (Lucas, 26 Dec 2026: blank bush looked like a fault, so native bush
# on private land gets a faint "private, no access" shade). Coarse on purpose: it
# only says the bush there is not open to the public.
PRIVATE_SIMPLIFY_M = 20
PRIVATE_MIN_M2 = 10000
# Same rule as SWAMP_COMMUNITY in src/map.js.
SWAMP = re.compile(r'upland swamp|heath swamps|cliff-face soak|seepage|button grass', re.I)
spec = importlib.util.spec_from_file_location('states', os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'states', 'states.py'))
states = importlib.util.module_from_spec(spec)
spec.loader.exec_module(states)
MARGIN_DEG = 0.003  # fetch a little past the tile so the 15 m keep-away sees lots next door

BASE = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services'
SM = BASE + '/VIS/Vegetation_SydneyMetroArea_v31_2016_E_4489/MapServer/2'
SVTM = BASE + '/VIS/SVTM_NSW_Extant_PCT/MapServer/3'
ZONING = BASE + '/Planning/EPI_Primary_Planning_Layers/MapServer/2'
NPWS = BASE + '/Tenure/NPWS_AllManagedLand/MapServer/0'
FORESTS = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Administrative_Boundaries_Theme/MapServer/3'
PROPS = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Land_Parcel_Property_Theme/FeatureServer/12'
# Crown reserves that councils manage (NSW Crown Lands, refreshed daily). Public land
# whatever the zoning: many bush reserves are zoned C3 or RU (e.g. Hassans Walls
# Reserve, Lithgow), which the zoning rule alone leaves out.
CROWN = 'https://spatial.industry.nsw.gov.au/arcgis/rest/services/Crown_Lands_Reserve/Crown_Council_Reserve_Portal_Prod_v3/MapServer/0'
CROWN_KEEP = re.compile(r'RECREATION|FLORA|FAUNA|ENVIRONMENT|PARK|TREES|BIRDS|CAMPING|COASTAL', re.I)
# Not bush to walk in, or no entry (water supply catchments).
CROWN_SKIP = re.compile(r'WATER SUPPLY|CEMETER|RUBBISH|SANITARY|SEWER|RIFLE|DEPOT|GRAVEL|QUARRY|BURIAL|WASTE|DRAINAGE', re.I)
# Crown land, Crown roads included, and who has the use of it. Same layers as scripts/feasibility/lots.py,
# which decides whether a walk is on public land (O'Keefe Rd Track, Annangrove, follows a Crown road beside
# Blue Gum Creek and was striped as private, 1 Jan 2027).
CROWN_LAND = BASE + '/ePlanning/Planning_Portal_Crown_Land/MapServer'
CROWN_LAND_ROAD = 3  # CLASSSUBTYPE: a Crown road
# Who may walk on Crown land, as its managers put it (read 1 Jan 2027):
# - unlet land and reserves: open. "Low impact recreational activities", bushwalking named, need no
#   authorisation (crownland.nsw.gov.au/about/crown-lands-explained).
# - leased: closed. The lease gives the holder the whole use of it. All the western grazing country is leased.
# - licensed: to check. The holder does not get "exclusive use and possession", but may have stock or works there.
# - enclosure permit on a Crown road: open. The holder may fence it in, but not "restrict public access".
# - travelling stock reserves: to check, as the public may use them only from sunrise to sunset
#   (nsw.gov.au/regional-and-primary-industries/travelling-stock-reserves/using). Closed in the Western Division.
# `additional_purpose` lists every one-off licence too (a sewerage pipeline, a stockpile), so what a reserve is for comes from `purpose`.
STOCK = re.compile(r'TRAVELLING STOCK|STOCK ROUTE', re.I)
# Crown reserves with their own gate or purpose.
CROWN_SHUT = re.compile(r'ABORIGIN|HOSPITAL|PRISON|GAOL|MILITARY|DEFENCE|AERODROME|LANDING GROUND|SCHOOL|SHOWGROUND|RACECOURSE|SLAUGHTER|POUND|NIGHT ?SOIL|EXPLOSIVE|POLICE', re.I)
LAND_DISTRICTS = 'https://spatial.industry.nsw.gov.au/arcgis/rest/services/CrownLands/CrownView_CrownAdministrativeBoundaries/MapServer/2'
WESTERN = ('WILLYAMA', 'WILCANNIA', 'BOURKE', 'COBAR', 'BALRANALD', 'HAY NORTH', 'WENTWORTH', 'BREWARRINA', 'HILLSTON NORTH', 'WALGETT NORTH')
# Water catchments the public may not enter at all (WaterNSW Schedule 1), whoever runs the bush in them:
# about 170,000 ha south and west of Sydney was drawn as open until 1 Jan 2027.
CATCHMENTS = 'https://portal.data.nsw.gov.au/arcgis/rest/services/Hosted/SpecialAndControlled/FeatureServer/0'
GREEN_SPACE = BASE + '/ePlanning/Planning_Portal_Public_Spaces/MapServer/252'
BESIDE_M = 30   # how far either side of a walk thin public ground is mapped
STRIP_M = 20    # public ground under twice this wide is a strip: shown only beside a walk
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
# Inside a Crown reserve, only homes and business land are cut out (each grown 15 m):
# rural and C3 zoning there says nothing about who owns it.
CROWN_PRIVATE = ('R1', 'R2', 'R3', 'R4', 'R5', 'E', 'B', 'MU', 'IN', 'SP1', 'SP3')


def formation(p):
    """Vegetation formation that picks the zone. Alpine Complex lumps heath, grassland and bog together, so its class is used."""
    form = (p.get('vegForm') or '').split(' (')[0]
    return (p.get('vegClass') or form) if form == 'Alpine Complex' else form


def tile_bounds(x, y, z=TILE_ZOOM):
    n = 2 ** z
    lon = lambda tx: tx / n * 360 - 180
    lat = lambda ty: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * ty / n))))
    return lon(x), lat(y + 1), lon(x + 1), lat(y)


def tile_of(lon, lat, z=TILE_ZOOM):
    n = 2 ** z
    r = math.radians(lat)
    return int((lon + 180) / 360 * n), int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n)


def tiles_in_circle(lat, lng, km):
    dlat = km / 110.574
    dlng = km / (111.320 * math.cos(math.radians(lat)))
    x0, y0 = tile_of(lng - dlng, lat + dlat)
    x1, y1 = tile_of(lng + dlng, lat - dlat)
    out = []
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            w, s, e, n = tile_bounds(x, y)
            # Nearest point of the tile to the centre, in km.
            cx, cy = min(max(lng, w), e), min(max(lat, s), n)
            d = math.hypot((cx - lng) * 111.320 * math.cos(math.radians(lat)), (cy - lat) * 110.574)
            if d <= km:
                out.append(f'{x}_{y}')
    return out


def get(url, tries=5):
    for i in range(tries):
        try:
            # spatial.industry.nsw.gov.au refuses Python's default user agent.
            req = urllib.request.Request(url, headers={'User-Agent': 'herp-data-build'})
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.load(r)
        except Exception:  # network hiccup or a busy server: back off and retry
            if i == tries - 1:
                raise
            time.sleep(5 * (i + 1))


def query(url, bounds, where, fields, order='OBJECTID', page=1000, extra=None):
    if 'NSW' not in states.states_in(bounds):
        return []  # every layer here is an NSW one
    feats, offset = [], 0
    while True:
        q = {'where': where, 'outFields': fields, 'returnGeometry': 'true',
             'geometry': ','.join(map(str, bounds)), 'geometryType': 'esriGeometryEnvelope',
             'inSR': 4326, 'outSR': 4326, 'spatialRel': 'esriSpatialRelIntersects',
             'orderByFields': order, 'resultOffset': offset, 'resultRecordCount': page, 'f': 'geojson'}
        q.update(extra or {})
        try:
            data = get(f'{url}/query?{urllib.parse.urlencode(q)}', tries=2)
        except urllib.error.HTTPError:  # too heavy for the server in one go
            return query_by_id(url, q)
        got = data.get('features', [])
        feats += [f for f in got if f.get('geometry')]
        if len(got) < page and not data.get('exceededTransferLimit'):
            return feats
        offset += page


def query_by_id(url, q):
    """The same query, a few shapes at a time. Some shapes are 20 MB each, and a
    full page of them makes the server give up (HTTP 500)."""
    ids = get(f'{url}/query?{urllib.parse.urlencode({**q, "returnIdsOnly": "true", "returnGeometry": "false", "f": "json", "resultOffset": 0})}').get('objectIds') or []
    feats = []
    for i in range(0, len(ids), 10):
        few = {k: v for k, v in q.items() if k not in ('resultOffset', 'resultRecordCount', 'geometry', 'geometryType', 'spatialRel', 'where')}
        got = get(f'{url}/query?{urllib.parse.urlencode({**few, "objectIds": ",".join(map(str, ids[i:i + 10]))})}').get('features', [])
        feats += [f for f in got if f.get('geometry')]
    if len(feats) < len(ids) * 0.9:
        raise RuntimeError(f'{url}: only {len(feats)} of {len(ids)} shapes came back')
    return feats


def metre_grid(lat):
    s = np.array([111320 * math.cos(math.radians(lat)), 110574])
    return (lambda c: c * s), (lambda c: c / s)


def union(shapes):
    """Join shapes (in metres). Edges a hair apart can break the exact join: those
    are joined on a 1 mm grid instead."""
    try:
        return shapely.union_all(shapes)
    except shapely.GEOSException:
        return shapely.union_all(shapes, grid_size=0.001)


def polys(g):
    parts = [p for p in shapely.get_parts(shapely.make_valid(g)) if p.geom_type in ('Polygon', 'MultiPolygon')]
    return union(parts) if parts else shapely.Polygon()


def keep_away(shapes):
    """Private land grown by BUFFER_M. Each shape is grown before joining: joining
    first can lose a hair-thin strip of a big rural zone along a forest edge, and
    bush was then drawn on it (tile 3755_2490 near Narooma, 27 Dec 2026)."""
    return union([g.buffer(BUFFER_M, quad_segs=4) for g in shapes])


def rounded(g, grid):
    """Coordinates rounded to `grid` for the file. The usual way can fail on a few
    ragged shapes: those are rounded point by point, then repaired."""
    try:
        return shapely.set_precision(g, grid)
    except shapely.GEOSException:
        return polys(shapely.set_precision(g, grid, mode='pointwise'))


_walks = None


def walks_near(bounds):
    """Lines (in degrees) of the walks in records/routes that touch these bounds."""
    global _walks
    if _walks is None:
        lines = []
        for f in glob.glob(os.path.join(ROOT, 'records', 'routes', '[!_]*.json')):
            with open(f) as fh:
                for o in json.load(fh)['options']:
                    if o['mode'] == 'walk' and len(o['path']) > 1:
                        lines.append(shapely.LineString([(lng, lat) for lat, lng in o['path']]))
        _walks = STRtree(lines)
    return [_walks.geometries[i] for i in _walks.query(box(*bounds))]


def crown_ground(fetch_box, m):
    """Crown land and council green space in metres, by who may walk there: {'open', 'check', 'shut'} (see CROWN_LAND)."""
    join = lambda shapes: polys(union(shapes)) if shapes else shapely.Polygon()
    land = [(f['properties'], m(f)) for f in query(f'{CROWN_LAND}/258', fetch_box, 'DISPOSALSTATUS < 3', 'OBJECTID,CLASSSUBTYPE')]
    reserves = [(f['properties'], m(f)) for f in query(f'{CROWN_LAND}/312', fetch_box, '1=1', 'OBJECTID,purpose,additional_purpose,management_type')]
    use = lambda p: p.get('purpose') or ''
    stock = join([g for p, g in reserves if STOCK.search(f"{use(p)} {p.get('additional_purpose') or ''}") or 'LLS' in (p.get('management_type') or '')])
    lease, licence, fenced = (join([m(f) for f in query(f'{CROWN_LAND}/{n}', fetch_box, '1=1', 'OBJECTID')]) for n in (313, 314, 315))
    west = shapely.Polygon()
    if not stock.is_empty:
        names = ','.join(f"'{n}'" for n in WESTERN)
        west = join([m(f) for f in query(LAND_DISTRICTS, fetch_box, f'districtname IN ({names})', 'objectid', order='objectid')])
    shut = join([g for p, g in reserves if CROWN_SKIP.search(use(p)) or CROWN_SHUT.search(use(p))] + [lease, stock.intersection(west)])
    roads = join([g for p, g in land if p.get('CLASSSUBTYPE') == CROWN_LAND_ROAD])
    check = join([stock, licence, fenced.difference(roads)]).difference(shut)
    crown = join([g for _, g in land + reserves])
    green = [m(f) for f in query(GREEN_SPACE, fetch_box, "LAND_STATUS='Public'", 'OBJECTID')]
    return {'open': join([crown.difference(shut).difference(check)] + green), 'check': polys(crown.intersection(check)), 'shut': shut}


def private_shade(bush, pub, tile, houses, private_zones):
    """Native bush in the tile that is not public land, minus homes and house lots
    (grown 15 m) so the shade never sits on a backyard. Coarse, whole hectares only."""
    bush = [g for g in bush if not g.is_empty]
    if not bush:
        return shapely.Polygon()
    g = union(bush).intersection(tile)
    if not pub.is_empty:
        g = g.difference(pub.buffer(1, quad_segs=2))
    homes = houses + [z for c, z in private_zones if c.startswith(('R1', 'R2', 'R3', 'R4', 'R5', 'E', 'B', 'MU'))]
    if homes:
        g = g.difference(union(homes).buffer(BUFFER_M, quad_segs=4))
    g = polys(polys(g).simplify(PRIVATE_SIMPLIFY_M, preserve_topology=True))
    # Simplifying can push an edge back over public land or a home: cut again.
    if not pub.is_empty:
        g = polys(g.difference(pub.buffer(CLOSE_M + 1, quad_segs=2)))
    if homes:
        g = polys(g.difference(union(homes).buffer(BUFFER_M, quad_segs=4)))
    return union([p for p in shapely.get_parts(g) if p.area >= PRIVATE_MIN_M2])


def write_private(key, out, shade, to_deg):
    """shade is {kind: shape}. 'private' has no mark, 'closed' is a no-entry catchment ({c: 1}), and 'check' ({m: 1})
    lies over habitat colours where no map proves the public may walk there, or not at all hours."""
    shade = {k: polys(g) for k, g in (shade or {}).items() if g is not None and not g.is_empty}
    if not shade:
        return
    os.makedirs(os.path.join(out, 'private'), exist_ok=True)
    with open(os.path.join(out, 'private', f'{key}.json'), 'w') as f:
        json.dump({'type': 'FeatureCollection', 'features': [
            {'type': 'Feature', 'properties': {'private': {}, 'closed': {'c': 1}, 'check': {'m': 1}}[k],
             'geometry': mapping(rounded(shapely.transform(g, to_deg), 1e-5))} for k, g in shade.items()]},
            f, separators=(',', ':'))


def empty_tile(key, out, private_bush=None, to_deg=None):
    """No public land in the tile: still leave a check file, so the tile store
    counts it as built and the next run skips it. Private bush, if any, is kept."""
    os.makedirs(os.path.join(out, 'checks'), exist_ok=True)
    write_private(key, out, private_bush, to_deg)
    with open(os.path.join(out, 'checks', f'{key}.json'), 'w') as f:
        json.dump({'tile': key, 'shapes': 0, 'overlaps': 0, 'unmapped': {}}, f)
    return None


def build_tile(key, by_form, by_unit, by_name, out, with_forests=False, reserves=()):
    x, y = map(int, key.split('_'))
    w, s, e, n = tile_bounds(x, y)
    to_m, to_deg = metre_grid((s + n) / 2)
    m = lambda f: polys(shapely.transform(shape(f['geometry']), to_m))
    fetch_box = (w - MARGIN_DEG, s - MARGIN_DEG, e + MARGIN_DEG, n + MARGIN_DEG)
    tile = shapely.transform(box(w, s, e, n), to_m)

    zoning = query(ZONING, fetch_box, '1=1', 'OBJECTID,SYM_CODE')
    npws = [m(f) for f in query(NPWS, fetch_box, '1=1', 'OBJECTID')]
    code = lambda f: str(f['properties'].get('SYM_CODE') or '')
    public = [m(f) for f in zoning if code(f) in PUBLIC_ZONES] + npws
    # State Forests are public land too (Lucas, 26 Dec 2026: his top spot sat in
    # Olney State Forest on a blank map). Pine plantations stay blank on their
    # own: only native vegetation (SVTM extant PCTs) gets a colour.
    forests = [m(f) for f in query(FORESTS, fetch_box, '1=1', 'rid', order='rid')]
    extra = [polys(shapely.transform(g, to_m)) for g in reserves if g.intersects(box(*fetch_box))]
    crown = [m(f) for f in query(CROWN, fetch_box, "status='CURRENT'", 'OBJECTID,purpose,additional_purpose')
             if CROWN_KEEP.search(f['properties'].get('purpose') or '')
             and not STOCK.search(f"{f['properties'].get('purpose') or ''} {f['properties'].get('additional_purpose') or ''}")
             and not CROWN_SKIP.search(f['properties'].get('purpose') or '')]
    # NPWS estate is public whatever the council zoning: parks reserved after the
    # plan was made are still zoned rural (all of Gardens of Stone SCA is RU3).
    crown += npws + forests
    private_zones = [(code(f), m(f)) for f in zoning if code(f).startswith(PRIVATE_PREFIXES) and code(f) not in PUBLIC_ZONES]
    metre = lambda g: polys(shapely.transform(g, to_m))
    estate = union(npws + forests) if npws or forests else shapely.Polygon()
    held = crown_ground(fetch_box, m)
    let = held['shut'].difference(estate)  # a park or state forest stays open whatever old lease is still mapped on it
    crown = [g for g in (g.difference(let) for g in crown) if not g.is_empty]
    if not held['open'].is_empty:
        crown.append(held['open'])
    # C2 (Environmental Conservation) zoning is on council bush and on private bush alike. Where nothing else
    # shows it is public it keeps its habitat colour, marked to check.
    sure = union(crown + [m(f) for f in zoning if code(f) in ('RE1', 'C1')]) if crown or zoning else shapely.Polygon()
    public = [g for g in (g.difference(let) for g in public) if not g.is_empty]
    unsure = polys(union([m(f) for f in zoning if code(f) == 'C2'] + [held['check']]).difference(union([sure, let])))
    if not held['check'].is_empty:
        crown.append(held['check'].difference(let))
    no_entry = [m(f) for f in query(CATCHMENTS, fetch_box, 'schedule=1', 'objectid', order='objectid')]
    beyond = [states.adapter(s).ground(fetch_box) for s in states.beyond(fetch_box)]
    theirs = [metre(g) for b in beyond for g in b['public']]
    to_check = [metre(g) for b in beyond for g in b.get('check', [])]
    if to_check:
        to_check = union(to_check).difference(union(theirs)) if theirs else union(to_check)
        unsure = polys(shapely.union(unsure, to_check))
        theirs.append(to_check)
    crown += theirs
    private_zones += [('OTHER STATE', metre(g)) for b in beyond for g in b['private']]
    no_entry += [metre(g) for g in states.joined('no_entry', fetch_box)]
    no_entry = polys(union(no_entry)) if no_entry else shapely.Polygon()
    private = [g for _, g in private_zones]
    # House lots are needed for the habitat keep-away and to keep the private
    # bush shade off backyards, so fetch them for every tile.
    houses = [m(f) for f in query(PROPS, fetch_box, 'housenumber IS NOT NULL AND Shape__Area < 4000',
                                  'housenumber', order='RID', page=2000)]
    houses += [metre(g) for b in beyond for g in b['lots']]
    if crown or any(code(f) == 'C2' for f in zoning):
        private += houses
    pub = union(public).intersection(tile) if public else shapely.Polygon()
    if private:
        pub = pub.difference(keep_away(private))
    if crown:
        # Cut homes and business land everywhere, and any other private zone
        # outside the reserves (it sits next door), each grown 15 m.
        reserves_all = union(crown)
        cut = houses + [g if c.startswith(CROWN_PRIVATE) else g.difference(reserves_all) for c, g in private_zones]
        cut = [g for g in cut if not g.is_empty]
        reserve = reserves_all.intersection(tile)
        if cut:
            reserve = reserve.difference(keep_away(cut))
        pub = shapely.union(pub, polys(reserve))
    if extra:
        pub = shapely.union(pub, polys(union(extra).intersection(tile)))
    # Everything the state shows as public, with no gap left along its edges.
    open_ground = union(public + crown) if public or crown else shapely.Polygon()
    homes = houses + [g for c, g in private_zones if c.startswith(CROWN_PRIVATE)]
    walks = [metre_line.buffer(BESIDE_M) for metre_line in (shapely.transform(g, to_m) for g in walks_near(fetch_box))]
    beside = polys(union(walks).intersection(open_ground)) if walks and not open_ground.is_empty else shapely.Polygon()
    if not beside.is_empty:
        # Simplifying below can move an edge SIMPLIFY_M: start that far inside the boundary.
        strip = open_ground.intersection(beside.buffer(1)).buffer(-SIMPLIFY_M, quad_segs=2).intersection(tile)
        pub = shapely.union(pub, polys(strip.difference(keep_away(homes)) if homes else strip))
    pub = polys(polys(pub).difference(no_entry))
    # Never striped as private: public ground, but thin strips only where a walk uses them.
    # To the centimetre: edges that almost meet stopped tile 3784_2361 (1 Jan 2027).
    ground = shapely.set_precision(polys(open_ground), 0.01)
    broad = shapely.intersection(ground.buffer(-STRIP_M, quad_segs=2).buffer(STRIP_M, quad_segs=2), ground, grid_size=0.01)
    unstriped = polys(union([pub, broad, beside]).intersection(tile).difference(no_entry))

    # Vegetation: Sydney Metro first, statewide map for what it leaves out.
    veg = []
    sm = query(SM, fetch_box, "StateForm<>'N/A' OR MapUnitCod IN ('Rock','Water','Art_WL')",
               'OBJECTID,StateForm,PCTName,MapUnitCod,MapUnitNam', extra={'geometryPrecision': 6})
    for f in sm:
        p = f['properties']
        z = by_unit.get(p.get('MapUnitCod')) or by_form.get(p.get('StateForm'))
        g = m(f)
        if p.get('MapUnitCod') == 'Water' and g.area > SMALL_WATER_M2:
            continue
        name = (p.get('PCTName') or '').strip() or (p.get('MapUnitNam') or '').split(': ', 1)[-1].strip()
        veg.append((g, z, name, p.get('StateForm') or p.get('MapUnitCod') or ''))
    big = lambda g: union([p for p in shapely.get_parts(polys(g)) if p.area >= GAP_MIN_M2])
    if sm:
        mapped = union([v[0].buffer(GAP_EDGE_M, quad_segs=2) for v in veg])
        gap = big(pub.difference(mapped)) if not pub.is_empty else shapely.Polygon()
        # Private ground the Sydney Metro map leaves out, for the private bush shade.
        private_gap = big(tile.difference(mapped).difference(pub))
    else:
        gap = pub
        private_gap = tile.difference(pub) if not pub.is_empty else tile
    # Native bush off public land: Sydney Metro native classes, then SVTM in its gaps.
    bush_off = [v[0] for v in veg if v[1] and v[3] not in ('Water', 'Art_WL')]
    if not gap.is_empty or not private_gap.is_empty:
        # maxAllowableOffset (about 5 m, the SVTM raster cell) drops the 5 m raster staircase server side,
        # far under the 15 m keep-away, so downloads stay small.
        for f in query(SVTM, fetch_box, "vegForm <> 'Not classified'", 'OBJECTID,PCTName,vegForm,vegClass',
                       extra={'maxAllowableOffset': 0.00005, 'geometryPrecision': 6}):
            form = formation(f['properties'])
            whole = m(f)
            g = polys(whole.intersection(gap)) if not gap.is_empty else shapely.Polygon()
            if not g.is_empty:
                name = (f['properties'].get('PCTName') or '').strip()
                veg.append((g, by_name.get(name) or by_form.get(form), name, form))
            if by_form.get(form) and not private_gap.is_empty:
                bush_off.append(whole.intersection(private_gap))
    for g, z, name, form in ((metre(g), *rest) for b in beyond for g, *rest in b['veg']):
        veg.append((g, z, name, form))
        if z:
            bush_off.append(g)
    shaded = private_shade(bush_off + [v[0] for v in veg if v[1] and not no_entry.is_empty and v[0].intersects(no_entry)], unstriped, tile, houses, private_zones)
    big_enough = lambda g: union([p for p in shapely.get_parts(polys(g)) if p.area >= PRIVATE_MIN_M2])
    private_bush = {'private': shaded.difference(no_entry), 'closed': shaded.intersection(no_entry)}
    if not pub.is_empty and not unsure.is_empty:
        # Over the habitat colours, so only where there are some.
        green_ground = [g.intersection(pub) for g, z, *_ in veg if z and g.intersects(pub)]
        private_bush['check'] = big_enough(big_enough(union(green_ground).intersection(unsure)).simplify(PRIVATE_SIMPLIFY_M / 2)) if green_ground else None
    if pub.is_empty:
        return empty_tile(key, out, private_bush, to_deg)
    shapely.prepare(pub)

    parts, unmapped = {}, {}
    for g, z, name, form in veg:
        part = polys(g.intersection(pub))
        if part.is_empty or part.area < 50:
            continue
        if not z:
            unmapped[form] = unmapped.get(form, 0) + round(part.area)
            continue
        parts.setdefault((z, name, form), []).append(part)
    # Drawn shapes: one joined shape per zone (gaps under 10 m closed, at most 5 m
    # added at any edge, well inside the 15 m keep-away), plus outline-only
    # swamp and soak shapes. Lookup shapes: one per community, coarse, only used
    # to name the community under a tap.
    if not open_ground.is_empty:
        # Rural or C3 zoning on public land says nothing about who owns it: check against
        # it only off that land. Homes and business land count everywhere.
        private = homes + [polys(g.difference(open_ground)) for c, g in private_zones if not c.startswith(CROWN_PRIVATE)]
    fenced = STRtree(private) if private else None
    by_zone, swamps, lookup = {}, [], []
    for (z, name, form), group in parts.items():
        g = union(group)
        by_zone.setdefault(z, []).append(g)
        if SWAMP.search(name):
            swamps.append(g)
        coarse = polys(g.simplify(LOOKUP_SIMPLIFY_M, preserve_topology=True))
        if coarse.area >= MIN_AREA_M2:
            lookup.append({'type': 'Feature', 'properties': {'z': z, 'n': name, 'f': form},
                           'geometry': mapping(rounded(shapely.transform(coarse, to_deg), 1e-4))})
    feats, shapes = [], []
    def add(props, g):
        # Simplifying can push an edge back over private land where the 15 m gap is not kept: cut again.
        over = [private[i] for i in fenced.query(g, predicate='intersects')] if fenced else []
        if over:
            g = polys(g.difference(union(over).buffer(0.5, quad_segs=2)))
        for piece in shapely.get_parts(g):
            if piece.area >= MIN_AREA_M2:
                shapes.append(piece)
                feats.append({'type': 'Feature', 'properties': dict(props),
                              'geometry': mapping(rounded(shapely.transform(piece, to_deg), 1e-5))})
    for z, group in by_zone.items():
        joined = union(group).buffer(CLOSE_M, quad_segs=2).buffer(-CLOSE_M, quad_segs=2)
        add({'z': z}, polys(polys(joined).intersection(pub).simplify(SIMPLIFY_M, preserve_topology=True)))
    if swamps:
        add({'s': 1}, polys(union(swamps).simplify(SIMPLIFY_M, preserve_topology=True)))

    # Check: no drawn shape may overlap private land by more than 1 m2.
    overlaps = 0
    if private and shapes:
        for g in shapes:
            for i in fenced.query(g, predicate='intersects'):
                if g.intersection(private[i]).area > 1:
                    overlaps += 1
    for d in ('zones', 'communities', 'public', 'checks'):
        os.makedirs(os.path.join(out, d), exist_ok=True)
    write_private(key, out, private_bush, to_deg)
    if feats:
        with open(os.path.join(out, 'zones', f'{key}.json'), 'w') as f:
            json.dump({'type': 'FeatureCollection', 'features': feats}, f, separators=(',', ':'))
        with open(os.path.join(out, 'communities', f'{key}.json'), 'w') as f:
            json.dump({'type': 'FeatureCollection', 'features': lookup}, f, separators=(',', ':'))
        inner = polys(pub.buffer(-20, quad_segs=2).simplify(15))
        if not inner.is_empty:
            with open(os.path.join(out, 'public', f'{key}.json'), 'w') as f:
                json.dump(mapping(rounded(shapely.transform(inner, to_deg), 1e-5)), f, separators=(',', ':'))
    result = {'tile': key, 'shapes': len(feats), 'overlaps': overlaps, 'unmapped': unmapped}
    with open(os.path.join(out, 'checks', f'{key}.json'), 'w') as f:
        json.dump(result, f)
    return result


def main():
    if sys.argv[1] == 'tiles':
        # One or more circles: lat lng km [lat lng km ...]; prints the tiles of all of them.
        nums = [float(v) for v in sys.argv[2:]]
        keys = set()
        for i in range(0, len(nums) - 2, 3):
            keys.update(tiles_in_circle(*nums[i:i + 3]))
        print('\n'.join(sorted(keys)))
        return
    mapping_doc = json.load(open(sys.argv[2]))
    out = sys.argv[3]
    by_form, by_unit, by_name = {}, {}, {}
    for z in mapping_doc['zones']:
        for f in z['formations']:
            by_form[f] = z['id']
        for u in z['mapUnits']:
            by_unit[u] = z['id']
        for c in z.get('communities', []):
            by_name[c] = z['id']
    keys = sys.argv[4:]
    with_forests, reserves = '--forests' in keys, []
    if '--reserves' in keys:
        i = keys.index('--reserves')
        reserves = [shapely.make_valid(shape(f['geometry'])) for f in json.load(open(keys[i + 1]))['features']]
        del keys[i:i + 2]
    todo = [k for k in keys if k != '--forests']
    for again in range(3):  # a map server that times out once must not cost a run of thousands of tiles
        failed = []
        for key in todo:
            t = time.time()
            try:
                r = build_tile(key, by_form, by_unit, by_name, out, with_forests, reserves)
                print(key, r and {k: r[k] for k in ('shapes', 'overlaps')}, f'{time.time() - t:.0f}s', flush=True)
            except Exception as e:  # one bad tile must not sink the shard: report it
                print('FAILED', key, e, flush=True)
                failed.append(key)
        todo = failed
        if not todo: break
        if again < 2: time.sleep(60)
    if failed:
        print('failed tiles:', ' '.join(failed))
        for key in failed:  # nothing half made may reach the map
            for d in os.listdir(out):
                part = os.path.join(out, d, f'{key}.json')
                if os.path.exists(part): os.remove(part)
        with open(os.path.join(out, 'failed.txt'), 'w') as f: f.write('\n'.join(failed) + '\n')
        sys.exit(1)


if __name__ == '__main__':
    main()
