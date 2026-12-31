"""Stream size and tidal reach for the mapped creeks around Sydney.

Writes data/streams.json: NSW hydro line topoid -> Strahler stream order, and
the ids of lines that lie in mapped tidal water. The walk review
(src/walk-place.js) fetches the creek lines live and looks each one up here.

Sources (NSW Government):
  Creek lines: NSW Spatial Services, NSW Water Theme, HydroLine.
  Tidal water: DCCEEW Estuaries, TYPE = ESTUARY.
Strahler order (1957): a headwater is 1; two streams of the same order make
the next. Worked out here from how the mapped lines join, so a creek missing
from the map is missing from the order as well. Lines are drawn downstream;
the check at the end fails if that does not hold.

Usage: python3 -I scripts/streams/build.py <cacheDir> data/streams.json
Needs shapely.
"""
import importlib.util
import json
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from shapely import STRtree, prepare
from shapely.geometry import shape

BOX = (150.1, -34.1, 151.6, -33.2)
STEP = 0.1
HYDRO = 'https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Water_Theme/MapServer/5'
ESTUARY = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Estuaries/Estuaries/MapServer/0'


spec = importlib.util.spec_from_file_location('states', Path(__file__).resolve().parents[1] / 'states' / 'states.py')
states = importlib.util.module_from_spec(spec)
spec.loader.exec_module(states)


def query(layer, box, where, fields, cache, name):
    f = cache / f'{name}.json'
    if f.exists():
        return json.loads(f.read_text())
    extra, nsw = states.other(layer, box, where)
    out = []
    while nsw:
        q = urllib.parse.urlencode({'where': where, 'geometry': ','.join(map(str, box)), 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326, 'outSR': 4326, 'outFields': fields, 'returnGeometry': 'true', 'resultOffset': len(out), 'f': 'geojson'})
        for attempt in range(4):
            try:
                with urllib.request.urlopen(urllib.request.Request(f'{layer}/query?{q}', headers={'User-Agent': 'herp-data/0.1'}), timeout=60) as r:
                    d = json.load(r)
                break
            except OSError:
                if attempt == 3:
                    raise
                time.sleep(2 ** attempt)
        if 'features' not in d:
            raise SystemExit(f'{name}: {str(d)[:200]}')
        out += d['features']
        if not (d.get('exceededTransferLimit') or d.get('properties', {}).get('exceededTransferLimit')) or not d['features']:
            break
    out += extra
    f.write_text(json.dumps(out))
    return out


def orders(lines, box):
    """Start and end of every line, and its Strahler order (None when part of its catchment is outside the box)."""
    w, s, e, n = box
    key = lambda p: (round(p[0], 6), round(p[1], 6))
    ends = {}
    for i, f in lines.items():
        g = f['geometry']
        parts = [g['coordinates']] if g['type'] == 'LineString' else g['coordinates']
        ends[i] = (key(parts[0][0]), key(parts[-1][-1]))
    into = defaultdict(list)
    for i, (_, b) in ends.items():
        into[b].append(i)

    # Order each line after the ones that flow into its start.
    order = {}
    state = {}
    for root in ends:
        stack = [root]
        while stack:
            i = stack[-1]
            if state.get(i) == 'done':
                stack.pop()
                continue
            up = [j for j in into[ends[i][0]] if j != i]
            if state.get(i) != 'open':
                state[i] = 'open'
                todo = [j for j in up if j not in state]
                if todo:
                    stack += todo
                    continue
            x, y = ends[i][0]
            cut = not up and (x - w < 0.002 or e - x < 0.002 or y - s < 0.002 or n - y < 0.002 or not (w < x < e and s < y < n))
            got = [order.get(j) for j in up if state.get(j) == 'done']
            if cut or None in got:
                order[i] = None  # part of its catchment is off the edge
            elif not got:
                order[i] = 1
            else:
                top = max(got)
                order[i] = top + 1 if got.count(top) > 1 else top
            state[i] = 'done'
            stack.pop()
    return ends, order


def tidal_lines(lines, box, cache, name):
    """Ids of lines with more than half their length in mapped tidal water."""
    est = [shape(f['geometry']).buffer(0) for f in query(ESTUARY, box, "TYPE='ESTUARY'", 'TYPE', cache, name) if f['geometry']]
    for p in est:
        prepare(p)
    tree = STRtree(est)
    tidal = []
    for i, f in lines.items():
        g = shape(f['geometry'])
        near = [est[k] for k in tree.query(g) if est[k].intersects(g)]
        if near and sum(g.intersection(p).length for p in near) > 0.5 * g.length:
            tidal.append(i)
    return tidal


def main(cache, dest):
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    w, s, e, n = BOX
    cells = [(round(w + i * STEP, 2), round(s + j * STEP, 2)) for i in range(round((e - w) / STEP)) for j in range(round((n - s) / STEP))]
    get = lambda c: query(HYDRO, (c[0], c[1], round(c[0] + STEP, 2), round(c[1] + STEP, 2)), 'classsubtype in (1,2)', 'topoid,hydroname', cache, f'hydro_{c[0]}_{c[1]}')
    with ThreadPoolExecutor(4) as pool:
        tiles = list(pool.map(get, cells))
    lines = {}
    for t in tiles:
        for f in t:
            if f['geometry']:
                lines[f['properties']['topoid']] = f
    ends, order = orders(lines, BOX)
    tidal = tidal_lines(lines, BOX, cache, 'estuary')

    # Lines run downstream, so most ends should meet the start of another.
    starts = Counter(a for a, _ in ends.values())
    joined = sum(1 for _, b in ends.values() if starts[b]) / len(ends)
    if joined < 0.8:
        raise SystemExit(f'only {joined:.0%} of lines flow into another: direction looks wrong')
    by = defaultdict(list)
    for i in sorted(order):
        if order[i]:
            by[order[i]].append(i)
    out = {
        'built': time.strftime('%Y-%m-%d'), 'box': BOX,
        'source': 'Worked out from NSW Spatial Services HydroLine and DCCEEW Estuaries, CC BY',
        'order': {str(k): v for k, v in sorted(by.items()) if k > 1}, 'unknown': sorted(i for i in order if order[i] is None), 'tidal': sorted(tidal)
    }
    Path(dest).write_text(json.dumps(out, separators=(',', ':')) + '\n')
    print(len(lines), 'lines', {k: len(v) for k, v in sorted(by.items())}, 'unknown', len(out['unknown']), 'tidal', len(tidal), f'joined {joined:.0%}')
    named = defaultdict(set)
    for i, f in lines.items():
        named[f['properties']['hydroname']].add(order[i])
    for nm in ('DARRI', 'COWAN', 'LOVERS JUMP', 'KURING-GAI', 'LANE COVE', 'BEROWRA', 'MCCARRS', 'MIDDLE HARBOUR'):
        print(nm, sorted(x or 0 for x in named.get(nm, [])))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
