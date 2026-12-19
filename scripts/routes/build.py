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
  estate (EDP/Estate layer), apart from short links of at most 120 m (footpaths, car park edges).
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
            'roadnamebase': name, 'roadnametype': None, 'osm': w['id'], 'highway': t.get('highway'), 'sac': t.get('sac_scale')}})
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
    return round(up), round(down), round(steep), profile, (min(zs), max(zs)) if zs else (None, None)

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

def main():
    recipes = json.load(open(RECIPES))
    spots = {s['id']: s for s in json.load(open(os.path.join(ROOT, 'data/spots.json')))['spots']}
    bush = shape({'type': 'GeometryCollection', 'geometries': [f['geometry'] for f in json.load(open(os.path.join(ROOT, 'data/habitat/bushland.json')))['features']]})
    bush_m = unary_union([g for g in getattr(bush, 'geoms', [bush])])
    from shapely import affinity
    bush_m = affinity.scale(bush_m, xfact=KX, yfact=KY, origin=(0, 0)).buffer(12)
    access = json.load(open(os.path.join(ROOT, 'data/access.json')))['access']
    zone_tiles = json.load(open(os.path.join(ROOT, 'data/habitat/index.json')))['tiles']
    all_zones = []
    for t in zone_tiles:
        for f in json.load(open(os.path.join(ROOT, f'data/habitat/zones/{t}.json')))['features']:
            g = shape(f['geometry'])
            all_zones.append((g, g.bounds, f['properties']['z']))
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
        # habitat zones touching the bbox, for the habitat mix along the route
        from shapely.geometry import box as _box
        bush_local = bush_m.intersection(_box(lo * KX, la * KY, hi * KX, ha * KY))
        zpolys = []
        for g, b, z in all_zones:
            if b[2] < lo or b[0] > hi or b[3] < la or b[1] > ha: continue
            zpolys.append((affinity.scale(g, xfact=KX, yfact=KY, origin=(0, 0)), z))
        ztree = STRtree([p for p, _ in zpolys])
        # NPWS estate: a walk may not enter a park that is closed at night.
        est = query(ESTATE, bbox, '1=1', 'NAME,NAME_SHORT,TYPE', f'estate_{key}.json')
        parks = []
        for f in est['features']:
            if not f['geometry']: continue
            g = affinity.scale(shape(f['geometry']), xfact=KX, yfact=KY, origin=(0, 0))
            parks.append((f['properties']['NAME'], g))
        if parks:  # NPWS estate is public land too, even where the bushland layer has a gap (cleared easements, rock)
            bush_local = unary_union([bush_local] + [pg.buffer(5) for _, pg in parks])
        park = m((spot['parking']['lng'], spot['parking']['lat']))
        options, used = [], set()
        for o in r['options']:
            allowed = {9, 8, 6, 7, 11, 2, 3, 4, 5} if o['mode'] == 'walk' else {1, 2, 3, 4, 5, 6, 7, 11}
            src = o.get('source', 'osm' if osm else 'nsw')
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
            line = LineString(pts)
            if o.get('cutAtM'):  # turn-back point part way along a longer track
                line = substring(line, 0, o['cutAtM'])
                pts = list(line.coords)
            one_way = line.length
            start_gap = math.dist(pts[0], park) if not o.get('parking') else math.dist(pts[0], m((o['parking']['lng'], o['parking']['lat'])))
            if o['mode'] == 'walk' and start_gap > 250: raise SystemExit(f"{r['spotId']}/{o['id']}: route starts {start_gap:.0f} m from parking")
            # public land check for walking stretches
            off = 0.0
            busy = sum(e['len'] for e in parts if e['props'].get('functionhierarchy') in (2, 3, 4, 5))
            if o['mode'] == 'walk' and busy > 300:
                raise SystemExit(f"{r['spotId']}/{o['id']}: {busy:.0f} m of the walk is along a main road")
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
                    run += outside; run_at = run_at if run > outside else seg.coords[0]
                    if run > LINK_MAX_M and not o.get('allowOffBushland'):
                        raise SystemExit(f"{r['spotId']}/{o['id']}: {run:.0f} m of {CLASS.get(fh, fh)} in a row lies off public bushland, from {ll(run_at)}")
            crossed = []
            for name, pg in parks:
                inside = line.intersection(pg).length
                if inside < 30: continue
                crossed.append(name)
                rec = next((a for a in access if a['name'].lower().startswith(name.lower().replace(' national park', '')) and a['closure'] != 'vehicle-gate'), None)
                if rec is None:
                    raise SystemExit(f"{r['spotId']}/{o['id']}: route crosses {name}, which has no access record")
                legal = rec['nightWalkInLegal'] if o['mode'] == 'walk' else rec['roadCruiseLegal']
                if not legal:
                    raise SystemExit(f"{r['spotId']}/{o['id']}: {inside:.0f} m inside {name}, closed to night {'walk-ins' if o['mode'] == 'walk' else 'cruising'} ({rec['id']})")
            up, down, steep, profile, (zmin, zmax) = climb(line, [contours[i] for i in ctree.query(line)])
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
            level = difficulty(total_km, total_up, steep, surf) if o['mode'] == 'walk' else 'easy'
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
            if o.get('nearbySpotId'): opt['nearbySpotId'] = o['nearbySpotId']
            if o.get('stops'):
                opt['stops'] = []
                for i, st in enumerate(o['stops']):
                    want = min(st['atM'], one_way) if 'atM' in st else st['atFrac'] * one_way
                    # Move the stop to the nearest point (within 30% of the
                    # route) that the habitat map puts in the stop's zone.
                    fits = [sd for sd, z in samples if z == st['habitat'] and abs(sd - want) <= 0.3 * one_way]
                    if fits: want = min(fits, key=lambda sd: abs(sd - want))
                    p = line.interpolate(want)
                    lat_lng = ll(p.coords[0])
                    opt['stops'].append({'n': i + 1, 'title': st['title'], 'at': [round(lat_lng[1], 5), round(lat_lng[0], 5)], 'habitat': st['habitat'], 'text': st['text']})
            options.append(opt)
            print(f"{r['spotId']}/{o['id']}: {names} main-road {busy:.0f} m, {opt['lengthKm']} km, climb {total_up} m, steepest {steep}%, {level}, mix {mix}, off-bushland links {off:.0f} m")
        sources = []
        if 'osm' in used:
            sources.append({'url': 'https://www.openstreetmap.org/copyright', 'title': f"OpenStreetMap contributors, ODbL: tracks and roads (fetched {osm['fetched']}). Private, informal and closed ways excluded.", 'checked': osm['fetched']})
        if 'nsw' in used:
            sources.append({'url': ROADS, 'title': 'NSW Spatial Services, NSW Transport Theme: Road Segment (paths, fire trails, roads). CC BY.', 'checked': TODAY})
        sources.append({'url': CONTOURS, 'title': 'NSW Spatial Services, Elevation and Depth Theme: 2 m contours (climb and descent). CC BY.', 'checked': TODAY})
        out.append({'id': r['spotId'], 'options': options, 'sources': sources})
    for sid, why in recipes.get('notMapped', {}).items():
        out.append({'id': sid, 'options': [], 'notMapped': why, 'sources': [
            {'url': ROADS, 'title': 'NSW Spatial Services, NSW Transport Theme: Road Segment (checked, track not mapped). CC BY.', 'checked': TODAY}]})
    json.dump({'schemaVersion': 1, 'built': TODAY, 'routes': out}, open(OUT, 'w'), separators=(',', ':'))

main()
