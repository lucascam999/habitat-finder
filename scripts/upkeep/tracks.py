"""Are the tracks still there? Lays every live walk and drive over the newest OpenStreetMap.

Usage: python3 -I scripts/upkeep/tracks.py <out.json> [<spotId> ...]
(no ids = every spot). Needs pyarrow and shapely. No AI, changes no spot.

For each walk or drive it measures, every 10 m:
- goneM: nothing mapped within 25 m (a drive counts only roads a car can use)
- offM: nothing mapped within 12 m, so the track is there but has shifted
- shutM: the only thing mapped there is closed to walkers (or, on a drive, cars)
- busyM: along a main road, walk in from the car included
goneAt and shutAt are the middle of the longest such stretch. pinM is how far
the parking pin is from a road or car park. The map comes from the same source,
and is read by the same code, as scripts/feasibility/check.py, so the numbers
can be compared with a spot's last full check. report.mjs does that.
"""
import importlib.util, json, math, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from shapely.geometry import LineString

ROOT = Path(__file__).resolve().parents[2]
CELL = 0.5  # degrees: spots this close share one map
PAD = 0.006
WORKERS = 4
MOVED, GONE = 12, 25  # metres


def script(folder, name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), ROOT / 'scripts' / folder / f'{name}.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def denied(restrictions, at, mode):
    """Is this way closed to `mode` ('foot' or 'motor_vehicle') at this share of its length?"""
    no = yes = False
    for r in restrictions or []:
        lo, hi = r.get('between') or (0, 1)
        if not lo <= at <= hi: continue
        when = {k: v for k, v in (r.get('when') or {}).items() if v}
        modes = when.pop('mode', [])
        if when: continue  # only at some hours, one way, or for some vehicles
        if r['access_type'] == 'denied':
            if mode in modes: return True
            if not modes: no = True
        elif mode in modes: yes = True
    return no and not yes


def longest(flags):
    """(first, last) of the longest unbroken run of True, or None."""
    best = start = None
    for i, f in enumerate([*flags, False]):
        if f and start is None: start = i
        if not f and start is not None:
            if best is None or i - start > best[1] - best[0] + 1: best = (start, i - 1)
            start = None
    return best


def measure(c, m, limits, path, drive):
    line = LineString([(b * c.KX, a * c.KY) for a, b in path])
    points = [line.interpolate(i * c.STEP) for i in range(int(line.length // c.STEP) + 1)]
    gone, off, shut = [], [], []
    for p in points:
        near = [(d, i) for d, i in m.near(p, GONE) if not drive or m.ways[i]['class'] not in c.FOOT - {'track'}]
        close = [i for d, i in near if d <= MOVED]
        gone.append(not near)
        off.append(not close)
        shut.append(bool(close) and all(denied(limits[i], m.ways[i]['g'].project(p, normalized=True), 'motor_vehicle' if drive else 'foot') for i in close))
    out = {'goneM': sum(gone) * c.STEP, 'offM': sum(off) * c.STEP, 'shutM': sum(shut) * c.STEP}
    for key, flags in (('goneAt', gone), ('shutAt', shut)):
        run = longest(flags)
        if run:
            p = points[(run[0] + run[1]) // 2]
            out[key] = [round(p.y / c.KY, 5), round(p.x / c.KX, 5)]
    return out


def area(c, spots, routes):
    pts = [p for s in spots for o in routes[s['id']]['options'] for p in o['path']] + [(s['parking']['lat'], s['parking']['lng']) for s in spots]
    lats, lngs = [p[0] for p in pts], [p[1] for p in pts]
    c.KX = 111320 * math.cos(math.radians((min(lats) + max(lats)) / 2))
    seg, inf = c.fetch((min(lngs) - PAD, min(lats) - PAD, max(lngs) + PAD, max(lats) + PAD))
    if not seg: raise RuntimeError(f'no roads or tracks came back round {spots[0]["id"]}')
    m = c.Map(seg, inf)
    limits = [r['access_restrictions'] for r in seg]
    out = []
    for s in spots:
        route = routes[s['id']]
        rec = {'id': s['id'], 'pinM': c.check(m, s, {})['parkingToRoadM'], 'options': []}
        for o in route['options']:
            drive = o['mode'] == 'cruise'
            r = {'id': o['id'], 'mode': o['mode'], 'sig': c.signature(s['parking'], route, o), **measure(c, m, limits, o['path'], drive)}
            if not drive: r['busyM'] = c.busy_metres(m, o['path']) + (c.busy_metres(m, c.path_of(o, 'accessLeg')) if c.path_of(o, 'accessLeg') else 0)
            rec['options'].append(r)
        out.append(rec)
    return out


_check = None


def work(job):
    global _check
    _check = _check or script('feasibility', 'check')
    return area(_check, *job)


def main(out, ids):
    c = script('feasibility', 'check')  # also joins records/ into data/
    routes = {r['id']: r for r in c.load('routes.json')['routes']}
    cells = {}
    for s in c.load('spots.json')['spots']:
        if ids and s['id'] not in ids: continue
        cells.setdefault((math.floor(s['parking']['lat'] / CELL), math.floor(s['parking']['lng'] / CELL)), []).append(s)
    jobs = [(ss, {s['id']: routes[s['id']] for s in ss}) for ss in sorted(cells.values(), key=len, reverse=True)]
    with ProcessPoolExecutor(WORKERS) as pool:
        spots = sorted((r for done in pool.map(work, jobs) for r in done), key=lambda r: r['id'])
    Path(out).write_text(json.dumps({'map': c.RELEASE, 'spots': spots}) + '\n')
    print(f'{len(spots)} spots measured against OpenStreetMap, release {c.RELEASE}')


if __name__ == '__main__': main(sys.argv[1], set(sys.argv[2:]))
