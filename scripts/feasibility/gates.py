"""Can a gate shut the car in or out? Finds the gates between each parking spot and the main road.

Usage: python3 -I scripts/feasibility/gates.py [<spotId> ...] [--save]
(no ids = every spot). check.py runs it too. Needs pyarrow and shapely.

It drives the roads on OpenStreetMap (read from Overture Maps on S3, ODbL) from
the parking pin to the nearest secondary road or bigger, taking any way round
that avoids a gate. gatesOnDrive lists the gates left with no way round:
[metres from the car, OpenStreetMap tags]. An empty list means none is mapped,
not that none exists: read what the land manager says as well, then set
parking.nightGate on the spot. tests/unit/night-gate.test.js compares the two.
"""
import heapq, json, math, runpy, subprocess, sys
from pathlib import Path
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as pfs
from shapely import wkb
from shapely.geometry import LineString, Point
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
RELEASE = runpy.run_path(str(ROOT / 'scripts' / 'overture.py'))['latest']()
BIG = {'motorway', 'trunk', 'primary', 'secondary'}
NOT_ROADS = {'footway', 'path', 'steps', 'pedestrian', 'cycleway', 'bridleway'}
PAD = 0.25  # degrees round the pins, so the main road is inside
GATE = 1e7  # a gate costs more than any detour


def fetch(bbox):
    w, s, e, n = bbox
    fs = pfs.S3FileSystem(anonymous=True, region='us-west-2')
    f = (pc.field('bbox', 'xmin') < e) & (pc.field('bbox', 'xmax') > w) & (pc.field('bbox', 'ymin') < n) & (pc.field('bbox', 'ymax') > s)
    def rows(path, cols, extra):
        return ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/{path}/', filesystem=fs, format='parquet').to_table(filter=f & extra, columns=cols).to_pylist()
    return (rows('theme=transportation/type=segment', ['class', 'geometry', 'road_surface'], (pc.field('subtype') == 'road') & ~pc.field('class').isin(list(NOT_ROADS))),
            rows('theme=base/type=infrastructure', ['source_tags', 'geometry'], pc.field('class').isin(['gate', 'lift_gate', 'swing_gate'])))


class Roads:
    def __init__(self, segments, gates):
        self.next, self.big, self.sealed, self.tracks, self.unsealed = {}, set(), set(), set(), set()
        for r in segments:
            line = [(round(x, 7), round(y, 7)) for x, y in wkb.loads(r['geometry']).coords]
            for a, b in zip(line, line[1:]):
                self.next.setdefault(a, []).append(b)
                self.next.setdefault(b, []).append(a)
            dirt = any(x['value'] in ('unpaved', 'gravel', 'dirt') for x in r.get('road_surface') or [])
            if r['class'] in BIG:
                self.big.update(line)
                if not dirt: self.sealed.update(line)
            if r['class'] == 'track': self.tracks.update(frozenset(e) for e in zip(line, line[1:]))
            elif dirt: self.unsealed.update(frozenset(e) for e in zip(line, line[1:]))
        self.nodes = list(self.next)
        self.tree = STRtree([Point(p) for p in self.nodes])
        self.gates = {}
        for r in gates:
            c = wkb.loads(r['geometry']).centroid
            tags = {k: v for k, v in (r['source_tags'] or []) if k in ('access', 'motor_vehicle', 'opening_hours', 'locked', 'name', 'note', 'description')}
            i = self.tree.nearest(c)
            if self.metres(self.nodes[i], (c.x, c.y)) <= 3: self.gates[self.nodes[i]] = tags

    @staticmethod
    def metres(a, b):
        return math.hypot((a[0] - b[0]) * 111320 * math.cos(math.radians(a[1])), (a[1] - b[1]) * 110574)

    def start(self, lat, lng):
        """The point on the road beside the pin: both ends of the nearest stretch, so a gate just past the car is not counted."""
        best = (math.inf, None)
        for i in self.tree.query(Point(lng, lat).buffer(0.004)):
            a = self.nodes[i]
            for b in self.next[a]:
                k = math.cos(math.radians(lat))
                g = LineString([(a[0] * k, a[1]), (b[0] * k, b[1])])
                p = Point(lng * k, lat)
                d = g.distance(p)
                if d < best[0]:
                    q = g.interpolate(g.project(p))
                    best = (d, ((q.x / k, q.y), a, b))
        return best[1]

    def way_out(self, lat, lng, gate=GATE, track=1, unsealed=1, to=None):
        """The cheapest drive from the pin to a big road, as points, or None when no road out is mapped.

        gate is what passing a gate costs in metres, track and unsealed how many times longer a track or
        an unsealed road counts than a sealed road. to is where the drive ends: any big road unless told.
        """
        to = to or self.big
        found = self.start(lat, lng)
        if not found: return None
        here, a, b = found
        def cost_of(p, q, r): return self.metres(p, q) * (track if r in self.tracks else unsealed if r in self.unsealed else 1) + (gate if q in self.gates else 0)
        cost, back, queue = {}, {}, []
        for n in (a, b):
            c = cost_of(here, n, frozenset((a, b)))
            if c < cost.get(n, math.inf): cost[n], back[n] = c, None; heapq.heappush(queue, (c, n))
        while queue:
            c, n = heapq.heappop(queue)
            if c > cost[n]: continue
            if n in to:
                out = []
                while n is not None: out.append(n); n = back[n]
                return [here] + out[::-1]
            for m in self.next[n]:
                d = c + cost_of(n, m, frozenset((n, m)))
                if d < cost.get(m, math.inf): cost[m], back[m] = d, n; heapq.heappush(queue, (d, m))
        return None

    def drive(self, lat, lng):
        """Gates with no way round between the pin and a big road, or None when no road out is mapped."""
        way = self.way_out(lat, lng)
        if way is None: return None
        out, m = [], 0
        for p, q in zip(way, way[1:]):
            m += self.metres(p, q)
            if q in self.gates: out.append([round(m), self.gates[q]])
        return out


def roads_round(spots):
    """The roads and gates round these spots, wide enough to reach a main road."""
    lats, lngs = [s['parking']['lat'] for s in spots], [s['parking']['lng'] for s in spots]
    return Roads(*fetch((min(lngs) - PAD, min(lats) - PAD, max(lngs) + PAD, max(lats) + PAD)))


def measure_all(spots, roads=None):
    """{spot id: gatesOnDrive}"""
    if not spots: return {}
    roads = roads or roads_round(spots)
    return {s['id']: roads.drive(s['parking']['lat'], s['parking']['lng']) for s in spots}


if __name__ == '__main__':
    sync = ['node', str(ROOT / 'scripts/records/sync.mjs')]
    subprocess.run(sync, check=True)  # data/*.json, from records/
    save, ids = '--save' in sys.argv, {a for a in sys.argv[1:] if a != '--save'}
    load = lambda n: json.loads((ROOT / 'data' / f'{n}.json').read_text())
    found = measure_all([s for s in load('spots')['spots'] if not ids or s['id'] in ids])
    for i, gates in found.items():
        if gates != []: print(i, 'no mapped road out' if gates is None else json.dumps(gates))
    print(f'{len(found)} spots tested')
    if save:
        d = load('feasibility')
        for c in d['checks']:
            if c['id'] in found: c['gatesOnDrive'] = found[c['id']]
        head = json.dumps({k: v for k, v in d.items() if k != 'checks'}, separators=(',', ':'))[:-1]
        (ROOT / 'data' / 'feasibility.json').write_text(head + ',"checks":[\n' + ',\n'.join(json.dumps(c, separators=(',', ':')) for c in d['checks']) + '\n]}\n')
        subprocess.run(sync, check=True)
