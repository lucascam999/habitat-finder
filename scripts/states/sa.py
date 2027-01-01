"""South Australia's own maps, shaped like the NSW layers the scripts read (states.py).

Sources, all CC BY 4.0, read 28 Dec 2026:
- Whole-state downloads from data.sa.gov.au (roads, planning zones, land use,
  suburbs, EPA licences), kept as files by sa_maps.py: see MAPS below
- Native Vegetation Floristic Areas (DEW), on the Country Fire Service's server
- Watercourses in South Australia (DEW): the department's own download comes
  back empty (28 Dec 2026), so a public copy of the same file is read
- National maps for parks, still water, rock, heights and fires (national.py)

What South Australia does not publish, or not where a script may read it:
- Aboriginal sites: its register is private, saved as "no-list"
- lot boundaries: housing land is cut into house-sized pieces instead, see lots()
- walking tracks: use OpenStreetMap's line ("source": "osm" in the recipe)
- PFAS and contaminated sites. EPA licences say only the broad kind of work
"""
import importlib.util, json, os, re
from functools import lru_cache
from pathlib import Path

import shapely
from shapely import affinity
from shapely.geometry import box as rectangle, shape

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('national_maps', HERE / 'national.py')
national = importlib.util.module_from_spec(spec)
spec.loader.exec_module(national)
feature, made, shapes, shapes_singly = national.feature, national.made, national.shapes, national.shapes_singly

MAPS = Path(os.environ.get('SA_MAPS') or '/tmp/sa-maps')
DOWNLOADS = 'https://data.sa.gov.au/data/dataset/roads'
VEG = 'https://cfs.geohub.sa.gov.au/server/rest/services/CFS_External/Vegetation/MapServer/0'
CREEKS = 'https://services4.arcgis.com/Ng3DNsgZR2EMbR8W/arcgis/rest/services/Watercourses_in_South_Australia/FeatureServer/0'
EPA = 'https://www.epa.sa.gov.au/public_register'
ZONE_FILE = HERE.parents[1] / 'data' / 'habitat-zones.json'
IDS = 8 * 10 ** 12  # added to ids so they never match another state's


class NoMap(Exception):
    """South Australia has no map of this. states.py swaps in its own when it loads this file."""


SOURCES = {
    'roads': {'url': DOWNLOADS, 'title': 'Government of South Australia, Roads. CC BY.'},
    'water': {'url': 'https://data.sa.gov.au/data/dataset/watercourses-in-south-australia', 'title': 'Department for Environment and Water (SA), Watercourses in South Australia (creek crossing and creekside stops). CC BY.'},
    'contours': {'url': 'https://ecat.ga.gov.au/geonetwork/srv/eng/catalog.search#/metadata/72759', 'title': 'Geoscience Australia, 1 second and 5 m heights (climb and descent). CC BY.'}
}
CREDITS = [
    {'title': 'Department for Environment and Water (SA), Native Vegetation Floristic Areas, CC BY', 'url': 'https://data.sa.gov.au/data/dataset/4851eb68-95ea-4e82-b91c-454746dee90d'},
    {'title': 'Collaborative Australian Protected Areas Database 2024, CC BY', 'url': national.PARKS},
    {'title': 'Government of South Australia, planning zones and land use, CC BY', 'url': 'https://data.sa.gov.au/data/dataset/planning-and-design-code-zones'}
]


def rows(name, box):
    """[(shape, {column: value})] from one of the state's own files."""
    import pyarrow.compute as pc, pyarrow.parquet as pq
    f = MAPS / f'{name}.parquet'
    if not f.exists():
        raise NoMap(f'{f} is missing: run python3 -I scripts/states/sa_maps.py <folder> and set SA_MAPS to it')
    where = None
    if box:
        w, s, e, n = box
        where = (pc.field('x0') < e) & (pc.field('x1') > w) & (pc.field('y0') < n) & (pc.field('y1') > s)
    got = pq.read_table(f, filters=where).to_pylist()
    area = rectangle(*box) if box else None
    out = [(shapely.from_wkb(r.pop('g')), r) for r in got]
    return [(g, r) for g, r in out if area is None or g.intersects(area)]


# The state's road class to the NSW order: 1 freeway to 6 street, 8 vehicle track.
ORDER = {'FREE': 1, 'HWY': 2, 'ART': 3, 'SUBA': 4, 'COLL': 5, 'LOCL': 6, 'TRK2': 8, 'TRK4': 8, 'UND': 8}
PRIVATE = (3, 4)  # who may use it: 3 private, 4 the busway. 2 is park and forest roads, many of them open


def roads(box):
    out = []
    for g, p in rows('roads', box):
        kind = ORDER.get(p['class'])
        if kind is None:
            continue
        surface = {'SEAL': 1, 'UNSE': 3 if p['class'] == 'TRK4' else 2}.get(p['surface'], 0)
        name = p['name'] if p['name'] not in (None, '', 'parking bay') else None
        out.append(feature(g, {'functionhierarchy': kind, 'surface': surface, 'operationalstatus': 2 if p['roadusetyp'] in PRIVATE or p['status'] != 'OPER' else 1,
                               'roadontype': 1, 'roadnamebase': name, 'roadnametype': p['roadtype'] if name else None}))
    return out


CREEK_WORDS = ('CREEK', 'RIVER', 'GULLY', 'BROOK', 'RIVULET', 'ANABRANCH', 'CHANNEL', 'DRAIN')


def creeks(box):
    """Creeks and rivers, drawn downstream. The map marks almost none as lasting, so all count as creeks that can dry."""
    def props(p):
        words = (p['NAME'] or '').upper().split()
        kind = words.pop() if len(words) > 1 and words[-1] in CREEK_WORDS else None
        return {'topoid': IDS + p['FID'], 'hydroname': ' '.join(words) or None, 'hydronametype': kind or ('RIVER' if words[:1] == ['RIVER'] else None),
                'perenniality': 1 if p['AHGFPERENN'] == '1' else 2, 'classsubtype': 2 if kind in ('DRAIN', 'CHANNEL') else 1}
    return made(shapes(CREEKS, box, '1=1', 'FID,NAME,AHGFPERENN', 'FID'), props)


def water_areas(box):
    return national.lakes(box, IDS)


def falls(box):
    return national.falls(box)


# What a mapped plant community counts as, first match wins. The words on the
# right are the NSW formations the habitat map has colours for. PLANTS reads the
# community's own name; KINDS its structure group and the national subgroup.
PLANTS = [
    (r'avicennia', 'Saline Wetlands'),
    (r'camaldulensis|halmaturorum|phragmites|typha|florulenta|baumea|machaerina|gahnia (trifida|filum)|ovata', 'Freshwater Wetlands'),
    (r'pteridium', 'Dry Sclerophyll Forests'),  # bracken: old clearings in the stringybark hills
    (r'largiflorens|allocasuarina (verticillata|luehmannii)', 'Grassy Woodlands'),
]
KINDS = [
    (r'mangrove', 'Saline Wetlands'),
    (r'cleared/modified', None),
    (r'rushland|sedgeland/|/sedgeland|wet tussock', 'Freshwater Wetlands'),
    (r'hummock grassland', 'Hummock Grasslands'),
    (r'coastal shrubland', 'Heathlands'),
    (r'samphire|chenopod|acacia (shrubland|woodland)|myoporum', 'Arid Shrublands'),
    (r'mallee|callitris|\bcasuarina woodland|alectryon', 'Semi-arid Woodlands'),
    (r'shrubland|\bheath\b', 'Heathlands'),
    (r'grassy understorey|allocasuarina', 'Grassy Woodlands'),
    (r'eucalyptus|melaleuca forest|\bwoodland\b', 'Dry Sclerophyll Forests'),
    (r'grassland|herbland', 'Grasslands'),
]
SALT = re.compile(r'mangrove|avicennia|samphire', re.I)


def formation(p):
    name = (p['domsp_genstr'] or '').lower()
    hit = next((form for rule, form in PLANTS if re.search(rule, name)), None)
    words = f"{p['broad_desc'] or ''} | {p['mvs_name'] or ''}".lower()
    return hit or next((form for rule, form in KINDS if re.search(rule, words)), None)


@lru_cache(8)
def vegetation(box):
    coast = sea()
    out = []
    fields = 'broad_desc,detsp_dom,domsp_genstr,mvs_name'
    try:
        found = shapes(VEG, box, '1=1', fields, 'objectid', tries=1)
    except (OSError, ValueError):
        found = shapes_singly(VEG, box, '1=1', fields)
    for f in found:
        p = f['properties']
        name = (p['domsp_genstr'] or p['broad_desc'] or '').strip()
        if not name:
            continue
        # Samphire by the sea is tidal. Far inland it is the edge of a salt lake.
        tidal = bool(SALT.search(f"{p['broad_desc']} {p['domsp_genstr']}")) and metres(shape(f['geometry'])).intersects(coast)
        out.append(feature(f['geometry'], {'name': name, 'formation': 'Saline Wetlands' if tidal else formation(p), 'tidal': tidal}))
    return out


KX, KY = 91000, 111000  # metres in a degree at 35 S
SEA_REACH_M = 9000  # the state outline used here sits about 5.5 km out to sea
TIDE_REACH_M = 3000


def metres(g):
    return national.sound(affinity.scale(g, KX, KY, origin=(0, 0)))


@lru_cache(1)
def sea():
    """The strip along the coast, in metres. Land borders are left out."""
    edge = shape(json.loads((HERE / 'borders.json').read_text())['states']['SA'])
    land = shapely.union_all([rectangle(140.95, -37.95, 141.05, -25.9), rectangle(128.95, -31.6, 129.05, -25.9), rectangle(128.9, -26.05, 141.1, -25.95)])
    strip = metres(edge).boundary.difference(metres(land)).buffer(SEA_REACH_M)
    shapely.prepare(strip)
    return strip


def estuary(box):
    """Tidal water: mangroves and samphire near the sea, and wide river water close to them.

    The state has no map of where the tide stops that a script may read. How far
    salt runs up a river is a judgement call, and errs towards salty, so frogs
    are not promised beside salt water."""
    if not metres(rectangle(*box)).intersects(sea()):
        return []
    pad = TIDE_REACH_M / KX
    wide = (box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad)
    salt = [metres(shape(f['geometry'])) for f in vegetation(wide) if f['properties']['tidal']]
    if not salt:
        return []
    near = shapely.union_all(salt).buffer(TIDE_REACH_M)
    rivers = [metres(shape(f['geometry'])).intersection(near) for f in shapes(f'{national.WATER}/5', wide, "featuretype='Watercourse Area'", 'objectid', 'objectid')]
    both = shapely.union_all(salt + rivers)
    return [feature(affinity.scale(g, 1 / KX, 1 / KY, origin=(0, 0)), {'TYPE': 'ESTUARY'}) for g in shapely.get_parts(both) if g.area > 0]


def salt_marsh(box):
    return [feature(f['geometry'], {'StateForm': 'Saline Wetlands'}) for f in vegetation(box) if f['properties']['formation'] == 'Saline Wetlands']


PARKS = ('National Park', 'Conservation Park', 'Recreation Park', 'Regional Reserve', 'Wilderness Protection Area', 'Game Reserve', 'Conservation Reserve', 'Forest Reserve', 'NRS Addition - Gazettal in Progress')


@lru_cache(8)
def protected(box):
    return national.protected(box, 'SA', PARKS)


def estate(box):
    def props(p):
        kind = '' if p['TYPE'].startswith('NRS') or p['NAME'].upper().endswith(p['TYPE'].upper()) else f" {p['TYPE']}"
        name = f"{p['NAME']}{kind}".upper()
        return {'NAME': name, 'NAME_SHORT': name, 'TYPE': p['TYPE'].upper()}
    return made(protected(box), props)


def zone_code(name):
    """A NSW zone for a South Australian one, by what it means for a walker. Anything unlisted reads as private."""
    n = name or ''
    if n == 'Conservation':
        return 'C2'
    if n in ('Open Space', 'Adelaide Park Lands', 'Recreation'):
        return 'RE1'
    if n in ('Township', 'Rural Settlement', 'Rural Shack Settlement', "Workers' Settlement"):
        return 'RU5'
    if n in ('Rural Living', 'Rural Neighbourhood'):
        return 'R5'
    if re.search(r'Neighbourhood|Living|Residential Park|Renewal|Township|Golf Course Estate', n):
        return 'R2'
    if re.search(r'Employment|Activity Centre|Main Street|Business|Industry|Capital City|Boulevard|Enterprise|Innovation|Caravan|Tourism|Motorsport|Resource', n):
        return 'E4'
    if n in ('Infrastructure', 'Community Facilities', 'Commonwealth Facilities') or n.startswith('Infrastructure'):
        return 'SP2'
    return 'RU1'  # Rural, Hills Face, Remote Areas and the rest: mostly farms


def zoning(box):
    return [feature(g, {'SYM_CODE': zone_code(p['name']), 'saZone': p['name']}) for g, p in rows('zones', box)]


HOUSING = ('RESIDENTIAL', 'RURAL_RESID', 'NONPRIVATE_RESID', 'VACANT_RESID')
LOT_M = 27  # a 27 m square is about 730 square metres, an ordinary suburban lot


def lots(box):
    """House-sized pieces of the land the state lists as housing.

    The state's lot boundaries cannot be read from here, and its land use map
    joins neighbouring homes into one shape. Cutting that into squares counts
    homes under trees that building maps miss. It is an estimate: a big block
    counts as several homes, which only makes the check stricter."""
    import math
    out = []
    for g, p in rows('landuse', box):
        if p['descriptio'] not in HOUSING:
            continue
        g = national.sound(g).intersection(rectangle(*box))
        if g.is_empty:
            continue
        dy = LOT_M / 110574
        dx = LOT_M / (111320 * math.cos(math.radians((box[1] + box[3]) / 2)))
        x0, y0, x1, y1 = g.bounds
        if p['descriptio'] == 'RURAL_RESID' or (x1 - x0) * (y1 - y0) / (dx * dy) > 40000:
            continue  # acreage: the building map finds those homes
        squares = [rectangle(x0 + i * dx, y0 + j * dy, x0 + (i + 1) * dx, y0 + (j + 1) * dy) for i in range(math.ceil((x1 - x0) / dx)) for j in range(math.ceil((y1 - y0) / dy))]
        for part in shapely.intersection(squares, g):
            area = part.area / (dx * dy) * LOT_M ** 2
            if area > 150:
                out.append(feature(part, {'shape_Area': area}))
    return out


def contours(box):
    return national.contours(box)


def fires(box):
    return national.fires(box, 'SA')


def geology(box):
    return national.geology(box)


def dem(box, path):
    return national.dem(box, path)


def no_entry(box):
    """No list of closed land is published as a map. Water supply land (SA Water's
    closed reservoir reserves) is not in the park map, so it is never drawn as
    public. Read the park's own page for a zone closed inside a park."""
    return []


def aboriginal_places(box):
    """South Australia's register is not public. None says so, and the check saves "no-list"."""
    return None


def pollution_sources():
    """EPA licences by broad kind of work. The licence holder only tells sewage works and council tips apart, and is never kept."""
    out = []
    for g, p in rows('epa', None):
        kind, who = p['ACTIVITY'] or '', (p['LICENCE_NA'] or '').upper()
        if kind.startswith('Resource Recovery'):
            hit = ('sewage', 'water or sewage works') if 'SOUTH AUSTRALIAN WATER' in who else ('landfill', 'council waste site') if 'COUNCIL' in who else ('discharge', 'licensed waste site')
        else:
            hit = {'Animal Husbandry and Other Activities': ('animals', 'livestock yard'), 'Food Production and Animal Plant Processing': ('discharge', 'food or wine works'),
                   'Manufacturing and Mineral Processing': ('discharge', 'factory or mineral works'), 'Activities in Specified Areas': ('discharge', 'licensed stormwater or waste water works')}.get(kind)
        if hit:
            out.append({'kind': hit[0], 'what': hit[1], 'url': EPA, 'shape': g})
    if len(out) < 1000:
        raise SystemExit(f'EPA South Australia: only {len(out)} licences read')
    return out


# Zoning that is somebody's home or business. Farms are left to the park map.
BUILT = ('R2', 'R5', 'RU5', 'E4')
OPEN = ('C2', 'RE1')


def public(box):
    """Land anyone may walk on, for the area finder."""
    # A council reserve counts where the land use map and the planning zone both say so.
    open_zones = shapely.union_all([national.sound(shape(f['geometry'])) for f in zoning(box) if f['properties']['SYM_CODE'] in OPEN])
    reserves = [national.sound(g).intersection(open_zones) for g, p in rows('landuse', box) if p['descriptio'] in ('RESERVE', 'RECREATION')]
    return protected(box) + [feature(g, {}) for g in reserves if not g.is_empty]


def forests(box):
    return made([f for f in protected(box) if f['properties']['TYPE'] == 'Forest Reserve'], lambda p: {'stateforestname': p['NAME']})


def ground(box):
    """Public land, private land and vegetation for the habitat map."""
    geom = lambda f: national.sound(shape(f['geometry']))
    zone = {f: z['id'] for z in json.loads(ZONE_FILE.read_text())['zones'] for f in z['formations']}
    zoned = zoning(box)
    veg = [(geom(f), zone.get(f['properties']['formation']), f['properties']['name'], f['properties']['formation'] or 'Not classified') for f in vegetation(box)]
    return {'public': [geom(f) for f in public(box)], 'private': [geom(f) for f in zoned if f['properties']['SYM_CODE'] in BUILT],
            'lots': [geom(f) for f in lots(box)], 'veg': veg}


def locality(lng, lat):
    here = shapely.Point(lng, lat)
    got = [p['suburb'] for g, p in rows('suburbs', (lng - 1e-6, lat - 1e-6, lng + 1e-6, lat + 1e-6)) if g.covers(here)]
    return got[0].title() if got else None
