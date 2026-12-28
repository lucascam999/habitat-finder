"""The ACT's own maps, shaped like the NSW layers the scripts read (states.py).

- roads, creeks, lakes, waterfalls, contours, the 5 m ground model and fire
  history: the NSW Government's maps, which run on across the ACT.
- land: the ACT's public land reserves, land custodianship map and Territory Plan
  zones. Public land is a reserve, urban open space, or unleased land kept by the
  ACT Parks and Conservation Service. Hills, ridges and river corridor zones hold
  leased paddocks too, so on their own they are neither public nor private here.
- house blocks: ACT blocks on residential zones.
- vegetation: the ACT vegetation map 2026. Planted, exotic and built-up classes
  are left out. Native grass with no trees is grassland whatever it grew back from.
- geology: Geoscience Australia's 1:1,000,000 surface geology (no finer map is
  open), so edges between rock types are rough.
- pollution: no public map of the ACT's licensed or contaminated sites was found, so
  the app says it is unknown.
"""
import json, re, time, urllib.parse, urllib.request
from pathlib import Path

import shapely
from shapely.geometry import shape

BASE = 'https://services1.arcgis.com/E5n4f1VY84i0xSjy/arcgis/rest/services'
RESERVES = BASE + '/Public_Land_Reserves/FeatureServer/0'
ZONES = BASE + '/ACTGOV_TP_LAND_USE_ZONE/FeatureServer/1'
CUSTODIANS = BASE + '/ACT_LAND_CUSTODIANSHIP/FeatureServer/0'
BLOCKS = BASE + '/ACTGOV_BLOCKS/FeatureServer/0'
VEGETATION = BASE + '/ACTGOV_Vegetation_Map_2026/FeatureServer/0'
SUBURBS = BASE + '/Suburbs_ACT/FeatureServer/0'
HERITAGE = BASE + '/ACTGOV_Heritage_Register/FeatureServer/1'
NSW = 'https://portal.spatial.nsw.gov.au/server/rest/services'
ROADS = NSW + '/NSW_Transport_Theme/MapServer/5'
WATER = NSW + '/NSW_Water_Theme/MapServer'
CONTOURS = NSW + '/NSW_Elevation_and_Depth_Theme/MapServer/2'
FIRES = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Fire/NPWS_Fire_History/MapServer/0'
GEOLOGY = 'https://services.ga.gov.au/gis/rest/services/GA_Surface_Geology/MapServer/11'
DEM = 'https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_5M_Elevation/ImageServer/exportImage'
AGENT = {'User-Agent': 'herp-data-build'}

SOURCES = {
    'roads': {'url': ROADS, 'title': 'NSW Spatial Services, NSW Transport Theme: Road Segment, which covers the ACT. CC BY.'},
    'water': {'url': WATER, 'title': 'NSW Spatial Services, Water Theme, which covers the ACT (creek crossing and creekside stops). CC BY.'},
    'contours': {'url': CONTOURS, 'title': 'NSW Spatial Services, Elevation and Depth Theme: contours, which cover the ACT (climb and descent). CC BY.'}
}

CREDITS = [
    {'title': 'ACT Government, ACT vegetation map 2026, CC BY', 'url': VEGETATION},
    {'title': 'ACT Government, public land reserves, CC BY', 'url': RESERVES},
    {'title': 'ACT Government, Territory Plan land use zones and blocks, CC BY', 'url': ZONES}
]


def get(url, data=None, raw=False):
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=AGENT), timeout=120) as r:
                out = r.read() if raw else json.load(r)
            if not raw and 'error' in out: raise OSError(out['error'])
            return out
        except (OSError, ValueError):
            if attempt == 4: raise
            time.sleep(2 ** attempt)


def query(layer, box, where='1=1', fields='*', order='OBJECTID', **more):
    """Every feature of a layer in a box. Stops the run on a failure: a gap must never read as nothing there."""
    out = []
    while True:
        q = {'where': where, 'outFields': fields, 'outSR': 4326, 'inSR': 4326, 'geometry': ','.join(map(str, box)), 'geometryType': 'esriGeometryEnvelope',
             'spatialRel': 'esriSpatialRelIntersects', 'geometryPrecision': 6, 'orderByFields': order, 'resultOffset': len(out), 'resultRecordCount': 1000, 'f': 'geojson', **more}
        page = get(f'{layer}/query', urllib.parse.urlencode(q).encode())
        got = page['features']
        out += got
        if not got or (len(got) < 1000 and not (page.get('exceededTransferLimit') or (page.get('properties') or {}).get('exceededTransferLimit'))):
            return [f for f in out if f.get('geometry')]


def feature(f, **props):
    return {'type': 'Feature', 'properties': props, 'geometry': f['geometry']}


def touches_nsw(box):
    """The ACT's border, a little inside: past it the scripts ask NSW for the whole box themselves."""
    borders = json.loads(Path(__file__).with_name('borders.json').read_text())['states']
    return shape(borders['NSW']).intersects(shapely.box(*box))


def nsw_map(layer, box, fields):
    """An NSW map that runs on across the ACT. Empty when the box reaches NSW: the script then gets the whole box from NSW itself."""
    return [] if touches_nsw(box) else query(layer, box, fields=fields, order='objectid')


# ---- Maps shared with NSW -------------------------------------------------

def roads(box):
    return nsw_map(ROADS, box, 'functionhierarchy,surface,operationalstatus,roadontype,roadnamebase,roadnametype')


def contours(box):
    return nsw_map(CONTOURS, box, 'elevation')


def creeks(box):
    return nsw_map(f'{WATER}/5', box, 'topoid,hydroname,hydronametype,perenniality,classsubtype')


def water_areas(box):
    return nsw_map(f'{WATER}/6', box, 'topoid,classsubtype')


def falls(box):
    return nsw_map(f'{WATER}/1', box, 'generalname,ancillaryhydrotype')


def estuary(box):
    return []  # no tidal water reaches the ACT


def salt_marsh(box):
    return []


def fires(box):
    return [] if touches_nsw(box) else query(FIRES, box, fields='FireYear,FireType,Label')


def dem(box, path):
    """The NSW 5 m ground model, which covers the ACT."""
    from pyproj import Transformer
    import rasterio
    to = Transformer.from_crs(4326, 28356, always_xy=True)
    xs, ys = zip(*(to.transform(x, y) for x in (box[0], box[2]) for y in (box[1], box[3])))
    x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
    cell = next(c for c in (5, 10, 20, 40) if max(x1 - x0, y1 - y0) / c <= 4000)
    q = urllib.parse.urlencode({'bbox': f'{x0},{y0},{x1},{y1}', 'bboxSR': 28356, 'imageSR': 28356, 'size': f'{int((x1 - x0) / cell)},{int((y1 - y0) / cell)}', 'format': 'tiff',
                                'pixelType': 'F32', 'noData': -9999, 'interpolation': 'RSP_BilinearInterpolation', 'f': 'image'})
    Path(path).write_bytes(get(f'{DEM}?{q}', raw=True))
    with rasterio.open(path) as d: good = (d.read(1) > -9000).mean() > 0.5
    if not good: Path(path).unlink()
    return bool(good)


# ---- Land -----------------------------------------------------------------

HOMES = "LAND_USE_ZONE_CODE_ID IN ('RZ1','RZ2','RZ3','RZ4','RZ5')"
BUSINESS = "LAND_USE_ZONE_CODE_ID IN ('CZ1','CZ2','CZ3','CZ4','CZ5','CZ6','IZ1','IZ2','CF','PRZ2')"
LEASED = "LAND_USE_ZONE_CODE_ID IN ('NUZ1','NUZ2')"
PARKS = "LEASED='Unleased' AND STAKEHOLDER='Parks And Conservation Service'"


def zones(box, where):
    return query(ZONES, box, where, 'LAND_USE_ZONE_CODE_ID')


def estate(box):
    return [feature(f, NAME=f['properties']['RESERVE_NAME'], NAME_SHORT=f['properties']['RESERVE_NAME'], TYPE=f['properties']['TERRITORY_PLAN_OVERLAY'])
            for f in query(RESERVES, box, fields='RESERVE_NAME,TERRITORY_PLAN_OVERLAY')]


def lots(box):
    return [feature(f, shape_Area=f['properties']['Shape__Area'])
            for f in query(BLOCKS, box, "CURRENT_LIFECYCLE_STAGE<>'RETIRED' AND LAND_USE_POLICY_ZONES LIKE '%RZ%' AND Shape__Area>=100 AND Shape__Area<=4000", 'Shape__Area')]


def zoning(box):
    public = query(RESERVES, box, fields='OBJECTID') + query(CUSTODIANS, box, PARKS, 'OBJECTID') + zones(box, "LAND_USE_ZONE_CODE_ID='PRZ1'")
    return [feature(f, SYM_CODE='RE1') for f in public] + [feature(f, SYM_CODE='R2') for f in zones(box, HOMES)]


def no_entry(box):
    """None: walkers may use the ACT's water supply catchments, and only camping needs a permit there."""
    return []


def aboriginal_places(box):
    """Aboriginal places on the ACT Heritage Register that the ACT shows the public. The rest it holds back, so nothing is said about them."""
    return [shape(f['geometry']).buffer(0) for f in query(HERITAGE, box, "DataRestrictions='No' AND HRcategory LIKE '%borigin%'", 'OBJECTID')]


ZONE = {'DRY SCLEROPHYLL FORESTS': 'woodland-ridge', 'WET SCLEROPHYLL FORESTS': 'wet-forest-gully', 'GRASSY WOODLANDS': 'grassy-woodland', 'GRASSLANDS': 'grassy-woodland',
        'FORESTED WETLANDS': 'wetland-creek', 'FRESHWATER WETLANDS': 'wetland-creek'}
ALPINE = {'Alpine Heaths': 'heath-rock', 'Alpine Herbfields': 'grassy-woodland', 'Alpine Bogs and Fens': 'wetland-creek'}
# Units filed under "modified", by what grows there now (NG native grassland, DNS, DNW and DNF regrown shrubland, woodland and forest, AFV reeds).
UNITS = {'NG': 'grassy-woodland', 'NTG': 'grassy-woodland', 'DNS': 'grassy-woodland', 'DNW': 'grassy-woodland', 'DNF': 'woodland-ridge', 'AFV': 'wetland-creek', 'Rock': 'heath-rock'}
NOT_BUSH = {'URB', 'EXG', 'PLE', 'UOS', 'EPN', 'EXF', 'EXS', 'EXW', 'APN', 'APE', 'ARB', 'PWR', 'Water', 'Sand'}


def public(box):
    """Land anyone may walk on, for the area finder."""
    return query(RESERVES, box, fields='OBJECTID') + query(CUSTODIANS, box, PARKS, 'OBJECTID') + zones(box, "LAND_USE_ZONE_CODE_ID='PRZ1'")


def forests(box):
    return []


def ground(box):
    """Public land, private land and vegetation for the habitat map."""
    geom = lambda f: shapely.make_valid(shape(f['geometry']))
    open_land = [geom(f) for f in public(box)]
    # Rural and broadacre zones run on under some reserves, which are public all the same.
    leased = [geom(f) for f in zones(box, LEASED)]
    if open_land: leased = [g.difference(shapely.union_all(open_land)) for g in leased]
    veg = []
    for f in query(VEGETATION, box, fields='vegCommunity,umcID,formation,class', maxAllowableOffset=0.00003):
        p = f['properties']
        unit, form = (p['umcID'] or '').strip(), (p['formation'] or '').strip()
        if unit in NOT_BUSH: continue
        zone = UNITS.get(unit) or (ALPINE.get(p['class']) if form == 'ALPINE COMPLEX' else ZONE.get(form))
        name = re.sub(r'\s+', ' ', (p['vegCommunity'] or '').rsplit('_', 1)[0].replace('\u2013', '-').replace('\u2019', "'")).strip()
        veg.append((geom(f), zone, name, f'ACT {form.capitalize()}'))
    return {'public': open_land, 'private': [geom(f) for f in zones(box, f'{HOMES} OR {BUSINESS}')] + [g for g in leased if not g.is_empty], 'lots': [geom(f) for f in lots(box)], 'veg': veg}


# ---- Rock -----------------------------------------------------------------

FIRST_ROCK = re.compile(r'sandstone|quartzite|conglomerate|shale|mudstone|siltstone|claystone|limestone', re.I)


def geology(box):
    out = []
    for f in query(GEOLOGY, box, fields='name,descr,lithology', order='objectid'):
        p = f['properties']
        kind, name = p['lithology'] or '', re.sub(r'\s+\d+$', '', p['name'] or '')
        if 'water' in name.lower(): continue
        first = FIRST_ROCK.search(p['descr'] or '')
        if 'regolith' in kind: rock = name
        elif 'intrusive' in kind: rock = 'granite'
        elif kind.startswith('igneous'): rock = 'volcanic rock'
        # Layered rock: the one the map names first is the main one.
        else: rock = {'quartzite': 'quartz arenite'}.get(first.group(0).lower(), first.group(0).lower()) if first else 'sedimentary rock'
        out.append(feature(f, Unit_Name=name, Dominant_Lithology=rock, cover='regolith' in kind))
    return out


# ---- Lists ----------------------------------------------------------------

def pollution_sources():
    return None  # no public map of licensed or contaminated sites was found


def locality(lng, lat):
    """The suburb a point is in, or the district outside the suburbs."""
    got = [f['properties'] for f in query(SUBURBS, (lng, lat, lng + 1e-6, lat + 1e-6))]
    got.sort(key=lambda p: p['TYPE'] == 'DISTRICT')
    return got[0]['SUBURB'].title() if got else None
