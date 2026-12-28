"""The state governments' own tracks, trails and bush roads, for our own map.

    python3 -I scripts/own-map/official.py <work-dir> [name ...]

OpenStreetMap misses a lot of fire trails and older tracks (Lucas, 28 Dec 2026: as many
trails through habitat as possible). Each map below is openly licensed and is read whole
into <work>/official/<name>.parquet: the line (lng lat), its id there, kind (road, track, path), name,
whether the public and cars may use it, its date, whether to believe it unseen, and which map (src). missing.py then keeps the
pieces OpenStreetMap lacks.

A map that can't be read keeps the copy already in the folder (own-map.yml puts the last one
there), so a server that is down never takes tracks off the map. With no copy at all the run stops.

Never used: Google Maps and AllTrails (their terms don't allow their lines to be copied),
Western Australia's roads (Landgate, personal use only), and any track the park service lists
as a cave path or a closed or staff-only track.
"""
import importlib.util, json, os, re, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import geopandas as gpd
import shapely

AGENT = {'User-Agent': 'herp-data/0.1'}
NSW = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Transport_Theme/MapServer'
QLD = 'https://spatial-gis.information.qld.gov.au/arcgis/rest/services'
KEEP_LEAST = 0.7  # of the lines read last time: fewer means a map came back half empty


def words(*parts):
    """A name as people write it, or None. "CLONMEL", "ROAD" is Clonmel Road."""
    text = ' '.join(str(p).strip() for p in parts if p and str(p).strip()).strip()
    if not text or re.fullmatch(r'(unnamed|unknown|no name|none|n/?a|parking bay|not applicable|track|road|trail)( (road|track|trail))?', text, re.I): return None
    return re.sub(r"[A-Za-z][A-Za-z']*", lambda m: m[0].capitalize(), text) if text.isupper() else text


# Each reader gives (type, name, public, cars, date, sure) or None to leave the line out. sure: the land manager's own
# track, from a survey rather than an old paper map, so it counts as likely without an aerial photo (photos.py). public and cars are
# 'yes' or 'no' only where the map itself says so, else 'unknown': never a guess. date is a timestamp the map gives, or None.
YES, NO, UNKNOWN = 'yes', 'no', 'unknown'


def nsw(p):
    kind = {6: 'road', 8: 'track', 9: 'path', 11: 'track'}[p['functionhierarchy']]
    return kind, words(p['roadnamebase'], p['roadnametype']), UNKNOWN, NO if kind == 'path' else UNKNOWN, p['featurereliabilitydate'], False


def nsw_park(p):
    # Continuity lines only join tracks up on paper, and cave paths are never drawn.
    if p['d_subtypec'] == 'Trk Continuity Line' or re.search(r'\bcaves?\b|aboriginal|closed', f"{p['assetname']} {p['comments']}", re.I): return None
    return 'path', words(p['assetname']), YES if p['d_subtypec'] in ('Walking Track', 'Walking Route', 'Footpath') else UNKNOWN, NO, p['verdate'], True


def vic(p):
    kind = {5: 'road', 6: 'track', 7: 'track', 8: 'track', 9: 'path'}[p['class_code']]
    # Restriction 4 is farm and forestry roads. 1 is management vehicles only, open to walkers.
    limit = p['restrictions']
    return kind, words(p['road_name'], p['road_type']), {'4': NO, '1': YES}.get(limit, UNKNOWN), NO if kind == 'path' or limit in ('1', '4') else UNKNOWN, p['ufi_created'], False


def qld(p):
    if p['surface_type'] in ('Paper Road', 'Water'): return None
    on_foot = p['class'] in ('Walkway', 'Bikeway') or p['sub_class'] in ('Non vehicular track', 'Shared use track')
    kind = 'path' if on_foot else 'road' if p['class'] == 'Local' else 'track'
    public = NO if p['user_access'] in ('Private', 'Restricted') or p['class'] == 'Restricted' else YES if p['user_access'] == 'Public' else UNKNOWN
    return kind, words(p['road_name_full']), public, NO if on_foot else public, None, False


def qld_park(walking):
    def read(p):
        use = p['traffic'] or ''
        shut = p['status'] == 'Closed' or 'closed' in use or p['access_'] in ('Management only', 'Emergency only')
        if walking and shut: return None  # the park service has shut this track, or keeps it for its own staff
        on_foot = use in ('Walking Track', 'Boardwalk', 'Stairs or Steps or Ladder', 'Pedestrian Bridge', 'Mountain bike track', 'Horse Trail') or (walking and use not in ('2wd', '4wd'))
        public = NO if shut else YES if p['access_'] == 'Public' or on_foot else UNKNOWN
        return 'path' if on_foot else 'track', words(p['name']), public, NO if on_foot or shut else UNKNOWN, None, walking or 'GPS' in (p['source'] or '')
    return read


def act(p):
    return 'track', words(p['ROAD_NAME']), UNKNOWN, UNKNOWN, None, True


def tas(p):
    kind = {'Access Road': 'track', 'Local Road': 'road', 'Vehicular Track': 'track'}.get(p['TRAN_CLASS'], 'path')
    who = p['USER_TYPE']
    public = NO if who in ('Private', 'Restricted') or p['AUTHORITY'] in ('Private', 'Dept of Defence', 'Aboriginal Land Council') else YES if who == 'Public' else UNKNOWN
    return kind, words(p['PRI_NAME']), public, NO if kind == 'path' or public == NO else UNKNOWN, p['CREATED_ON'], p['TRAN_CLASS'].startswith('AS2156')


TAS_KINDS = "'Access Road','Local Road','Vehicular Track','Walking','Shared Use Bike/Walking','Horse Trail','Shared Use Track'"
# name: (layer, object id field, which, fields, reader). In order of trust: a later map only fills what the earlier ones lack.
MAPS = {
    'nsw-parks': ('https://hosting.spatial.nsw.gov.au/server/rest/services/Hosted/NSW_Parkews_and_Wildlife_Servcies_Tracksections/FeatureServer/0', 'fid', '1=1', 'd_subtypec,assetname,comments,verdate', nsw_park),
    'nsw-fire-trails': (f'{NSW}/9', 'objectid', 'operationalstatus=1', 'featurereliabilitydate', lambda p: ('track', None, UNKNOWN, UNKNOWN, p['featurereliabilitydate'], False)),
    'nsw': (f'{NSW}/5', 'objectid', 'functionhierarchy in (6,8,9,11) and operationalstatus=1 and roadontype<>3', 'functionhierarchy,roadnamebase,roadnametype,featurereliabilitydate', nsw),
    'act': ('https://services1.arcgis.com/E5n4f1VY84i0xSjy/ArcGIS/rest/services/ACTGOV_TRANSPORT_TRACK/FeatureServer/0', 'OBJECTID', '1=1', 'ROAD_NAME', act),
    'vic': ('https://services-ap1.arcgis.com/P744lA0wf4LlBZ84/arcgis/rest/services/Vicmap_Transport/FeatureServer/1', 'OBJECTID', "class_code in (5,6,7,8,9) and road_status='O'", 'class_code,road_name,road_type,restrictions,ufi_created', vic),
    'qld-parks': (f'{QLD}/Environment/ParksTerrestrialProtectedAreas/MapServer/5', 'objectid', '1=1', 'name,access_,status,traffic', qld_park(True)),
    'qld-park-roads': (f'{QLD}/Environment/ParksTerrestrialProtectedAreas/MapServer/2', 'objectid', "status<>'Closed'", 'name,access_,status,traffic,source', qld_park(False)),
    'qld': (f'{QLD}/Transportation/RoadsAndTracks/MapServer/10', 'objectid', "class in ('Local','Track','Restricted','Walkway','Bikeway') and op_status_ind in ('Operational','Unknown')", 'road_name_full,class,sub_class,surface_type,user_access', qld),
    'tas': ('https://services.thelist.tas.gov.au/arcgis/rest/services/Public/OpenDataWFS/MapServer/42', 'OBJECTID', f"STATUS in ('Open','Unmaintained') and (TRAN_CLASS in ({TAS_KINDS}) or TRAN_CLASS like 'AS2156%')", 'TRAN_CLASS,PRI_NAME,USER_TYPE,AUTHORITY,CREATED_ON', tas),
}
# What to credit: (name, page, licence).
CC = 'CC BY 4.0'
CREDITS = {
    'nsw-parks': ('NSW National Parks and Wildlife Service, track sections', 'https://datasets.seed.nsw.gov.au/dataset/asset-infrastructure-track-section8bfcf', CC),
    'nsw-fire-trails': ('NSW Spatial Services, classified fire trails', f'{NSW}/9', CC),
    'nsw': ('NSW Spatial Services, road segments', f'{NSW}/5', CC),
    'act': ('ACT Government, transport tracks', MAPS['act'][0], CC),
    'vic': ('State of Victoria, Vicmap Transport', MAPS['vic'][0], CC),
    'qld-parks': ('Queensland Parks and Wildlife Service, walking tracks', MAPS['qld-parks'][0], CC),
    'qld-park-roads': ('Queensland Parks and Wildlife Service, park roads', MAPS['qld-park-roads'][0], CC),
    'qld': ('Queensland Government, roads and tracks', MAPS['qld'][0], CC),
    'tas': ('the LIST, State of Tasmania, transport segments', MAPS['tas'][0], 'CC BY 3.0 AU'),
    'sa': ('Government of South Australia, Roads', 'https://data.sa.gov.au/data/dataset/roads', CC),
}


def ask(url, q):
    for attempt in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, urllib.parse.urlencode({**q, 'f': 'json'}).encode(), AGENT), timeout=120) as r:
                out = json.load(r)
            if 'error' in out: raise OSError(out['error'])
            return out
        except (OSError, ValueError):
            if attempt == 5: raise
            time.sleep(2 ** attempt)


def read(name):
    """Every line of one map. The ids are asked for first, so nothing can be missed or read twice."""
    layer, oid, where, fields, reader = MAPS[name]
    ids = []
    while more := ask(f'{layer}/query', {'where': f'({where}) and {oid}>{ids[-1] if ids else -1}', 'returnIdsOnly': 'true'})['objectIds']:
        ids += sorted(more)  # a server stops at a million without saying so

    def page(some):
        got = ask(f'{layer}/query', {'where': f'({where}) and {oid}>={some[0]} and {oid}<={some[-1]}', 'outFields': f'{oid},{fields}', 'returnGeometry': 'true', 'outSR': 4326, 'geometryPrecision': 6})
        if got.get('exceededTransferLimit') or len(got['features']) < len(some):
            if len(some) == 1: return []
            return page(some[:len(some) // 2]) + page(some[len(some) // 2:])
        out = []
        for f in got['features']:
            kept = reader(f['attributes'])
            for line in (f.get('geometry') or {}).get('paths', []) if kept else []:
                if len(line) > 1: out.append((f['attributes'][oid], *kept, shapely.LineString([p[:2] for p in line])))
        return out

    with ThreadPoolExecutor(6) as pool:
        return [row for rows in pool.map(page, [ids[n:n + 1000] for n in range(0, len(ids), 1000)]) for row in rows]


def south_australia():
    """The state's own download, already on the habitat-data release (sa-maps.yml). It has no walking tracks."""
    import pyarrow.parquet as pq
    t = pq.read_table(Path(os.environ.get('SA_MAPS') or '/tmp/sa-maps') / 'roads.parquet', columns=['g', 'name', 'roadtype', 'class', 'status', 'roadusetyp'])
    out = []
    for n, r in enumerate(t.to_pylist()):
        kind = {'LOCL': 'road', 'TRK2': 'track', 'TRK4': 'track', 'UND': 'track'}.get(r['class'])
        if not kind or r['status'] != 'OPER' or r['roadusetyp'] == 4: continue
        public = {1: YES, 3: NO}.get(r['roadusetyp'], UNKNOWN)  # 2 is park and forest roads, many of them open
        for g in shapely.get_parts(shapely.from_wkb(r['g'])): out.append((n, kind, words(r['name'], r['roadtype']), public, public, None, False, g))
    return out


def no_entry():
    """Closed water catchments and reserves nobody may enter without a permit, where a state publishes them."""
    def load(path):
        spec = importlib.util.spec_from_file_location(path.stem, path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module
    here = Path(__file__).resolve().parents[1]
    protected = load(here / 'feasibility' / 'protected.py')
    out = [protected.area_of(f['geometry']) for f in protected.features(protected.CATCHMENTS, 'schedule=1')]
    for state, box in (('VIC', (140.9, -39.3, 150.1, -33.9)), ('QLD', (137.9, -29.3, 153.7, -9))):
        got = protected.states.adapter(state).no_entry(box)
        if not got: raise OSError(f'no closed areas read for {state}')
        out += got
    return out


def main(work, names):
    folder = work / 'official'
    folder.mkdir(parents=True, exist_ok=True)

    def one(name):
        file, start = folder / f'{name}.parquet', time.time()
        try:
            if name == 'no-entry':
                areas = no_entry()
                gpd.GeoDataFrame(geometry=areas, crs=4326).to_parquet(file)
                print(f'{name}: {len(areas)} areas', flush=True)
                return
            rows = south_australia() if name == 'sa' else read(name)
            before = len(gpd.read_parquet(file)) if file.exists() else 0
            if not rows or len(rows) < before * KEEP_LEAST: raise OSError(f'only {len(rows)} lines, {before} last time')
        except (OSError, ValueError, KeyError) as err:
            if not file.exists(): raise SystemExit(f'{name} could not be read and there is no older copy: {err}')
            print(f'{name}: kept the last copy ({str(err)[:150]})', flush=True)
            return
        d = gpd.GeoDataFrame([r[:-1] for r in rows], columns=['id', 'kind', 'name', 'public', 'cars', 'date', 'sure'], geometry=[r[-1] for r in rows], crs=4326)
        d['src'] = name
        d.to_parquet(file)
        print(f'{name}: {len(d)} lines in {time.time() - start:.0f} s', flush=True)

    with ThreadPoolExecutor(4) as pool: list(pool.map(one, names or [*MAPS, 'sa', 'no-entry']))


if __name__ == '__main__': main(Path(sys.argv[1]), sys.argv[2:])
