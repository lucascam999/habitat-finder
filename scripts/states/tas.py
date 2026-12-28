"""Tasmania's own maps, shaped like the NSW layers the scripts read (states.py).

Read 28 Dec 2026 from theLIST's open data service, CC BY 3.0 AU, (c) State of Tasmania:
- Transport Segments: roads, tracks and walking tracks, with who may use each
- Hydrographic Lines, Areas and Points; 10 m contours
- TASVEG, the state's vegetation map
- Public Land Classification, Local Government Reserves and Land Tenure
- Cadastral Parcels, planning zones
National maps for rock, heights, fires, suburbs and reported pollution (national.py).

TasWater's drinking water catchments cover farms and towns too, and most stay
open to walkers, so they are not no-entry land here. Read the land manager's page.
"""
import importlib.util, json, re
from functools import lru_cache
from pathlib import Path

import shapely
from shapely.geometry import box as rectangle, shape

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('national_maps', HERE / 'national.py')
national = importlib.util.module_from_spec(spec)
spec.loader.exec_module(national)
feature, made = national.feature, national.made

LIST = 'https://services.thelist.tas.gov.au/arcgis/rest/services/Public/OpenDataWFS/MapServer'
ZONE_FILE = HERE.parents[1] / 'data' / 'habitat-zones.json'
IDS = 11 * 10 ** 12  # added to ids so they never match another state's


class NoMap(Exception):
    """Tasmania has no map of this. states.py swaps in its own when it loads this file."""


SOURCES = {
    'roads': {'url': f'{LIST}/42', 'title': 'theLIST, State of Tasmania, Transport Segments. CC BY 3.0 AU.'},
    'water': {'url': f'{LIST}/23', 'title': 'theLIST, State of Tasmania, Hydrographic Lines and Areas (creek crossing and creekside stops). CC BY 3.0 AU.'},
    'contours': {'url': f'{LIST}/16', 'title': 'theLIST, State of Tasmania, 10 m contours (climb and descent). CC BY 3.0 AU.'}
}
CREDITS = [
    {'title': 'TASVEG 5.0 from www.theLIST.tas.gov.au © State of Tasmania, CC BY 3.0 AU', 'url': f'{LIST}/60'},
    {'title': 'State of Tasmania, theLIST Public Land Classification, Land Tenure and Local Government Reserves, CC BY 3.0 AU', 'url': f'{LIST}/38'}
]


@lru_cache(32)
def layer(number, box, fields, where='1=1'):
    return national.shapes(f'{LIST}/{number}', box, where, fields)


# National and state highways are 1. A road only staff may drive is ranked as a vehicle track.
ORDER = {'National/State Highway': 1, 'Arterial Road': 2, 'Sub Arterial Road': 3, 'Collector Road': 4, 'Local Road': 6, 'Access Road': 7, 'Vehicular Track': 8, 'Arcade': 9, 'Mall': 9}
SURFACE = {'Sealed': 1, 'Unsealed': 2, '4WD required': 3}


def roads(box):
    def props(p):
        kind = ORDER.get(p['TRAN_CLASS'], 9)
        if kind == 7 and p['USER_TYPE'] in ('Authorised', 'Restricted'):
            kind = 8
        if kind in (3, 4) and SURFACE.get(p['SURFACE_TY']) in (2, 3):
            kind = 6  # a dirt collector road (Hartz, Cockle Creek, Bruny) is part of the drive in, not the main road it ends at
        shut = p['USER_TYPE'] == 'Private' or p['STATUS'] in ('Closed', 'Proposed')
        words = (p['PRI_NAME'] or '').split()
        return {'functionhierarchy': kind, 'surface': SURFACE.get(p['SURFACE_TY'], 0), 'operationalstatus': 2 if shut else 1, 'roadontype': 7 if p['TSEG_FEAT'] == 'Ford' else 1,
                'roadnamebase': ' '.join(words[:-1] or words) or None, 'roadnametype': words[-1] if len(words) > 1 else None}
    return made(layer(42, box, 'TRAN_CLASS,USER_TYPE,STATUS,SURFACE_TY,PRI_NAME,TSEG_FEAT', "TRANS_TYPE<>'Ferry'"), props)


# Lasting water: the state only names a stream's size, so a stream or bigger is taken as one that keeps running (a judgement call).
LASTING = ('Major River', 'River', 'Minor River', 'Major Stream', 'Stream')
PIPES = ('Siphon', 'Water tunnel', 'Penstock', 'Water pipeline', 'Flume')


def creeks(box):
    def props(p):
        built = p['HYDLNTY1'] == 'Artificial Watercourse'
        if p['HYDLNTY1'] not in ('Watercourse', 'Hydrographic Connector', 'Artificial Watercourse') or p['HYDLNTY2'] in PIPES:
            return None
        words = (p['NAME'] or '').split()
        return {'topoid': IDS + p['HYDLINE_ID'], 'hydroname': ' '.join(words[:-1] or words) or None, 'hydronametype': words[-1] if len(words) > 1 else None,
                'perenniality': 1 if p['HYD_CLASS'] in LASTING else 2, 'classsubtype': 2 if built else 1}
    out = []
    for f in made(layer(23, box, 'HYDLINE_ID,HYDLNTY1,HYDLNTY2,HYD_CLASS,NAME'), props):
        out += [feature(g, f['properties']) for g in shapely.get_parts(shape(f['geometry']))]
    return out


FRESH = ('Water Body', 'Wetland')
WORKS = ('Swimming pool', 'Sewage pond', 'Tailings pond', 'Aquacultural Pond', 'Water tank')


def waters(box):
    return layer(22, box, 'HYDAREA_ID,HYDARTY1,HYDARTY2,NAME,PERENNIAL')


def water_areas(box):
    return made(waters(box), lambda p: {'topoid': IDS + 5 * 10 ** 11 + p['HYDAREA_ID'], 'hydroname': p['NAME'], 'classsubtype': 1}
                if p['HYDARTY1'] in FRESH and p['HYDARTY2'] not in WORKS and p['PERENNIAL'] != 'Intermittent' else None)


def falls(box):
    return made(layer(24, box, 'HYDPNTTY,NAME', "HYDPNTTY LIKE '%all%'"), lambda p: {'generalname': p['NAME'], 'ancillaryhydrotype': 6} if re.search(r'water ?fall', p['HYDPNTTY'] or '', re.I) else None)


def estuary(box):
    return made(waters(box), lambda p: {'TYPE': 'ESTUARY'} if p['HYDARTY1'] in ('Estuary', 'Tidal zone') else None)


# Compared by their words alone: the service writes some of these with a comma or an "and", and some without.
words = lambda s: tuple(w for w in re.findall(r'[a-z]+', (s or '').lower()) if w != 'and')
GROUPS = {words(k): v for k, v in {
    'Rainforest and related scrub': 'Rainforests', 'Wet eucalypt forest and woodland': 'Wet Sclerophyll Forests', 'Dry eucalypt forest and woodland': 'Dry Sclerophyll Forests',
    'Non eucalypt forest and woodland': 'Dry Sclerophyll Forests', 'Scrub, heathland and coastal complexes': 'Heathlands', 'Highland treeless vegetation': 'Alpine Heaths',
    'Moorland, sedgeland and rushland': 'Freshwater Wetlands', 'Native grassland': 'Grasslands', 'Saltmarsh and wetland': 'Freshwater Wetlands',
    'Modified land': None, 'Other natural environments': None
}.items()}
CODES = {**dict.fromkeys(('NAF', 'NAR', 'NLM', 'NME', 'SLL', 'SRE'), 'Forested Wetlands'), **dict.fromkeys(('NAD', 'NLE', 'NLA', 'SBR', 'SWW', 'SBM', 'SRF'), 'Wet Sclerophyll Forests'),
         **dict.fromkeys(('DMW', 'DPO', 'DVG', 'DVF', 'NAV', 'NBA', 'DRO'), 'Grassy Woodlands'), **dict.fromkeys(('AHS', 'ARS', 'AUS', 'ASS'), 'Saline Wetlands'),
         **dict.fromkeys(('ORO', 'GRP'), 'Heathlands')}
SALTY = ('AHS', 'ARS', 'AUS', 'ASS')


def formation(p):
    group = words(p['VEG_GROUP'])
    if group and group not in GROUPS:
        raise SystemExit(f"TASVEG has a group this file doesn't know: {p['VEG_GROUP']}")  # never drawn as nothing there
    return CODES.get(p['VEGCODE']) or GROUPS.get(group)


def vegetation(box):
    """Native bush only. Farms, plantations, towns, bare sand and water carry no colour."""
    def props(p):
        form = formation(p)
        name = re.sub(r'^\(\w+\)\s*|^\w{3}\s+', '', p['VEGCODE_D'] or '').strip()
        return {'name': name[:1].upper() + name[1:], 'formation': form} if form else None
    return made(layer(60, box, 'VEGCODE,VEG_GROUP,VEGCODE_D'), props)


def salt_marsh(box):
    return made(layer(60, box, 'VEGCODE,VEG_GROUP,VEGCODE_D'), lambda p: {'StateForm': 'Saline Wetlands'} if p['VEGCODE'] in SALTY else None)


PARKS = ('National Park', 'State Reserve', 'Nature Reserve', 'Game Reserve', 'Conservation Area', 'Nature Recreation Area', 'Regional Reserve', 'Historic Site', 'Public Reserve')
FOREST = 'Permanent Timber Production Zone Land'
OTHER = ('Wellington Park', 'Future Potential Production Forest (Crown)', 'LGA Conservation Area')


def tenure(box, classes):
    want = ','.join(f"'{c}'" for c in classes)
    return layer(26, box, 'TEN_CLASS,FEAT_NAME', f'TEN_CLASS IN ({want})')


def estate(box):
    def park(p):
        name = (p['NAME'] or '').strip() or f"Unnamed {p['CATEGORY']}"
        if p['CATEGORY'] == FOREST:
            name = 'State forest'
        return {'NAME': name.upper(), 'NAME_SHORT': name.upper(), 'TYPE': p['CATEGORY'].upper()}
    rest = made(tenure(box, OTHER), lambda p: {'NAME': (n := 'Wellington Park' if p['TEN_CLASS'] == 'Wellington Park' else p['FEAT_NAME'] or 'Future potential production forest').upper(), 'NAME_SHORT': n.upper(), 'TYPE': p['TEN_CLASS'].upper()})
    return made(layer(38, box, 'CATEGORY,NAME'), park) + rest


ZONES = [(r'General Residential|Inner Residential|Low Density|Village|Urban Mixed', 'R2'), (r'Rural Living|Environmental Living', 'R5'), (r'Business|Commercial|Industrial|Port', 'E4'),
         (r'Recreation|Open Space', 'RE1'), (r'Environmental Management', 'C2'), (r'Rural Resource|Agricultur', 'RU1')]


def zoning(box):
    def props(p):
        code = next((c for rule, c in ZONES if re.search(rule, p['ZONE'] or '')), None)
        return {'SYM_CODE': code} if code else None
    return made(layer(4, box, 'ZONE'), props)


HOMES = ('Private Parcel',)


def lots(box):
    return made(layer(14, box, 'CAD_TYPE1,TENURE_TY,MEAS_AREA,COMP_AREA'), lambda p: {'shape_Area': p['MEAS_AREA'] or p['COMP_AREA'] or 0} if p['CAD_TYPE1'] in HOMES else None)


def contours(box):
    return made(layer(16, box, 'ELEVATION'), lambda p: {'elevation': p['ELEVATION']})


def fires(box):
    return national.fires(box, 'TAS')


geology, dem = national.geology, national.dem


def no_entry(box):
    """Tasmania publishes no map of land nobody may enter. Read the park's own page."""
    return []


def aboriginal_places(box):
    """The Aboriginal Heritage Register is not public. None says so, and the check saves "no-list"."""
    return None


def pollution_sources():
    return national.pollution_sources('TAS', 100)


BUILT = ('R2', 'R5', 'E4')


def road_land(box):
    return layer(14, box, 'CAD_TYPE1,CAD_TYPE2', "CAD_TYPE1='Casement'")


def public(box):
    """Land anyone may walk on: parks and reserves, state forest, council reserves, and Crown land."""
    return layer(38, box, 'CATEGORY,NAME') + tenure(box, OTHER + ('Crown Land', 'Local Government Act Reserve')) + layer(29, box, 'CATEGORY,FEAT_NAME')


def forests(box):
    return made(layer(38, box, 'CATEGORY,NAME', f"CATEGORY='{FOREST}'"), lambda p: {'stateforestname': (p['NAME'] or 'STATE FOREST').upper()})


def ground(box):
    """Public land, private land and vegetation for the habitat map."""
    geom = lambda f: national.sound(shape(f['geometry']))
    zone = {f: z['id'] for z in json.loads(ZONE_FILE.read_text())['zones'] for f in z['formations']}
    veg = [(geom(f), zone.get(f['properties']['formation']), f['properties']['name'], f['properties']['formation'] or 'Not classified') for f in vegetation(box)]
    return {'public': [geom(f) for f in public(box)], 'private': [geom(f) for f in zoning(box) if f['properties']['SYM_CODE'] in BUILT],
            'lots': [geom(f) for f in lots(box)], 'veg': veg}


def locality(lng, lat):
    got = national.ask(f'{LIST}/30/query', {'geometry': f'{lng},{lat}', 'geometryType': 'esriGeometryPoint', 'inSR': 4326, 'outFields': 'NAME', 'returnGeometry': 'false', 'f': 'json'})['features']
    return got[0]['attributes']['NAME'].title() if got else None
