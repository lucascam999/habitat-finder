"""Does a walk, its parking or the drive in cross land no map shows as public?

Usage: python3 -I scripts/feasibility/lots.py [<spotId> ...]
(no ids = every spot). Prints what it finds, worst first. Needs pyarrow and shapely.

Every 10 m of the walk, the parking pin and the last DRIVE_M of the likely drive in are laid over the state's property
map. A point counts as public when it is on:
- a road reserve, or any other ground that belongs to no lot
- a street or bigger road on the state's own road map: country roads often wander off their reserve
- a national park, state forest or other land the state lists as open to the public
- Crown land not let to anyone, or land zoned for public recreation (RE1)
- a reserve the NSW Government's map of green space in Greater Sydney (CC BY, Existing Green Assets) marks as public,
  which covers most council bush there. On 24 places left out over private land it cleared none that crossed any.
Anything else is inside a lot nobody has shown to be public. That is a question, not an answer: councils own a lot of
bush that no open map names, and NSW doesn't publish who owns a lot. So this never takes a place out by itself. It says
which lots to look up, and a person settles each one with a source. A gap in the maps is never a reason to drop a place.
It also measures how much of a walk is on a travelling stock reserve run by Local Land Services (stockReserveM). That is
public land, but the public may use it only from sunrise to sunset, and not at all in the Western Division, so the page says so.
Outside NSW the land comes from public() and road_land() in scripts/states/<state>.py. A state with no road reserve map
gives driveUnprovenM and parkingUnproven as null: not known, never "all public".
"""
import importlib.util, json, math, subprocess, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import shapely
from shapely.geometry import LineString, Point, shape

ROOT = Path(__file__).resolve().parents[2]
ENV = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services'
LOTS = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Land_Parcel_Property_Theme/MapServer/8'
CROWN = f'{ENV}/ePlanning/Planning_Portal_Crown_Land/MapServer'
OPEN = [(f'{ENV}/Tenure/NPWS_AllManagedLand/MapServer/0', '1=1'), ('https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Administrative_Boundaries_Theme/MapServer/3', '1=1'),
        (f'{CROWN}/258', '1=1'), (f'{CROWN}/312', '1=1'), (f'{ENV}/Planning/EPI_Primary_Planning_Layers/MapServer/2', "SYM_CODE='RE1'"),
        (f'{ENV}/ePlanning/Planning_Portal_Public_Spaces/MapServer/252', "LAND_STATUS='Public'")]
ROADS = ('https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Transport_Theme/MapServer/5', 'functionhierarchy <= 6')  # 6 is a street; 7 a service road and 8 a vehicle track prove nothing
LET = [(f'{CROWN}/{n}', '1=1') for n in (313, 314)]  # leased or licensed Crown land. An enclosure permit (315) doesn't let its holder keep people off a Crown road
STEP, DRIVE_M = 10, 5000
GIVE_M, ROAD_GIVE_M, ON_ROAD_M = 6, 12, 15  # lines and boundaries are both a few metres out, and a road can be wider than its line
spec = importlib.util.spec_from_file_location('states', ROOT / 'scripts' / 'states' / 'states.py')
states = importlib.util.module_from_spec(spec)
spec.loader.exec_module(states)


def touching(layer, line, box=False):
    """Every feature of this layer the line touches. No answer stops the run: it must never look like public land."""
    url, where = layer
    path = {'paths': [[list(p) for p in line.simplify(0.00003).coords]], 'spatialReference': {'wkid': 4326}}
    out, way = [], 'esriGeometryEnvelope' if box else 'esriGeometryPolyline'
    around = ','.join(map(str, line.bounds))
    while True:
        q = {'where': where, 'outFields': '*', 'geometry': around if box else json.dumps(path), 'geometryType': way, 'inSR': 4326, 'outSR': 4326,
             'spatialRel': 'esriSpatialRelIntersects', 'geometryPrecision': 6, 'maxAllowableOffset': 0.00001, 'resultOffset': len(out), 'resultRecordCount': 1000, 'f': 'geojson'}
        for i in range(6):
            try:
                with urllib.request.urlopen(f'{url}/query', urllib.parse.urlencode(q).encode(), timeout=60) as r: d = json.load(r)
                if 'features' in d: break
                why = d.get('error')
            except (OSError, ValueError) as e:
                why = e
            if i == 1: q.update(geometry=around, geometryType='esriGeometryEnvelope')  # some lines the server can't read: ask for the box round it
            if i == 5: raise RuntimeError(f'no answer from {url}: {why}')
            time.sleep(2 ** i)
        out += d['features']
        if len(d['features']) < 1000: return [f for f in out if f.get('geometry')]


class Ground:
    """The land along one line, in metres."""
    def __init__(self, line):
        lat = line.centroid.y
        self.k = (111320 * math.cos(math.radians(lat)), 110574)
        w, s, e, n = line.bounds
        box = (w - 0.0005, s - 0.0005, e + 0.0005, n + 0.0005)
        flat = lambda fs: [shapely.make_valid(self.m(shape(f['geometry']))) for f in fs]
        self.lots, public, let, roads, self.roads_known, stock = [], [], [], [], True, []
        if 'NSW' in states.states_in(box):
            with ThreadPoolExecutor(4) as pool: got = list(pool.map(lambda x: touching(x, line), [(LOTS, '1=1'), *OPEN, *LET]))
            self.lots = list(zip(flat(got[0]), [f['properties'].get('lotidstring') for f in got[0]]))
            leasable = flat(got[3]) + flat(got[4]) + flat(got[6])
            let = flat(got[7]) + flat(got[8])
            stock = flat([f for f in got[4] if 'LLS' in (f['properties'].get('management_type') or '')])
            roads += flat(touching(ROADS, line, box=True))
            public = flat(got[1]) + flat(got[2]) + flat(got[5]) + [shapely.union_all(leasable).difference(shapely.union_all(let))]
        for s in states.beyond(box):
            a = states.adapter(s)
            open_land = flat([f for f in a.public(box) if f.get('geometry')])
            land = flat([f for f in a.road_land(box) if f.get('geometry')]) if hasattr(a, 'road_land') else []
            if not land: self.roads_known = False
            try: roads += flat([f for f in a.roads(box) if f.get('geometry') and (f['properties'].get('functionhierarchy') or 9) <= 6])
            except states.NoMap: pass
            public += open_land + land
            # Everything the state's map doesn't show as public or road, as one lot with no name.
            rest = shapely.box(*self.m(shapely.box(*box)).bounds).difference(shapely.union_all(open_land + land))
            self.lots.append((rest, None))
        public += [g.buffer(ON_ROAD_M - GIVE_M) for g in roads]
        self.stock = shapely.Polygon()
        if stock:
            crown_roads = flat([f for f in got[3] if f['properties'].get('CLASSSUBTYPE') == 3])
            self.stock = shapely.union_all(stock).buffer(-GIVE_M).difference(shapely.union_all(flat(got[1]) + flat(got[2]) + crown_roads + [g.buffer(ON_ROAD_M) for g in roads]))
        self.public = shapely.union_all(public) if public else shapely.Polygon()
        shapely.prepare(self.public)

    def m(self, g): return shapely.transform(g, lambda a: a[:, :2] * self.k)

    def stock_m(self, line):
        return round(self.m(line).intersection(self.stock).length)

    def unproven(self, line, give, step=STEP):
        """Metres of this line inside lots nobody has shown to be public, and those lots."""
        g = self.m(line)
        n = max(1, round(g.length / step))
        pts = [g.interpolate((i + 0.5) / n, normalized=True) for i in range(n)] if g.length else [Point(g.coords[0])]
        if not self.public.is_empty: pts = [p for p in pts if self.public.distance(p) > give]  # distance to nothing is NaN
        found, hit = {}, 0
        for p in pts:
            lot = next((name for area, name in self.lots if area.contains(p) and area.boundary.distance(p) > give), False)
            if lot is False: continue
            hit += 1
            found[lot] = found.get(lot, 0) + 1
        return round(hit * (g.length / n if g.length else 1)), [name for name, _ in sorted(found.items(), key=lambda x: -x[1]) if name]


def last_part(way):
    """The last DRIVE_M of the drive, from the car back, as a line."""
    out, m = [way[0]], 0
    for a, b in zip(way, way[1:]):
        m += math.hypot((a[0] - b[0]) * 111320 * math.cos(math.radians(a[1])), (a[1] - b[1]) * 110574)
        out.append(b)
        if m >= DRIVE_M: break
    return LineString(out) if len(out) > 1 else None


def measure(paths, parking, way):
    """paths: {option id: [[lat, lng], ...]}, parking: (lat, lng), way: the drive from gates.py, [(lng, lat), ...] or None."""
    out = {'options': {}}
    for i, p in paths.items():
        line = LineString([(x[1], x[0]) for x in p])
        g = Ground(line)
        m, lots = g.unproven(line, GIVE_M)
        out['options'][i] = {'unprovenM': m, 'unprovenLots': lots[:8]}
        if g.stock_m(line): out['options'][i]['stockReserveM'] = g.stock_m(line)
    pin = Point(parking[1], parking[0])
    near = LineString([(pin.x - 0.0002, pin.y), (pin.x + 0.0002, pin.y)])
    g = Ground(near)
    out['parkingUnproven'] = bool(g.unproven(LineString([pin, pin]), ROAD_GIVE_M)[0]) if g.roads_known else None
    drive = last_part(way) if way else None
    if drive is None: return {**out, 'driveUnprovenM': None, 'driveLots': []}
    g = Ground(drive)
    m, lots = g.unproven(drive, ROAD_GIVE_M) if g.roads_known else (None, [])
    return {**out, 'driveUnprovenM': m, 'driveLots': lots[:8]}


def measure_all(spots, routes, roads):
    """{spot id: what measure() gives} for walks and cruises. roads is a gates.Roads."""
    def one(s):
        paths = {o['id']: o['path'] for o in routes[s['id']]['options']}
        at = s['parking']
        return s['id'], measure(paths, (at['lat'], at['lng']), roads.way_out(at['lat'], at['lng'], gate=3000, track=3))
    with ThreadPoolExecutor(3) as pool: return dict(pool.map(one, [s for s in spots if s['id'] in routes]))


def worst(r): return max([o['unprovenM'] for o in r['options'].values()] + [r['driveUnprovenM'] or 0, 60 if r['parkingUnproven'] else 0])


def main(ids):
    spec = importlib.util.spec_from_file_location('gates', Path(__file__).with_name('gates.py'))
    gates = importlib.util.module_from_spec(spec); spec.loader.exec_module(gates)
    subprocess.run(['node', str(ROOT / 'scripts/records/sync.mjs')], check=True)  # data/*.json, from records/
    load = lambda n: json.loads((ROOT / 'data' / f'{n}.json').read_text())[n]
    spots = [s for s in load('spots') if not ids or s['id'] in ids]
    found = measure_all(spots, {r['id']: r for r in load('routes')}, gates.roads_round(spots))
    for i, r in sorted(found.items(), key=lambda x: -worst(x[1])):
        if worst(r) >= 30: print(i, json.dumps(r))
    print(f'{len(found)} spots tested, {sum(worst(r) >= 30 for r in found.values())} to look up')


if __name__ == '__main__':
    main(sys.argv[1:])
