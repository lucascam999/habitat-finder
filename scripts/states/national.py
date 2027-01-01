"""National maps, shaped like the NSW layers the scripts read (states.py), for
states that publish no map of their own that a script may read.

A state file loads this with states.national() and uses the parts it needs.
All CC BY 4.0:
- Geoscience Australia: 1:1 million surface geology, 1:250,000 surface water,
  5 m laser and 1 second (about 30 m) heights
- National bushfire map (states' own fire histories, passed on): to mid 2025
- CAPAD 2024 (DCCEEW): national parks and other protected areas
- National Pollutant Inventory (DCCEEW): big polluters, as they report themselves
- Administrative boundaries (Geoscape): suburbs and localities
"""
import json, re, time, urllib.parse, urllib.request
from datetime import date, timedelta
from functools import lru_cache

import shapely
from shapely.geometry import mapping, shape

AGENT = {'User-Agent': 'herp-data/0.1'}
FIRE = 'https://services-ap1.arcgis.com/ypkPEy1AmwPKGNNv/arcgis/rest/services'
# Up to 2020, then July 2020 to mid 2025, with the field each is put in order by.
FIRES = ((f'{FIRE}/Bushfire_Boundaries_Historic_Dec_view/FeatureServer/0', 'OBJECTID'), (f'{FIRE}/Historical_Bushfire_Extents_2020%E2%80%9325_View/FeatureServer/3', 'objectid'))
ROCK = 'https://services.ga.gov.au/gis/rest/services/GA_Surface_Geology/MapServer/11'
WATER = 'https://services.ga.gov.au/gis/rest/services/Surface_Hydrology/MapServer'
PARKS = 'https://services1.arcgis.com/gtRkYQyUQLMTM1uS/arcgis/rest/services/CAPAD2024_terrestrial_ExcSensitive_incGAZ_YEAR_20250117/FeatureServer/0'
HEIGHTS = 'https://services.ga.gov.au/gis/services/%s/MapServer/WCSServer'
CONTOUR_M = 10
ATLAS = FIRE  # Digital Atlas of Australia


def sound(g):
    """A shape made valid, by the slower repair where the exact one fails. The repair can leave stray lines and points
    beside an area, and a union of such mixtures stops later sums, so an area keeps only its areas."""
    try:
        out = shapely.make_valid(g)
    except shapely.GEOSException:
        out = shapely.make_valid(g, method='structure', keep_collapsed=False)
    if g.geom_type not in ('Polygon', 'MultiPolygon') or out.geom_type in ('Polygon', 'MultiPolygon'): return out
    parts = [p for x in shapely.get_parts(out) for p in shapely.get_parts(x) if p.geom_type == 'Polygon']
    return shapely.MultiPolygon(parts)


def ask(url, q, tries=5):
    body = urllib.parse.urlencode(q)
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(f'{url}?{body}', headers=AGENT), timeout=90) as r:
                d = json.load(r)
            if 'error' in d:
                raise OSError(d['error'])
            return d
        except (OSError, ValueError):
            if attempt == tries - 1:
                raise
            time.sleep(2 ** attempt)


def shapes_singly(url, box, where, fields):
    """Every shape in a box, asked for one by one and cut to just past the box: for a layer with shapes so big
    (50 MB in the desert) that the server gives up on the whole box."""
    d = ask(f'{url}/query', {'where': where, 'returnIdsOnly': 'true', 'f': 'json', 'geometry': ','.join(map(str, box)), 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326,
                             'spatialRel': 'esriSpatialRelIntersects'})
    if 'objectIds' not in d: raise OSError(f'{url}: no list of shapes came back')
    near = (box[0] - 0.01, box[1] - 0.01, box[2] + 0.01, box[3] + 0.01)
    out = []
    for n in sorted(d['objectIds'] or []):
        got = ask(f'{url}/query', {'objectIds': n, 'outFields': fields, 'returnGeometry': 'true', 'outSR': 4326, 'geometryPrecision': 6, 'f': 'geojson'})['features']
        if len(got) != 1: raise OSError(f'{url}: shape {n} did not come back')
        if not got[0].get('geometry'): continue
        g = shapely.make_valid(shapely.clip_by_rect(shape(got[0]['geometry']), *near))
        if not g.is_empty: out.append({**got[0], 'geometry': mapping(g)})
    return out


def shapes(url, box, where, fields, order='OBJECTID', offset_deg=None, tries=5):
    """Every shape a map layer holds in a box, page after page."""
    out, seen = [], 0
    while True:
        q = {'where': where, 'outFields': fields, 'returnGeometry': 'true', 'outSR': 4326, 'geometryPrecision': 6, 'orderByFields': order, 'resultOffset': seen, 'f': 'geojson',
             'geometry': ','.join(map(str, box)), 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'spatialRel': 'esriSpatialRelIntersects'}
        if offset_deg:
            q['maxAllowableOffset'] = offset_deg
        d = ask(f'{url}/query', q, tries)
        got = d['features']
        seen += len(got)
        out += [f for f in got if f.get('geometry')]
        if not got or not (d.get('exceededTransferLimit') or (d.get('properties') or {}).get('exceededTransferLimit')):
            return out


def feature(g, props):
    return {'type': 'Feature', 'geometry': g if isinstance(g, dict) else mapping(g), 'properties': props}


def made(rows, props):
    """The shapes again with the NSW fields props() gives them. None drops the shape."""
    out = []
    for f in rows:
        p = props(f['properties'])
        if p is not None:
            out.append(feature(f['geometry'], p))
    return out


def fires(box, state):
    """Bushfires and planned burns of one state. A season runs July to June, so 201920 is July 2019 to June 2020."""
    def props(p):
        if p['ignition_date'] is None or not str(p['state'] or '').upper().startswith(state):
            return None
        day = date(1970, 1, 1) + timedelta(milliseconds=p['ignition_date'])
        y = day.year - (day.month < 7)
        return {'FireYear': int(f'{y}{(y + 1) % 100:02d}'), 'FireType': 1 if p['fire_type'] == 'Bushfire' else 2, 'Label': p['fire_name']}
    return [f for layer, order in FIRES for f in made(shapes(layer, box, "fire_type IN ('Bushfire','Prescribed Burn')", 'ignition_date,fire_type,fire_name,state', order), props)]


COVER = re.compile(r'regolith|unconsolidated', re.I)
DUNE = re.compile(r'dune|aeolian|sand plain|sand sheet|beach|lunette', re.I)
ROCKS = re.compile(r'sandstone|conglomerate|quartzite|siltstone|mudstone|shale|slate|claystone|limestone|calcrete|dolomite|marl|schist|gneiss|greenstone|granit\w*|granodiorite|monzogranite|tonalite|rhyolit\w*|dacit\w*|ignimbrite|basalt\w*|dolerite|andesit\w*|gabbro|diorite|laterite|chert', re.I)


@lru_cache(64)  # asked for once per NSW rock layer, so six times over
def geology(box):
    """Rock and loose cover from the national 1:1 million map: coarse, so a small outcrop can be missing."""
    def props(p):
        cover = bool(COVER.search(p['lithology'] or ''))
        name = re.sub(r'\s+\d+$', '', p['name'] or '')
        first = ROCKS.search(p['descr'] or '')
        if cover:
            rock = 'dune sand' if DUNE.search(f"{name} {p['descr']}") and not re.search('colluvi|alluvi', name, re.I) else 'clay, silt and gravel'
        else:
            rock = first.group(0).lower() if first else p['lithology']
        return {'Unit_Name': name[:1].upper() + name[1:], 'Dominant_Lithology': rock, 'cover': cover}
    return made(shapes(ROCK, box, '1=1', 'name,descr,lithology', 'objectid', 0.0001), props)


def lakes(box, ids):
    """Lasting still water and wide river water. Salt lakes, and lakes that only fill now and then, are not frog water."""
    def props(p):
        if not re.search(r'perennial', p['perenniality'] or '', re.I) or re.search('non', p['perenniality'] or '', re.I):
            return None
        return {'topoid': ids + p['objectid'], 'hydroname': p['name'] or None, 'classsubtype': 1}
    return made(shapes(f'{WATER}/5', box, "featuretype IN ('Lake','Swamp','Town Rural Storage','Watercourse Area','Flood Irrigation Storage','Settling Pond')", 'objectid,name,featuretype,perenniality', 'objectid'), props)


def falls(box):
    return made(shapes(f'{WATER}/1', box, "featuretype='Waterfall Point'", 'objectid,name', 'objectid'), lambda p: {'generalname': p['name'] or None, 'ancillaryhydrotype': 6})


def protected(box, state, types):
    """Protected areas of the given CAPAD types, looked after by the state."""
    want = ','.join(f"'{t}'" for t in types)
    return shapes(PARKS, box, f"STATE='{state}' AND GOVERNANCE IN ('G','J') AND TYPE IN ({want})", 'NAME,TYPE,AUTHORITY', 'FID')


LASER, RADAR = 'DEM_LiDAR_5m_2025', 'DEM_SRTM_1Second_Hydro_Enforced_2024'


@lru_cache(16)
def heights(box):
    """(heights, transform) in degrees, from laser survey where it covers the box, else the 1 second map. None where neither does.
    The sea is 0 on the 1 second map, so a box on the coast still gets an answer."""
    import rasterio
    from rasterio.io import MemoryFile
    for name, size in ((LASER, 5e-5), (RADAR, 1 / 3600)):
        w, h = round((box[2] - box[0]) / size), round((box[3] - box[1]) / size)
        if max(w, h) > 4000 or min(w, h) < 2:
            continue
        q = urllib.parse.urlencode({'service': 'WCS', 'version': '1.0.0', 'request': 'GetCoverage', 'coverage': 1, 'crs': 'EPSG:4326', 'bbox': ','.join(map(str, box)), 'width': w, 'height': h, 'format': 'GeoTIFF', 'interpolation': 'bilinear'})
        raw = None
        for attempt in range(1 if name == LASER else 4):
            try:
                with urllib.request.urlopen(urllib.request.Request(f'{HEIGHTS % name}?{q}', headers=AGENT), timeout=60) as r:
                    raw = r.read()
                break
            except OSError:
                time.sleep(2 * attempt)
        if raw is None:
            continue
        try:
            with MemoryFile(raw) as m, m.open() as d:
                a, at = d.read(1).astype('float32'), d.transform
        except rasterio.errors.RasterioIOError:  # an error page in place of a map
            continue
        good = (a > -500) & (a < 3000) & ((a != 0) | (name == RADAR))
        if good.mean() < 0.9:
            continue
        a[~good] = -9999
        return a, at
    return None


def grid(lng):
    """The map grid heights are saved on: EPSG:28356 everywhere it was always used, and the local zone west of 134 E, where that one would stretch the ground."""
    return 28356 if lng >= 134 else 28300 + int((lng + 180) // 6) + 1


def dem(box, path):
    """Heights at 5 m or so in the grid() of the box."""
    import numpy as np, rasterio
    from pyproj import Transformer
    from rasterio.warp import Resampling, reproject
    got = heights(box)
    if got is None:
        return False
    a, from_ = got
    epsg = grid(box[0])
    xs, ys = Transformer.from_crs(4326, epsg, always_xy=True).transform([box[0], box[2], box[0], box[2]], [box[1], box[1], box[3], box[3]])
    x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
    cell = next(c for c in (5, 10, 20, 40) if max(x1 - x0, y1 - y0) / c <= 4000)
    out = np.full((int((y1 - y0) / cell), int((x1 - x0) / cell)), -9999, 'float32')
    at = rasterio.transform.from_origin(x0, y1, cell, cell)
    reproject(a, out, src_transform=from_, src_crs='EPSG:4326', dst_transform=at, dst_crs=f'EPSG:{epsg}', src_nodata=-9999, dst_nodata=-9999, resampling=Resampling.bilinear)
    with rasterio.open(path, 'w', driver='GTiff', height=out.shape[0], width=out.shape[1], count=1, dtype='float32', crs=f'EPSG:{epsg}', transform=at, nodata=-9999) as d:
        d.write(out, 1)
    return True


def contours(box):
    """Height lines every CONTOUR_M drawn from the ground model, for a state with none of its own to read."""
    import contourpy, numpy as np
    got = heights(box)
    if got is None:
        return []
    a, at = got
    a = np.where(a == -9999, np.nan, a)
    x = at.c + at.a * (np.arange(a.shape[1]) + 0.5)
    y = at.f + at.e * (np.arange(a.shape[0]) + 0.5)
    lines = contourpy.contour_generator(x, y, np.ma.masked_invalid(a))
    out = []
    for level in range(int(np.nanmin(a) // CONTOUR_M + 1) * CONTOUR_M, int(np.nanmax(a)) + 1, CONTOUR_M):
        for line in lines.lines(level):
            if len(line) > 1:
                out.append(feature(shapely.simplify(shapely.LineString(line), 2e-5), {'elevation': level}))
    return out


# What a polluter's line of work puts in water, first match wins. Airports, gas plants, warehouses and the like are left out: their reports are about air.
WORK = [(r'sewer', 'sewage', 'water or sewage works'), (r'waste (treatment|remediation|collection)|other waste', 'landfill', 'waste site'),
        (r'coal mining', 'mine', 'coal mine'), (r'ore mining|sand mining|bauxite|alumina|smelting|quarrying|other construction material', 'mine', 'mine, quarry or ore works'),
        (r'feedlot|pig farming|poultry farming', 'animals', 'intensive animal farm'), (r'meat processing|poultry processing', 'discharge', 'abattoir'),
        (r'dairy|cheese|milk|wine|beer|sugar|fruit and veg|cordial|potato|oil and fat', 'discharge', 'food or wine works'),
        (r'chemical|fertiliser|pesticide|explosive|petroleum (refin|and coal)|paint|metal coating|iron smelting|scouring|sawmilling|wood chipping|tann', 'discharge', 'factory or mineral works')]


def pollution_sources(state, least):
    """Works that reported to the National Pollutant Inventory in the last ten years. Fewer than `least` means the list was not read."""
    rows = shapes(f'{ATLAS}/National_Pollutant_Inventory/FeatureServer/0', (96, -45, 169, -9), f"state='{state}'", 'primary_anzsic_class_name,latest_report_year,latest_report_url,suburb', 'objectid')
    if len(rows) < least:
        raise SystemExit(f'National Pollutant Inventory: only {len(rows)} works read for {state}')
    out, since = [], date.today().year - 10
    for f in rows:
        p = f['properties']
        hit = next((h for h in WORK if re.search(h[0], (p['primary_anzsic_class_name'] or '').lower())), None)
        if hit and int((p['latest_report_year'] or '0')[:4]) >= since:
            out.append({'kind': hit[1], 'what': hit[2], 'url': (p['latest_report_url'] or 'https://www.npi.gov.au/').replace('http:', 'https:'), 'shape': shape(f['geometry'])})
    return out


def locality(lng, lat):
    got = ask(f'{ATLAS}/Localities/FeatureServer/0/query', {'geometry': f'{lng},{lat}', 'geometryType': 'esriGeometryPoint', 'inSR': 4326, 'outFields': 'loc_name', 'returnGeometry': 'false', 'f': 'json'})['features']
    return got[0]['attributes']['loc_name'].title() if got else None
