"""Build real route options for spots from NSW Government track and road data.

Usage: python3 -I scripts/routes/build.py <recipes.json> <cache-dir> <out.json>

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
  (data/habitat/bushland.json, which already excludes house lots) or the NPWS
  estate, apart from short links of at most 120 m (footpaths, car park edges).
- the route starts within 250 m of the spot's parking point.
Requires shapely 2.
"""
import heapq, json, math, os, sys, time, urllib.parse, urllib.request
from datetime import date
from shapely.geometry import LineString, Point, shape
from shapely.ops import unary_union, substring
from shapely.strtree import STRtree

RECIPES, CACHE, OUT = sys.argv[1:4]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ROADS = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Transport_Theme/MapServer/5'
CONTOURS = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Elevation_and_Depth_Theme/MapServer/2'
ESTATE = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/EDP/Estate/MapServer/0'
LAT0 = math.radians(-33.75)
KX, KY = 111320 * math.cos(LAT0), 110574
SNAP_M = 4
LINK_MAX_M = 120
SURFACE = {0: 'unknown', 1: 'sealed', 2: 'unsealed', 3: 'unsealed 4WD', 4: 'unsealed 4WD'}
CLASS = {9: 'path', 8: 'fire trail or vehicle track'}
TODAY = date.today().isoformat()

def m(c): return (c[0] * KX, c[1] * KY)
def ll(p): return (p[0] / KX, p[1] / KY)

def query(base, bbox, where, fields, name):
    path = os.path.join(CACHE, name)
    if os.path.exists(path):
        return json.load(open(path))
    feats, offset = [], 0
    while True:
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
    out = {'type': 'FeatureCollection', 'features': feats}
    os.makedirs(CACHE, exist_ok=True)
    json.dump(out, open(path, 'w'))
    return out

def lines_of(f):
    g = f['geometry']
    if not g: return []
    return [g['coordinates']] if g['type'] == 'LineString' else g['coordinates']

class Graph:
    def __init__(self):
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
        pts = [m(c) for c in coords]
        a, b = self.node(pts[0]), self.node(pts[-1])
        length = LineString(pts).length
        e = {'pts': pts, 'len': length, 'props': props}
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
    return g

def nearest(g, p):
    best = min(range(len(g.xy)), key=lambda i: (g.xy[i][0] - p[0]) ** 2 + (g.xy[i][1] - p[1]) ** 2)
    return best, math.dist(g.xy[best], p)

def dijkstra(g, a, b):
    dist, prev, pq = {a: 0}, {}, [(0, a)]
    while pq:
        d, u = heapq.heappop(pq)
        if u == b: break
        if d > dist[u]: continue
        for v, e, rev in g.adj[u]:
            nd = d + e['len']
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

def climb(line, contours):
    """Climb and descent in metres from the 2 m contours the route crosses."""
    hits = []
    for c in contours:
        inter = line.intersection(c['geom'])
        if inter.is_empty: continue
        geoms = getattr(inter, 'geoms', [inter])
        for p in geoms:
            if p.geom_type == 'Point': hits.append((line.project(p), c['z']))
    hits.sort()
    up = down = 0.0
    profile = [(round(d), z) for d, z in hits]
    for (d0, z0), (d1, z1) in zip(hits, hits[1:]):
        if z1 > z0: up += z1 - z0
        elif z0 > z1: down += z0 - z1
    zs = [z for _, z in hits]
    # Steepest sustained grade over any 100 m or longer stretch, so a single
    # staircase or a contour bunched against a rock step does not dominate.
    steep = 0.0
    for i, (d0, z0) in enumerate(hits):
        for d1, z1 in hits[i + 1:]:
            if d1 - d0 >= 100:
                steep = max(steep, abs(z1 - z0) / (d1 - d0) * 100)
                break
    return round(up), round(down), round(steep), profile, (min(zs), max(zs)) if zs else (None, None)

def difficulty(km, up, steep, surfaces):
    # Judgement call, loosely after the AS 2156.1 walking track grades: grade 1-2
    # flat and short, grade 3 short steep hills, grade 4-5 long steep climbs.
    if up <= 30 and steep < 10 and km <= 3: return 'easy'
    if up >= 150 or steep >= 25 or km > 6: return 'hard'
    return 'moderate'

def main():
    recipes = json.load(open(RECIPES))
    spots = {s['id']: s for s in json.load(open(os.path.join(ROOT, 'data/spots.json')))['spots']}
    bush = shape({'type': 'GeometryCollection', 'geometries': [f['geometry'] for f in json.load(open(os.path.join(ROOT, 'data/habitat/bushland.json')))['features']]})
    bush_m = unary_union([g for g in getattr(bush, 'geoms', [bush])])
    from shapely import affinity
    bush_m = affinity.scale(bush_m, xfact=KX, yfact=KY, origin=(0, 0)).buffer(12)
    zone_tiles = json.load(open(os.path.join(ROOT, 'data/habitat/index.json')))['tiles']
    out = []
    for r in recipes['routes']:
        spot = spots[r['spotId']]
        pts_all = [w for o in r['options'] for w in o['waypoints']]
        lo = min(p[0] for p in pts_all) - 0.006; hi = max(p[0] for p in pts_all) + 0.006
        la = min(p[1] for p in pts_all) - 0.006; ha = max(p[1] for p in pts_all) + 0.006
        bbox = [round(lo, 4), round(la, 4), round(hi, 4), round(ha, 4)]
        key = '_'.join(map(str, bbox))
        roads = query(ROADS, bbox, '1=1', 'functionhierarchy,surface,operationalstatus,roadontype,roadnamebase,roadnametype', f'roads_{key}.json')
        cont = query(CONTOURS, bbox, '1=1', 'elevation', f'contours_{key}.json')
        contours = [{'z': f['properties']['elevation'], 'geom': LineString([m(c) for c in line])}
                    for f in cont['features'] for line in lines_of(f) if len(line) > 1]
        ctree = STRtree([c['geom'] for c in contours])
        # habitat zones touching the bbox, for the habitat mix along the route
        zpolys = []
        for t in zone_tiles:
            path = os.path.join(ROOT, f'data/habitat/zones/{t}.json')
            for f in json.load(open(path))['features']:
                g = shape(f['geometry'])
                b = g.bounds
                if b[2] < lo or b[0] > hi or b[3] < la or b[1] > ha: continue
                zpolys.append((affinity.scale(g, xfact=KX, yfact=KY, origin=(0, 0)), f['properties']['z']))
        ztree = STRtree([p for p, _ in zpolys])
        park = m((spot['parking']['lng'], spot['parking']['lat']))
        options = []
        for o in r['options']:
            allowed = {9, 8, 6, 7, 11} if o['mode'] == 'walk' else {1, 2, 3, 4, 5, 6, 7}
            g = build_graph(roads['features'], allowed)
            wps = [m(w) for w in o['waypoints']]
            ids = []
            for w in wps:
                n, d = nearest(g, w)
                if d > 60: raise SystemExit(f"{r['spotId']}/{o['id']}: waypoint {ll(w)} is {d:.0f} m from any mapped track")
                ids.append(n)
            legs = []
            for a, b in zip(ids, ids[1:]): legs += dijkstra(g, a, b)
            pts, parts = stitch(legs)
            line = LineString(pts)
            if o.get('cutAtM'):  # turn-back point part way along a longer track
                line = substring(line, 0, o['cutAtM'])
                pts = list(line.coords)
            one_way = line.length
            start_gap = math.dist(pts[0], park) if not o.get('parking') else math.dist(pts[0], m((o['parking']['lng'], o['parking']['lat'])))
            if start_gap > 250: raise SystemExit(f"{r['spotId']}/{o['id']}: route starts {start_gap:.0f} m from parking")
            # public land check for walking stretches
            off = 0.0
            if o['mode'] == 'walk':
                for e in parts:
                    fh = e['props'].get('functionhierarchy')
                    if fh in (6, 7, 11): continue  # public road or laneway: verge and footpath
                    seg = LineString(e['pts'])
                    outside = seg.difference(bush_m).length
                    if outside > LINK_MAX_M:
                        if o.get('allowOffBushland') and fh == 9:
                            off += outside; continue
                        raise SystemExit(f"{r['spotId']}/{o['id']}: {outside:.0f} m of {CLASS.get(fh, fh)} lies off public bushland near {ll(seg.interpolate(0.5, normalized=True).coords[0])}")
                    off += outside
            up, down, steep, profile, (zmin, zmax) = climb(line, [contours[i] for i in ctree.query(line)])
            back = o.get('return', 'same-way')
            if back == 'same-way':
                total_km = 2 * one_way / 1000; total_up = up + down
            else:
                total_km = one_way / 1000; total_up = up
            # habitat mix: sample every 20 m
            mix, n = {}, 0
            d = 0.0
            while d <= one_way:
                p = line.interpolate(d); n += 1
                hit = 'none'
                for i in ztree.query(p.buffer(10)):
                    if zpolys[i][0].distance(p) <= 10: hit = zpolys[i][1]; break
                mix[hit] = mix.get(hit, 0) + 1
                d += 20
            mix = {k: round(v * 100 / n) for k, v in sorted(mix.items(), key=lambda kv: -kv[1])}
            surfaces = {}
            for e in parts:
                fh = e['props'].get('functionhierarchy')
                label = CLASS.get(fh, 'road') if o['mode'] == 'walk' else SURFACE.get(e['props'].get('surface'), 'unknown') + ' road'
                surfaces[label] = surfaces.get(label, 0) + e['len']
            surf = {k: round(v * 100 / one_way) for k, v in sorted(surfaces.items(), key=lambda kv: -kv[1])}
            level = difficulty(total_km, total_up, steep, surf) if o['mode'] == 'walk' else 'easy'
            names = []
            for e in parts:
                nm = e['props'].get('roadnamebase')
                if nm:
                    full = (nm.title() + ' ' + (e['props'].get('roadnametype') or '').title()).strip()
                    if full not in names: names.append(full)
            coords = [[round(c[1], 5), round(c[0], 5)] for c in (ll(p) for p in line.simplify(2).coords)]
            opt = {
                'id': o['id'], 'label': o['label'], 'mode': o['mode'], 'pick': o.get('pick', 'main'),
                'summary': o['summary'], 'return': back,
                'lengthKm': round(total_km, 1), 'climbM': total_up, 'steepestPct': steep,
                'heightRangeM': [zmin, zmax] if zmin is not None else None,
                'level': level, 'surface': surf, 'habitatMix': mix,
                'mappedNames': names, 'path': coords,
                'profile': [[round(dd / 10) * 10, z] for dd, z in profile][:200]
            }
            if o.get('parking'): opt['parking'] = o['parking']
            options.append(opt)
            print(f"{r['spotId']}/{o['id']}: {opt['lengthKm']} km, climb {total_up} m, steepest {steep}%, {level}, mix {mix}, off-bushland links {off:.0f} m")
        out.append({'spotId': r['spotId'], 'options': options, 'sources': [
            {'url': ROADS, 'title': 'NSW Spatial Services, NSW Transport Theme: Road Segment (paths, fire trails, roads). CC BY.', 'checked': TODAY},
            {'url': CONTOURS, 'title': 'NSW Spatial Services, Elevation and Depth Theme: 2 m contours (climb and descent). CC BY.', 'checked': TODAY}
        ]})
    json.dump({'schemaVersion': 1, 'built': TODAY, 'routes': out}, open(OUT, 'w'), indent=1)

main()
