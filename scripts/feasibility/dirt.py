"""How much of the drive in is dirt? Measures the unsealed road between the main road and the car.

Usage: python3 -I scripts/feasibility/dirt.py [<spotId> ...] [--save]
(no ids = every spot). check.py runs it too. Needs pyarrow and shapely.

It takes the likely drive from gates.py (keeping off tracks and locked gates
where a road does the job, and on the sealed road unless it is twice as long) and reads the surface of each 50 m of it from the
NSW Government road map, which marks roads sealed, unsealed or unsealed 4WD.
dirtOnDriveM is the unsealed length in metres, null when no road out is mapped.
A spot with 1 km or more must say so in parking.roadIn: tests/unit/road-in.test.js.
"""
import importlib.util, json, math, subprocess, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from shapely.geometry import LineString, Point
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
ROADS = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Transport_Theme/MapServer/5'
UNSEALED = {2, 3, 4}
STEP, NEAR = 50, 25  # metres
SIDE = 15  # a sealed road this close is the one being driven, not the fire trail beside it
# Marked unsealed on the road map, but the land manager says the road is sealed. Name: its page, read on the date.
SEALED = {'BALD ROCK ACCESS': 'https://www.nationalparks.nsw.gov.au/things-to-do/walking-tracks/bungoona-walk/visitor-info (27 Dec 2026)'}
# The other way round: marked sealed on the road map, but the land manager says it is dirt.
DIRT = {'AUBURN FALLS': 'https://parks.qld.gov.au/parks/auburn-river/visiting-safely (28 Dec 2026)'}
CELL = 0.1  # degrees: roads are fetched in squares this size
spec = importlib.util.spec_from_file_location('states', ROOT / 'scripts' / 'states' / 'states.py')
states = importlib.util.module_from_spec(spec)
spec.loader.exec_module(states)


LAT = -33.5  # NSW is measured with one scale: out by a percent or two at the edges
KX, KY = 111320 * math.cos(math.radians(LAT)), 110574


def flat(lng, lat):
    return lng * KX, lat * KY


def lines_in(features):
    """[(surface, line in metres)] for these road features."""
    out = []
    for f in features:
        g = f['geometry']
        for line in [g['coordinates']] if g['type'] == 'LineString' else g['coordinates']:
            if len(line) > 1: out.append((1 if (n := f['properties'].get('roadnamebase')) in SEALED else 2 if n in DIRT else f['properties']['surface'], LineString([flat(p[0], p[1]) for p in line])))
    return out


def square(key, where):
    x, y = key
    box = (x * CELL, y * CELL, (x + 1) * CELL, (y + 1) * CELL)
    extra, nsw = states.other(ROADS, box, where)
    out, offset = lines_in(extra), 0
    while nsw:
        q = urllib.parse.urlencode({'where': where, 'geometry': f'{x * CELL},{y * CELL},{(x + 1) * CELL},{(y + 1) * CELL}',
                                    'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'outSR': 4326, 'spatialRel': 'esriSpatialRelIntersects',
                                    'outFields': 'surface,roadnamebase', 'resultOffset': offset, 'resultRecordCount': 1000, 'f': 'geojson'})
        for attempt in range(5):
            try:
                page = json.load(urllib.request.urlopen(f'{ROADS}/query?{q}', timeout=90))['features']
                break
            except Exception:
                if attempt == 4: raise
                time.sleep(2 ** attempt)
        out += lines_in(page)
        if len(page) < 1000: return out
        offset += 1000
    return out


def surfaces(points, where):
    """The mapped surface nearest each point, or None."""
    cells = sorted({(math.floor(lng / CELL), math.floor(lat / CELL)) for lng, lat in points})
    with ThreadPoolExecutor(8) as pool: found = [r for rows in pool.map(lambda c: square(c, where), cells) for r in rows]
    if not found: return [None] * len(points)
    tree, out = STRtree([g for _, g in found]), []
    for p in points:
        at = Point(flat(*p))
        near = [(found[i][1].distance(at), found[i][0]) for i in tree.query(at.buffer(NEAR))]
        near = [n for n in near if n[0] <= NEAR]
        if any(d <= SIDE and s not in UNSEALED for d, s in near): out.append(1); continue
        out.append(min(near)[1] if near else None)
    return out


def along(way):
    """Points every STEP metres of the drive, as [lng, lat], and the metres each stands for."""
    line = LineString([flat(*p) for p in way])
    n = max(1, round(line.length / STEP))
    pts = [line.interpolate((i + 0.5) / n, normalized=True) for i in range(n)]
    return [(p.x / KX, p.y / KY) for p in pts], line.length / n


def measure_all(spots, roads):
    """{spot id: metres of dirt on the drive in}"""
    global KX
    out = {}
    for lat, group in states.bands(spots, lambda s: (s['parking']['lat'], s['parking']['lng']), LAT):
        KX = 111320 * math.cos(math.radians(lat))
        out.update(measure_band(group, roads))
    return out


def measure_band(spots, roads):
    # A main road can be dirt itself (Araluen Road), so the drive goes on to a sealed one where one is near.
    def way(s, to): return roads.way_out(s['parking']['lat'], s['parking']['lng'], gate=3000, track=3, unsealed=2, to=to)
    ways = {s['id']: way(s, roads.sealed) or way(s, roads.big) for s in spots}
    cut = {i: along(w) for i, w in ways.items() if w}
    def dirt(ids, where):
        points = [p for i in ids for p in cut[i][0]]
        got, out, at = surfaces(points, where) if points else [], {}, 0
        for i in ids:
            pts, step = cut[i]
            out[i] = round(sum(s in UNSEALED for s in got[at:at + len(pts)]) * step)
            at += len(pts)
        return out
    # Unsealed roads only first: it is quick. Then drives with some are read again with every road, so a
    # fire trail beside a sealed road doesn't count.
    first = dirt(list(cut), 'surface in (2,3,4)')
    again = dirt([i for i, m in first.items() if m >= 400], '1=1')
    return {i: {**first, **again}.get(i) for i in ways}


if __name__ == '__main__':
    spec = importlib.util.spec_from_file_location('gates', Path(__file__).with_name('gates.py'))
    gates = importlib.util.module_from_spec(spec); spec.loader.exec_module(gates)
    sync = ['node', str(ROOT / 'scripts/records/sync.mjs')]
    subprocess.run(sync, check=True)  # data/*.json, from records/
    save, ids = '--save' in sys.argv, {a for a in sys.argv[1:] if a != '--save'}
    load = lambda n: json.loads((ROOT / 'data' / f'{n}.json').read_text())
    todo = [s for s in load('spots')['spots'] if not ids or s['id'] in ids]
    found = measure_all(todo, gates.roads_round(todo))
    for i, m in sorted(found.items(), key=lambda x: -(x[1] or 0)):
        if m is None or m >= 500: print(i, 'no mapped road out' if m is None else m)
    print(f'{len(found)} spots tested')
    if save:
        d = load('feasibility')
        for c in d['checks']:
            if c['id'] in found: c['dirtOnDriveM'] = found[c['id']]
        head = json.dumps({k: v for k, v in d.items() if k != 'checks'}, separators=(',', ':'))[:-1]
        (ROOT / 'data' / 'feasibility.json').write_text(head + ',"checks":[\n' + ',\n'.join(json.dumps(c, separators=(',', ':')) for c in d['checks']) + '\n]}\n')
        subprocess.run(sync, check=True)
