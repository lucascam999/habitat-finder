"""Find possible walks and road cruises anywhere in Australia, with no AI.

Usage: python3 -I scripts/areas/find.py [--cache <dir>] [--shortlist] -- <lat> <lng> <radiusKm> <habitatDir> <out.json>

Outside NSW the land, tracks and creeks come from that state's own maps (scripts/states).
<habitatDir> holds habitat zone tiles (zones/x_y.json, and private/x_y.json for bush on private land beside a road), from the habitat-data
release or `scripts/habitat/region.py build`. Needs pyarrow, shapely, numpy.

--shortlist keeps walks a person can settle: council land zoned C1 or C2,
nature reserves, and starts on roads with no mapped parking. Each one carries a
flag saying what to check.

Every result is UNCHECKED: maps say it can be done, nobody has looked at it.
The output never goes into data/spots.json by itself. Method, limits and what
the maps cannot show: scripts/areas/README.md.
"""
import argparse, hashlib, heapq, importlib.util, json, math, re, subprocess, time, urllib.parse, urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

import numpy as np
import rasterio, rasterio.errors, warnings
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as pfs
import shapely
from shapely import STRtree, wkb
from shapely.geometry import LineString, Point, shape

warnings.filterwarnings('ignore', category=rasterio.errors.NotGeoreferencedWarning)  # height tiles are plain pictures
ROOT = Path(__file__).resolve().parents[2]
SYNC = ['node', ROOT / 'scripts/records/sync.mjs']
subprocess.run(SYNC, check=True)  # data/spots.json and the like, from records/
CFG = json.loads((ROOT / 'scripts' / 'areas' / 'config.json').read_text())
L = CFG['limits']


def module(name, rel):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


feas = module('feasibility', 'scripts/feasibility/check.py')
states = feas.states
extra = feas.extra  # trails and bush roads OpenStreetMap lacks

ENV = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services'
SPATIAL = 'https://portal.spatial.nsw.gov.au/server/rest/services'
LAYERS = {
    'npws': (f'{ENV}/Tenure/NPWS_AllManagedLand/MapServer/0', '1=1', 'NAME,TYPE,TENURETYPE'),
    'forest': (f'{SPATIAL}/NSW_Administrative_Boundaries_Theme/MapServer/3', '1=1', 'stateforestname'),
    'reserve': (f'{ENV}/ePlanning/Planning_Portal_Crown_Land/MapServer/312', '1=1', 'reserve_name,purpose,manager'),
    'crown': (f'{ENV}/ePlanning/Planning_Portal_Crown_Land/MapServer/258', '1=1', 'OBJECTID'),
    'enclosed': (f'{ENV}/ePlanning/Planning_Portal_Crown_Land/MapServer/315', '1=1', 'OBJECTID'),
    'licence': (f'{ENV}/ePlanning/Planning_Portal_Crown_Land/MapServer/314', '1=1', 'OBJECTID'),
    'lease': (f'{ENV}/ePlanning/Planning_Portal_Crown_Land/MapServer/313', '1=1', 'purpose'),
    'zoning': (f'{ENV}/Planning/EPI_Primary_Planning_Layers/MapServer/2', "SYM_CODE IN ('RE1','C1','C2')", 'SYM_CODE'),
    'housing': (f'{ENV}/Planning/EPI_Primary_Planning_Layers/MapServer/2', "SYM_CODE IN ('R1','R2','R3','R4','RU5')", 'SYM_CODE'),
    'corridor': (f'{SPATIAL}/NSW_Land_Parcel_Property_Theme/MapServer/5', '1=1', 'roadnamelabel'),
    # WaterNSW Special and Controlled Areas, Schedule 1: entry is an offence (Water NSW Regulation 2020).
    'catchment': ('https://portal.data.nsw.gov.au/arcgis/rest/services/Hosted/SpecialAndControlled/FeatureServer/0', 'schedule=1', 'label'),
    'cliff': (f'{SPATIAL}/NSW_Physiography_Category/MapServer/3', 'classsubtype=1', 'classsubtype'),
    'track': (f'{SPATIAL}/NSW_Transport_Theme/MapServer/5', 'functionhierarchy in (8,9)', 'roadnamebase,functionhierarchy'),
    'creek': (f'{SPATIAL}/NSW_Water_Theme/MapServer/5', 'classsubtype in (1,2)', 'hydroname'),
}


def get(url, tries=5):
    for i in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                j = json.load(r)
            if 'error' not in j:
                return j
        except Exception:  # busy server or network blip: back off and retry
            pass
        time.sleep(2 * (i + 1))
    raise RuntimeError(f'no answer from {url[:160]}')


def of_state(state, name, box):
    """What another state's own maps hold for one of LAYERS, with the NSW field names. None when the state has no such map."""
    a = states.adapter(state)
    plain = lambda shapes: [{'type': 'Feature', 'properties': {}, 'geometry': shapely.geometry.mapping(g)} for g in shapes]
    code = lambda f: str(f['properties'].get('SYM_CODE') or '')
    try:
        if name == 'npws': return [f for f in a.estate(box) if 'FOREST' not in str(f['properties'].get('TYPE') or '').upper() or 'PARK' in str(f['properties']['TYPE']).upper()]
        if name == 'forest': return a.forests(box) if hasattr(a, 'forests') else None
        if name == 'crown': return a.public(box) if hasattr(a, 'public') else plain(a.ground(box)['public'])
        if name == 'zoning': return [f for f in a.zoning(box) if code(f) in ('RE1', 'C1', 'C2')]
        if name == 'housing': return [f for f in a.zoning(box) if re.fullmatch(r'R[1-4]\w*|RU5', code(f))]
        if name == 'corridor': return a.road_land(box) if hasattr(a, 'road_land') else None
        if name == 'catchment': return plain(a.no_entry(box))
        if name == 'track': return [f for f in a.roads(box) if f['properties'].get('functionhierarchy') in (8, 9)]
        if name == 'creek': return [f for f in a.creeks(box) if f['properties'].get('classsubtype') in (1, 2)]
    except states.NoMap:
        if name not in ('track', 'creek', 'corridor'): raise  # without the land itself the search would find nothing and look finished
    return None  # leases and the like are left out of `public` already; cliffs come from OpenStreetMap


def layer(name, box, cache):
    """One government layer inside the box. A layer that cannot be read stops the run: a gap must never look like 'nothing there'."""
    f = cache / f"{name}_{'_'.join(f'{v:.3f}' for v in box)}.json" if cache else None
    if f and f.exists():
        return json.loads(f.read_text())
    url, where, fields = LAYERS[name]
    out, offset = [], 0
    for s in states.beyond(box): out += [x for x in of_state(s, name, box) or [] if x.get('geometry')]
    while 'NSW' in states.states_in(box):
        q = {'where': where, 'outFields': fields, 'geometry': ','.join(map(str, box)), 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326,
             'outSR': 4326, 'spatialRel': 'esriSpatialRelIntersects', 'resultOffset': offset, 'resultRecordCount': 1000, 'geometryPrecision': 6, 'f': 'geojson'}
        got = get(f'{url}/query?{urllib.parse.urlencode(q)}').get('features', [])
        out += [x for x in got if x.get('geometry')]
        if len(got) < 1000:
            break
        offset += 1000
    if f:
        f.write_text(json.dumps(out))
    return out


class Heights:
    """Ground height from the open terrain tiles on AWS (about 16 m a pixel, so cliffs and short steps are smoothed out)."""
    Z = 13

    def __init__(self): self.tiles = {}

    def tile(self, k):
        url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{self.Z}/{k[0]}/{k[1]}.png'
        for i in range(4):
            try:
                with urllib.request.urlopen(url, timeout=60) as r, rasterio.MemoryFile(r.read()) as m, m.open() as d:
                    a = d.read().astype('f4')
                return a[0] * 256 + a[1] + a[2] / 256 - 32768
            except OSError:
                time.sleep(2 * (i + 1))
        raise RuntimeError(f'no height tile {k}')

    def at(self, lat, lng):
        n = 2 ** self.Z
        x, y = (np.asarray(lng) + 180) / 360 * n, (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * n
        keys = list(zip(x.astype(int), y.astype(int)))
        need = [k for k in dict.fromkeys(keys) if k not in self.tiles]
        with ThreadPoolExecutor(8) as pool:
            self.tiles.update(zip(need, pool.map(self.tile, need)))
        return np.array([self.tiles[k][int((b % 1) * 256), int((a % 1) * 256)] for k, a, b in zip(keys, x, y)])


def overture(box, cache, only=None):
    f = cache / f"osm_{'_'.join(f'{v:.3f}' for v in box)}.pkl" if cache else None
    if f and f.exists():
        import pickle
        return pickle.loads(f.read_bytes())
    w, s, e, n = box
    fs = pfs.S3FileSystem(anonymous=True, region='us-west-2')
    hit = (pc.field('bbox', 'xmin') < e) & (pc.field('bbox', 'xmax') > w) & (pc.field('bbox', 'ymin') < n) & (pc.field('bbox', 'ymax') > s)
    def rows(path, cols, extra):
        d = ds.dataset(f'overturemaps-us-west-2/release/{feas.RELEASE}/{path}/', filesystem=fs, format='parquet')
        return d.to_table(filter=hit & extra, columns=cols)
    jobs = {
        'seg': ('theme=transportation/type=segment', ['names', 'class', 'subclass', 'access_restrictions', 'speed_limits', 'geometry'], pc.field('subtype') == 'road'),
        'inf': ('theme=base/type=infrastructure', ['class', 'source_tags', 'geometry'], pc.field('class').isin(['gate', 'lift_gate', 'swing_gate', 'parking'])),
        'cliff': ('theme=base/type=land', ['geometry'], pc.field('class') == 'cliff'),
        'building': ('theme=buildings/type=building', ['class', 'geometry'], pc.scalar(True)),
        'military': ('theme=base/type=land_use', ['geometry'], pc.field('subtype') == 'military'),
    }
    if only: jobs = {k: jobs[k] for k in only}
    with ThreadPoolExecutor(4) as pool:
        out = dict(zip(jobs, pool.map(lambda j: rows(*j), jobs.values())))
    b = out.pop('building', None)  # up to a million here, so never as Python rows
    out = {k: v.to_pylist() for k, v in out.items()}
    if b is not None: out['building'] = np.asarray(b['geometry'].to_pylist(), object)[~np.isin(np.asarray(b['class'].to_pylist(), str), CFG['houses']['notHomes'])]
    if f:
        import pickle
        f.write_bytes(pickle.dumps(out))
    return out


def park_name(name):
    """Some states keep names in capitals. NSW ones are left as they are."""
    return name.title().replace("'S", "'s") if name and name.isupper() else name


def park_road(w, beyond_nsw): return beyond_nsw and w['class'] == 'track' and bool(re.search(r'\b(road|rd|drive)$', w['name'] or '', re.I))


def no_foot(restrictions):
    """Signed private or closed to walkers."""
    for r in restrictions or []:
        when = r.get('when') or {}
        if r.get('access_type') == 'denied' and not when.get('during') and not when.get('heading') and (not when or 'foot' in (when.get('mode') or [])):
            return True
    return False


class Area:
    def __init__(self, lat, lng, km, habitat, cache, shortlist=False, reserves=None):
        self.shortlist = shortlist
        self.lim = {**L, **(CFG['shortlistLimits'] if shortlist else {})}
        self.lat, self.lng, self.km = lat, lng, km
        # feasibility/check.py measures in metres around one latitude: point it at this one.
        self.K = np.array([111320 * math.cos(math.radians(lat)), 110574])
        feas.KX, feas.KY = map(float, self.K)
        d = np.array([km * 1000, km * 1000]) / self.K
        self.box = (lng - d[0], lat - d[1], lng + d[0], lat + d[1])
        self.beyond_nsw = bool(states.beyond(self.box))
        self.took = {}
        t = time.time()
        with ThreadPoolExecutor(5) as pool:
            osm = pool.submit(overture, self.box, cache)
            got = dict(zip(LAYERS, pool.map(lambda n: layer(n, self.box, cache), LAYERS)))
            osm = osm.result()
        osm['seg'] = extra.join(osm['seg'], self.box)
        self.took['download'] = round(time.time() - t)
        t = time.time()
        geo = lambda fs: [shapely.make_valid(self.m(shape(f['geometry']))) for f in fs]
        self.parks = [(g, f['properties']) for g, f in zip(geo(got['npws']), got['npws'])]
        closed_type = re.compile(CFG['skipParkTypesShortlist' if shortlist else 'skipParkTypes'], re.I)
        closed_name = re.compile('|'.join(CFG['noEntryParks']), re.I)
        self.parks = [(g, p, not (closed_type.search(p.get('TYPE') or '') or closed_name.search(p.get('NAME') or '') or 'Third Party' in (p.get('TENURETYPE') or ''))) for g, p in self.parks]
        # Crown land is public unless it is let to someone or set aside for a use that is not open bush.
        taken = re.compile(CFG['skipReservePurposes'], re.I)
        not_open = [g for g, f in zip(geo(got['reserve']), got['reserve']) if taken.search(f['properties'].get('purpose') or '')]
        let = shapely.union_all(geo(got['lease']) + geo(got['enclosed']) + geo(got['licence']) + not_open)
        crown = shapely.union_all(geo(got['crown']) + geo(got['reserve'])).difference(let)
        self.forests = [(g, f['properties']) for g, f in zip(geo(got['forest']), got['forest'])]
        polys = [g for g, _, ok in self.parks if ok] + [g for g, _ in self.forests] + [crown] + geo([f for f in got['zoning'] if f['properties']['SYM_CODE'] == 'RE1'])
        shut = [g for g, _, ok in self.parks if not ok] + geo(got['catchment']) + [self.m(wkb.loads(r['geometry'])) for r in osm['military']]
        # 6 m of give at the edge: track lines and land boundaries are both a few metres out.
        self.public = shapely.union_all(polys).buffer(6)
        # Conservation zoning is mostly council bushland, but the zone alone does not prove who owns it.
        self.proven = self.public
        if shortlist:
            self.public = shapely.union_all([self.public] + geo([f for f in got['zoning'] if f['properties']['SYM_CODE'] != 'RE1']))
        # Named council and community reserves from OpenStreetMap (reserves.py): open to everyone unless something below says no.
        near = shapely.box(*self.box)
        self.reserves = [(g, f['properties']) for f in (json.loads(Path(reserves).read_text())['features'] if reserves else []) for g in [shape(f['geometry'])] if g.intersects(near)]
        self.reserves = [(shapely.make_valid(self.m(g)), p) for g, p in self.reserves]
        if self.reserves:
            named = shapely.union_all([g for g, _ in self.reserves]).buffer(6)
            self.public, self.proven = self.public.union(named), self.proven.union(named)
        for g in [x[0] for x in self.parks + self.forests]: shapely.prepare(g)
        self.reserve_tree = STRtree([g for g, _ in self.reserves])
        self.road = shapely.union_all(geo(got['corridor'])).buffer(3)
        if states.beyond(self.box):  # few states map road reserves: 10 m either side of every public street and road
            streets = [self.m(wkb.loads(r['geometry'])) for r in osm['seg'] if r['class'] in CFG['streets'] and not feas.no_cars(r) and not no_foot(r['access_restrictions'])]
            self.road = shapely.union_all([self.road, shapely.union_all(streets).buffer(10)])
        self.shut = shapely.union_all(shut) if shut else shapely.Polygon()
        self.cliffs = [g for g in geo(got['cliff']) + [self.m(wkb.loads(r['geometry'])) for r in osm['cliff']] if g.geom_type in ('LineString', 'MultiLineString', 'Polygon', 'MultiPolygon')]
        self.cliff_tree = STRtree(self.cliffs)
        self.gov = STRtree(geo(got['track']))
        self.creeks = STRtree(geo(got['creek']))
        homes = shapely.transform(shapely.from_wkb(osm['building']), lambda a: a * self.K)
        self.homes = STRtree(homes[shapely.area(homes) >= CFG['houses']['minHomeM2']])
        self.housing = shapely.union_all([g.buffer(CFG['houses']['zoneM']) for g in geo(got['housing'])])
        self.map = feas.Map(osm['seg'], osm['inf'])
        for w, r in zip(self.map.ways, osm['seg']):
            w['noFoot'], w['extra'] = no_foot(r['access_restrictions']), r.get('extra')
        self.load_habitat(Path(habitat))
        self.build_graph()
        self.took['prepare'] = round(time.time() - t)

    def m(self, g): return shapely.transform(g, lambda a: a[:, :2] * self.K)
    def ll(self, xy): return [round(xy[1] / self.K[1], 5), round(xy[0] / self.K[0], 5)]

    def load_habitat(self, d):
        self.zone_geo, self.zone_id, missing = [], [], []
        n = 2 ** 12
        tx = lambda x: int((x + 180) / 360 * n)
        ty = lambda y: int((1 - math.asinh(math.tan(math.radians(y))) / math.pi) / 2 * n)
        w, s, e, nn = self.box
        for x in range(tx(w), tx(e) + 1):
            for y in range(ty(nn), ty(s) + 1):
                f = d / 'zones' / f'{x}_{y}.json'
                if not f.exists():
                    missing.append(f'{x}_{y}')
                    continue
                for p in json.loads(f.read_text())['features']:
                    if 'z' in p['properties']:
                        self.zone_geo.append(self.m(shape(p['geometry'])))
                        self.zone_id.append(p['properties']['z'])
        self.missing_tiles = missing
        self.zone_tree = STRtree(self.zone_geo)
        # Native bush on private land. Nobody may walk there, but a public road runs past it, so it counts for cruises only.
        self.beside_geo = [self.m(shape(p['geometry'])) for x in range(tx(w), tx(e) + 1) for y in range(ty(nn), ty(s) + 1)
                           for f in [d / 'private' / f'{x}_{y}.json'] if f.exists() for p in json.loads(f.read_text())['features']]
        self.beside_geo = [g for whole in self.beside_geo for g in shapely.get_parts(whole)]
        self.beside_tree = STRtree(self.beside_geo)

    def zones_at(self, pts, reach=20):
        """Habitat zone at each point: the map stops 15 m short of private land, so the nearest within `reach` metres counts."""
        out = ['none'] * len(pts)
        if not self.zone_geo or not len(pts):
            return out
        q, hit = self.zone_tree.query_nearest(pts, max_distance=reach, all_matches=False)
        for a, b in zip(q, hit):
            out[a] = self.zone_id[b]
        return out

    def road_zones(self, pts):
        """Habitat beside a public road: public land's zone, else 'private-bush'."""
        out = self.zones_at(pts)
        if self.beside_geo:
            for i in np.unique(self.beside_tree.query(pts, predicate='dwithin', distance=20)[0]):
                if out[i] == 'none': out[i] = 'private-bush'
        return out

    def build_graph(self):
        """Walkable edges on public land, and the points where a car can really get to."""
        node, self.xy, a, b, owner = {}, [], [], [], []
        def nid(p):
            k = (round(p[0], 1), round(p[1], 1))
            if k not in node:
                node[k] = len(self.xy)
                self.xy.append(p[:2])
            return node[k]
        for i, w in enumerate(self.map.ways):
            if w['g'].geom_type != 'LineString' or w['class'] == 'motorway':
                continue
            c = list(shapely.segmentize(w['g'], 40).coords)
            for p, q in zip(c, c[1:]):
                u, v = nid(p), nid(q)
                if u != v:
                    a.append(u); b.append(v); owner.append(i)
        # Typed and shaped, so a square that is all sea (no roads or tracks) gives an empty list, not an error.
        self.xy = np.array(self.xy, float).reshape(-1, 2)
        a, b, owner = (np.array(x, int) for x in (a, b, owner))
        mid = (self.xy[a] + self.xy[b]) / 2
        pts = shapely.points(mid)
        for g in (self.public, self.proven, self.road, self.shut):
            shapely.prepare(g)
        pub, corr, shut = (shapely.contains_xy(g, mid[:, 0], mid[:, 1]) for g in (self.public, self.road, self.shut))
        ways = self.map.ways
        proven = shapely.contains_xy(self.proven, mid[:, 0], mid[:, 1]) | corr
        foot = np.array([(ways[i]['class'] in feas.FOOT or ways[i]['noCars']) and ways[i]['sub'] not in ('sidewalk', 'crosswalk') and not ways[i]['noFoot'] for i in owner], bool)
        car = np.array([ways[i]['class'] not in feas.FOOT and not ways[i]['noCars'] and not ways[i]['noFoot'] for i in owner], bool)
        minor = np.array([ways[i]['class'] in ('service', 'unknown') for i in owner], bool)
        near_cliff = np.zeros(len(a), bool)
        if self.cliffs:
            near_cliff[np.unique(self.cliff_tree.query(pts, predicate='dwithin', distance=L['cliffM'])[0])] = True
        bad = re.compile('|'.join(CFG['rejectNames']), re.I)
        named_bad = np.array([bool(bad.search(w['name'])) for w in ways], bool)[owner]
        self.tracks = {'mid': mid, 'len': np.hypot(*(self.xy[a] - self.xy[b]).T), 'on': foot, 'refused': foot & named_bad, 'shut': foot & shut, 'cliff': foot & near_cliff, 'a': a}
        foot = foot & ~named_bad & ~shut
        open_land = pub | corr
        walk = foot
        gov = np.zeros(len(a), bool)
        if len(self.gov.geometries):
            gov[np.unique(self.gov.query(pts, predicate='dwithin', distance=25)[0])] = True
        gov |= np.array([bool(ways[i]['extra']) for i in owner], bool)  # these come from a government or park map
        creek = np.zeros(len(a), bool)
        if len(self.creeks.geometries):
            creek[np.unique(self.creeks.query(pts, predicate='dwithin', distance=100)[0])] = True
        if self.shortlist and states.beyond(self.box):
            # Outside NSW old land boundaries can be 50 m out. A named track the state maps too, that near public land or
            # a road reserve, is kept for a person to settle (it counts as land of unknown ownership).
            named = np.array([bool(ways[i]['name']) for i in owner], bool)
            maybe = np.flatnonzero(foot & gov & named & ~open_land)
            if len(maybe): open_land[maybe] = shapely.dwithin(self.public, pts[maybe], CFG['looseBoundaryM']) | shapely.dwithin(self.road, pts[maybe], CFG['looseBoundaryM'])
        length = np.hypot(*(self.xy[a] - self.xy[b]).T)
        idx = np.flatnonzero(walk)
        zone = dict(zip(idx, self.zones_at(pts[idx])))
        houses = dict(zip(idx, self.beside_houses(pts[idx])))
        self.edges, self.adj = {}, defaultdict(list)
        for k in idx:
            w = ways[owner[k]]
            self.edges[k] = {'len': float(length[k]), 'zone': zone[k], 'houses': bool(houses[k]), 'cliff': bool(near_cliff[k]), 'gov': bool(gov[k]), 'creek': bool(creek[k]),
                             'name': w['name'], 'class': w['class'], 'way': int(owner[k]), 'reserve': bool(pub[k]), 'open': bool(open_land[k]), 'proven': bool(proven[k]),
                             'unseen': bool(w['extra']) and w['extra']['trust'] != 'high'}  # nobody has seen it on a photo yet, and many have grown over
            self.adj[a[k]].append((b[k], k)); self.adj[b[k]].append((a[k], k))
        # Roads a car can reach from the main network without passing a gate.
        # A gate tagged open to everyone does not stop a car; any other gate might be locked at night.
        gates = self.gates = [t['shape'] for t in self.map.things if 'gate' in t['class'] and t['tags'].get('access') not in ('yes', 'permissive', 'public') and t['tags'].get('locked') != 'no']
        lots = [t['shape'] for t in self.map.things if t['class'] == 'parking' and t['tags'].get('access') not in ('private', 'customers', 'no', 'permit')]
        self.lots, self.lot_tree = lots, STRtree(lots)
        blocked = np.zeros(len(a), bool)
        if gates:
            seg = shapely.linestrings(np.stack([self.xy[a], self.xy[b]], 1))
            blocked[np.unique(STRtree(gates).query(seg, predicate='dwithin', distance=0.7)[0])] = True
        self.gated = blocked
        # A gate on an ordinary road is open by day as a rule and may lock a car in at night. That never leaves a place out
        # (Lucas, 28 Dec 2026): it is marked, for the big warning. A gate on a track, or one signed private, does stop a car.
        private = [t['shape'] for t in self.map.things if 'gate' in t['class'] and t['tags'].get('access') in ('private', 'no', 'permit', 'customers')]
        stops = blocked & np.array([ways[i]['class'] == 'track' for i in owner], bool)
        if private:
            stops[np.unique(STRtree(private).query(shapely.linestrings(np.stack([self.xy[a], self.xy[b]], 1)), predicate='dwithin', distance=0.7)[0])] = True
        def reached(ok):
            drive = defaultdict(list)
            for k in np.flatnonzero(ok):
                drive[a[k]].append((b[k], k)); drive[b[k]].append((a[k], k))
            seed = {n for k in np.flatnonzero(ok & ~blocked) if ways[owner[k]]['class'] in feas.MAIN for n in (a[k], b[k])}
            seen, todo = set(seed), list(seed)
            while todo:
                for v, _ in drive[todo.pop()]:
                    if v not in seen:
                        seen.add(v); todo.append(v)
            return seen, drive
        ok = car & ~shut & (~minor | pub | corr)
        clear, _ = reached(ok & ~blocked)
        seen, drive = reached(ok & ~stops)
        ok &= ~stops
        # Where a cruise can drive: from the main road network or the edge of the search box, never past a gate.
        # Tracks count in State Forests, where forest roads are open to cars unless signed, and outside NSW where the name
        # says road: park roads there are often mapped as tracks (Mount Lewis Road). A person settles whether cars are allowed.
        forest = shapely.union_all([g for g, _ in self.forests])
        shapely.prepare(forest)
        track = np.array([ways[i]['class'] == 'track' and bool(ways[i]['name']) and not ways[i]['noCars'] and not ways[i]['noFoot'] for i in owner], bool) & (shapely.contains_xy(forest, mid[:, 0], mid[:, 1]) | np.array([park_road(ways[i], self.beyond_nsw) for i in owner], bool))
        ok |= track & ~stops & ~shut
        w, s, e, n = self.box
        (x0, y0), (x1, y1) = np.array([w, s]) * self.K, np.array([e, n]) * self.K
        rim = (mid[:, 0] < x0 + 500) | (mid[:, 0] > x1 - 500) | (mid[:, 1] < y0 + 500) | (mid[:, 1] > y1 - 500)
        links, todo = defaultdict(list), []
        for k in np.flatnonzero(ok):
            links[a[k]].append(b[k]); links[b[k]].append(a[k])
            if rim[k] or ways[owner[k]]['class'] in ('trunk', 'primary'):
                todo += [a[k], b[k]]
        got = set(todo)
        while todo:
            for v in links[todo.pop()]:
                if v not in got:
                    got.add(v); todo.append(v)
        self.drivable = STRtree(shapely.points(self.xy[sorted(got)]) if got else [])
        self.heads, self.why, self.failed = {}, Counter(), []
        starts = {n: n for n in seen & set(self.adj)}
        if self.shortlist and seen:
            # A path often stops at a mapped footpath beside the street, a few metres short of the road itself.
            ends = [n for n, links in self.adj.items() if len(links) == 1 and n not in starts]
            road_nodes = sorted(seen)
            tree = STRtree(shapely.points(self.xy[road_nodes]))
            if ends:
                for i, j in tree.query_nearest(shapely.points(self.xy[ends]), max_distance=self.lim['kerbM'], all_matches=False).T:
                    starts[ends[i]] = road_nodes[j]
        for n, street in starts.items():
            roads = [ways[owner[k]] for _, k in drive[street]]
            lot = [i for i in self.lot_tree.query(Point(self.xy[n]), predicate='dwithin', distance=L['lotM'])] if lots else []
            # In towns a secondary road with a town speed limit has kerb parking or a side street beside it.
            main = any(r['class'] in ('trunk', 'primary') or (r['class'] == 'secondary' and not (self.shortlist and 0 < r['speed'] <= 60)) or (r['speed'] >= 80 and not self.shortlist) for r in roads) and not lot
            if main and not self.shortlist:
                self.why['trail starts on a main road with no mapped car park'] += 1
                continue
            road = next((r['name'] for r in roads if r['name']), '')
            pin = self.xy[n]
            if lot:
                c = self.lots[lot[0]].centroid
                if c.distance(Point(pin)) <= L['lotM']:
                    pin = np.array([c.x, c.y])
            self.heads[n] = {'lot': bool(lot), 'road': road, 'pin': pin, 'gate': street not in clear, 'main': main}

    def beside_houses(self, pts):
        """Quick form of feasibility/houses.py, for every track at once: two or more homes within 50 m, or homes on
        both sides 150 m or less apart, or at the edge of land zoned for housing (building maps miss homes under trees)."""
        H = CFG['houses']
        shapely.prepare(self.housing)
        out = shapely.contains_xy(self.housing, shapely.get_coordinates(pts))
        for i in range(0, len(pts), 5000):
            part = pts[i:i + 5000]
            p, h = self.homes.query(part, predicate='dwithin', distance=H['stripM'])
            if not len(p): continue
            d = shapely.distance(part[p], self.homes.geometries[h])
            way = shapely.get_coordinates(shapely.centroid(self.homes.geometries[h])) - shapely.get_coordinates(part[p])
            near = np.full((len(part), 12), np.inf)  # nearest home in each 30 degree slice
            np.minimum.at(near, (p, (np.degrees(np.arctan2(way[:, 1], way[:, 0])) // 30).astype(int) % 12), d)
            strip = np.min([near + np.roll(near, k, axis=1) for k in (5, 6, 7)], axis=0).min(axis=1) <= H['stripM']
            out[i:i + 5000] |= (np.bincount(p, d <= H['besideM'], len(part)) >= 2) | (strip & (np.bincount(p, minlength=len(part)) >= 4))
        return out

    # ---- walks

    def value(self, k, used):
        e = self.edges[k]
        return e['len'] * CFG['zoneWeight'][e['zone']] * (0.15 if e['way'] in used else 1) * (CFG['houses']['worth'] if e['houses'] else 1) * (CFG['unseenTrailWorth'] if e['unseen'] else 1)

    def best_from(self, head, used):
        """Best there-and-back from one start: most good habitat per outing, on shortest paths up to maxOneWayM.
        A walk that keeps clear of houses always beats one from the same start that does not, and starts close to the
        bush are taken first. One that runs beside houses is still kept, last, for a person to look at."""
        H = CFG['houses']
        dist, prev, pq, seen = {head: 0.0}, {}, [(0.0, head)], set()
        order = []
        while pq:
            d, u = heapq.heappop(pq)
            if u in seen:
                continue
            seen.add(u); order.append(u)
            for v, k in self.adj[u]:
                nd = d + self.edges[k]['len']
                if nd <= L['maxOneWayM'] and nd < dist.get(v, 1e9):
                    dist[v], prev[v] = nd, (u, k)
                    heapq.heappush(pq, (nd, v))
        cum = {head: (0.0, 0.0, frozenset(), 0.0)}
        beside = {head: (0.0, 0.0, None)}  # metres beside houses, where the clear stretch began, where the bush starts
        best = None
        for u in order[1:]:
            p, k = prev[u]
            val, cliff, zones, gap = cum[p]
            e = self.edges[k]
            cum[u] = (val + self.value(k, used), cliff + e['len'] * e['cliff'], zones | {e['zone']} - {'none'}, gap + e['len'] * (not e['open']))
            by, clear, bush = beside[p]
            if e['houses']: by, clear = by + e['len'], dist[u]
            elif bush is None and dist[u] - clear >= H['clearM']: bush = clear
            beside[u] = (by, clear, bush)
            # Land boundaries are a few metres out, so a short gap is a map error; a longer one is someone's land.
            if dist[u] < self.lim['minOneWayM'] or cum[u][1] > self.lim['cliffTotalM'] or cum[u][3] > self.lim['gapM']:
                continue
            # Extra habitats are worth a bonus: each one brings a different set of animals.
            s = cum[u][0] * (1 + 0.15 * (len(cum[u][2]) - 1)) if cum[u][2] else 0
            good = by <= H['maxShare'] * dist[u] and bush is not None and bush <= H['bushStartM']
            s *= 1 - 0.25 * bush / H['bushStartM'] if good else 0.4
            if cum[u][3] > L['gapM'] or cum[u][1] > L['cliffTotalM']: s *= CFG['flaggedWorth']  # the same walk without the trouble wins
            if best is None or (good, s) > (best[2], best[3]):
                if self.near_cliff(self.xy[u], self.lim['turnaroundCliffM']):
                    continue
                best = (s, u, good, s)
        if not best:
            return None
        path, u = [], best[1]
        while u != head:
            p, k = prev[u]
            path.append((u, k)); u = p
        return best[0], [head] + [u for u, _ in path[::-1]], [k for _, k in path[::-1]]

    def near_cliff(self, xy, r):
        return bool(self.cliffs) and len(self.cliff_tree.query(Point(xy), predicate='dwithin', distance=r)) > 0

    def walks(self):
        # Starts on a main road with no mapped car park come last: they only add walks no better start gives.
        # A missing car park never leaves a place out (Lucas), but someone has to find where to stop.
        used, out = set(), []
        for main in (False, True):
            self.walks_from([h for h, v in self.heads.items() if v['main'] == main], used, out)
        return out

    def walks_from(self, heads, used, out):
        queue, cache = [], {}
        for h in heads:
            b = self.best_from(h, used)
            if b:
                heapq.heappush(queue, (-b[0], int(h), 0))
                cache[h] = b
            else:
                self.why['no walk long enough from this start'] += 1
        rounds = 0
        while queue:
            neg, h, seen_round = heapq.heappop(queue)
            if seen_round != rounds:  # other walks were picked since: score again without the tracks they use
                b = self.best_from(h, used)
                if not b:
                    continue
                cache[h] = b
                heapq.heappush(queue, (-b[0], h, rounds))
                continue
            if -neg < self.lim['minValue']:
                break
            rec, why = self.walk_record(h, *cache[h][1:], used)
            if rec:
                out.append(rec)
                used |= {self.edges[k]['way'] for k in cache[h][2]}
                rounds += 1
            else:
                self.why[why] += 1
                self.failed.append((why, shapely.points([self.xy[n] for n in cache[h][1]])))

    def walk_record(self, head, nodes, ks, used):
        es = [self.edges[k] for k in ks]
        total = sum(e['len'] for e in es)
        share = lambda f: sum(e['len'] for e in es if f(e)) / total
        if share(lambda e: e['way'] in used) > L['maxShared']: return None, 'mostly the same track as a better walk'
        habitat = share(lambda e: e['zone'] != 'none')
        if habitat < self.lim['minHabitat']: return None, 'not enough mapped habitat'
        # What only the strict search refuses. The shortlist keeps the walk and says it (Lucas, 29 Dec 2026).
        notes = []
        if share(lambda e: e['reserve']) < 0.8: notes.append('mostly outside parks and reserves')
        names = Counter()
        for e in es: names[e['name']] += e['len']
        named = max(((v, n) for n, v in names.items() if n), default=(0, ''))
        gov = share(lambda e: e['gov'])
        place = self.land(shapely.points([(self.xy[a] + self.xy[b]) / 2 for a, b in zip(nodes, nodes[1:])]))
        # A track on OpenStreetMap counts. With no name and no other map it must at least be inside a named place.
        if named[0] / total < L['minNamed'] and gov < L['minTwoMaps'] and place[0] == 'council or Crown reserve': notes.append('unnamed track on one map only')
        info = self.heads[head]
        xy = [self.xy[n] for n in nodes]
        up = None
        path = [self.ll(p) for p in xy]
        name = named[1] if named[0] / total >= L['minNamed'] else f"Track in {place[0]}" if place[0] != 'council or Crown reserve' else f"Track off {info['road'] or 'the car park'}"
        main_name = named[1] or name
        spot = {'id': 'area-' + hashlib.sha1(repr((path[0], path[-1])).encode()).hexdigest()[:10], 'route': {'name': main_name},
                'parking': dict(zip(('lat', 'lng'), self.ll(info['pin']))), 'difficulty': {'distanceKm': round(2 * total / 1000, 1)}}
        route = {'options': [{'id': 'main', 'mode': 'walk', 'pick': 'main', 'path': path, 'lengthKm': round(2 * total / 1000, 1)}]}
        measured = feas.check(self.map, spot, route)
        o = measured['options'][0]
        F = CFG['feasibility']
        if measured['parkingToRoadM'] > F['parkingToRoadM']: notes.append('parking not on a road or car park')
        if o['parkingToStartM'] > F['parkingToStartM']: notes.append('gap between the car and the track')
        if o['busyM'] > F['busyRoadM']: notes.append('walks along a main road')
        if o['streetM'] > F['streetM'] or (o['streetM'] + o['footpathM']) / max(o['oneWayM'], 1) > F['streetShare']: notes.append('mostly streets')
        if o['endToBusyRoadM'] < F['endToBusyRoadM']: notes.append('turns around beside a main road')
        if notes and not self.shortlist: return None, notes[0]
        zones = Counter()
        for e in es: zones[e['zone']] += e['len']
        added = Counter()
        for e in es:
            if self.map.ways[e['way']]['extra']: added[json.dumps(self.map.ways[e['way']]['extra'])] += e['len']
        line = LineString(xy)
        centre = self.ll(line.interpolate(0.5, normalized=True).coords[0])
        mix = {z: round(100 * v / total) for z, v in zones.most_common()}
        score = 10 * sum(v / total * CFG['zoneWeight'][z] for z, v in zones.items())
        return {
            **({'notOnOsm': {'m': round(sum(added.values())), 'pieces': [json.loads(k) for k, _ in added.most_common(5)]}} if added else {}),
            'id': spot['id'], 'kind': 'walk', 'name': name, 'road': info['road'], 'location': dict(zip(('lat', 'lng'), centre)),
            'parking': {**spot['parking'], 'mappedCarPark': info['lot'], 'gateOnTheWay': info['gate'], 'mainRoad': info['main']}, 'distanceKm': spot['difficulty']['distanceKm'],
            'habitatMix': mix, 'habitatScore': round(score, 1), 'habitats': len([z for z in zones if z != 'none' and zones[z] / total > 0.05]),
            'creekPct': round(100 * share(lambda e: e['creek'])), 'land': place, 'site': next((p['site'] for g, p in self.reserves if p['name'] == place[0] and p['site']), None),
            'twoMapsPct': round(100 * gov), 'namedPct': round(100 * named[0] / total), 'nearCliffM': round(sum(e['len'] for e in es if e['cliff'])),
            'housesPct': round(100 * share(lambda e: e['houses'])), 'unprovenLandM': round(sum(e['len'] for e in es if not e['proven'])), 'fastRoad': any(self.map.is_busy(self.map.ways[i]) for _, i in self.map.near(Point(info['pin']), 15)),
            'privateM': round(sum(e['len'] for e in es if not e['open'])), 'notes': notes,
            'feasibility': {k: o[k] for k in ('trackM', 'streetM', 'busyM', 'unmappedM', 'parkingToStartM', 'endToBusyRoadM')},
            'path': path}, None

    def land(self, pts):
        found = Counter()
        for p in pts[::3]:
            for g, a, ok in self.parks:
                if ok and g.dwithin(p, 6): found[park_name(a.get('NAME'))] += 1; break
            else:
                for g, a in self.forests:
                    if g.dwithin(p, 6): found[f"{(a.get('stateforestname') or '').title()} State Forest"] += 1; break
                else:
                    for i in self.reserve_tree.query(p, predicate='dwithin', distance=6) if self.reserves else []:
                        found[self.reserves[i][1]['name']] += 1; break
                    else: found['council or Crown reserve'] += 1
        return [n for n, _ in found.most_common()]

    def steepness(self, walks):
        """Climb from heights every 100 m. Too steep in the dark is left out of a strict search, and noted on the shortlist."""
        pts, spans, ring = [], [], np.array([(40, 0), (-40, 0), (0, 40), (0, -40), (28, 28), (28, -28), (-28, 28), (-28, -28)])
        for r in walks:
            line = LineString([(b * self.K[0], a * self.K[1]) for a, b in r['path']])
            at = np.append(np.arange(0, line.length, 100), line.length)
            spans.append((len(pts), len(pts) + len(at)))
            pts += [self.ll(p) for p in shapely.get_coordinates(shapely.line_interpolate_point(line, at))]
        if not pts:
            return []
        flat = np.array(pts)
        heights = Heights()
        h = heights.at(*flat.T)
        # Ground 40 m to any side, against the ground underfoot: 28 m of change is steeper than 35 degrees.
        beside = np.max([np.abs(heights.at(flat[:, 0] + dy / self.K[1], flat[:, 1] + dx / self.K[0]) - h) for dx, dy in ring], axis=0) > L['steepRiseM']
        out = []
        for r, (i, j) in zip(walks, spans):
            step = np.diff(h[i:j])
            r['climbM'] = int(np.abs(step).sum())  # out and back climbs every rise and every drop once
            r['heightM'] = [int(h[i:j].min()), int(h[i:j].max())]
            r['steepBeside'] = round(float(beside[i:j].mean()), 2)
            r['steepEnd'] = bool(beside[j - 1])
            rate = r['climbM'] / (r['distanceKm'] / 2)
            steep = 'too steep for a night walk' if rate > L['maxClimbPerKm'] else ''
            if r.pop('steepEnd') or r['steepBeside'] > L['maxSteepBeside']: steep = steep or 'beside a cliff or very steep ground'
            if steep and not self.shortlist:
                self.why[steep] += 1
                continue
            if steep: r['notes'].append(steep)
            r['level'] = 'hard' if rate > 100 or r['climbM'] > 200 else 'moderate' if rate > 50 or r['distanceKm'] > 3 else 'easy'
            out.append(r)
        return out

    # ---- cruises

    def cruises(self):
        """Quiet public roads through habitat, one spot for each good stretch. Reasons are in README.md."""
        by_name = defaultdict(list)
        for w in self.map.ways:
            quiet = (w['class'] in ('secondary', 'tertiary', 'unclassified', 'residential') and w['speed'] < L['cruiseTooFast']) or (w['class'] == 'track' and (park_road(w, self.beyond_nsw) or any(f.intersects(w['g']) for f, _ in self.forests)))
            if w['name'] and quiet and not w['noCars'] and not w['noFoot'] and w['g'].geom_type == 'LineString':
                by_name[w['name']].append(w)
        out, step = [], 200
        self.patchy = []
        for name, ws in by_name.items():
            for g in shapely.get_parts(shapely.line_merge(shapely.union_all([w['g'] for w in ws]))):
                if g.length < L['cruiseMinM']:
                    continue
                at = np.arange(0, g.length, step)
                p, q = shapely.get_coordinates(shapely.line_interpolate_point(g, at)), shapely.get_coordinates(shapely.line_interpolate_point(g, np.minimum(at + 10, g.length)))
                d = q - p
                keep = np.hypot(*d.T) > 0
                p, d = p[keep], d[keep]
                side = np.stack([-d[:, 1], d[:, 0]], 1) / np.hypot(*d.T)[:, None] * 80
                left, right = self.road_zones(shapely.points(p + side)), self.road_zones(shapely.points(p - side))
                sides = np.array([(a != 'none') + (b != 'none') for a, b in zip(left, right)])
                # A gate or a no-entry area ends the stretch: nothing past it counts.
                reach = np.zeros(len(p), bool)
                if len(self.drivable.geometries):
                    reach[np.unique(self.drivable.query(shapely.points(p), predicate='dwithin', distance=30)[0])] = True
                stretches = best_stretches(sides, reach, L['cruiseMinM'] // step, L['cruiseMinBothSides'], L['cruiseMaxM'] // step)
                if not stretches:
                    self.why['road without enough bush beside it' if reach.mean() > 0.5 else 'road behind a gate or in a no-entry area'] += 1
                    if reach.mean() > 0.5 and (sides > 0).mean() >= CFG['patchyBushMin']:
                        self.patchy.append({'name': name, 'at': self.ll(p[len(p) // 2]), 'km': round(g.length / 1000, 1), 'bushPct': round(100 * float((sides > 0).mean())), 'bothSidesPct': round(100 * float((sides == 2).mean()))})
                for start, end in stretches:
                    pts = p[start:end + 1]
                    part = LineString(pts)
                    if part.intersects(self.shut):
                        self.why['road through a no-entry area'] += 1
                        continue
                    lots = self.lot_tree.query(part, predicate='dwithin', distance=60) if self.lots else []
                    zones = Counter(left[start:end + 1] + right[start:end + 1])
                    n = sum(zones.values())
                    homes = len(np.unique(self.homes.query(part, predicate='dwithin', distance=L['cruiseHomeM']))) / (part.length / 1000)
                    past_homes = zones['private-bush'] > 0.25 * n and homes > L['cruiseHomesPerKm']
                    if past_homes and not self.shortlist:
                        self.why['road past homes, not through open country'] += 1
                        continue
                    near = [w for w in ws if w['g'].dwithin(part, 5)]
                    gate = bool(self.gates) and any(g.dwithin(part, 5) for g in self.gates)
                    out.append({'id': 'area-cruise-' + hashlib.sha1(repr((name, self.ll(p[start]))).encode()).hexdigest()[:10], 'kind': 'cruise', 'name': f'{name} cruise', 'road': name,
                                'location': dict(zip(('lat', 'lng'), self.ll(p[(start + end) // 2]))), 'distanceKm': round(part.length / 1000, 1),
                                'habitatMix': {z: round(100 * v / n) for z, v in zones.most_common()}, 'habitatScore': round(10 * sum(v / n * CFG['zoneWeight'][z] for z, v in zones.items()), 1),
                                'bushBothSidesPct': round(100 * float((sides[start:end + 1] == 2).mean())), 'privateBushPct': round(100 * zones['private-bush'] / n), 'homesPerKm': round(homes, 1), 'pastHomes': bool(past_homes), 'gateOnRoad': gate, 'mappedStop': bool(len(lots)), 'throughRoad': any(w['class'] == 'secondary' for w in near), 'forestTrack': any(w['class'] == 'track' for w in near),
                                'topSpeed': max((w['speed'] for w in near), default=0), 'land': self.land(shapely.points(pts)), 'path': [self.ll(x) for x in part.coords]})
        return out


def coverage(area, spots):
    """Every named park, forest and reserve with a mapped track here: what we have for it, or the reason we have nothing."""
    routes = json.loads((ROOT / 'data' / 'routes.json').read_text())['routes']
    line = lambda path: LineString([(b * area.K[0], a * area.K[1]) for a, b in path])
    live = [(r['id'], line(o['path'])) for r in routes for o in r['options'] if len(o['path']) > 1]
    mine = [(r['id'], line(r['path'])) for r in spots]
    places = [(g, 'npws:' + (a.get('NAME') or ''), park_name(a.get('NAME')), 'park', ok) for g, a, ok in area.parks]
    places += [(g, 'forest:' + str(a.get('stateforestname')), f"{(a.get('stateforestname') or '').title()} State Forest", 'forest', True) for g, a in area.forests]
    parks = shapely.union_all([g for g, *_ in places]) if places else shapely.Polygon()
    places += [(g, 'osm:' + p['id'], p['name'], 'reserve', True) for g, p in area.reserves if g.area and g.intersection(parks).area < 0.5 * g.area]
    t, by_key = area.tracks, defaultdict(list)
    for g, key, name, kind, ok in places: by_key[key].append((g, name, kind, ok))
    out = []
    pts = shapely.points(t['mid'])
    tree = STRtree(pts[t['on']]) if t['on'].any() else None
    on = np.flatnonzero(t['on'])
    reach, todo = set(area.heads), list(area.heads)
    while todo:
        for v, _ in area.adj[todo.pop()]:
            if v not in reach: reach.add(v); todo.append(v)
    for key, rows in by_key.items():
        name, kind, ok = rows[0][1], rows[0][2], any(r[3] for r in rows)
        g = shapely.union_all([r[0] for r in rows])
        if tree is None or not name: continue
        k = on[tree.query(g, predicate='intersects')]
        size = lambda m: float(t['len'][k][m].sum())
        total = size(np.ones(len(k), bool))
        if total < 150: continue
        bush = np.array([area.edges[i]['zone'] != 'none' if i in area.edges else False for i in k])
        inside = lambda rows: [i for i, l in rows if l.intersects(g) and l.intersection(g.buffer(6)).length >= min(100, 0.3 * l.length)]
        rec = {'key': key, 'name': name, 'kind': kind, 'at': area.ll(shapely.get_coordinates(g.representative_point())[0]), 'trackM': round(total), 'bushTrackM': round(size(bush)),
               'habitatScore': round(10 * sum(float(t['len'][i]) * CFG['zoneWeight'][area.edges[i]['zone']] for i in k[bush]) / max(size(bush), 1) , 1),
               'live': sorted(set(inside(live))), 'spots': inside(mine)}
        whys = Counter(why for why, p in area.failed if shapely.dwithin(p, g, 6).mean() > 0.5)
        if not ok or size(t['shut'][k]) > 0.6 * total: rec['why'] = 'no entry'
        elif size(t['refused'][k]) > 0.6 * total: rec['why'] = 'track names say no entry, canyon or climbing'
        elif size(bush) < 150: rec['why'] = 'no mapped bush along its tracks'
        elif size(bush) < 300: rec['why'] = 'under 300 m of track in bush'
        elif size(bush & t['cliff'][k]) > 0.5 * size(bush): rec['why'] = 'tracks run beside cliffs'
        elif not any(t['a'][i] in reach for i in k[bush]): rec['why'] = 'no road mapped to the track'
        else: rec['why'] = whys.most_common(1)[0][0] if whys else 'no single walk long enough'
        out.append(rec)
    return out


def trails(area, spots):
    """Named tracks through 300 m or more of bush that no walk here and no live route follows: leads for a person, never a verdict."""
    routes = json.loads((ROOT / 'data' / 'routes.json').read_text())['routes']
    line = lambda path: LineString([(b * area.K[0], a * area.K[1]) for a, b in path])
    done = STRtree([g for g in [line(o['path']) for r in routes for o in r['options'] if len(o['path']) > 1] + [line(r['path']) for r in spots if r['kind'] == 'walk'] if g.intersects(shapely.box(*(np.array(area.box) * np.tile(area.K, 2))))])
    by, t = defaultdict(list), area.tracks
    for k, e in area.edges.items():
        if e['name'] and (e['open'] or e['gov']): by[e['name']].append(k)
    out = []
    for name, ks in by.items():
        mid = shapely.points(t['mid'][ks])
        size = np.array([area.edges[k]['len'] for k in ks])
        bush = np.array([area.edges[k]['zone'] != 'none' for k in ks])
        if size[bush].sum() < 300: continue
        near = np.zeros(len(ks), bool)
        if len(done.geometries): near[np.unique(done.query(mid, predicate='dwithin', distance=25)[0])] = True
        if size[near].sum() > 0.25 * size.sum(): continue
        ends = [area.heads[n]['road'] or 'car park' for k in ks for n in (t['a'][k],) if n in area.heads]
        out.append({'name': name, 'at': area.ll(t['mid'][ks][np.flatnonzero(bush)[0]]), 'trackM': round(float(size.sum())), 'bushM': round(float(size[bush].sum())),
                    'cliffM': round(float(sum(area.edges[k]['len'] for k in ks if area.edges[k]['cliff']))), 'meetsRoad': ends[0] if ends else '', 'land': area.land(mid[bush])[:2]})
    return out


def bush_track(area):
    """Every 0.001 degree square with public track in bush that a walker can get to from a road, for progress.py."""
    reach, todo = set(area.heads), list(area.heads)
    while todo:
        for v, k in area.adj[todo.pop()]:
            if v not in reach and area.edges[k]['open']: reach.add(v); todo.append(v)
    t = area.tracks
    return sorted({tuple(round(v * 1000) for v in area.ll(t['mid'][k])) for k, e in area.edges.items() if e['open'] and e['zone'] != 'none' and t['a'][k] in reach})


def best_stretches(sides, reach, least, both, most):
    """Good runs along a road sampled at even steps. Short gaps in the bush are fine, a point out of reach is not.
    sides: 0 to 2 sides with habitat at each point. Returns (first, last) pairs."""
    gain = np.where(reach, np.array([-1.5, -0.25, 1])[sides], -np.inf)
    out, todo = [], [(0, len(sides))]
    while todo:
        lo, hi = todo.pop()
        top, run, first, span = 0, 0, lo, None
        for i in range(lo, hi):
            if run <= 0 or i - first >= most:
                run, first = 0, i
            run += gain[i]
            if run > top: top, span = run, (first, i)
        if span is None or span[1] - span[0] < least:
            continue
        if (sides[span[0]:span[1] + 1] == 2).mean() >= both:
            out.append(span)
        todo += [(lo, span[0]), (span[1] + 1, hi)]
    return sorted(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('lat', type=float); ap.add_argument('lng', type=float); ap.add_argument('km', type=float)
    ap.add_argument('habitat'); ap.add_argument('out'); ap.add_argument('--cache'); ap.add_argument('--shortlist', action='store_true'); ap.add_argument('--reserves')
    a = ap.parse_args()
    cache = Path(a.cache) if a.cache else None
    if cache: cache.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    area = Area(a.lat, a.lng, a.km, a.habitat, cache, a.shortlist, a.reserves)
    t = time.time()
    walks = area.walks()
    found = area.steepness(walks)
    flat = {r['id'] for r in found}
    area.failed += [('too steep for a night walk', shapely.points([(b * area.K[0], a_ * area.K[1]) for a_, b in r['path']])) for r in walks if r['id'] not in flat]
    area.took['walks'] = round(time.time() - t)
    found += area.cruises()
    alerts = [x for f in ('park-alerts', 'state-alerts') for x in json.loads((ROOT / 'data' / f'{f}.json').read_text())['alerts']]
    access = {x.get('npwsPark'): x for x in json.loads((ROOT / 'data' / 'access.json').read_text())['access'] if x.get('npwsPark')}
    kept = []
    for r in found:
        r['tier'] = 'unchecked'
        mine = [x for x in alerts if x['park'].lower() in {(n or '').lower() for n in r['land']}]
        key = ' '.join(w for w in re.split(r'\W+', r['name']) if w)
        if any(len(key) > 6 and key.lower() in f"{x['title']} {x['text']}".lower() for x in mine):
            area.why['named in a current NPWS closure notice'] += 1
            continue
        parks = [n for n in r['land'] if re.search(r'national park|reserve$|conservation area|regional park', n or '', re.I) and 'council' not in n]
        r['hours'] = 'unknown' if any(p not in access for p in parks) else 'recorded'
        # Strong: open land for sure, off the fast roads, clear of cliffs, not hard. No mapped car park or no government
        # map line is a gap in the maps, not a fault of the place.
        if r['kind'] == 'walk':
            r['confidence'] = 'strong' if r['unprovenLandM'] <= 60 and not r['fastRoad'] and r['nearCliffM'] == 0 and not r['notes'] and r['level'] != 'hard' else 'fair'
        kept.append(r)
    kept.sort(key=lambda r: -r['habitatScore'])
    doc = {'schemaVersion': 1, 'built': date.today().isoformat(), 'centre': [a.lat, a.lng], 'radiusKm': a.km, 'tier': 'unchecked',
           'seconds': {**area.took, 'total': round(time.time() - t0)}, 'missingHabitatTiles': area.missing_tiles, 'leftOut': dict(area.why.most_common()), 'spots': kept}
    if a.reserves: doc['places'], doc['trails'] = coverage(area, kept), trails(area, kept)
    doc['bushTrack'], doc['patchyRoads'] = bush_track(area), area.patchy
    Path(a.out).write_text(json.dumps(doc, separators=(',', ':'), default=lambda x: x.item()))
    print(json.dumps({**{k: v for k, v in doc.items() if k not in ('spots', 'places', 'trails', 'bushTrack', 'patchyRoads')}, 'walks': sum(r['kind'] == 'walk' for r in kept), 'cruises': sum(r['kind'] == 'cruise' for r in kept),
                      'strong': sum(r.get('confidence') == 'strong' for r in kept)}, indent=1))


if __name__ == '__main__':
    main()
