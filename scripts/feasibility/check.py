"""Check that every walk and cruise can really be done, against a second map.

Usage: python3 -I scripts/feasibility/check.py [<spotId> ...]
(no ids = every spot). Needs pyarrow and shapely.

build.py draws routes mostly from NSW Government track data. This script does
not trust them: it lays each route over OpenStreetMap (read from Overture Maps
on S3, ODbL) and measures what is really under it every 10 m:
- track: a bush track, fire trail, boardwalk or shared path
- footpath: a footpath or crossing beside a street
- street: a street or car park road open to cars, 50 km/h or less
- busy: a main road, or any road signed 60 km/h or more
- lockedRoad: a road shut to cars at night (closedAtNight in routes/recipes.json)
- unmapped: nothing in OpenStreetMap within 25 m
It also measures how far the parking pin is from a road a car can use, whether
the walk turns around on a busy road, how much of the main walk follows the
track the spot is named after, and which gates sit on a cruise road.
houses.py measures how much of each walk runs beside houses, and how far from
the car the real bush starts. protected.py tests every line and parking pin
against no-entry water catchments and declared Aboriginal Places. gates.py finds
the gates between the car and the main road (gatesOnDrive), dirt.py how much of
that drive is unsealed (dirtOnDriveM). lots.py finds the parts of the walk, the parking and
the drive inside property lots no open map shows as public (unprovenM, driveUnprovenM).

Results go to data/feasibility.json. tests/unit/feasibility.test.js applies
the limits and fails when a route or parking pin changed after its last check,
so a new or edited spot cannot go live unchecked. "reviewed" entries (a reason
for a measured problem that a source or an aerial photo has settled) are kept
until the route or parking changes, then dropped so someone looks again.
"""
import hashlib, importlib.util, json, math, os, runpy, subprocess, sys
from datetime import date
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as pfs
from shapely import wkb, transform
from shapely.geometry import LineString, Point
from shapely.strtree import STRtree

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
RELEASE = runpy.run_path(os.path.join(ROOT, 'scripts', 'overture.py'))['latest']()
SYNC = ['node', os.path.join(ROOT, 'scripts/records/sync.mjs')]
subprocess.run(SYNC, check=True)  # data/spots.json and the like, from records/
OUT = os.path.join(ROOT, 'data', 'feasibility.json')
LAT = -33.65  # the scale NSW is measured with; other states use their own latitude
KX, KY = 111320 * math.cos(math.radians(LAT)), 110574
spec = importlib.util.spec_from_file_location('states', os.path.join(ROOT, 'scripts', 'states', 'states.py'))
states = importlib.util.module_from_spec(spec)
spec.loader.exec_module(states)
spec = importlib.util.spec_from_file_location('extra', os.path.join(ROOT, 'scripts', 'trails', 'extra.py'))
extra = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extra)
STEP = 10
FOOT = {'footway', 'path', 'steps', 'track', 'pedestrian', 'cycleway', 'bridleway'}
MAIN = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary'}
GENERIC = {'track', 'trail', 'walk', 'walking', 'road', 'fire', 'the', 'and', 'to', 'of', 'creek', 'park', 'along', 'short',
           'paths', 'from', 'into', 'link', 'side', 'loop', 'circuit', 'then', 'section', 'route', 'ave', 'link'}

def load(name): return json.load(open(os.path.join(ROOT, 'data', name)))
def to_m(g): return transform(g, lambda a: a * [KX, KY])
def pt(lat, lng): return Point(lng * KX, lat * KY)
def words(s): return {w for w in ''.join(c.lower() if c.isalnum() else ' ' for c in s or '').split() if len(w) > 2} - GENERIC

def path_of(x, key): return (x.get(key) or {}).get('path') or []

def signature(parking, route, option):
    """Changes whenever the parking pin, the drawn line or a walk in from the car does. Same in the unit test."""
    pin = option.get('parking') or parking
    s = ';'.join(f'{a:.5f},{b:.5f}' for a, b in [(pin['lat'], pin['lng'])] + option['path'] + path_of(option, 'accessLeg') + path_of(route, 'afterGate'))
    return hashlib.sha1(s.encode()).hexdigest()[:12]

def fetch(bbox):
    w, s, e, n = bbox
    fs = pfs.S3FileSystem(anonymous=True, region='us-west-2')
    f = (pc.field('bbox', 'xmin') < e) & (pc.field('bbox', 'xmax') > w) & (pc.field('bbox', 'ymin') < n) & (pc.field('bbox', 'ymax') > s)
    def rows(path, cols, extra=None):
        d = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/{path}/', filesystem=fs, format='parquet')
        return d.to_table(filter=f if extra is None else f & extra, columns=cols).to_pylist()
    seg = rows('theme=transportation/type=segment', ['names', 'class', 'subclass', 'access_restrictions', 'speed_limits', 'geometry'], pc.field('subtype') == 'road')
    inf = rows('theme=base/type=infrastructure', ['class', 'source_tags', 'geometry'], pc.field('class').isin(['gate', 'lift_gate', 'swing_gate', 'parking']))
    # Trails only government or park maps have. One its source says is not public stays unmapped here, so a walk on it fails.
    seg += [r for r in map(extra.as_segment, extra.read(bbox)) if r['extra']['public'] != 'no']
    return seg, inf

def no_cars(r):
    for a in r['access_restrictions'] or []:
        when = a.get('when') or {}
        if a['access_type'] == 'denied' and not when.get('heading') and not when.get('during') and not when.get('vehicle') and (not when.get('mode') or 'motor_vehicle' in when['mode']): return True
    return False

class Map:
    def __init__(self, seg, inf):
        self.ways = []
        for r in seg:
            speeds = [(x.get('max_speed') or {}).get('value') for x in r['speed_limits'] or []]
            self.ways.append({'g': to_m(wkb.loads(r['geometry'])), 'class': r['class'], 'sub': r['subclass'], 'name': (r['names'] or {}).get('primary') or '',
                              'speed': max([x for x in speeds if x], default=0), 'noCars': no_cars(r)})
        self.tree = STRtree([w['g'] for w in self.ways])
        self.things = [{'g': to_m(wkb.loads(r['geometry'])).centroid, 'shape': to_m(wkb.loads(r['geometry'])), 'class': r['class'], 'tags': dict(r['source_tags'] or [])} for r in inf]
        self.ttree = STRtree([t['shape'] for t in self.things])
        self.locked = json.load(open(os.path.join(ROOT, 'scripts', 'routes', 'recipes.json'))).get('closedAtNight', [])

    def near(self, p, r):
        return sorted(((self.ways[i]['g'].distance(p), i) for i in self.tree.query(p.buffer(r)) if self.ways[i]['g'].distance(p) <= r))

    def is_locked(self, w, p):
        """True when this road, at this point, is behind a gate that locks at night."""
        lng, lat = p.x / KX, p.y / KY
        for x in self.locked:
            (gx, gy), (bx, by), (w0, s0, e0, n0) = x['gate'], x['beyond'], x['bbox']
            past = (lng - gx) * (bx - gx) + (lat - gy) * (by - gy) > 0
            if past and w0 <= lng <= e0 and s0 <= lat <= n0 and w['name'].upper().startswith(x['road']): return True
        return False

    def is_busy(self, w): return w['class'] in MAIN or w['speed'] >= 60

    def under(self, p):
        """What a walker is on at this point, and its name."""
        near = [(d, self.ways[i]) for d, i in self.near(p, 25)]
        foot = next(((d, w) for d, w in near if w['class'] in FOOT), None)
        road = next(((d, w) for d, w in near if w['class'] not in FOOT), None)
        if not near: return 'unmapped', ''
        # Both maps are a few metres out, so a track within 6 m wins a tie.
        if foot and (not road or foot[0] <= max(road[0], 6)):
            return ('footpath' if foot[1]['sub'] in ('sidewalk', 'crosswalk') else 'track'), foot[1]['name']
        w = road[1]
        if self.is_locked(w, p): return 'lockedRoad', w['name']
        if w['noCars']: return 'track', w['name']
        return ('busy' if self.is_busy(w) else 'street'), w['name']

def busy_metres(m, path):
    line = LineString([(b * KX, a * KY) for a, b in path])
    return sum(STEP for i in range(int(line.length // STEP) + 1) if m.under(line.interpolate(i * STEP))[0] == 'busy')

def check(m, spot, route):
    pin = pt(spot['parking']['lat'], spot['parking']['lng'])
    drive = [(d, m.ways[i]) for d, i in m.near(pin, 400) if m.ways[i]['class'] not in FOOT and m.ways[i]['class'] != 'motorway' and not m.ways[i]['noCars']]
    lots = [m.things[i]['shape'].distance(pin) for i in m.ttree.query(pin.buffer(400)) if m.things[i]['class'] == 'parking' and m.things[i]['tags'].get('access') != 'private']
    rec = {'id': spot['id'], 'checked': date.today().isoformat(),
           'parkingToRoadM': round(min([d for d, _ in drive] + lots, default=400)), 'options': []}
    want = words(spot['route']['name'])
    for o in route.get('options', []):
        line = LineString([(b * KX, a * KY) for a, b in o['path']])
        out = {'id': o['id'], 'mode': o['mode'], 'sig': signature(spot['parking'], route, o), 'oneWayM': round(line.length)}
        if o['mode'] == 'cruise':
            out['gatesOnRoad'] = sum(1 for i in m.ttree.query(line.buffer(5)) if 'gate' in m.things[i]['class'] and m.things[i]['shape'].distance(line) <= 5)
            out['publicCarParks'] = sum(1 for i in m.ttree.query(line.buffer(60)) if m.things[i]['class'] == 'parking' and m.things[i]['shape'].distance(line) <= 60 and m.things[i]['tags'].get('access') not in ('private', 'customers'))
            rec['options'].append(out); continue
        tally = dict.fromkeys(['track', 'footpath', 'street', 'busy', 'lockedRoad', 'unmapped'], 0)
        roads, named, n = {}, 0, int(line.length // STEP) + 1
        for i in range(n):
            kind, name = m.under(line.interpolate(i * STEP))
            tally[kind] += 1
            if kind in ('street', 'busy'): roads[name or 'unnamed road'] = roads.get(name or 'unnamed road', 0) + STEP
            if words(name) & want: named += 1
        scale = line.length / n
        out.update({k + 'M': round(v * scale) for k, v in tally.items()})
        out['roads'] = {k: v for k, v in sorted(roads.items(), key=lambda kv: -kv[1]) if v >= 30}
        end = Point(line.coords[-1])
        busy = [m.ways[i]['g'].distance(end) for i in m.tree.query(end.buffer(100)) if m.ways[i]['class'] not in FOOT and m.is_busy(m.ways[i])
                and not m.is_locked(m.ways[i], end)]
        first = pt(*(path_of(o, 'accessLeg') or o['path'])[0])
        out['parkingToStartM'] = round(first.distance(pt(*[(o.get('parking') or spot['parking'])[k] for k in ('lat', 'lng')])))
        out['endToBusyRoadM'] = round(min(busy, default=100))
        # The walk from the car, when it does not start at the car (accessLeg).
        leg = path_of(o, 'accessLeg')
        if leg: out['accessBusyM'] = busy_metres(m, leg)
        # Only meaningful when OpenStreetMap has a track by that name nearby.
        exists = any(words(m.ways[i]['name']) & want for i in m.tree.query(line.buffer(600)) if m.ways[i]['class'] in FOOT)
        if exists: out['onNamedTrackPct'] = round(100 * named / n)
        rec['options'].append(out)
    if route.get('afterGate'): rec['afterGateBusyM'] = busy_metres(m, route['afterGate']['path'])
    return rec

def sibling(name):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, f'{name}.py'))  # python3 -I has no script folder on its path
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def check_band(todo, spots, routes, old):
    """Measure these spots, which share one scale, into old."""
    pts = [p for i in todo for o in routes.get(i, {}).get('options', []) for p in o['path']] + [(spots[i]['parking']['lat'], spots[i]['parking']['lng']) for i in todo]
    pad = 0.012
    m = Map(*fetch((min(p[1] for p in pts) - pad, min(p[0] for p in pts) - pad, max(p[1] for p in pts) + pad, max(p[0] for p in pts) + pad)))
    homes = sibling('houses').measure_all([routes[i] for i in todo if i in routes])
    shut = sibling('protected').measure_all([spots[i] for i in todo], routes)
    roads = sibling('gates').roads_round([spots[i] for i in todo])
    gates = sibling('gates').measure_all([spots[i] for i in todo], roads)
    dirt = sibling('dirt').measure_all([spots[i] for i in todo], roads)
    land = sibling('lots').measure_all([spots[i] for i in todo], routes, roads)
    for i in todo:
        rec = check(m, spots[i], routes.get(i, {}))
        for o in rec['options']: o.update({**homes.get(i, {}).get(o['id'], {}), **shut.get(i, {}).get(o['id'], {})})
        rec['gatesOnDrive'] = gates[i]
        rec['dirtOnDriveM'] = dirt[i]
        if i in land:
            for o in rec['options']: o.update(land[i]['options'].get(o['id'], {}))
            rec.update({k: land[i][k] for k in ('parkingUnproven', 'driveUnprovenM', 'driveLots')})
        was = old.get(i, {})
        if was.get('reviewed'):
            if [o['sig'] for o in was['options']] == [o['sig'] for o in rec['options']]: rec['reviewed'] = was['reviewed']
            else: print(f"{i}: the route or parking changed, so its reviews were dropped. Look again and write new ones: {json.dumps(was['reviewed'])}")
        old[i] = rec

def main(ids):
    global KX
    spots = {s['id']: s for s in load('spots.json')['spots']}
    routes = {r['id']: r for r in load('routes.json')['routes']}
    old = {r['id']: r for r in load('feasibility.json')['checks']} if os.path.exists(OUT) else {}
    todo = ids or list(spots)
    for lat, band in states.bands(todo, lambda i: (spots[i]['parking']['lat'], spots[i]['parking']['lng']), LAT):
        KX = 111320 * math.cos(math.radians(lat))
        check_band(band, spots, routes, old)
    checks = [old[i] for i in spots if i in old]
    with open(OUT, 'w') as f:
        f.write('{"schemaVersion":1,"source":"OpenStreetMap contributors, ODbL, via Overture Maps %s","checks":[\n' % RELEASE)
        f.write(',\n'.join(json.dumps(c, separators=(',', ':')) for c in checks) + '\n]}\n')
    subprocess.run(SYNC, check=True)  # save the records that changed
    print(f'{len(todo)} spots checked. Now run: node --test tests/unit/feasibility.test.js')

if __name__ == '__main__':
    main(sys.argv[1:])
