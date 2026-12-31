"""Build real route options for spots from NSW Government track and road data.

Usage: python3 -I scripts/routes/build.py <recipes.json> <cache-dir> <out.json>
Then save the routes it made: node scripts/records/sync.mjs --add routes <out.json>

Sources (both NSW Spatial Services, Creative Commons Attribution):
- Tracks and roads: NSW Transport Theme, RoadSegment layer. functionhierarchy
  9 = Path (walking tracks), 8 = Track-Vehicular (fire trails), 1 to 7 = roads.
- Height: NSW Elevation and Depth Theme, Contour layer (2 m contours around
  Sydney). Climb and descent are counted from the contours the route crosses.

Each recipe option is a list of waypoints [lng, lat]. The route between them is
the shortest path over the NSW segments, so every metre of geometry is a
mapped public track or road, never a line drawn across the bush.
Checks (the build fails on any of them):
- every walking stretch off a public road lies on public bushland
  (data/habitat/bushland.json or its tiles, which already excludes house lots) or the NPWS
  estate (EDP/Estate layer) or is zoned RE1, C1 or C2, apart from short links of at most 120 m (footpaths, car park edges).
- the route starts within 250 m of the spot's parking point.
Requires shapely 2.
"""
import glob, heapq, importlib.util, json, math, os, re, subprocess, sys, time, urllib.parse, urllib.request
from datetime import date
import shapely
from shapely.geometry import LineString, Point, shape
from shapely.ops import unary_union, substring, linemerge
from shapely.strtree import STRtree

RECIPES, CACHE, OUT = sys.argv[1:4]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SYNC = ['node', os.path.join(ROOT, 'scripts/records/sync.mjs')]
subprocess.run(SYNC, check=True)  # data/spots.json and the like, from records/
ROADS = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Transport_Theme/MapServer/5'
CONTOURS = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Elevation_and_Depth_Theme/MapServer/2'
WATER = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Water_Theme/MapServer'
ZONING = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Planning/EPI_Primary_Planning_Layers/MapServer/2'
PUBLIC_ZONES = {'RE1', 'C1', 'C2'}
ESTATE = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/EDP/Estate/MapServer/0'
# Sydney Metro vegetation map: Saline Wetlands (mangrove, saltmarsh) mark tidal water.
VEG = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/VIS/Vegetation_SydneyMetroArea_v31_2016_E_4489/MapServer/2'
SITE_M = 80  # a published place to stop and look at must be this close to the track
TIDAL_M = 60  # a creek stop this close to saline wetland is treated as tidal (stops sit on the line, banks are wider)
LAT0 = -33.75  # the scale NSW is measured with; other states use their own latitude (main)
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110574
spec = importlib.util.spec_from_file_location('states', os.path.join(ROOT, 'scripts', 'states', 'states.py'))
states = importlib.util.module_from_spec(spec)
spec.loader.exec_module(states)
SNAP_M = 4
LINK_MAX_M = 120
SURFACE = {0: 'unknown', 1: 'sealed', 2: 'unsealed', 3: 'unsealed 4WD', 4: 'unsealed 4WD'}
CLASS = {9: 'path', 8: 'fire trail or vehicle track'}
TODAY = date.today().isoformat()

# What a spot's page lists as its sources. The other states have the same three in scripts/states/<state>.py.
MAPS = {
    'roads': {'url': ROADS, 'title': 'NSW Spatial Services, NSW Transport Theme: Road Segment (paths, fire trails, roads). CC BY.'},
    'water': {'url': WATER, 'title': 'NSW Spatial Services, Water Theme: watercourses and waterfalls (creek crossing and creekside stops). CC BY.'},
    'contours': {'url': CONTOURS, 'title': 'NSW Spatial Services, Elevation and Depth Theme: 2 m contours (climb and descent). CC BY.'}
}

def m(c): return (c[0] * KX, c[1] * KY)
def ll(p): return (p[0] / KX, p[1] / KY)

def query(base, bbox, where, fields, name):
    path = os.path.join(CACHE, name)
    if os.path.exists(path):
        return json.load(open(path))
    extra, nsw = states.other(base, bbox, where)
    feats, offset = [], 0
    while nsw:
        q = urllib.parse.urlencode({
            'where': where, 'geometry': ','.join(map(str, bbox)), 'geometryType': 'esriGeometryEnvelope',
            'inSR': 4326, 'outSR': 4326, 'spatialRel': 'esriSpatialRelIntersects', 'outFields': fields,
            'resultOffset': offset, 'resultRecordCount': 1000, 'f': 'geojson'})
        for attempt in range(4):
            try:
                with urllib.request.urlopen(f'{base}/query?{q}', timeout=90) as r:
                    page = json.load(r)
                break
            except Exception as e:  # network blips: retry with backoff
                if attempt == 3: raise
                time.sleep(2 ** attempt)
        feats += page.get('features', [])
        if len(page.get('features', [])) < 1000: break
        offset += 1000
    out = {'type': 'FeatureCollection', 'features': feats + extra}
    os.makedirs(CACHE, exist_ok=True)
    json.dump(out, open(path, 'w'))
    return out

def lines_of(f):
    g = f['geometry']
    if not g: return []
    return [g['coordinates']] if g['type'] == 'LineString' else g['coordinates']

class Graph:
    def __init__(self):
        self.walk = False
        self.tree = None
        self.nodes, self.xy, self.adj = {}, [], {}
    def node(self, p):
        k = (round(p[0] / SNAP_M), round(p[1] / SNAP_M))
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                n = self.nodes.get((k[0] + dx, k[1] + dy))
                if n is not None: return n
        self.nodes[k] = len(self.xy); self.xy.append(p); self.adj[len(self.xy) - 1] = []
        return len(self.xy) - 1
    def add(self, coords, props):
        # One edge per vertex pair, so any vertex can be a start or a waypoint.
        pts = [m(c) for c in coords]
        for p0, p1 in zip(pts, pts[1:]):
            a, b = self.node(p0), self.node(p1)
            if a == b: continue
            e = {'pts': [p0, p1], 'len': math.dist(p0, p1), 'props': props}
            self.adj[a].append((b, e, False)); self.adj[b].append((a, e, True))

def build_graph(feats, allowed):
    g = Graph()
    for f in feats:
        p = f['properties']
        if p.get('operationalstatus') not in (1, None): continue
        if p.get('functionhierarchy') not in allowed: continue
        if p.get('roadontype') == 7: continue  # through water
        for c in lines_of(f):
            if len(c) >= 2: g.add(c, p)
    # Close small digitising gaps: a dead end of a named road or track joins
    # the nearest point of the same named way within 60 m.
    names = {}
    for u, edges in g.adj.items():
        for v, e, _ in edges:
            nm = e['props'].get('roadnamebase')
            if nm: names.setdefault(nm, set()).add(u)
    for u, edges in list(g.adj.items()):
        if len(edges) != 1: continue
        e0 = edges[0][1]
        nm = e0['props'].get('roadnamebase')
        if not nm: continue
        near = set(x for x, _, _ in edges)
        best, bd = None, 60.0
        for v in names.get(nm, ()):
            if v == u or v in near: continue
            dd = math.dist(g.xy[u], g.xy[v])
            if dd < bd and dd > SNAP_M: best, bd = v, dd
        if best is not None:
            e = {'pts': [g.xy[u], g.xy[best]], 'len': bd, 'props': e0['props']}
            g.adj[u].append((best, e, False)); g.adj[best].append((u, e, True))
    return g

OSM_CLASS = {'path': 9, 'footway': 9, 'steps': 9, 'bridleway': 9, 'cycleway': 9, 'pedestrian': 9, 'track': 8,
             'residential': 6, 'unclassified': 6, 'living_street': 6, 'service': 7, 'tertiary': 4, 'secondary': 3, 'primary': 2}

_zone_cache = {}
_zone_shapes = []
def zone_at(lng, lat):
    """Land zoning code at a point (NSW EPI primary planning layer)."""
    key = (round(lng, 5), round(lat, 5))
    if key in _zone_cache: return _zone_cache[key]
    path = os.path.join(CACHE, 'zoning.json')
    disk = json.load(open(path)) if os.path.exists(path) else {}
    k = f'{key[0]},{key[1]}'
    if k not in disk:
        q = urllib.parse.urlencode({'geometry': k, 'geometryType': 'esriGeometryPoint', 'inSR': 4326, 'spatialRel': 'esriSpatialRelIntersects',
                                    'outFields': 'SYM_CODE', 'returnGeometry': 'false', 'f': 'json'})
        if states.state_of(lng, lat) == 'NSW':
            with urllib.request.urlopen(f'{ZONING}/query?{q}', timeout=60) as r:
                feats = json.load(r).get('features', [])
            disk[k] = feats[0]['attributes']['SYM_CODE'] if feats else None
        else:
            # A zone over a State forest is a huge shape and slow to fetch: keep it for the next points along the line.
            at = Point(lng, lat)
            code = next((c for g, c in _zone_shapes if g.intersects(at)), None)
            if code is None:
                got = [(shape(f['geometry']), f['properties']['SYM_CODE']) for f in states.other(ZONING, (lng, lat, lng + 1e-6, lat + 1e-6))[0]]
                for g, _ in got: shapely.prepare(g)
                here = [(g, c) for g, c in got if g.intersects(at)]
                _zone_shapes.extend(here)
                code = here[0][1] if here else None
            disk[k] = code
        json.dump(disk, open(path, 'w'))
    _zone_cache[key] = disk[k]
    return disk[k]

def run_is_public(pieces):
    """An off-bushland run still counts as public land when every 25 m of it
    is zoned public recreation or conservation (RE1, C1, C2)."""
    for seg in pieces:
        n = max(1, int(seg.length // 25))
        for i in range(n + 1):
            x, y = ll(seg.interpolate(i / n, normalized=True).coords[0])
            if zone_at(x, y) not in PUBLIC_ZONES: return False
    return True

def osm_features(path):
    """OSM ways as features shaped like the NSW ones. Skips anything private,
    closed to walkers, informal (social trails) or marked as hard to see."""
    if not os.path.exists(path): return None
    d = json.load(open(path))
    feats = []
    for w in d['ways']:
        t = w['tags']
        if t.get('access') in ('private', 'no') and t.get('foot') not in ('yes', 'designated', 'permissive'): continue
        if t.get('foot') in ('private', 'no'): continue
        if t.get('informal') == 'yes': continue
        if t.get('trail_visibility') in ('bad', 'horrible', 'no'): continue
        fh = OSM_CLASS.get(t.get('highway'))
        if fh is None: continue
        if fh == 7 and t.get('access') not in (None, 'yes', 'permissive', 'destination'): continue
        surf = {'paved': 1, 'asphalt': 1, 'concrete': 1, 'unpaved': 2, 'gravel': 2, 'dirt': 2, 'ground': 2, 'compacted': 2, 'fine_gravel': 2}.get(t.get('surface'), 0)
        name = t.get('name')
        feats.append({'geometry': {'type': 'LineString', 'coordinates': w['coords']}, 'properties': {
            'functionhierarchy': fh, 'surface': surf, 'operationalstatus': 1, 'roadontype': 1,
            'roadnamebase': name, 'roadnametype': None, 'osm': w['id'], 'from': w.get('from'), 'highway': t.get('highway'), 'sac': t.get('sac_scale')}})
    return {'features': feats, 'fetched': d['fetched'], 'osmBase': d.get('osmBase')}

def nearest(g, p):
    if getattr(g, 'tree', None) is None:
        g.tree = STRtree([Point(xy) for xy in g.xy])
    best = int(g.tree.nearest(Point(p)))
    return best, math.dist(g.xy[best], p)

def dijkstra(g, a, b):
    dist, prev, pq = {a: 0}, {}, [(0, a)]
    while pq:
        d, u = heapq.heappop(pq)
        if u == b: break
        if d > dist[u]: continue
        for v, e, rev in g.adj[u]:
            fh = e['props'].get('functionhierarchy')
            nd = d + e['len'] * (10 if g.walk and fh in (2, 3, 4, 5) else 1)
            if nd < dist.get(v, 1e18):
                dist[v] = nd; prev[v] = (u, e, rev); heapq.heappush(pq, (nd, v))
    if b not in dist: raise SystemExit(f'no connected route between waypoints {ll(g.xy[a])} and {ll(g.xy[b])}')
    legs, u = [], b
    while u != a:
        pu, e, rev = prev[u]; legs.append((e, rev)); u = pu
    return legs[::-1]

def stitch(legs):
    pts, parts = [], []
    for e, rev in legs:
        seq = e['pts'][::-1] if rev else e['pts']
        pts += seq if not pts else seq[1:]
        parts.append(e)
    return pts, parts

def coarse(contours):
    """True where the map only has contours 10 m or more apart (west of the ranges)."""
    z = sorted({c['z'] for c in contours})
    return len(z) > 1 and min(b - a for a, b in zip(z, z[1:])) >= 10

def heights(line, contours):
    """Height every 10 m, read between the two nearest contours of different
    height. For coarse contours: a short track can sit between two of them,
    and counting only the ones it crosses would call it flat. Tested on 57
    routes with 2 m contours thinned to 10 m and 20 m: counting crossings gave
    85% and 64% of the real climb, this gave 100% and 101%."""
    by_z = {}
    for c in contours: by_z.setdefault(c['z'], []).append(c['geom'])
    by_z = {z: unary_union(g) for z, g in by_z.items()}
    out = []
    for i in range(int(line.length // 10) + 1):
        p = line.interpolate(i * 10.0)
        (d0, z0), (d1, z1) = sorted((g.distance(p), z) for z, g in by_z.items())[:2]
        out.append((i * 10.0, z0 + (z1 - z0) * d0 / max(d0 + d1, 1e-6)))
    return out

def climb(line, contours, known=None):
    """Climb and descent in metres from the contours the route crosses, or from
    the heights in `known` where the contours are too far apart for that."""
    hits = list(known or [])
    for c in [] if known else contours:
        inter = line.intersection(c['geom'])
        if inter.is_empty: continue
        geoms = getattr(inter, 'geoms', [inter])
        for p in geoms:
            if p.geom_type == 'Point': hits.append((line.project(p), c['z']))
    hits.sort()
    profile = [(round(d), z) for d, z in hits]
    up = down = 0.0
    if len(hits) > 1:
        # Height every 10 m, interpolated between contour crossings, then a
        # running median over 50 m. Mapped tracks and 1:25k contours are both
        # a few metres out, so a track that hugs a slope crosses the same
        # contours back and forth; the median removes that false climbing.
        # Then count changes of 2 m or more from the last turning point.
        L = line.length
        ds = [i * 10.0 for i in range(int(L // 10) + 1)]
        zs_i, j = [], 0
        for d in ds:
            while j < len(hits) - 2 and hits[j + 1][0] < d: j += 1
            (d0, z0), (d1, z1) = hits[j], hits[j + 1]
            if d <= d0: z = z0
            elif d >= d1 and j + 1 == len(hits) - 1: z = z1
            else: z = z0 + (z1 - z0) * (d - d0) / max(d1 - d0, 1e-6)
            zs_i.append(z)
        sm = [sorted(zs_i[max(0, i - 2):i + 3])[len(zs_i[max(0, i - 2):i + 3]) // 2] for i in range(len(zs_i))]
        profile = [(int(ds[i]), round(sm[i])) for i in range(0, len(sm), 3)]
        if (len(sm) - 1) % 3: profile.append((int(ds[-1]), round(sm[-1])))
        ref = sm[0]
        for z in sm[1:]:
            if z >= ref + 2: up += z - ref; ref = z
            elif z <= ref - 2: down += ref - z; ref = z
    zs = [z for _, z in hits]
    # Steepest sustained grade over any 100 m or longer stretch, so a single
    # staircase or a contour bunched against a rock step does not dominate.
    steep = 0.0
    for i, (d0, z0) in enumerate(hits):
        for d1, z1 in hits[i + 1:]:
            if d1 - d0 >= 100:
                steep = max(steep, abs(z1 - z0) / (d1 - d0) * 100)
                break
    return round(up), round(down), round(steep), profile, (round(min(zs)), round(max(zs))) if zs else (None, None)

def difficulty(km, up, steep, surfaces):
    # Judgement call, loosely after the AS 2156.1 walking track grades: grade 1-2
    # flat and short, grade 3 short steep hills, grade 4-5 long steep climbs.
    if up <= 30 and steep < 10 and km <= 3: return 'easy'
    if up >= 150 or steep >= 30 or km > 6: return 'hard'
    return 'moderate'

def tidy_name(base, kind):
    t = (base.title() + ' ' + (kind or '').title()).strip()
    t = t.replace('Ku-Ring-Gai', 'Ku-ring-gai').replace('Kuring-Gai', 'Kuring-gai')
    return t[:2] + t[2].upper() + t[3:] if t.startswith('Mc') and len(t) > 2 else t

STOP_TEXT = {
    'crossing': ('Creek crossing{name}', 'wetland-creek',
                 'Stop here. Torch off, listen a few minutes for calling frogs, then scan the banks, wet rock and pool edges. Crossings rise after rain: never cross a flooded creek.'),
    'waterfall': ('Waterfall{name}', 'wetland-creek',
                  'Plunge pools and wet rock faces: listen first, then scan the spray zone and pool edges. Slippery rock: stay on the track.'),
    'creekside': ('Creekside stretch{name}', 'wetland-creek',
                  'The track runs beside the creek here. Walk slowly, stop at pools and soaks to listen, and scan the leaf litter on the bank. Listen only at soaks; never dig or search them.'),
    'road-crossing': ('Road over a creek{name}', 'wetland-creek',
                      'Slow right down here. Frogs and snakes cross roads near water, most on warm nights after rain. Stop only in a signed car park, never on the road.'),
    # Contours show steep ground, not what it is made of: never name the rock here.
    'rock': ('Steep bank beside the track', 'heath-rock',
             'Steep ground beside the track (from the contours). Where rock shows, scan the faces, crevices and overhang edges by headlamp for geckos and small snakes. Look only: never lift or flip rocks.'),
}
# Tidal water (mangrove or saltmarsh beside the stop): frogs call from fresh
# soaks, not salt water, so these stops point to snakes on the banks instead.
TIDAL_TEXT = {
    'road-crossing': ('Road over a creek{name}',
                      'The creek is tidal and salty here, so do not expect many frogs on this stretch. Slow right down and watch the road for snakes. Stop only in a signed car park, never on the road.'),
    'crossing': ('Tidal creek crossing{name}',
                 'Tidal water with mangroves or saltmarsh beside it. Scan the banks and the mangrove edge for snakes, and keep frog listening for fresh soaks and side gullies above the tide. Watch the tide: never cross when the water is up.'),
    'creekside': ('Tidal creek edge{name}',
                  'The track runs beside tidal water here. Walk slowly and scan the banks, mangrove edge and leaf litter for snakes. Frogs call from fresh soaks above the tide, not the salt water.'),
}
# Queensland from Gladstone north: the government says no waterway there is crocodile
# free and to stay more than 5 m from the edge, so a stop never sends anyone to the water.
CROC_SOUTH = -24.2
CROC_TEXT = {
    'crossing': 'Crocodile country: do not stop at the water or wade in. Listen for calling frogs from the track before and after the crossing, more than 5 m back, and scan trunks and low leaves there. Never cross a flooded creek.',
    'waterfall': 'Crocodile country: keep out of the water and stay more than 5 m from the pool. Listen from the track or lookout, then scan the leaves and rock beside the track.',
    'creekside': 'The track runs beside the creek here, and this is crocodile country. Stay on the track, keep moving and never go down to the bank. Listen as you walk, and scan trunks and low leaves on the side away from the water.',
}
STOP_RANK = {'road-crossing': 0, 'crossing': 0, 'waterfall': 1, 'note': 2, 'creekside': 3, 'rock': 4}

def find_stops(line, creeks, falls, contours, ctree, max_stops=8, cruise=False, saline=None):
    """Microhabitat stops along a walking route, from mapped data only:
    creek crossings (route meets a mapped watercourse), waterfalls (mapped
    hydro points within 40 m), creekside stretches (100 m or more within 30 m
    of a watercourse) and rock walls (12 m or more of height inside 25 m of
    the track, which on Sydney sandstone means cliff lines and ledges)."""
    L = line.length
    found = []
    for c in creeks:
        inter = line.intersection(c['geom'])
        if inter.is_empty: continue
        for pt in getattr(inter, 'geoms', [inter]):
            if pt.geom_type == 'Point': found.append(('road-crossing' if cruise else 'crossing', line.project(pt), c['name']))
    if cruise:
        found.sort(key=lambda x: x[1])
        kept = []
        for k, d, name in found:
            if all(abs(d - kd) >= 300 for _, kd, _ in kept): kept.append((k, d, name))
        found = kept[:max_stops]
        def road_text(d):
            tidal = saline is not None and not saline.is_empty and saline.distance(line.interpolate(d)) <= TIDAL_M
            return TIDAL_TEXT['road-crossing'][1] if tidal else STOP_TEXT['road-crossing'][2]
        return [{'kind': k, 'd': d, 'title': STOP_TEXT[k][0].format(name=f': {name}' if name else ''), 'habitat': STOP_TEXT[k][1], 'text': road_text(d)} for k, d, name in found]
    for f in falls:
        if line.distance(f['geom']) <= 40: found.append(('waterfall', line.project(f['geom']), f['name']))
    # creekside runs, sampled every 20 m
    run_start, run_name = None, ''
    d = 0.0
    while d <= L + 20:
        near = None
        if d <= L:
            pt = line.interpolate(d)
            for c in creeks:
                if c['geom'].distance(pt) <= 30: near = c; break
        if near is not None and run_start is None: run_start, run_name = d, near['name']
        if near is None and run_start is not None:
            if d - run_start >= 100: found.append(('creekside', (run_start + d) / 2, run_name))
            run_start = None
        d += 20
    # rock walls: height range of contours within 25 m of a sample point
    d, last_rock = 0.0, -1e9
    while d <= L:
        pt = line.interpolate(d)
        circle = pt.buffer(25)
        zs = [contours[i]['z'] for i in ctree.query(circle) if contours[i]['geom'].intersects(circle)]
        if zs and max(zs) - min(zs) >= 12 and d - last_rock > 150:
            found.append(('rock', d, '')); last_rock = d
        d += 20
    # one stop per 120 m, most useful kind wins
    found.sort(key=lambda x: (STOP_RANK[x[0]], x[1]))
    kept = []
    for k, d, name in found:
        if all(abs(d - kd) >= 120 for _, kd, _ in kept): kept.append((k, d, name))
    kept = sorted(sorted(kept, key=lambda x: STOP_RANK[x[0]])[:max_stops], key=lambda x: x[1])
    out = []
    for k, d, name in kept:
        title, habitat, text = STOP_TEXT[k]
        if k in TIDAL_TEXT and saline is not None and not saline.is_empty and saline.distance(line.interpolate(d)) <= TIDAL_M:
            title, text = TIDAL_TEXT[k]
        if k in CROC_TEXT and ll(line.coords[0])[1] > CROC_SOUTH:
            text = CROC_TEXT[k]
        out.append({'kind': k, 'd': d, 'title': title.format(name=f': {name}' if name else ''), 'habitat': habitat, 'text': text})
    return out

LIKE_W = {'likely': 3, 'possible': 2, 'occasional': 1}

def habitat_weights(spot):
    """How much each habitat zone is worth for this spot's night targets
    (likely 3, possible 2, occasional 1; dusk targets do not count). A
    judgement call for ranking track stretches, not a probability."""
    w = {}
    for z in spot['zones']:
        for t in z['targets']:
            if t['group'] == 'dusk': continue
            w[z['habitat']] = w.get(z['habitat'], 0) + LIKE_W[t['likelihood']]
    top = max(w.values()) if w else 1
    return {k: v / top for k, v in w.items()}

def best_habitat_end(g, start, budget, edge_value):
    """Out-and-back end point within budget metres of start whose path collects
    the most habitat value. Shortest-path tree from the start, so the route is
    the direct way there along mapped tracks."""
    dist, score, pq = {start: 0.0}, {start: 0.0}, [(0.0, start)]
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist[u]: continue
        for v, e, _ in g.adj[u]:
            val = edge_value(e)
            if val is None: continue
            nd = d + e['len']
            if nd > budget: continue
            if nd < dist.get(v, 1e18):
                dist[v] = nd; score[v] = score[u] + val * e['len']; heapq.heappush(pq, (nd, v))
    best = max(score, key=lambda n: score[n])
    return best, score[best], dist[best]

CLOSED = []  # metric buffers of road stretches shut to cars at night (behind a locked gate)

def load_closed(entries):
    """Road stretches behind a gate that locks at night: from the gate along the
    named road toward the 'beyond' point. Walking there after close is fine
    (Lucas, 19 Dec); every other road with cars on it is open road."""
    for e in entries:
        bx = e['bbox']
        roads = query(ROADS, bx, f"roadnamebase='{e['road']}'", 'roadnamebase,functionhierarchy', f"closed_{e['road'].replace(' ', '_')}_{'_'.join(map(str, bx))}.json")
        lines = [LineString([m(c) for c in ln]) for f in roads['features'] for ln in lines_of(f) if len(ln) > 1]
        merged = linemerge(unary_union(lines))
        parts = [merged] if merged.geom_type == 'LineString' else list(merged.geoms)
        gate, beyond = Point(m(e['gate'])), Point(m(e['beyond']))
        # A map can hold the same road twice (Lake Morris Road), which cuts the joined
        # line into scraps, so each line as mapped is a candidate too: of those at
        # the gate, take the one that gets nearest the far point.
        near = [l for l in parts + lines if l.distance(gate) <= 30]
        ln = min(near or parts, key=lambda l: l.distance(beyond) if near else l.distance(gate))
        if ln.distance(gate) > 30: raise SystemExit(f"closedAtNight: gate is {ln.distance(gate):.0f} m from {e['road']}")
        g, b = ln.project(gate), ln.project(beyond)
        piece = substring(ln, g, ln.length) if b > g else substring(ln, 0, g)
        CLOSED.append(piece.buffer(15))

def open_road(parts):
    """Metres of the route on roads open to cars at night: (main roads 2-5, streets 6-7)."""
    main_m = street_m = 0.0
    for e in parts:
        fh = e['props'].get('functionhierarchy')
        if fh not in (2, 3, 4, 5, 6, 7): continue
        mid = LineString(e['pts']).interpolate(0.5, normalized=True)
        if any(c.contains(mid) for c in CLOSED): continue
        if fh in (2, 3, 4, 5): main_m += e['len']
        else: street_m += e['len']
    return main_m, street_m

NEVER_WALK = {'MCCARRS CREEK'}  # no verge, 80 km/h: never a walk-in (project rule)

def after_gate(spot, spots, access, extra=()):
    """For a spot whose own parking is behind a gate that locks: the legal
    parking outside the gate with the shortest real walk to the trackhead,
    along mapped tracks and roads (never a never-walk road). The app draws it
    as a second parking pin and a dotted walk-in line."""
    if not spot['parking'].get('insideGate') or spot['parking'].get('noWalkIn'): return None
    acc = {a['id']: a for a in access}
    target = (spot['parking']['lng'], spot['parking']['lat'])
    cands, seen = [], set()
    # Hand-checked pull-offs from recipes.json first, for this spot's access record.
    for pk in extra:
        if pk.get('accessId') == spot['accessId'] and math.dist(m((pk['lng'], pk['lat'])), m(target)) <= 7000:
            cands.append(pk); seen.add((round(pk['lat'], 4), round(pk['lng'], 4)))
    for s in spots.values():
        pk = s['parking']
        a = acc.get(s['accessId'])
        if pk.get('insideGate') or s.get('openHoursOnly') or not a or not a['nightWalkInLegal']: continue
        key = (round(pk['lat'], 4), round(pk['lng'], 4))
        if key in seen: continue
        if math.dist(m((pk['lng'], pk['lat'])), m(target)) > 7000: continue
        seen.add(key); cands.append(pk)
    best = None
    for pk in cands:
        a_ll = (pk['lng'], pk['lat'])
        lo, hi = min(a_ll[0], target[0]) - 0.01, max(a_ll[0], target[0]) + 0.01
        la, ha = min(a_ll[1], target[1]) - 0.01, max(a_ll[1], target[1]) + 0.01
        bbox = [round(lo, 4), round(la, 4), round(hi, 4), round(ha, 4)]
        roads = query(ROADS, bbox, '1=1', 'functionhierarchy,surface,operationalstatus,roadontype,roadnamebase,roadnametype', f"roads_{'_'.join(map(str, bbox))}.json")
        feats = [f for f in roads['features'] if (f['properties'].get('roadnamebase') or '') not in NEVER_WALK]
        g = build_graph(feats, {9, 8, 6, 7, 11, 2, 3, 4, 5})
        g.walk = False  # plain shortest walk: the gate roads are the way in
        s0, d0 = nearest(g, m(a_ll)); s1, d1 = nearest(g, m(target))
        if d0 > 150 or d1 > 150: continue
        try:
            pts, parts = stitch(dijkstra(g, s0, s1))
        except SystemExit:
            continue
        km = (LineString(pts).length + d0 + d1) / 1000
        main_m, street_m = open_road(parts)
        open_m = main_m + street_m
        cost = km + 4 * open_m / 1000  # each metre on an open road counts as 5 metres of walk
        if best is None or cost < best['_cost']:
            path = [[round(ll(q)[1], 5), round(ll(q)[0], 5)] for q in [m(a_ll)] + pts + [m(target)]]
            best = {'parking': {k: pk[k] for k in ('name', 'lat', 'lng', 'unconfirmed', 'note', 'confirmedBy') if k in pk}, 'lengthKm': round(km, 1), 'path': path,
                    'openRoadM': int(round(open_m / 10) * 10), '_cost': cost}
            if pk.get('sources'): best['sources'] = pk['sources']
    if best:
        best.pop('_cost')
        print(f"{spot['id']}: after the gate, park at {best['parking']['name']}, walk {best['lengthKm']} km, {best['openRoadM']} m on open road")
    else: print(f"{spot['id']}: after the gate, no outside parking found within 7 km")
    return best

def main():
    global KX
    recipes = json.load(open(RECIPES))
    bands = states.bands([o['waypoints'][0] for r in recipes['routes'] for o in r['options']], lambda w: (w[1], w[0]), LAT0)
    if len(bands) > 1: raise SystemExit(f'These routes are too far apart for one scale: build {len(bands)} recipe files, one for each of latitude {[b[0] for b in bands]}')
    if bands: KX = 111320 * math.cos(math.radians(bands[0][0]))
    spots = {s['id']: s for s in json.load(open(os.path.join(ROOT, 'data/spots.json')))['spots']}
    # The built map keeps bushland in tiles, with an empty bushland.json beside them.
    bush_files = [os.path.join(ROOT, 'data/habitat/bushland.json'), *sorted(glob.glob(os.path.join(ROOT, 'data/habitat/bushland/*.json')))]
    bush = shape({'type': 'GeometryCollection', 'geometries': [f['geometry'] for p in bush_files for f in json.load(open(p))['features']]})
    bush_m = unary_union([g for g in getattr(bush, 'geoms', [bush])])
    from shapely import affinity
    bush_m = affinity.scale(bush_m, xfact=KX, yfact=KY, origin=(0, 0)).buffer(12)
    access = json.load(open(os.path.join(ROOT, 'data/access.json')))['access']
    zone_tiles = json.load(open(os.path.join(ROOT, 'data/habitat/index.json')))['tiles']
    all_zones = []
    for t in zone_tiles:
        for f in json.load(open(os.path.join(ROOT, f'data/habitat/zones/{t}.json')))['features']:
            g = shape(f['geometry'])
            if 'z' not in f['properties']: continue  # park-fill shapes with no zone
            all_zones.append((g, g.bounds, f['properties']['z']))
    load_closed(recipes.get('closedAtNight', []))
    out = []
    for r in recipes['routes']:
        spot = spots[r['spotId']]
        pts_all = [w for o in r['options'] for w in o['waypoints']]
        lo = min(p[0] for p in pts_all) - 0.006; hi = max(p[0] for p in pts_all) + 0.006
        la = min(p[1] for p in pts_all) - 0.006; ha = max(p[1] for p in pts_all) + 0.006
        bbox = [round(lo, 4), round(la, 4), round(hi, 4), round(ha, 4)]
        key = '_'.join(map(str, bbox))
        osm = osm_features(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cache', 'osm', r['spotId'] + '.json'))
        roads = query(ROADS, bbox, '1=1', 'functionhierarchy,surface,operationalstatus,roadontype,roadnamebase,roadnametype', f'roads_{key}.json')
        cont = query(CONTOURS, bbox, '1=1', 'elevation', f'contours_{key}.json')
        contours = [{'z': f['properties']['elevation'], 'geom': LineString([m(c) for c in line])}
                    for f in cont['features'] for line in lines_of(f) if len(line) > 1]
        ctree = STRtree([c['geom'] for c in contours])
        hl = query(WATER + '/5', bbox, 'classsubtype=1', 'hydroname,hydronametype,perenniality', f'hydroline_{key}.json')
        creeks = [{'name': tidy_name(f['properties']['hydroname'], f['properties'].get('hydronametype')) if f['properties'].get('hydroname') else '',
                   'geom': LineString([m(c) for c in line])} for f in hl['features'] for line in lines_of(f) if len(line) > 1]
        hp = query(WATER + '/1', bbox, 'ancillaryhydrotype=6', 'generalname,ancillaryhydrotype', f'falls_{key}.json')
        falls = [{'name': (f['properties'].get('generalname') or '').title(), 'geom': Point(m(f['geometry']['coordinates']))} for f in hp['features'] if f['geometry']]
        sal = query(VEG, bbox, "StateForm='Saline Wetlands'", 'OBJECTID,StateForm', f'saline_{key}.json')
        saline = unary_union([affinity.scale(shape(f['geometry']), xfact=KX, yfact=KY, origin=(0, 0)).buffer(0)
                              for f in sal['features'] if f['geometry']]) if sal['features'] else None
        # habitat zones touching the bbox, for the habitat mix along the route
        from shapely.geometry import box as _box
        bush_local = bush_m.intersection(_box(lo * KX, la * KY, hi * KX, ha * KY))
        zpolys = []
        for g, b, z in all_zones:
            if b[2] < lo or b[0] > hi or b[3] < la or b[1] > ha: continue
            zpolys.append((affinity.scale(g, xfact=KX, yfact=KY, origin=(0, 0)), z))
        ztree = STRtree([p for p, _ in zpolys])
        # NPWS estate: every park on a route needs an access record.
        est = query(ESTATE, bbox, '1=1', 'NAME,NAME_SHORT,TYPE', f'estate_{key}.json')
        parks = []
        for f in est['features']:
            if not f['geometry']: continue
            g = affinity.scale(shape(f['geometry']), xfact=KX, yfact=KY, origin=(0, 0))
            parks.append((f['properties']['NAME'], g))
        if parks:  # NPWS estate is public land too, even where the bushland layer has a gap (cleared easements, rock)
            bush_local = unary_union([bush_local] + [pg.buffer(5) for _, pg in parks])
        park = m((spot['parking']['lng'], spot['parking']['lat']))
        options, used, other_maps = [], set(), set()
        auto = []
        main_opt = next((o for o in r['options'] if o['mode'] == 'walk' and o['pick'] == 'main'), None)
        if main_opt and not any(o['pick'] == 'habitat' for o in r['options']) and not r.get('noBestHabitat'):
            weights = habitat_weights(spot)
            gb = build_graph(roads['features'], {9, 8, 6, 7, 11})
            from shapely.geometry import box as _b2
            ev_cache = {}
            def edge_value(e):
                k = id(e)
                if k in ev_cache: return ev_cache[k]
                fh = e['props'].get('functionhierarchy')
                seg = LineString(e['pts'])
                val = 0.0
                if fh in (2, 3, 4, 5, 6, 7):
                    # A road open to cars at night is never part of a herping route;
                    # only a stretch behind a locked gate is (closedAtNight).
                    mid = seg.interpolate(0.5, normalized=True)
                    if not any(c.contains(mid) for c in CLOSED):
                        ev_cache[k] = None
                        return None
                if fh in (8, 9):
                    if seg.difference(bush_local).length > 0.5 * e['len']:
                        val = 0.0  # off public land: worth nothing (and the run check limits it to short links)
                    else:
                        mid = seg.interpolate(0.5, normalized=True)
                        for i in ztree.query(mid.buffer(10)):
                            if zpolys[i][0].distance(mid) <= 10: val = weights.get(zpolys[i][1], 0.0); break
                        if any(c['geom'].distance(mid) <= 30 for c in creeks): val = (val or 0.0) + 0.5
                        for name, pg in parks:
                            if pg.contains(mid):
                                rec = next((a for a in access if a['name'].lower().startswith(re.sub(r' cca zone \d+| \(cape york peninsula aboriginal land\)', '', name.lower()).replace(' national park', '')) and a['closure'] != 'vehicle-gate'), None)
                                if rec is None: val = None
                                break
                ev_cache[k] = val
                return val
            s0, _ = nearest(gb, m(main_opt['waypoints'][0]))
            budget = r.get('bestHabitatBudgetM', 1500)
            end, sc, dd = best_habitat_end(gb, s0, budget, edge_value)
            print(f"{r['spotId']}: best-habitat end {dd:.0f} m, score {sc:.0f}, start snap {_:.0f} m")
            if dd > 300:
                auto.append({'id': 'best-habitat', 'label': 'Best habitat', 'mode': 'walk', 'pick': 'habitat', 'auto': True, 'level': main_opt.get('level'),
                             'waypoints': [main_opt['waypoints'][0], list(ll(gb.xy[end]))],
                             'summary': f'Built for herping: the stretch of mapped track within {budget / 1000:g} km of the start that passes the most habitat suited to this spot\'s night targets, there and back.'})
        def build_option(o):
                allowed = {9, 8, 6, 7, 11, 2, 3, 4, 5} if o['mode'] == 'walk' else {1, 2, 3, 4, 5, 6, 7, 11}
                if o.get('trackIsRoad'): allowed = allowed | {8}  # a public road the maps class as a track: the recipe says who says it is public
                src = o.get('source', 'nsw')
                if src == 'osm' and not osm: raise SystemExit(f"{r['spotId']}/{o['id']}: no OSM cache, run the fetch job")
                g = build_graph((osm if src == 'osm' else roads)['features'], allowed)
                used.add(src)
                g.walk = o['mode'] == 'walk'
                wps = [m(w) for w in o['waypoints']]
                ids = []
                for w in wps:
                    n, d = nearest(g, w)
                    if d > (120 if not ids else 60): raise SystemExit(f"{r['spotId']}/{o['id']}: waypoint {ll(w)} is {d:.0f} m from any mapped track")
                    ids.append(n)
                legs = []
                for a, b in zip(ids, ids[1:]): legs += dijkstra(g, a, b)
                pts, parts = stitch(legs)
                other_maps.update((x['sourceUrl'], x['source'], x['licence']) for e in parts for x in [e['props'].get('from')] if x)
                line = LineString(pts)
                if o.get('cutAtM'):  # turn-back point part way along a longer track
                    line = substring(line, 0, o['cutAtM'])
                    pts = list(line.coords)
                one_way = line.length
                start_gap = math.dist(pts[0], park) if not o.get('parking') else math.dist(pts[0], m((o['parking']['lng'], o['parking']['lat'])))
                leg = None
                if o.get('accessLeg') and o['mode'] == 'walk':
                    # The herping walk starts at a gate; reaching it from the car is
                    # a separate access leg, drawn dotted, with its open-road metres.
                    pk = m((o['parking']['lng'], o['parking']['lat']))
                    a0, ad = nearest(g, pk)
                    apts, aparts = stitch(dijkstra(g, a0, ids[0])) if a0 != ids[0] else ([g.xy[a0]], [])
                    alen = LineString([pk] + apts).length if len(apts) > 0 else ad
                    if alen > 800: raise SystemExit(f"{r['spotId']}/{o['id']}: access leg {alen:.0f} m is too long")
                    amain, astreet = open_road(aparts)
                    anames = []
                    for e in aparts:
                        nm = e['props'].get('roadnamebase')
                        if nm and e['props'].get('functionhierarchy') in (2, 3, 4, 5, 6, 7):
                            full = tidy_name(nm, e['props'].get('roadnametype'))
                            if full not in anames: anames.append(full)
                    leg = {'lengthKm': round(alen / 1000, 2), 'openRoadM': int(round((amain + astreet) / 10) * 10), 'roads': anames,
                              'path': [[round(ll(q)[1], 5), round(ll(q)[0], 5)] for q in [pk] + apts]}
                    start_gap = 0
                if o['mode'] == 'walk' and start_gap > 250: raise SystemExit(f"{r['spotId']}/{o['id']}: route starts {start_gap:.0f} m from parking")
                # public land check for walking stretches
                off = 0.0
                # Roads open to cars at night. Only a stretch behind a gate that locks
                # (recipes closedAtNight) is walkable road (Lucas, 23 Dec: never walk
                # the open part of West Head Rd).
                busy, streets = open_road(parts)
                if o['mode'] == 'walk' and busy > 100 and o.get('openRoadOk'):
                    print(f"FLAG {r['spotId']}/{o['id']}: {busy:.0f} m on a main road, allowed: {o['openRoadOk']}")
                # Lucas, 1 Jan 2027: a short way along the road is fine where the bush is worth it, said on the page
                if o['mode'] == 'walk' and busy > (300 if o.get('openRoadOk') else 100):
                    raise SystemExit(f"{r['spotId']}/{o['id']}: {busy:.0f} m of the walk is along a main road open to night traffic")
                if o.get('auto') and streets > 200:
                    raise SystemExit(f"{r['spotId']}/{o['id']}: {streets:.0f} m along streets open to traffic")
                if o['mode'] == 'walk' and streets > 400:
                    print(f"FLAG {r['spotId']}/{o['id']}: {streets:.0f} m along streets open to traffic")
                if o['mode'] == 'walk':
                    # Runs of consecutive track pieces off public bushland. A run
                    # ends at a public road or when the track is back on bushland.
                    run, run_at = 0.0, None
                    for e in parts:
                        fh = e['props'].get('functionhierarchy')
                        if fh in (2, 3, 4, 5, 6, 7, 11):  # public road or laneway: verge and footpath
                            run = 0.0; continue
                        seg = LineString(e['pts'])
                        outside = seg.difference(bush_local).length
                        off += outside
                        if outside < 0.5:
                            run = 0.0; continue
                        if run == 0.0: run_pieces = []
                        run += outside; run_at = run_at if run > outside else seg.coords[0]
                        run_pieces.append(seg)
                        if run > LINK_MAX_M and not o.get('allowOffBushland') and not run_is_public(run_pieces):
                            raise SystemExit(f"{r['spotId']}/{o['id']}: {run:.0f} m of {CLASS.get(fh, fh)} in a row lies off public bushland, from {ll(run_at)}")
                crossed = []
                for name, pg in parks:
                    inside = line.intersection(pg).length
                    if inside < 30: continue
                    crossed.append(name)
                    rec = next((a for a in access if a['name'].lower().startswith(re.sub(r' cca zone \d+| \(cape york peninsula aboriginal land\)', '', name.lower()).replace(' national park', '')) and a['closure'] != 'vehicle-gate'), None)
                    # A park whose only record is a gate for cars: people can still walk in, and the page says when the gate locks.
                    rec = rec or next((a for a in access if a['name'].lower() == name.lower() and a['closure'] == 'vehicle-gate' and a['nightWalkInLegal']), None)
                    if rec is None:
                        raise SystemExit(f"{r['spotId']}/{o['id']}: route crosses {name}, which has no access record")
                    # Walks may enter a park that closes at night (Lucas, 22 Dec): the app
                    # shows a closing-time warning from the access record.
                    legal = True if o['mode'] == 'walk' else rec['roadCruiseLegal']
                    if not legal:
                        raise SystemExit(f"{r['spotId']}/{o['id']}: {inside:.0f} m inside {name}, closed to night {'walk-ins' if o['mode'] == 'walk' else 'cruising'} ({rec['id']})")
                up, down, steep, profile, (zmin, zmax) = climb(line, [contours[i] for i in ctree.query(line)], heights(line, contours) if coarse(contours) else None)
                back = o.get('return', 'same-way')
                if back == 'same-way':
                    total_km = 2 * one_way / 1000; total_up = up + down
                else:
                    total_km = one_way / 1000; total_up = up
                # habitat mix: sample every 20 m
                mix, n, samples = {}, 0, []
                d = 0.0
                while d <= one_way:
                    p = line.interpolate(d); n += 1
                    hit = 'none'
                    for i in ztree.query(p.buffer(10)):
                        if zpolys[i][0].distance(p) <= 10: hit = zpolys[i][1]; break
                    mix[hit] = mix.get(hit, 0) + 1
                    samples.append((d, hit))
                    d += 20
                mix = {k: round(v * 100 / n) for k, v in sorted(mix.items(), key=lambda kv: -kv[1])}
                surfaces = {}
                for e in parts:
                    fh = e['props'].get('functionhierarchy')
                    label = CLASS.get(fh, 'road') if o['mode'] == 'walk' else SURFACE.get(e['props'].get('surface'), 'unknown') + ' road'
                    surfaces[label] = surfaces.get(label, 0) + e['len']
                surf = {k: round(v * 100 / one_way) for k, v in sorted(surfaces.items(), key=lambda kv: -kv[1])}
                # A recipe's own level wins: the land manager's word, or a
                # surface the climb and length can't show.
                level = o.get('level') or (difficulty(total_km, total_up, steep, surf) if o['mode'] == 'walk' else 'easy')
                names = []
                for e in parts:
                    nm = e['props'].get('roadnamebase')
                    if nm:
                        full = nm if e['props'].get('osm') else tidy_name(nm, e['props'].get('roadnametype'))
                        if full not in names: names.append(full)
                coords = [[round(c[1], 5), round(c[0], 5)] for c in (ll(p) for p in line.simplify(3).coords)]
                opt = {
                    'id': o['id'], 'label': o['label'], 'mode': o['mode'], 'pick': o.get('pick', 'main'),
                    'summary': o['summary'], 'return': back,
                    'lengthKm': round(total_km, 1), 'climbM': total_up, 'steepestPct': steep,
                    'heightRangeM': [zmin, zmax] if zmin is not None else None,
                    'level': level, 'surface': surf, 'habitatMix': mix,
                    'mappedNames': names, 'parks': crossed, 'path': coords,
                    'profile': [[dd, z] for dd, z in profile][:400]
                }
                if o.get('parking'): opt['parking'] = o['parking']
                if leg: opt['accessLeg'] = leg
                if o.get('nearbySpotId'): opt['nearbySpotId'] = o['nearbySpotId']
                stops = []
                stops = find_stops(line, creeks, falls, contours, ctree, cruise=o['mode'] == 'cruise', saline=saline)
                if r.get('noRockStops'): stops = [s for s in stops if s['kind'] != 'rock']  # steep contours that are dunes or banks, not rock (reason in the recipe)
                for st in o.get('stops', []):  # hand-written notes, e.g. where to turn back
                    if 'near' in st:  # [lng, lat] the source publishes: the stop sits on the track beside it
                        there = Point(m(st['near'])); want = line.project(there)
                        if line.distance(there) > SITE_M: raise SystemExit(f"{r['spotId']}/{o['id']}: {st['title']} is {line.distance(there):.0f} m from the track")
                    else: want = min(st['atM'], one_way) if 'atM' in st else st['atFrac'] * one_way
                    stops.append({'kind': st.get('kind', 'note'), 'd': want, 'title': st['title'], 'habitat': st['habitat'], 'text': st['text'], **({'source': st['source']} if 'source' in st else {})})
                if o['mode'] == 'walk' and not [s for s in stops if s['kind'] not in ('note', 'site')] and samples:
                    # No mapped water or rock: one stop in the middle, in whatever
                    # habitat the map shows there.
                    zd = min(samples, key=lambda x: abs(x[0] - one_way / 2))
                    z = zd[1] if zd[1] != 'none' else 'woodland-ridge'
                    znames = {'wet-forest-gully': 'Wet forest', 'woodland-ridge': 'Woodland on the ridge', 'heath-rock': 'Heath and rock', 'wetland-creek': 'Wetland', 'grassy-woodland': 'Grassy woodland', 'mallee-woodland': 'Mallee and dry woodland', 'saltbush-mulga': 'Saltbush and mulga', 'spinifex': 'Spinifex'}
                    stops.append({'kind': 'habitat', 'd': zd[0], 'title': znames[z], 'habitat': z,
                                  'text': 'No creek or rock wall is mapped on this stretch. Walk the track edges slowly for snakes crossing, and scan any rock outcrops and fallen timber by headlamp without moving them.'})
                stops.sort(key=lambda s: s['d'])
                if stops:
                    opt['stops'] = []
                    for i, st in enumerate(stops):
                        lat_lng = ll(line.interpolate(st['d']).coords[0])
                        opt['stops'].append({'n': i + 1, 'kind': st['kind'], 'title': st['title'], 'at': [round(lat_lng[1], 5), round(lat_lng[0], 5)], 'habitat': st['habitat'], 'text': st['text'], **({'source': st['source']} if 'source' in st else {})})
                print(f"{r['spotId']}/{o['id']}: stops {[s['kind'] for s in opt.get('stops', [])]} main-road {busy:.0f} m, {opt['lengthKm']} km, climb {total_up} m, steepest {steep}%, {level}, mix {mix}, off-bushland links {off:.0f} m")
                return opt
        for o in r['options'] + auto:
            if o.get('auto'):
                try:
                    opt = build_option(o)
                except SystemExit as err:
                    print(f"{r['spotId']}/{o['id']}: skipped ({err})"); continue
                same = next((x for x in options if x['path'] == opt['path']), None)
                if same:
                    print(f"{r['spotId']}/{o['id']}: same as {same['id']}, skipped"); continue
                options.append(opt); continue
            options.append(build_option(o))

        sources = []
        if 'osm' in used:
            sources.append({'url': 'https://www.openstreetmap.org/copyright', 'title': f"OpenStreetMap contributors, ODbL, via {osm['osmBase']}: tracks and roads. Ways closed to walkers excluded.", 'checked': osm['fetched']})
        sources += [{'url': url, 'title': f'{name}: track OpenStreetMap does not have. {licence}.', 'checked': osm['fetched']} for url, name, licence in sorted(other_maps)]
        state = states.state_of(*pts_all[0])
        maps = MAPS if state == 'NSW' else states.adapter(state).SOURCES
        if 'nsw' in used: sources.append({**maps['roads'], 'checked': TODAY})
        sources += [{**maps['water'], 'checked': TODAY}, {**maps['contours'], 'checked': TODAY}]
        rec = {'id': r['spotId'], 'options': options, 'sources': sources}
        ag = after_gate(spot, spots, access, recipes.get('outsideParking', []))
        if ag: rec['afterGate'] = ag
        out.append(rec)
    for sid, why in recipes.get('notMapped', {}).items():
        out.append({'id': sid, 'options': [], 'notMapped': why, 'sources': [
            {'url': ROADS, 'title': 'NSW Spatial Services, NSW Transport Theme: Road Segment (checked, track not mapped). CC BY.', 'checked': TODAY}]})
    json.dump({'schemaVersion': 1, 'built': TODAY, 'routes': out}, open(OUT, 'w'), separators=(',', ':'))

main()
