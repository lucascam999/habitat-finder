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
import heapq, json, math, subprocess, sys
from pathlib import Path
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as pfs
from shapely import wkb
from shapely.geometry import LineString, Point
from shapely.strtree import STRtree

RELEASE = '2026-12-16.0'
ROOT = Path(__file__).resolve().parents[2]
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
    return (rows('theme=transportation/type=segment', ['class', 'geometry'], (pc.field('subtype') == 'road') & ~pc.field('class').isin(list(NOT_ROADS))),
            rows('theme=base/type=infrastructure', ['source_tags', 'geometry'], pc.field('class').isin(['gate', 'lift_gate', 'swing_gate'])))


class Roads:
    def __init__(self, segments, gates):
        self.next, self.big, self.ends = {}, set(), []
        for r in segments:
            line = [(round(x, 7), round(y, 7)) for x, y in wkb.loads(r['geometry']).coords]
            for a, b in zip(line, line[1:]):
                self.next.setdefault(a, []).append(b)
                self.next.setdefault(b, []).append(a)
            if r['class'] in BIG: self.big.update(line)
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

    def drive(self, lat, lng):
        """Gates with no way round between the pin and a big road, or None when no road out is mapped."""
        found = self.start(lat, lng)
        if not found: return None
        here, a, b = found
        cost, back, queue = {}, {}, []
        for n in (a, b):
            c = self.metres(here, n) + (GATE if n in self.gates else 0)
            if c < cost.get(n, math.inf): cost[n], back[n] = c, None; heapq.heappush(queue, (c, n))
        while queue:
            c, n = heapq.heappop(queue)
            if c > cost[n]: continue
            if n in self.big:
                out = []
                while n is not None:
                    if n in self.gates: out.append([round(cost[n] % GATE), self.gates[n]])
                    n = back[n]
                return out[::-1]
            for m in self.next[n]:
                d = c + self.metres(n, m) + (GATE if m in self.gates else 0)
                if d < cost.get(m, math.inf): cost[m], back[m] = d, n; heapq.heappush(queue, (d, m))
        return None


def measure_all(spots):
    """{spot id: gatesOnDrive}"""
    pins = {s['id']: (s['parking']['lat'], s['parking']['lng']) for s in spots}
    if not pins: return {}
    lats, lngs = [p[0] for p in pins.values()], [p[1] for p in pins.values()]
    roads = Roads(*fetch((min(lngs) - PAD, min(lats) - PAD, max(lngs) + PAD, max(lats) + PAD)))
    return {i: roads.drive(*p) for i, p in pins.items()}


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
