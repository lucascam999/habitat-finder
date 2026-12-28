"""Western Australia's own maps, shaped like the NSW layers the scripts read (states.py).

Read 28 Dec 2026. CC BY 4.0 unless said:
- Pre-European Vegetation and Native Vegetation Extent (DPIRD), 2 m and 10 m contours (DPIRD)
- Legislated Lands and Waters, and Lands of Interest (DBCA): parks, nature reserves, state forest and land held for them. CC BY-NC, so credit it and never charge
- National maps for rock, heights, fires, suburbs and reported pollution (national.py)
- OpenStreetMap for roads, creeks, still water, housing and council reserves (osm.py), ODbL

Not used, though its servers answer: anything under the state's "active
acceptance" licence (water department creeks, contaminated sites, drinking water
areas and 2024 vegetation; planning zones; Aboriginal heritage) may not be shown
to the public without written permission, and Landgate's maps are for personal use.
So for drinking water areas and signs, read the park's own page.
"""
import importlib.util, json, re
from functools import lru_cache
from pathlib import Path

import shapely
from shapely.geometry import box as rectangle, shape

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('osm_maps_reader', HERE / 'osm.py')
osm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(osm)
national = osm.national
feature, made, shapes = national.feature, national.made, national.shapes

SLIP = 'https://public-services.slip.wa.gov.au/public/rest/services/SLIP_Public_Services'
TYPES, EXTENT = f'{SLIP}/Environment/MapServer/17', f'{SLIP}/Environment/MapServer/18'
FINE, COARSE = f'{SLIP}/Terrain/MapServer/0', f'{SLIP}/Terrain/MapServer/1'
LANDS, INTEREST = f'{SLIP}/Property_and_Planning/MapServer/15', f'{SLIP}/Property_and_Planning/MapServer/61'
ZONE_FILE = HERE.parents[1] / 'data' / 'habitat-zones.json'
IDS = 9 * 10 ** 12  # added to ids so they never match another state's
MAP = osm.OSM('WA', IDS)


class NoMap(Exception):
    """Western Australia has no map of this. states.py swaps in its own when it loads this file."""


SOURCES = {
    'roads': {'url': osm.CREDIT, 'title': 'OpenStreetMap contributors, roads and tracks. ODbL.'},
    'water': {'url': osm.CREDIT, 'title': 'OpenStreetMap contributors, creeks and lakes (creek crossing and creekside stops). ODbL.'},
    'contours': {'url': 'https://catalogue.data.wa.gov.au/dataset/dpird-2-metre-contours', 'title': 'Department of Primary Industries and Regional Development (WA), 2 m contours, and Geoscience Australia heights (climb and descent). CC BY.'}
}
CREDITS = [
    {'title': 'Department of Primary Industries and Regional Development (WA), Pre-European Vegetation and Native Vegetation Extent, CC BY', 'url': 'https://catalogue.data.wa.gov.au/dataset/pre-european-dpird-006'},
    {'title': 'Department of Biodiversity, Conservation and Attractions (WA), Legislated Lands and Waters, CC BY-NC', 'url': 'https://catalogue.data.wa.gov.au/dataset/dbca-legislated-lands-and-waters'},
    {'title': 'OpenStreetMap contributors, council reserves and cleared land, ODbL', 'url': osm.CREDIT}
]

roads, creeks, water_areas, falls = MAP.roads, MAP.creeks, MAP.water_areas, MAP.falls
salt_marsh, zoning, lots = MAP.salt_marsh, MAP.zoning, MAP.lots


def estuary(box):
    return MAP.estuary(box)


# The state's vegetation types by number, as the NSW formations the habitat map has colours for.
FORM = {**dict.fromkeys((1,), 'Wet Sclerophyll Forests'), **dict.fromkeys((2, 3, 7), 'Dry Sclerophyll Forests'),
        **dict.fromkeys((4, 5, 23, 24, 25, 26, 27, 28, 29, 31, 101, 113), 'Grassy Woodlands'), **dict.fromkeys((11, 17, 18, 19, 54, 107, 108, 109), 'Heathlands'),
        **dict.fromkeys((9, 12, 13, 14, 15, 16, 102, 103, 106), 'Semi-arid Woodlands'), **dict.fromkeys((6, 8, 20, 21, 22, 42, 43, 44, 45, 46, 47, 48, 49, 50, 111, 119, 120), 'Arid Shrublands'),
        **dict.fromkeys((30, 34, 35, 36, 37, 38, 39, 40, 41, 104, 105, 110, 112, 114, 115, 116, 117, 118), 'Hummock Grasslands'), **dict.fromkeys((32, 33, 52), 'Freshwater Wetlands'), 10: 'Saline Wetlands', 53: 'Saline Wetlands'}
PLANTS = [(r'banksia|jarrah|marri|tuart|peppermint', (7, 9, 12, 101), 'Dry Sclerophyll Forests'), (r'rainforest|tropical forest|vine', (6,), 'Rainforests')]


def formation(p):
    words = f"{p['struct_des'] or ''} {p['flor_desc'] or ''}".lower()
    return next((form for rule, kinds, form in PLANTS if p['veg_type'] in kinds and re.search(rule, words)), None) or FORM.get(p['veg_type'])


@lru_cache(8)
def vegetation(box):
    """What grew here first, kept only where bush is still standing."""
    area = rectangle(*box)
    here = lambda layer, fields: [(national.sound(shape(f['geometry'])).intersection(area), f['properties']) for f in shapes(layer, box, '1=1', fields, 'objectid')]
    # The state took part of its map of remaining bush down in June 2026 (Perth, Peel, the Wheatbelt and the coast north to
    # about Eneabba), so parks, reserves and bush drawn on OpenStreetMap always count as standing.
    known = shapely.union_all([national.sound(shape(f['geometry'])) for f in lands(box) + owned(box)] + [national.sound(g) for g in MAP.bush(box)])
    standing = shapely.union_all([g for g, _ in here(EXTENT, 'objectid')] + [known.intersection(area)]).difference(MAP.worked(box))
    out = []
    for g, p in here(TYPES, 'objectid,veg_type,struct_des,flor_desc'):
        g = g.intersection(standing)
        if g.is_empty:
            continue
        kind, plants = (p['struct_des'] or '').strip(), re.split(r'\s(?=[A-Z][a-z]+ [a-z]{4,}|[A-Z]\. |[A-Z]{5,})', (p['flor_desc'] or '').strip())[0].strip(' .,')
        plants = '' if plants[:2].isupper() else re.sub(r'\s+', ' ', plants)
        out.append(feature(g, {'name': f'{kind}: {plants[:1].lower() + plants[1:]}' if plants else kind, 'formation': formation(p)}))
    return out


PUBLIC = ('National Park', 'Nature Reserve', 'Conservation Park', 'State Forest', 'Timber Reserve', 'Section 5(1)(g) Reserve', 'Section 5(1)(h) Reserve', 'BGPA - Reserve', 'RIA - Reserve')
STATE_OWNED = 'Crown Freehold - Dept Managed'  # parts of regional parks, and bush bought to add to a park
KINDS = ','.join(f"'{k}'" for k in PUBLIC)


@lru_cache(8)
def lands(box):
    return shapes(LANDS, box, f'leg_category IN ({KINDS})', 'leg_name,leg_category,leg_classification', 'objectid')


@lru_cache(8)
def owned(box):
    """Land the parks service looks after that is not a park by law yet."""
    return shapes(LANDS, box, f"leg_category='{STATE_OWNED}'", 'leg_name', 'objectid') + shapes(INTEREST, box, '1=1', 'loi_category', 'objectid')


def shut(p):
    return 'prohibited' in (p['leg_classification'] or '').lower()


def estate(box):
    def props(p):
        name = (p['leg_name'] or '').strip()
        kind = p['leg_category'].replace(' - Reserve', '')
        if not name or name.lower().startswith('un'):
            name = f'Unnamed {kind}'
        return {'NAME': name.upper(), 'NAME_SHORT': name.upper(), 'TYPE': kind.upper()}
    return made(lands(box), props)


def contours(box):
    """The state's 2 m lines where it has them (the south-west), else its 10 m lines, else the national heights."""
    got = made(shapes(FINE, box, '1=1', 'objectid,elevation_m', 'objectid'), lambda p: {'elevation': p['elevation_m']})
    return got or made(shapes(COARSE, box, '1=1', 'objectid,elevation', 'objectid'), lambda p: {'elevation': p['elevation']}) or national.contours(box)


def fires(box):
    return national.fires(box, 'WA')


geology, dem = national.geology, national.dem


def no_entry(box):
    """Nature reserves the state marks as prohibited areas, and the 2 km around Perth's drinking water dams, where only signed roads and trails are open."""
    pad = 0.03
    wide = (box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad)
    dams = [g.buffer(2000 / 100000) for g, p in MAP.places(wide) if p['natural'] == 'water' and DAMS.search(p['name'] or '')]
    return [national.sound(shape(f['geometry'])) for f in lands(box) if shut(f['properties'])] + [g for g in dams if g.intersects(rectangle(*box))]


# Drinking water dams of the hills behind Perth and Bunbury. The rule: watercorporation.com.au, "Recreation in drinking water catchments".
DAMS = re.compile(r'^(Lake CY O.?Connor|Mundaring Weir|Canning|Serpentine|Wungong|Churchman Brook|Victoria|Lower Helena|Helena|North Dandalup|South Dandalup|Conjurunup|Samson Brook|Stirling|Harris)( Pipehead)?( Dam| Reservoir| Weir)?( Reservoir)?$', re.I)


def aboriginal_places(box):
    """The state's list may not be reused without written permission. None says so, and the check saves "no-list"."""
    return None


def pollution_sources():
    return national.pollution_sources('WA', 500)


def public(box):
    """Land anyone may walk on, for the area finder."""
    return [f for f in lands(box) if not shut(f['properties'])] + owned(box) + [feature(g, {}) for g in MAP.reserves(box) if not g.is_empty]


def forests(box):
    return made([f for f in lands(box) if f['properties']['leg_category'] == 'State Forest'], lambda p: {'stateforestname': (p['leg_name'] or 'STATE FOREST').upper()})


BUILT = ('R2', 'E4')


def ground(box):
    """Public land, private land and vegetation for the habitat map."""
    geom = lambda f: national.sound(shape(f['geometry']))
    zone = {f: z['id'] for z in json.loads(ZONE_FILE.read_text())['zones'] for f in z['formations']}
    veg = [(geom(f), zone.get(f['properties']['formation']), f['properties']['name'], f['properties']['formation'] or 'Not classified') for f in vegetation(box)]
    return {'public': [geom(f) for f in public(box)], 'private': [geom(f) for f in zoning(box) if f['properties']['SYM_CODE'] in BUILT],
            'lots': [geom(f) for f in lots(box)], 'veg': veg}


def locality(lng, lat):
    return national.locality(lng, lat)
