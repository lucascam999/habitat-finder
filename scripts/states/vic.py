"""Victoria's own maps, shaped like the NSW layers the scripts read (states.py).

A layer Victoria has no map for raises NoMap: an empty list would read as
"nothing there".

Sources, all CC BY 4.0, read 27 Dec 2026:
- Vicmap (roads, water, zones, parcels, addresses, contours, localities)
- Public Land Management, dated Nov 2025 (Parks Victoria, DEECA)
- Fire History (DEECA), through the national bushfire map: nothing after mid 2025
- NVIS 7.0 extant vegetation, state file for Victoria: the state's own map of
  Ecological Vegetation Classes (EVCs). Kept as one file, see VEG below.
- Geoscience Australia: 1:1 million surface geology, 1 second and 5 m heights
- Melbourne Water catchments, Parks Victoria Reference Areas
- EPA Victoria: licences, and the Priority Sites Register (28 Dec 2026)

What Victoria does not publish, or not where a script may read it:
- a list of Aboriginal places: saved as "no-list"
- PFAS sites: no map found. EPA Victoria's licences and priority sites are read
  from data.vic.gov.au; how each kind of licence is counted is in LICENSED
- the edge of tidal water: boxes near the coast raise until that is added
"""
import json, os, re, time, urllib.error, urllib.parse, urllib.request
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path

import shapely
from shapely.geometry import shape

VICMAP = 'https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services'
ROADS = f'{VICMAP}/Vicmap_Transport/FeatureServer/1'
WATER = f'{VICMAP}/Vicmap_Hydro/FeatureServer'
ZONES = f'{VICMAP}/Vicmap_Planning/FeatureServer/3'
PARCELS = f'{VICMAP}/Vicmap_Parcel/FeatureServer/0'
CONTOURS = f'{VICMAP}/Vicmap_Elevation_STATEWIDE_10_to_20_metre/FeatureServer/6'
SUBURBS = f'{VICMAP}/Vicmap_Admin/FeatureServer/11'
PUBLIC_LAND = 'https://enterprise.mapshare.vic.gov.au/server/rest/services/Hosted/Public_Land_Great_Outoors/FeatureServer/0'
# DEECA's fire history, as passed to the national map: up to 2020, then July 2020 to mid 2025.
# DEECA's own server (plan-gis.mapshare.vic.gov.au, Fire_History) answered with nothing on 27 Dec 2026.
FIRE = 'https://services-ap1.arcgis.com/ypkPEy1AmwPKGNNv/arcgis/rest/services'
FIRES = (f'{FIRE}/Bushfire_Boundaries_Historic_Dec_view/FeatureServer/0', f'{FIRE}/Historical_Bushfire_Extents_2020%E2%80%9325_View/FeatureServer/3')
ROCK = 'https://services.ga.gov.au/gis/rest/services/GA_Surface_Geology/MapServer/11'
CATCHMENTS = 'https://services5.arcgis.com/ZSYwjtv8RKVhkXIL/arcgis/rest/services/WS_Catchment_OpenData/FeatureServer/0'
REFERENCE = 'https://services.arcgis.com/eWtBtpDzVX6pO9iZ/arcgis/rest/services/ReferenceAreas_PLM25overlay/FeatureServer/0'
RESERVES = 'https://services1.arcgis.com/gtRkYQyUQLMTM1uS/arcgis/rest/services/CAPAD2024_terrestrial_ExcSensitive_incGAZ_YEAR_20250117/FeatureServer/0'
EPA_REGISTER = 'https://www.epa.vic.gov.au/contaminated-land-and-groundwater'
EPA = 'https://opendata.maps.vic.gov.au/geoserver/wfs'
HEIGHTS = 'https://services.ga.gov.au/gis/services/%s/MapServer/WCSServer'
# One shape per row: g (WKB, lng lat), evc, name, and its box x0 y0 x1 y1.
VEG = Path(os.environ.get('VIC_VEG') or '/tmp/vicveg.parquet')
ZONE_FILE = Path(__file__).resolve().parents[2] / 'data' / 'habitat-zones.json'
AGENT = {'User-Agent': 'herp-data/0.1'}
IDS = 9 * 10 ** 12  # added to Vicmap ids so they never match a NSW creek id
TIDE_SOUTH_OF = -37.4  # every Victorian inlet and tidal reach is south of this
TIDE_REACH_M = 3000


class NoMap(Exception):
    """Victoria has no map of this. states.py swaps in its own when it loads this file."""


SOURCES = {
    'roads': {'url': ROADS, 'title': 'State of Victoria (DEECA), Vicmap Transport: roads and tracks. CC BY.'},
    'water': {'url': f'{WATER}/4', 'title': 'State of Victoria (DEECA), Vicmap Hydro: creeks (creek crossing and creekside stops). CC BY.'},
    'contours': {'url': CONTOURS, 'title': 'State of Victoria (DEECA), Vicmap Elevation: contours (climb and descent). CC BY.'}
}
CREDITS = [
    {'title': 'State of Victoria (DEECA), Ecological Vegetation Classes, through NVIS 7.0, CC BY', 'url': 'https://www.dcceew.gov.au/environment/land/native-vegetation/national-vegetation-information-system'},
    {'title': 'State of Victoria (DEECA), public land management, CC BY', 'url': PUBLIC_LAND},
    {'title': 'State of Victoria (DEECA), Vicmap Planning and Property, CC BY', 'url': f'{VICMAP}/Vicmap_Planning/FeatureServer'}
]


def sound(g):
    """A shape made valid. The exact repair can fail on a shape that crosses itself:
    the slower one, which keeps only areas, is used then (tile 3700_2512, Warrandyte)."""
    try:
        return shapely.make_valid(g)
    except shapely.GEOSException:
        return shapely.make_valid(g, method='structure', keep_collapsed=False)


def ask(url, q, form=False):
    body = urllib.parse.urlencode(q)
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, body.encode(), AGENT) if form else urllib.request.Request(f'{url}?{body}', headers=AGENT)
            with urllib.request.urlopen(req, timeout=90) as r:
                d = json.load(r)
            if 'error' in d:
                raise OSError(d['error'])
            return d
        except (OSError, ValueError):
            if attempt == 4:
                raise
            time.sleep(2 ** attempt)


def shapes(url, box, where, fields, order='OBJECTID', offset_deg=None):
    """Every shape a Victorian layer holds in a box, page after page. Without a box: the whole state."""
    out = []
    while True:
        q = {'where': where, 'outFields': fields, 'returnGeometry': 'true', 'outSR': 4326, 'geometryPrecision': 6, 'orderByFields': order, 'resultOffset': len(out), 'f': 'geojson'}
        if box:
            q.update({'geometry': ','.join(map(str, box)), 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'spatialRel': 'esriSpatialRelIntersects'})
        if offset_deg:
            q['maxAllowableOffset'] = offset_deg
        d = ask(f'{url}/query', q)
        got = d['features']
        out += got
        if not got or not (d.get('exceededTransferLimit') or (d.get('properties') or {}).get('exceededTransferLimit')):
            return [f for f in out if f.get('geometry')]


def made(rows, props):
    """The shapes again with the NSW fields props() gives them. None drops the shape."""
    out = []
    for f in rows:
        p = props(f['properties'])
        if p is not None:
            out.append({'type': 'Feature', 'geometry': f['geometry'], 'properties': p})
    return out


# Vicmap road class to the NSW order: 0 freeway to 5 local road, 6 two wheel
# drive track, 7 four wheel drive track, 8 unmade, 9 walking track.
ORDER = {0: 1, 1: 2, 2: 3, 3: 4, 4: 5, 5: 6, 6: 8, 7: 8, 8: 8, 9: 9}
SEAL = {'1': 1, '2': 2, '3': 2, '4': 3}
PRIVATE_ROAD = '4'  # restrictions: farm and forestry roads. 1 is management vehicles only, open to walkers


def roads(box):
    def props(p):
        kind = ORDER.get(p['class_code'])
        if kind is None:
            return None
        # S is shut only from about mid June to the end of October: a walk or drive that uses one says so in its hazards.
        shut = p['road_status'] not in ('O', 'S') or p['restrictions'] == PRIVATE_ROAD
        name = p['road_name'] if p['road_name'] not in (None, '', 'UNNAMED') else None
        return {'functionhierarchy': kind, 'surface': SEAL.get(p['road_seal'], 0), 'operationalstatus': 2 if shut else 1,
                'roadontype': 7 if p['feature_type_code'] == 'ford' and kind == 9 else 1,
                'roadnamebase': name, 'roadnametype': p['road_type'] if name else None, 'managementOnly': p['restrictions'] == '1',
                'seasonal': p['road_status'] == 'S'}
    return made(shapes(ROADS, box, '1=1', 'class_code,feature_type_code,road_seal,road_status,restrictions,road_name,road_type'), props)


def creek_name(name):
    """('CHALKA', 'CREEK') from 'CHALKA CREEK', the way NSW stores it."""
    words = (name or '').split()
    if len(words) > 1 and words[-1] in ('CREEK', 'RIVER', 'GULLY', 'BROOK', 'RIVULET', 'ANABRANCH', 'CHANNEL', 'DRAIN'):
        return ' '.join(words[:-1]), words[-1]
    return name or None, None


def creeks(box):
    """Natural creeks and rivers. Vicmap lines run downstream, as the NSW ones do."""
    def props(p):
        base, kind = creek_name(p['name'])
        return {'topoid': IDS + p['pfi'], 'hydroname': base, 'hydronametype': kind or ('RIVER' if 'river' in p['feature_type_code'] else None),
                'perenniality': 1 if p['hierarchy'] == 'H' else 2, 'classsubtype': 1}
    return made(shapes(f'{WATER}/4', box, "origin='1'", 'pfi,name,hierarchy,feature_type_code'), props)


# Lakes, swamps and river water. Land that only floods now and then, salt pans
# and sewage ponds are left out: no frog water to count on. So are lakes Vicmap
# doesn't mark as lasting (waterbody_state 2): in the Mallee those are the pink
# salt lakes, and lake beds that stay dry for years.
STILL = "(feature_type_code='wb_lake' AND waterbody_state='2') OR feature_type_code IN ('wetland_swamp','reservoir','pondage','watercourse_area_river','watercourse_area_channel')"


def water_areas(box):
    return made(shapes(f'{WATER}/1', box, STILL, 'pfi,name'), lambda p: {'topoid': IDS + p['pfi'], 'hydroname': p['name'], 'classsubtype': 1})


def falls(box):
    return made(shapes(f'{WATER}/0', box, "feature_type_code='waterfall'", 'pfi,name'), lambda p: {'generalname': p['name'], 'ancillaryhydrotype': 6})


def estuary(box):
    if box[1] > TIDE_SOUTH_OF:
        return []
    # Victoria's own estuary map can only be ordered by email, so this is put
    # together from two maps: the vegetation map's sea, estuary water and salt
    # plants, and the wide river water within TIDE_REACH_M of them. How far the
    # salt runs up a river is a judgement call. It errs towards salty, so frogs
    # are not promised beside salt water.
    from shapely import affinity
    from shapely.geometry import mapping, shape
    from shapely.ops import unary_union
    kx, ky = 88300, 111000  # metres in a degree at 37.5 S
    metres = lambda g: affinity.scale(g, kx, ky, origin=(0, 0)).buffer(0)
    pad = TIDE_REACH_M / kx
    wide = (box[0] - pad, max(box[1] - pad, -39.3), box[2] + pad, min(box[3] + pad, TIDE_SOUTH_OF))
    salt = [metres(shape(f['geometry'])) for f in vegetation(wide) if f['properties']['tidal']]
    if not salt:
        return []
    near = unary_union(salt).buffer(TIDE_REACH_M)
    rivers = [metres(shape(f['geometry'])).intersection(near) for f in shapes(f'{WATER}/1', wide, "feature_type_code='watercourse_area_river'", 'pfi')]
    both = unary_union(salt + rivers)
    return [{'type': 'Feature', 'geometry': mapping(affinity.scale(g, 1 / kx, 1 / ky, origin=(0, 0))), 'properties': {'TYPE': 'ESTUARY'}}
            for g in getattr(both, 'geoms', [both]) if g.area > 0]


def zone_code(code):
    """A NSW zone for a Victorian one, by what it means for a walker. Anything unlisted reads as private."""
    c = re.sub(r'\d+$', '', code or '')
    if c == 'PCRZ':
        return 'C2'
    if c == 'PPRZ':
        return 'RE1'
    if c in ('GRZ', 'NRZ', 'RGZ', 'R1Z', 'R', 'HCTZ', 'UGZ'):
        return 'R2'
    if c in ('LDRZ', 'RLZ'):
        return 'R5'
    if c in ('TZ', 'MUZ'):
        return 'RU5'
    if c in ('TRZ', 'PUZ', 'RDZ', 'CA'):
        return 'SP2'  # roads, railways, schools, Commonwealth land
    if c in ('IN', 'INZ', 'C', 'CZ', 'ACZ', 'CCZ', 'DZ', 'CDZ', 'PDZ', 'SUZ', 'PZ', 'B'):
        return 'E4'
    return 'RU1'


def zoning(box):
    return made(shapes(ZONES, box, '1=1', 'zone_code'), lambda p: {'SYM_CODE': zone_code(p['zone_code']), 'vicZone': p['zone_code']})


# Land the public may walk on, by who looks after it (mmgt_ongrd in Public Land Management).
PARKS = ('NATIONAL PARK', 'STATE PARK', 'NATIONAL PARKS ACT', 'WILDERNESS PARK', 'COASTAL PARK', 'REGIONAL PARK', 'NATURE CONSERVATION', 'WILDLIFE RESERVE', 'GIPPSLAND LAKES', 'MURRAY', 'METROPOLITAN PARK', 'CONSERVATION PARK',
         'NPA SCHEDULE', 'FOREST PARK', 'RESERVOIR PARK', 'CAVE RESERVE')  # NPA SCHEDULE: Castlemaine Diggings, Cape Conran and others under the National Parks Act
BUSH = ('BUSHLAND', 'SCENIC', 'STREAMSIDE', 'NATURAL FEATURES', 'HISTORIC', 'COASTAL RESERVE', 'RECREATION', 'WATER FRONTAGE', 'PUBLIC LAND WATER FRONTAGE', 'NATURAL AND SCENIC', 'LAKE RESERVE', 'ALPINE RESORT', 'PARKLANDS AND GARDENS')
TO_CHECK = ('UNCATEGORISED PUBLIC LAND', 'OTHER RESERVES AND PUBLIC LAND', 'PV MANAGED LAND', 'PHILLIP ISLAND NATURE PARK')  # the state's, with no word on who may walk there
NO_ENTRY = ('WATER PRODUCTION', 'REFERENCE AREA', 'PLANTATION')


def land(box, kinds, offset_deg=None):
    keep = lambda p: any(k in (p['mmgt_ongrd'] or '').upper() for k in kinds) and not any(k in (p['mmgt_ongrd'] or '').upper() for k in NO_ENTRY)
    return made(shapes(PUBLIC_LAND, box, '1=1', 'name,labelshort,mmgt_ongrd,mng_group', 'objectid', offset_deg), lambda p: p if keep(p) else None)


# Parks renamed since the land map was drawn, or named another way there, by the name Parks Victoria uses now.
RENAMED = {'GLENMAGGIE (WATER AUTHORITY LAND) R.P.': 'GLENMAGGIE REGIONAL PARK', 'LERDERDERG STATE PARK': 'WOMBAT-LERDERDERG NATIONAL PARK', 'BUCHAN (AT) CAVE RESERVE': 'BUCHAN CAVES RESERVE'}


def park_name(name):
    """The land map shortens Nature Conservation Reserve to N.C.R. Flora Reserve to F.R., and Regional Park to R.P."""
    long = re.sub(r'\bN\.C\.R\.?', 'NATURE CONSERVATION RESERVE', RENAMED.get(name, name) or '')
    return re.sub(r'\bR\.P\.?', 'REGIONAL PARK', re.sub(r'\bF\.R\.?', 'FLORA RESERVE', long))


def estate(box):
    return made(land(box, PARKS), lambda p: {'NAME': park_name(p['name']), 'NAME_SHORT': park_name(p['name']), 'TYPE': p['mmgt_ongrd']})


def public(box):
    """Land anyone may walk on, for the area finder."""
    return land(box, PARKS + BUSH + ('STATE FOREST',))


def forests(box):
    return made(land(box, ('STATE FOREST',)), lambda p: {'stateforestname': re.sub(r'\s+State Forest$', '', p['name'] or '', flags=re.I)})


def lots(box):
    """House-sized lots. The checks measure each one again, so the map's own area (stretched by its projection) only trims."""
    return made(shapes(PARCELS, box, 'Shape__Area>150 AND Shape__Area<8000', 'Shape__Area'), lambda p: {'shape_Area': p['Shape__Area'] * 0.62})


def contours(box):
    return made(shapes(CONTOURS, box, '1=1', 'altitude'), lambda p: {'elevation': p['altitude']})


def fires(box):
    """Bushfires and planned burns to mid 2025. A season runs July to June, so 201920 is July 2019 to June 2020."""
    def props(p):
        if p['ignition_date'] is None or not str(p['state'] or '').startswith('VIC'):
            return None
        day = date(1970, 1, 1) + timedelta(milliseconds=p['ignition_date'])
        y = day.year - (day.month < 7)
        return {'FireYear': int(f'{y}{(y + 1) % 100:02d}'), 'FireType': 1 if p['fire_type'] == 'Bushfire' else 2, 'Label': p['fire_name']}
    return [f for layer, order in zip(FIRES, ('OBJECTID', 'objectid')) for f in made(shapes(layer, box, "fire_type IN ('Bushfire','Prescribed Burn')", 'ignition_date,fire_type,fire_name,state', order), props)]


COVER = re.compile(r'regolith|unconsolidated', re.I)
DUNE = re.compile(r'dune|aeolian|sand plain|sand sheet|beach|lunette', re.I)
ROCKS = re.compile(r'sandstone|conglomerate|quartzite|siltstone|mudstone|shale|slate|claystone|limestone|marl|schist|gneiss|greenstone|granit\w*|granodiorite|monzogranite|tonalite|rhyolit\w*|dacit\w*|ignimbrite|basalt\w*|andesit\w*|gabbro|diorite|chert', re.I)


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


# What an EVC counts as, by its name. First match wins, on the first name of a mosaic.
# The words on the right are the NSW formations the habitat map already has colours for.
EVC = [
    (r'mangrove|coastal saltmarsh|estuarine|seagrass|saltmarsh aggregate', 'Saline Wetlands'),
    (r'treeless', 'Alpine Heaths'),
    (r'alpine crag', 'Alpine Fjaeldmarks'),
    (r'freshwater', 'Freshwater Wetlands'),
    (r'^damp (sands|heathy)', 'Dry Sclerophyll Forests'),
    (r'wet heathland|heathland thicket', 'Heathlands'),
    (r'^water|bare rock|sand$|mudflat|unvegetated|private land|unknown', None),
    (r'^coastal mallee scrub', 'Heathlands'),  # Cape Nelson's soap mallee: scrub on a wet coast, not dry inland mallee
    (r'mallee|semi-arid', 'Semi-arid Woodlands'),
    (r'chenopod|samphire|saltbush|gypsum|salt paperbark|salt lake|raak', 'Arid Shrublands'),
    (r'rocky outcrop|escarpment', 'Heathlands'),
    (r'rainforest', 'Rainforests'),
    (r'alpine.*(bog|peatland|fen)|peatland|\bbog\b|\bfen\b', 'Alpine Bogs and Fens'),
    (r'alpine.*(heath|shrub)|fj.ldmark', 'Alpine Heaths'),
    (r'alpine.*(grass|herb)', 'Grasslands'),
    (r'swamp|wetland|sedge|lignum|marsh|billabong|lagoon|lake|reed|rush|aquatic|floodplain|riverine|red gum|drainage|spike', 'Freshwater Wetlands'),
    (r'wet forest|damp forest|riparian|riverbank|streambank|fern|thicket|gully|cool temperate|montane wet|montane damp|tableland damp|sub-alpine wet', 'Wet Sclerophyll Forests'),
    (r'grassy woodland|grassy dry|grassy forest|plains woodland|savannah|grassland|herbfield|herb-rich woodland|herbland|valley|pine woodland|buloke|black box|box woodland|tussock', 'Grassy Woodlands'),
    (r'heathland|rocky outcrop|escarpment|coastal.*(scrub|heath|headland)|headland|dune|heath$|rocky (shrub|knoll)|cliff|clay heath|sand heath', 'Heathlands'),
    (r'forest|woodland|scrub|shrubland|ironbark|box|hills', 'Dry Sclerophyll Forests'),
]


def formation(name):
    """The habitat map's formation for an EVC name, or None where no colour fits."""
    first = re.split(r'/| mosaic| complex$', name.strip(), flags=re.I)[0]
    for rule, form in EVC:
        if re.search(rule, first, re.I):
            return form
    return None


SEA = 'Sea, estuaries (includes seagrass)'  # NVIS subgroup
TIDAL_EVC = r'mangrove|coastal saltmarsh|estuarine|seagrass'


def vegetation(box):
    """Mapped native vegetation. """
    import pyarrow.compute as pc, pyarrow.parquet as pq
    from shapely import wkb
    from shapely.geometry import mapping
    if not VEG.exists():
        raise NoMap(f'the Victorian vegetation file is missing: {VEG}. Get vic-evc.parquet from the habitat-data release and set VIC_VEG')
    w, s, e, n = box
    rows = pq.read_table(VEG, columns=['g', 'evc', 'name', 'mvs'], filters=(pc.field('x0') < e) & (pc.field('x1') > w) & (pc.field('y0') < n) & (pc.field('y1') > s)).to_pylist()
    return [{'type': 'Feature', 'geometry': mapping(wkb.loads(r['g'])), 'properties': {
        'name': r['name'], 'formation': formation(r['name']),
        'tidal': r['mvs'] == SEA or bool(re.match(TIDAL_EVC, r['name'].strip(), re.I))}} for r in rows]


def salt_marsh(box):
    return [{**f, 'properties': {'StateForm': 'Saline Wetlands'}} for f in vegetation(box) if f['properties']['formation'] == 'Saline Wetlands']


def no_entry(box):
    """No entry: Melbourne's closed water supply catchments and the Reference Areas.

    Reference Areas come from two maps, and neither says it has every one inside
    a national park: read the park's own visitor map for a new area as well."""
    closed = made(shapes(CATCHMENTS, box, "CATCHMENT_TYPE='CATCHC'", 'CATCHMENT_NAME'), lambda p: {'schedule': 1, 'label': p['CATCHMENT_NAME']})
    apart = made(shapes(REFERENCE, box, '1=1', 'NAME'), lambda p: {'schedule': 1, 'label': p['NAME']})
    apart += made(shapes(RESERVES, box, "STATE='VIC' AND TYPE='Reference Area'", 'NAME', 'FID'), lambda p: {'schedule': 1, 'label': p['NAME'] + ' Reference Area'})
    return [shapely.make_valid(shape(f['geometry'])) for f in closed + apart]


def aboriginal_places(box):
    """Victoria's register is not public. None says so, and the check saves "no-list"."""
    return None


# Licence activity codes that put waste or waste water on the land or in a creek,
# worst first: a licence for several is counted as the first one here. C01 covers
# quarries as well as mines, so it gets the shorter reach of a site that releases water.
LICENSED = [
    ('sewage', 'sewage treatment plant', r'\bA03\b'),
    ('landfill', 'landfill', r'\bA05[ab]?\b|\bA06\b'),
    ('animals', 'abattoir', r'\bD0[12]\b'),
    ('discharge', 'fish farm', r'\bB03\b'),
    ('discharge', 'waste water treatment works', r'\bA04\b'),
    ('discharge', 'paper mill', r'\bF03\b'),
    ('discharge', 'quarry or mine', r'\bC01\b')
]
PRIORITY = [('landfill', 'old landfill', 'Former landfill'), ('landfill', 'landfill', 'Current landfill'), ('contaminated', 'service station', 'service station'),
            ('contaminated', 'fuel site', 'petroleum'), ('contaminated', 'chemical site', 'chemical'), ('contaminated', 'dumped waste', 'dump'),
            ('contaminated', 'mine tailings', 'tailings'), ('contaminated', 'shooting range', 'rifle'), ('contaminated', 'spill', 'spill'),
            ('contaminated', 'contaminated soil', 'soil'), ('contaminated', 'industrial site', '')]


def epa(layer):
    """Every row of an EPA Victoria layer. A short read stops the run: it must never look like fewer sources."""
    d = ask(EPA, {'service': 'WFS', 'version': '2.0.0', 'request': 'GetFeature', 'typeNames': f'open-data-platform:{layer}', 'outputFormat': 'application/json', 'srsName': 'EPSG:4326'})
    if not d.get('features') or len(d['features']) < d['numberMatched']:
        raise SystemExit(f'EPA Victoria {layer}: read {len(d.get("features") or [])} of {d.get("numberMatched")} rows')
    return d['features']


def epa_sites(layer, number):
    """One entry per licence or notice: its area where EPA drew one, else its map pin."""
    out = {}
    for kind in ('polygon', 'point'):
        got = {}
        for f in epa(f'{layer}_{kind}'):
            if f['geometry']:
                got.setdefault(f['properties'][number], []).append(f)
        for n, rows in got.items():
            out.setdefault(n, (rows[0]['properties'], shapely.union_all([sound(shape(f['geometry'])) for f in rows])))
    return out.values()


def pollution_sources():
    """EPA Victoria's licensed sites and Priority Sites Register. Nothing here names a licence holder."""
    out = []
    for p, g in epa_sites('epa_licence', 'licence_number'):
        hit = next(((kind, what) for kind, what, code in LICENSED if re.search(code, p['permission_activity'] or '')), None)
        if hit and p['status'] in ('Issued', 'Suspended'):
            out.append({'kind': hit[0], 'what': hit[1], 'place': (p['suburb'] or '').strip().title() or None, 'shape': g})
    for p, g in epa_sites('psr', 'notice_number'):
        kind, what = next((k, w) for k, w, words in PRIORITY if words.lower() in (p['psr_description'] or '').lower())
        out.append({'kind': kind, 'what': what, 'place': (p['suburb'] or '').strip().title() or None, 'url': EPA_REGISTER, 'shape': g})
    return out


# Zoning that is somebody's home or business. Farms are left to the public land map.
BUILT = ('R2', 'R5', 'RU5', 'E4')


def ground(box):
    """Public land, private land and vegetation for the habitat map."""
    geom = lambda f: sound(shape(f['geometry']))
    zone = {f: z['id'] for z in json.loads(ZONE_FILE.read_text())['zones'] for f in z['formations']}
    shut = no_entry(box)
    public, held = ([geom(f) for f in land(box, kinds)] for kinds in (PARKS + BUSH + ('STATE FOREST',), TO_CHECK))
    if shut:
        shut = shapely.union_all(shut)
        public = [g.difference(shut) for g in public]
        held = [g.difference(shut) for g in held]
    veg = [(geom(f), zone.get(f['properties']['formation']), f['properties']['name'], f['properties']['formation'] or 'Not classified') for f in vegetation(box)]
    return {'public': [g for g in public if not g.is_empty], 'check': [g for g in held if not g.is_empty], 'private': [geom(f) for f in zoning(box) if f['properties']['SYM_CODE'] in BUILT],
            'lots': [geom(f) for f in lots(box)], 'veg': veg}


def dem(box, path):
    """Heights at 5 m in EPSG:28356: laser survey where it covers the box, else the national 1 second map (about 30 m, so small steps are smoothed away)."""
    import numpy as np, rasterio
    from pyproj import Transformer
    from rasterio.io import MemoryFile
    from rasterio.warp import Resampling, reproject
    to = Transformer.from_crs(4326, 28356, always_xy=True)
    xs, ys = to.transform([box[0], box[2], box[0], box[2]], [box[1], box[1], box[3], box[3]])
    x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
    cell = next(c for c in (5, 10, 20, 40) if max(x1 - x0, y1 - y0) / c <= 4000)
    out = np.full((int((y1 - y0) / cell), int((x1 - x0) / cell)), -9999, 'float32')
    at = rasterio.transform.from_origin(x0, y1, cell, cell)
    for name, size in (('DEM_LiDAR_5m_2025', 5e-5), ('DEM_SRTM_1Second_Hydro_Enforced_2024', 1 / 3600)):
        w, h = round((box[2] - box[0]) / size), round((box[3] - box[1]) / size)
        if max(w, h) > 4000: continue
        q = urllib.parse.urlencode({'service': 'WCS', 'version': '1.0.0', 'request': 'GetCoverage', 'coverage': 1, 'crs': 'EPSG:4326', 'bbox': ','.join(map(str, box)), 'width': w, 'height': h, 'format': 'GeoTIFF', 'interpolation': 'bilinear'})
        try:
            with urllib.request.urlopen(urllib.request.Request(f'{HEIGHTS % name}?{q}', headers=AGENT), timeout=120) as r: raw = r.read()
            with MemoryFile(raw) as m, m.open() as d:
                a = d.read(1).astype('float32')
                good = (a > -500) & (a < 3000) & (a != 0)
                if good.mean() < 0.9: continue
                a[~good] = -9999
                reproject(a, out, src_transform=d.transform, src_crs='EPSG:4326', dst_transform=at, dst_crs='EPSG:28356', src_nodata=-9999, dst_nodata=-9999, resampling=Resampling.bilinear)
        except (OSError, rasterio.errors.RasterioIOError): continue
        with rasterio.open(path, 'w', driver='GTiff', height=out.shape[0], width=out.shape[1], count=1, dtype='float32', crs='EPSG:28356', transform=at, nodata=-9999) as d: d.write(out, 1)
        return True
    return False


def locality(lng, lat):
    d = ask(f'{SUBURBS}/query', {'where': '1=1', 'geometry': f'{lng},{lat}', 'geometryType': 'esriGeometryPoint', 'inSR': 4326, 'spatialRel': 'esriSpatialRelIntersects', 'outFields': '*', 'returnGeometry': 'false', 'f': 'json'})
    a = d['features'][0]['attributes'] if d['features'] else {}
    name = a.get('locality_name') or a.get('locality') or a.get('name')
    return re.sub(r'\s*\(.*\)$', '', name).title() if name else None
