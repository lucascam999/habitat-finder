"""Queensland's own maps, shaped like the NSW layers the scripts read (states.py).

All from the Queensland Government's open map services (CC BY 4.0) unless noted:
- roads: Roads and Tracks, plus the park service's walking tracks and park roads.
- creeks: Watercourse lines with the mapped stream order; lakes and swamps.
- tidal water: Queensland Wetlands (intertidal and subtidal), and mangrove and
  saltpan in the regional ecosystem map.
- contours: 1 m LiDAR contours read every 2 m; where LiDAR never flew, 10 m
  ones from satellite radar, which build.py knows to read more loosely.
- land: protected areas and state forests, and the land register (cadastre) by
  tenure. Reserves and unallocated state land are public, freehold is not.
- house blocks: land register lots on land mapped as residential use.
- vegetation: remnant and regrowth regional ecosystems by broad vegetation group
  (qld-vegetation.json says which habitat zone each group belongs to).
- geology: Detailed Surface Geology (1:100,000), else the state map.
- fire: the park service's burnt areas.
- licences: Environmental Authority locations. Queensland publishes no map of
  contaminated or PFAS sites, so those are never listed here.
"""
import json, math, re, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import shapely
from shapely.geometry import shape

BASE = 'https://spatial-gis.information.qld.gov.au/arcgis/rest/services'
ROADS = BASE + '/Transportation/RoadsAndTracks/MapServer/10'
PARKS = BASE + '/Environment/ParksTerrestrialProtectedAreas/MapServer'
WATER = BASE + '/InlandWaters/WaterCoursesAndBodies/MapServer'
CONTOURS = BASE + '/Elevation/Contours/MapServer'
LAND = BASE + '/PlanningCadastre/LandParcelPropertyFramework/MapServer/4'
LAND_USE = BASE + '/PlanningCadastre/LandUse/MapServer/0'
GEOLOGY = BASE + '/GeoscientificInformation/GeologyDetailed/MapServer/15'
GEOLOGY_STATE = BASE + '/GeoscientificInformation/GeologyState/MapServer/6'
ECOSYSTEMS = BASE + '/Biota/RegionalEcosystemMapping/MapServer/2'
BEFORE_CLEARING = BASE + '/Biota/RegionalEcosystemMapping/MapServer/1'
REGROWTH = BASE + '/Biota/RegionalEcosystemMapping/MapServer/13'
WETLANDS = BASE + '/Biota/Wetlands/MapServer/15'
FIRES = BASE + '/Environment/ParksFireHistory/MapServer/0'
HERITAGE = BASE + '/Boundaries/CulturalHeritageBoundaries/MapServer/15'
LOCALITIES = BASE + '/Boundaries/AdministrativeBoundaries/MapServer/2'
LICENCES = BASE + '/Boundaries/AdminBoundariesFramework/MapServer/140'
DEM = 'https://spatial-img.information.qld.gov.au/arcgis/rest/services/Elevation/QldDem/ImageServer/exportImage'
AGENT = {'User-Agent': 'herp-data/0.1'}
BRISBANE = timezone(timedelta(hours=10))

SOURCES = {
    'roads': {'url': ROADS, 'title': 'Queensland Government, Roads and tracks, with Queensland Parks walking tracks. CC BY.'},
    'water': {'url': WATER, 'title': 'Queensland Government, Watercourses and water bodies (creek crossing and creekside stops). CC BY.'},
    'contours': {'url': CONTOURS, 'title': 'Queensland Government, Contours from LiDAR (climb and descent). CC BY.'}
}

CREDITS = [
    {'title': 'Queensland Herbarium, regional ecosystems and broad vegetation groups, CC BY', 'url': ECOSYSTEMS},
    {'title': 'Queensland protected areas and state forests, CC BY', 'url': PARKS},
    {'title': 'Queensland land register (cadastre) by tenure, CC BY', 'url': LAND}
]


def get(url, data=None, raw=False, tries=5, wait=120):
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=AGENT), timeout=wait) as r:
                out = r.read() if raw else json.load(r)
            if not raw and 'error' in out: raise OSError(out['error'])
            return out
        except (OSError, ValueError):
            if attempt == tries - 1: raise
            time.sleep(2 ** attempt)


def query(layer, box=None, where='1=1', fields='*', quick=False, **more):
    """Every feature of a layer in a box. Stops the run on a failure: a gap must never read as nothing there."""
    out = []
    while True:
        q = {'where': where, 'outFields': fields, 'outSR': 4326, 'geometryPrecision': 6, 'orderByFields': 'objectid', 'resultOffset': len(out), 'f': 'geojson', **more}
        if box: q.update({'geometry': ','.join(map(str, box)), 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'spatialRel': 'esriSpatialRelIntersects'})
        big = not quick and box and max(box[2] - box[0], box[3] - box[1]) > 0.01
        try:
            page = get(f'{layer}/query', urllib.parse.urlencode(q).encode(), tries=1 if quick else 2 if big else 5, wait=30 if quick else 120)
        except OSError:  # too heavy for the server in one go: ask for the box in quarters
            if not big: raise
            x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
            parts = ((box[0], box[1], x, y), (x, box[1], box[2], y), (box[0], y, x, box[3]), (x, y, box[2], box[3]))
            found = {json.dumps(f, sort_keys=True): f for part in parts for f in query(layer, part, where, fields, **more)}
            return list(found.values())
        got = page['features']
        out += got
        if not got or not (page.get('exceededTransferLimit') or page.get('properties', {}).get('exceededTransferLimit')):
            return [f for f in out if f.get('geometry')]


def feature(f, **props):
    return {'type': 'Feature', 'properties': props, 'geometry': f['geometry']}


def split_name(full):
    """'Mount Nebo Road' as ('MOUNT NEBO', 'ROAD'), the way NSW keeps names. A branch in brackets is dropped."""
    full = re.sub(r'\s*\(.*', '', full or '')
    words = full.split()
    if len(words) < 2: return (full or '').upper() or None, None
    return ' '.join(words[:-1]).upper(), words[-1].upper()


# ---- Roads and tracks -----------------------------------------------------

CLASS = {'Motorway': 1, 'Highway': 2, 'Secondary': 3, 'Connector': 5, 'Local': 6, 'Track': 8, 'Walkway': 9, 'Bikeway': 9, 'Mall': 9}
ON_FOOT = {'Walking Track', 'Boardwalk', 'Stairs or Steps or Ladder', 'Pedestrian Bridge', 'Mountain bike track', 'Horse Trail'}


def roads(box):
    out = []
    for f in query(ROADS, box, fields='road_name_full,class,sub_class,surface_type,op_status_ind,user_access,trafficability'):
        p = f['properties']
        kind = CLASS.get(p['class'])
        if p['sub_class'] in ('Non vehicular track', 'Shared use track'): kind = 9
        # Restricted roads (forestry, water supply, private estates), busways and ferries are left out, and roads that exist only on paper.
        if kind is None or p['surface_type'] in ('Paper Road', 'Water') or p['user_access'] in ('Private', 'Restricted'): continue
        surface = {'Sealed': 1, 'Boardwalk': 1, 'Unsealed': 2}.get(p['surface_type'], 0)
        if surface == 2 and p['trafficability'] == '4WD': surface = 3
        name, word = split_name(p['road_name_full'])
        out.append(feature(f, functionhierarchy=kind, surface=surface, operationalstatus=1 if p['op_status_ind'] in ('Operational', 'Unknown') else 2,
                           roadontype=1, roadnamebase=name, roadnametype=word))
    for layer, walking in ((5, True), (2, False)):
        for f in query(f'{PARKS}/{layer}', box, fields='name,access_,status,traffic,material'):
            p = f['properties']
            use = p['traffic'] or ''
            closed = p['status'] == 'Closed' or 'closed' in use or p['access_'] == 'Management only'
            if walking and closed: continue  # the park service has shut this track, or keeps it for its own staff
            kind = 9 if use in ON_FOOT or (walking and use not in ('2wd', '4wd')) else 6 if use == '2wd' and not closed else 8
            name, word = split_name(p['name'])
            out.append(feature(f, functionhierarchy=kind, surface=1 if re.search(r'bitumen|concrete|asphalt|seal', p['material'] or '', re.I) else 3 if use == '4wd' else 2,
                               operationalstatus=1, roadontype=1, roadnamebase=name, roadnametype=word))
    return out


MOST_SQUARES = 30  # about 35 square km


def fine_covers(fine, coarse, box):
    """True when at least 95% of the 10 m lines have a fine line within about 100 m."""
    clip = lambda lines: [g for g in shapely.clip_by_rect([shape(f['geometry']) for f in lines], *box) if not g.is_empty]
    near = shapely.STRtree(shapely.simplify(clip(fine), 0.0001))
    points = [g.interpolate(i * 0.0005) for g in clip(coarse) for i in range(int(g.length / 0.0005) + 1)]
    if not points: return True
    return len(set(near.query(points, predicate='dwithin', distance=0.001)[0].tolist())) >= 0.95 * len(points)


def fine_contours(box):
    """The fine lines, asked for in small squares, or [] if the server can't draw one of them in 30 seconds.
    Also [] for a long drive over steep country: a box of more than MOST_SQUARES fills several GB of memory."""
    nx, ny = (max(1, math.ceil((box[i + 2] - box[i]) / 0.01)) for i in (0, 1))
    if nx * ny > MOST_SQUARES: return []
    w, h = (box[2] - box[0]) / nx, (box[3] - box[1]) / ny
    squares = [(box[0] + x * w, box[1] + y * h, box[0] + (x + 1) * w, box[1] + (y + 1) * h) for x in range(nx) for y in range(ny)]
    ask = lambda b: query(f'{CONTOURS}/30', b, 'MOD(elevation_m,2)=0', 'elevation_m', quick=True)
    with ThreadPoolExecutor(3) as pool:
        jobs = [pool.submit(ask, b) for b in squares]
        try:
            found = {json.dumps(f, sort_keys=True): f for job in jobs for f in job.result()}
        except OSError:
            pool.shutdown(wait=False, cancel_futures=True)
            return []
    return list(found.values())


def contours(box):
    # The fine lines stop part way across some areas (Barron Gorge). There the 10 m lines, which cover everything, are used.
    # So are they where the server can't draw the fine ones in time (the high dunes of North Stradbroke).
    fine = fine_contours(box)
    coarse = query(f'{CONTOURS}/10', box, fields='elevation_m')
    lines = fine if fine and fine_covers(fine, coarse, box) else coarse
    return [feature(f, elevation=f['properties']['elevation_m']) for f in lines]


# ---- Water ----------------------------------------------------------------

def creeks(box):
    out = []
    for f in query(f'{WATER}/33', box, fields='pfi,name,perenniality,feature_type'):
        p = f['properties']
        if p['feature_type'].startswith('Underground'): continue
        name, word = split_name(p['name'])
        out.append(feature(f, topoid=int(p['pfi']), hydroname=name, hydronametype=word, perenniality=p['perenniality'], classsubtype=1))
    for f in query(f'{WATER}/30', box, fields='pfi,name'):
        out.append(feature(f, topoid=int(f['properties']['pfi']), hydroname=split_name(f['properties']['name'])[0], hydronametype=None, perenniality=None, classsubtype=2))
    return out


def water_areas(box):
    layers = (25, 27, 28)  # swamp, lake, reservoir and dam
    with ThreadPoolExecutor(3) as pool: found = pool.map(lambda n: query(f'{WATER}/{n}', box, fields='pfi'), layers)
    return [feature(f, topoid=int(f['properties']['pfi']), classsubtype=1) for fs in found for f in fs]


def falls(box):
    return [feature(f, generalname=f['properties']['name'], ancillaryhydrotype=6) for f in query(f'{WATER}/23', box, fields='name')]


def salt_marsh(box):
    return [feature(f, StateForm='Saline Wetlands') for f in query(ECOSYSTEMS, box, "dbvg1m IN ('35a','35b')", 'dbvg1m')]


def pieces(f, box, most=2000):
    """One feature cut in halves until each is small: the tidal land behind the Gold Coast is a single shape with over a million corners.
    First only the part within about 5 km of the box is kept: mending the whole Daintree coast took over 10 minutes a spot."""
    g = shape(f['geometry'])
    if shapely.get_num_coordinates(g) > most: g = shapely.clip_by_rect(g, box[0] - 0.05, box[1] - 0.05, box[2] + 0.05, box[3] + 0.05)
    if g.is_empty: return []
    if shapely.get_num_coordinates(g) <= most: return [{**f, 'geometry': shapely.geometry.mapping(g)}]
    todo, out = [g if g.is_valid else g.buffer(0)], []
    while todo:
        g = todo.pop()
        if g.is_empty: continue
        if shapely.get_num_coordinates(g) <= most:
            out.append(g)
            continue
        w, s, e, n = g.bounds
        halves = [(w, s, (w + e) / 2, n), ((w + e) / 2, s, e, n)] if e - w > n - s else [(w, s, e, (s + n) / 2), (w, (s + n) / 2, e, n)]
        todo += [g.intersection(shapely.box(*h)) for h in halves]
    return [{**f, 'geometry': shapely.geometry.mapping(g)} for g in out if g.area > 0]


def estuary(box):
    # Corners rounded to about 5 m: this only settles which creeks are mostly tidal.
    tidal = [p for f in query(WETLANDS, box, "eco_wsys_h IN ('INT','INS')", 'eco_wsys_h', maxAllowableOffset=0.00005) for p in pieces(f, box)]
    return [feature(f, TYPE='ESTUARY') for f in tidal] + [feature(f, TYPE='ESTUARY') for f in salt_marsh(box)]


# ---- Land -----------------------------------------------------------------

PARK_TYPES = "esttype IN ('NP','CP','RR','NS','NY','NA')"
PUBLIC_TENURE = ('Reserve', 'State Land', 'National Park', 'State Forest', 'Forest Reserve', 'Timber Reserve')
# Council bushland held as freehold reads as private in the land register. Each council's own park map: (box, layer, where).
COUNCIL_PARKS = [
    ((152.66, -27.77, 153.47, -27.02), 'https://services2.arcgis.com/dEKgZETqwmDAh1rP/arcgis/rest/services/Park_Locations/FeatureServer/0', '1=1'),  # Brisbane City Council, Park locations, CC BY 4.0
    # Fraser Park on Mount Archer's summit: Rockhampton council says it manages the park and it is open 24/7 (rockhamptonregion.qld.gov.au, Mount Archer and Fraser Park).
    ((150.56, -23.36, 150.60, -23.32), LAND, "cover_typ='Base' AND lotplan='10SP246217'"),
    # Lake Broadwater's lakeside recreation area: Queensland Parks says Western Downs Regional Council manages it for visitors (parks.qld.gov.au/parks/lake-broadwater/things-to-do).
    ((151.07, -27.37, 151.11, -27.33), LAND, "cover_typ='Base' AND lotplan='67SP139357'"),
    # Cattana Wetlands: Cairns Regional Council lists it as its own environmental park with public walks (cairns.qld.gov.au, Cattana Wetlands).
    ((145.69, -16.84, 145.71, -16.82), LAND, "cover_typ='Base' AND lotplan IN ('2SP305721','3SP305721','5RP865122')"),
]


def estate(box):
    return [feature(f, NAME=f['properties']['estatename'], NAME_SHORT=f['properties']['nameabbrev'], TYPE=f['properties']['esttype'])
            for f in query(f'{PARKS}/10', box, PARK_TYPES, 'estatename,nameabbrev,esttype')]


def parcels(box, where):
    return query(LAND, box, f"cover_typ='Base' AND ({where})", 'lotplan,tenure,lot_area')


def council_parks(box):
    w, s, e, n = box
    return [f for (x0, y0, x1, y1), layer, where in COUNCIL_PARKS if x0 < e and x1 > w and y0 < n and y1 > s for f in query(layer, box, where, orderByFields='')]


def lots(box):
    return [feature(f, shape_Area=f['properties']['lot_area']) for f in parcels(box, "tenure='Freehold' AND lot_area>=100 AND lot_area<=4000")]


def zoning(box):
    homes = query(LAND_USE, box, "alum_code IN ('5.4.0','5.4.1','5.4.2','5.4.3','5.4.4')", 'alum_code')
    public = parcels(box, 'tenure IN (%s)' % ','.join(f"'{t}'" for t in PUBLIC_TENURE)) + council_parks(box)
    return [feature(f, SYM_CODE='RE1') for f in public] + [feature(f, SYM_CODE='R2') for f in homes]


def public(box):
    """Land anyone may walk on, for the area finder. The land register doesn't say what a reserve is for."""
    return query(f'{PARKS}/10', box, "esttype<>'NS'", 'esttype') + parcels(box, "tenure IN ('Reserve','State Land')") + council_parks(box)


def road_land(box):
    """Road reserves, made or not: public land, and what many old tracks run along (the Bump Track)."""
    return query(LAND, box, "parcel_typ='Road Type Parcel'", 'parcel_typ')


def forests(box):
    return [feature(f, stateforestname=re.sub(r'\s+(State Forest|Forest Reserve|Timber Reserve)$', '', f['properties']['estatename'] or '', flags=re.I))
            for f in query(f'{PARKS}/10', box, "esttype IN ('SF','FR','TR')", 'estatename')]


def no_entry(box):
    """National park (scientific): closed to everyone without a permit."""
    return [shape(f['geometry']).buffer(0) for f in query(f'{PARKS}/10', box, "esttype='NS'", 'estatename')]


def aboriginal_places(box):
    """Designated landscape areas under Queensland's cultural heritage laws, the only places the state maps for the public."""
    return [shape(f['geometry']).buffer(0) for f in query(HERITAGE, box, fields='name')]


def groups():
    return json.loads(Path(__file__).with_name('qld-vegetation.json').read_text())['groups']


def vegetation(box):
    """[(shape, zone, name, source)] of native bush in the box, whoever owns the land."""
    geom = lambda f: shapely.make_valid(shape(f['geometry']))
    with ThreadPoolExecutor(3) as pool:
        veg = pool.submit(query, ECOSYSTEMS, box, "dbvg1m NOT IN ('non-remnant','water','plantation')", 'dbvg1m', maxAllowableOffset=0.00005)
        regrowth = pool.submit(query, REGROWTH, box, '1=1', 'objectid', maxAllowableOffset=0.00005)
        before = pool.submit(query, BEFORE_CLEARING, box, '1=1', 'dbvg1m', maxAllowableOffset=0.00005)
    names, out = groups(), []
    # Regrowth is mapped without saying what grew back: take the vegetation that stood there before clearing.
    grown = shapely.union_all([geom(f) for f in regrowth.result()]) if regrowth.result() else None
    back = [(geom(f).intersection(grown), f) for f in before.result()] if grown is not None else []
    for g, f in [(geom(f), f) for f in veg.result()] + back:
        code = f['properties'].get('dbvg1m')
        zone, name = names.get(code, (None, None))
        if name and not g.is_empty: out.append((g, zone, name, f'Queensland vegetation group {code}'))
    return out


def ground(box):
    """Public land, private land and vegetation for the habitat map."""
    geom = lambda f: shapely.make_valid(shape(f['geometry']))
    with ThreadPoolExecutor(6) as pool:
        parks = pool.submit(query, f'{PARKS}/10', box, "esttype<>'NS'", 'esttype')
        shut = pool.submit(no_entry, box)
        public = pool.submit(parcels, box, "tenure IN ('Reserve','State Land')")
        council = pool.submit(council_parks, box)
        private = pool.submit(parcels, box, "tenure IN ('Freehold','Lands Lease','Housing Land','Industrial Estates','Railway')")
        veg = pool.submit(vegetation, box)
    parks_council = [geom(f) for f in council.result()]
    ours = shapely.union_all(parks_council) if parks_council else None
    freehold = [(geom(f), f) for f in private.result() if f['properties']['tenure'] != 'Lands Lease']
    if ours is not None: freehold = [(g, f) for g, f in freehold if g.intersection(ours).area < 0.5 * g.area]
    closed = shapely.union_all(shut.result()) if shut.result() else None
    open_land = [geom(f) for f in parks.result()] + parks_council
    # The register doesn't say what a reserve is for, or that the public may walk on State land: to check, not open.
    held = [geom(f) for f in public.result()]
    if closed is not None: open_land, held = ([g.difference(closed) for g in x] for x in (open_land, held))
    homes = [g for g, f in freehold if (f['properties']['lot_area'] or 0) <= 4000]
    return {'public': open_land, 'check': held, 'private': [g for g, _ in freehold], 'lots': homes, 'veg': veg.result()}


# ---- Rock and fire --------------------------------------------------------

LOOSE = re.compile(r'ALLUVIUM|COLLUVIUM|GRAVEL|^SAND$|^MUD$|UNCONSOLIDATED|MAN-MADE|EVAPORITE|DURICRUST|FERRICRETE|SILCRETE')
ROCK = {'ARENITE': 'sandstone', 'RUDITE': 'conglomerate', 'ARENITE-RUDITE': 'sandstone and conglomerate', 'ARENITE-MUDROCK': 'sandstone and mudstone', 'SEDIMENTARY ROCK': 'sedimentary rock',
        'MUDROCK': 'mudstone', 'PELITE': 'metamorphosed mudrock schist', 'SAND': 'sand', 'POORLY CONSOLIDATED SEDIMENTS': 'clay'}


def geology(box):
    found = query(GEOLOGY, box, fields='ru_name,lith_summ,dom_rock')
    if not found: found = query(GEOLOGY_STATE, box)
    out = []
    for f in found:
        p = f['properties']
        rock = (p.get('dom_rock') or '').upper()
        if rock == 'WATER BODIES': continue
        cover = bool(LOOSE.search(rock))
        name = re.sub(r'[-/].*$', '', p.get('ru_name') or '')
        words = ROCK.get(rock, rock.lower())
        if cover: words = f"{words} {p.get('lith_summ') or ''}"
        out.append(feature(f, Unit_Name=name, Dominant_Lithology=words, cover=cover))
    return out


def fires(box):
    out = []
    for f in query(FIRES, box, fields='type,ignitiondate,outyear,label'):
        p = f['properties']
        if p['type'] not in ('WF', 'PB'): continue
        if p['ignitiondate'] is not None:
            d = datetime(1970, 1, 1, tzinfo=BRISBANE) + timedelta(milliseconds=p['ignitiondate'])
            start = d.year if d.month >= 7 else d.year - 1
        elif p['outyear']: start = p['outyear'] - 1
        else: continue
        if start < 1900: continue
        out.append(feature(f, FireYear=start * 100 + (start + 1) % 100, FireType=1 if p['type'] == 'WF' else 2, Label=p['label']))
    return out


# ---- Ground heights -------------------------------------------------------

def dem(box, path):
    """The state's best ground model (LiDAR where it flew, else 30 m satellite radar) at 5 m, or coarser for a big box."""
    from pyproj import Transformer
    import numpy as np, rasterio
    from rasterio.io import MemoryFile
    to = Transformer.from_crs(4326, 28356, always_xy=True)
    xs, ys = zip(*(to.transform(x, y) for x in (box[0], box[2]) for y in (box[1], box[3])))
    x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
    cell = next(c for c in (5, 10, 20, 40) if max(x1 - x0, y1 - y0) / c <= 4000)
    w, h = int((x1 - x0) / cell), int((y1 - y0) / cell)
    out = np.full((h, w), -9999, 'float32')
    for top in range(0, h, 2000):  # the server draws at most 2048 cells from top to bottom
        rows = min(2000, h - top)
        q = urllib.parse.urlencode({'bbox': f'{x0},{y1 - (top + rows) * cell},{x0 + w * cell},{y1 - top * cell}', 'bboxSR': 28356, 'imageSR': 28356, 'size': f'{w},{rows}', 'format': 'tiff', 'pixelType': 'F32',
                                    'noData': -9999, 'interpolation': 'RSP_BilinearInterpolation', 'f': 'image'})
        with MemoryFile(get(f'{DEM}?{q}', raw=True)) as m, m.open() as d: out[top:top + rows] = d.read(1)
    good = (out > -9000).mean() > 0.5
    if good:
        with rasterio.open(path, 'w', driver='GTiff', height=h, width=w, count=1, dtype='float32', crs='EPSG:28356', transform=rasterio.transform.from_origin(x0, y1, cell, cell), nodata=-9999) as d: d.write(out, 1)
    return bool(good)


# ---- Licences -------------------------------------------------------------

LICENSED = [  # (kind, what, activity on the environmental authority, its threshold)
    # Pumping stations and works for under 100 people are left out: NSW doesn't license works that small.
    ('sewage', 'sewage treatment plant', re.compile(r'^(ERA|Ancillary) 63\b'), re.compile(r'^1\([b-g]')),
    ('landfill', 'landfill', re.compile(r'^(ERA|Ancillary) 60\b'), re.compile('')),
    ('animals', 'abattoir', re.compile(r'^(ERA|Ancillary) 25\b'), re.compile('')),
    ('mine', 'coal mine', re.compile(r'^Schedule 3'), re.compile(r'^13 ')),
    ('mine', 'mine', re.compile(r'^Schedule 3'), re.compile(r'^(1[1245-9]|20|21)\b')),
]
YARDS = {12: 'piggery', 14: 'feedlot', 15: 'feedlot'}


def rows(layer, fields):
    """Every row of a layer, without shapes. A short read stops the run."""
    want = get(f'{layer}/query?where=1%3D1&returnCountOnly=true&f=json')['count']
    page = lambda at: get(f'{layer}/query', urllib.parse.urlencode({'where': '1=1', 'outFields': fields, 'returnGeometry': 'false', 'orderByFields': 'objectid',
                                                                   'resultOffset': at, 'resultRecordCount': 2000, 'f': 'json'}).encode())['features']
    with ThreadPoolExecutor(4) as pool: out = [f['attributes'] for got in pool.map(page, range(0, want, 2000)) for f in got]
    if not want or len(out) < want: raise SystemExit(f'{layer}: read {len(out)} of {want} rows')
    return out


def pollution_sources():
    """Licensed sites that put waste or waste water on the land or in a creek.

    Nothing here names a permit holder. Contaminated and PFAS sites have no public map."""
    want = {}
    for r in rows(LICENCES, 'objectid,permit_ref_no,status,era,era_threshold,permit_link,location_type,adjacent'):
        if r['status'] not in ('Granted', 'Suspended') or r['adjacent'] == 'Yes' or r['location_type'] == 'Resource Tenure Historic': continue
        hit = next(((kind, what) for kind, what, era, size in LICENSED if era.search(r['era'] or '') and size.search(r['era_threshold'] or '')), None)
        if hit: want[r['objectid']] = (*hit, r['permit_ref_no'], r['permit_link'])
    ids = sorted(want)
    shapes = lambda some: query(LICENCES, fields='objectid', objectIds=','.join(map(str, some)), geometryPrecision=5)
    with ThreadPoolExecutor(4) as pool: found = [f for got in pool.map(shapes, [ids[i:i + 200] for i in range(0, len(ids), 200)]) for f in got]
    if len(found) < 0.98 * len(ids): raise SystemExit(f'Queensland licences: {len(found)} of {len(ids)} shapes read')
    by = {}
    for f in found: by.setdefault(want[f['properties']['objectid']], []).append(shapely.make_valid(shape(f['geometry'])))
    out = [{'kind': kind, 'what': what, 'url': link, 'shape': shapely.union_all(g)} for (kind, what, _, link), g in by.items()]
    for n, what in YARDS.items():
        layer = f'{BASE}/Farming/Agriculture/MapServer/{n}'
        out += [{'kind': 'animals', 'what': what, 'url': layer, 'shape': shapely.make_valid(shape(f['geometry']))} for f in query(layer, fields='objectid')]
    return out


def locality(lng, lat):
    """The suburb or locality a point is in."""
    got = get(f'{LOCALITIES}/query', urllib.parse.urlencode({'geometry': f'{lng},{lat}', 'geometryType': 'esriGeometryPoint', 'inSR': 4326, 'outFields': '*', 'returnGeometry': 'false', 'f': 'json'}).encode())['features']
    return next((v for f in got for k, v in f['attributes'].items() if k.lower() == 'locality'), None)
