"""Known pollution sources beside a walk, or upstream of the creek beside it.

Usage: python3 -I scripts/spot-habitat/pollution.py <cacheDir> [<spotId> ...]
(no ids = every spot). Needs numpy and shapely. check.py runs the same thing
for new and changed spots, and .github/workflows/pollution.yml runs this every
week, so new listings reach the app with nobody looking.

Outside NSW the list comes from that state (pollution_sources() in
scripts/states/<state>.py). Sources in NSW, all Environment Protection Authority:
- contaminated sites notified to the EPA, only those still under regulation,
  an order or ongoing maintenance (most of the 2,000 listed need none);
- environment protection licences, only the kinds that put waste or waste
  water on the land or in a creek (KINDS);
- the PFAS investigation sites on the EPA website.

Each source is put on the creeks that touch it and followed downstream along
the NSW creek map (lines are drawn downstream). A walk is told about a source
only when that creek then passes within NEAR metres of the walk, inside the
kind's distance, or when the walk itself passes the site.

What it can't see, so what an empty list does NOT mean:
- piped drains, sewer overflows, spills and anything the EPA has not listed;
- mines and works spread over more than BIG_KM2: the licence map gives the
  whole lease, not the place water leaves it, so they are left out;
- how dirty the water is. That needs a water test (data/water-tests.json).
The licence layer's LocationName is wrong on many rows (a colliery named as a
pet food factory, 27 Dec 2026), so names from it are never read or shown.
"""
import heapq, html, importlib.util, json, math, re, subprocess, sys, threading, time, urllib.parse, urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

import numpy as np
from shapely import STRtree, transform
from shapely.geometry import LineString, Point, Polygon, box as square, mapping, shape
from shapely.ops import nearest_points, unary_union

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('streams', ROOT / 'scripts' / 'streams' / 'build.py')
streams = importlib.util.module_from_spec(spec)
spec.loader.exec_module(streams)

SITES = 'https://mapprod2.environment.nsw.gov.au/arcgis/rest/services/EPA/Contaminated_land_notified_sites/FeatureServer/0'
LICENCES = 'https://mapprod.environment.nsw.gov.au/arcgis/rest/services/EPA/Environment_Protection_Licences_Pub/MapServer/3'
PFAS = 'https://www.epa.nsw.gov.au/Your-environment/Chemicals/PFAS-in-NSW/nsw-government-pfas-investigation-program?page=%d'
LAT = -33.65  # the scale NSW is measured with; other states use their own latitude
K = np.array([111320 * math.cos(math.radians(LAT)), 110574])
NEAR, WIDE = 100, 300  # metres from the walk to the creek: beside it, and near enough for frogs that breed in small creeks
START = 100  # a creek this close to a site takes its runoff; for a site on a map pin, the nearest within PIN
PIN = 300
BIG_KM2 = 3
# kind: (km downstream it is still mentioned, km it is a warning). Judgement
# calls: a coal mine discharge was measured more than 20 km down the
# Wollangambe River, most other sources have no study to go by.
KINDS = {'sewage': (10, 5), 'mine': (10, 5), 'landfill': (5, 2), 'discharge': (5, 2), 'animals': (5, 2), 'contaminated': (3, 1), 'pfas': (10, 0)}
LICENSED = [
    ('sewage', re.compile(r'^Sewage treatment')),
    ('landfill', re.compile(r'^Waste disposal by application to land|^Solid Waste Landfilling')),
    ('mine', re.compile(r'^Mining for|^Coal works|^Mineral processing')),
    ('discharge', re.compile(r'licensed discharge to waters')),
    ('animals', re.compile(r'^(Pig|Dairy animal|Cattle, sheep or horse) accommodation|^Slaughtering|^Rendering')),
]
LIVE = {'Issued', 'Active', 'Suspended'}
REGULATED = re.compile(r'currently regulated|Ongoing maintenance|preliminary investigation|Regulation being finalised')
NAMES = {'sewage': 'sewage treatment plant', 'landfill': 'landfill', 'mine': 'mine', 'discharge': 'site licensed to release water', 'animals': 'livestock yard'}
TYPES = {'Service Station': 'service station', 'Other Petroleum': 'fuel site', 'Landfill': 'old landfill', 'Gasworks': 'old gasworks', 'Chemical Industry': 'chemical site', 'Metal Industry': 'metal works', 'Cattle Dip': 'cattle dip'}
AGENT = {'User-Agent': 'herp-data/0.1'}
metres = lambda g: transform(g, lambda a: a[:, :2] * K)
key = lambda p: (round(p[0], 6), round(p[1], 6))
place = lambda s: ' '.join(w.capitalize() for w in (s or '').split())


def fetch(url):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=60) as r:
                return r.read().decode('utf8', 'replace')
        except OSError:
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)


def rows(layer, fields):
    """Every row of a layer. A short read stops the run: it must never look like fewer sources."""
    want = json.loads(fetch(f'{layer}/query?where=1%3D1&returnCountOnly=true&f=json')).get('count')
    out = []
    while want and len(out) < want:
        q = urllib.parse.urlencode({'where': '1=1', 'outFields': fields, 'outSR': 4326, 'orderByFields': 'OBJECTID', 'geometryPrecision': 5, 'resultOffset': len(out), 'f': 'json'})
        got = json.loads(fetch(f'{layer}/query?{q}')).get('features')
        if not got:
            break
        out += got
    if not want or len(out) < want:
        raise SystemExit(f'{layer}: read {len(out)} of {want} rows')
    return out


def state_sources(state, cache):
    """Another state's list, or None when it publishes none. Kept for the day."""
    f = cache / f'pollution_{state}_{date.today().isoformat()}.json'
    if f.exists():
        raw = json.loads(f.read_text())
    else:
        got = streams.states.adapter(state).pollution_sources()
        raw = None if got is None else [{**s, 'shape': mapping(s['shape'])} for s in got]
        f.write_text(json.dumps(raw))
    if raw is None:
        return None
    out = [{**{k: v for k, v in s.items() if k != 'shape'}, 'state': state, 'centre': shape(s['shape']).centroid.coords[0], 'g': metres(shape(s['shape']))} for s in raw]
    return [s for s in out if not s['g'].is_empty and s['g'].area <= BIG_KM2 * 1e6]


def sources(cache):
    """[{kind, what, place, id, url, g}] with g in metres. Kept for the day."""
    f = cache / f'pollution_{date.today().isoformat()}.json'
    if f.exists():
        raw = json.loads(f.read_text())
    else:
        raw = {'sites': rows(SITES, 'OBJECTID,Suburb,ManagementClass,ContaminationActivityType'),
               'licences': rows(LICENCES, 'OBJECTID,EPL,Status,Suburb,PrimaryFeeBasedActivity'), 'pfas': []}
        seen = {}
        for page in range(12):
            text = html.unescape(fetch(PFAS % page))
            found = [json.loads(m.group(0))['properties'] for m in re.finditer(r'\{"type":"Feature","properties":\{.*?"geometry":\{.*?\}\}', text)]
            if all(p['id'] in seen for p in found):
                break
            seen.update((p['id'], p) for p in found)
        if len(seen) < 40:  # 52 on 27 Dec 2026
            raise SystemExit(f'EPA PFAS page: only {len(seen)} sites read')
        raw['pfas'] = list(seen.values())
        f.write_text(json.dumps(raw))
    out = []
    for r in raw['sites']:
        a = r['attributes']
        if not REGULATED.search(a['ManagementClass'] or '') or not r.get('geometry'):
            continue
        out.append({'kind': 'contaminated', 'what': TYPES.get(a['ContaminationActivityType'], 'industrial site'), 'place': place(a['Suburb']),
                    'g': metres(Point(r['geometry']['x'], r['geometry']['y']))})
    for r in raw['licences']:
        a = r['attributes']
        kind = next((k for k, rx in LICENSED if rx.search(a['PrimaryFeeBasedActivity'] or '')), None)
        rings = [x for x in (r.get('geometry') or {}).get('rings', []) if len(x) > 3]
        if not kind or a['Status'] not in LIVE or not rings:
            continue
        g = metres(unary_union([Polygon(x).buffer(0) for x in rings]))
        if g.is_empty or g.area > BIG_KM2 * 1e6:
            continue
        what = 'coal mine' if a['PrimaryFeeBasedActivity'] in ('Mining for coal', 'Coal works') else 'abattoir' if re.match('Slaughter|Render', a['PrimaryFeeBasedActivity']) else NAMES[kind]
        out.append({'kind': kind, 'what': what, 'place': place(a['Suburb']), 'licence': a['EPL'], 'g': g})
    for p in {p['title']: p for p in raw['pfas']}.values():  # the page lists each site twice
        out.append({'kind': 'pfas', 'what': 'PFAS investigation', 'place': p['title'], 'url': p['link'], 'g': metres(Point(float(p['Longitude']), float(p['Latitude'])))})
    return out


class Creeks:
    """The creek map, read a tenth of a degree at a time as a trace reaches it."""

    def __init__(self, cache):
        self.cache, self.lock, self.tiles = cache, threading.Lock(), {}
        self.lines, self.starts, self.ends = {}, defaultdict(set), defaultdict(set)
        self.trees, self.orders = {}, {}
        known = json.loads((ROOT / 'data' / 'streams.json').read_text())  # sizes already worked out for greater Sydney
        for k, ids in known['order'].items():
            self.orders.update((i, int(k)) for i in ids)
        self.orders.update((i, 9) for i in known['unknown'] + known['tidal'])  # never counted as small

    def tile(self, x, y):
        with self.lock:
            mine = (x, y) not in self.tiles
            ready = self.tiles.setdefault((x, y), threading.Event())
        if not mine:
            ready.wait()
            return
        try:
            w, s = round(x / 10, 2), round(y / 10, 2)
            got = streams.query(streams.HYDRO, (w, s, round(w + 0.1, 2), round(s + 0.1, 2)), 'classsubtype in (1,2)', 'topoid,hydroname', self.cache, f'hydro_{w}_{s}')
            ids = []
            with self.lock:
                for f in got:
                    g, i = f['geometry'], f['properties']['topoid']
                    if not g:
                        continue
                    ids.append(i)
                    if i in self.lines:
                        continue
                    pts = [p for part in ([g['coordinates']] if g['type'] == 'LineString' else g['coordinates']) for p in part]
                    a, b = key(pts[0]), key(pts[-1])
                    p = f['properties']
                    self.lines[i] = {'name': p['hydroname'], 'nsw': 'hydronametype' not in p, 'full': f"{p['hydroname']} {p.get('hydronametype') or ''}".strip() if p['hydroname'] else None, 'g': LineString([(p[0] * K[0], p[1] * K[1]) for p in pts]), 'a': a, 'b': b}
                    self.starts[a].add(i)
                    self.ends[b].add(i)
                self.trees[(x, y)] = (ids, STRtree([self.lines[i]['g'] for i in ids]))
        finally:
            ready.set()

    def near(self, g, d):
        x0, y0, x1, y1 = g.bounds
        t = lambda v, k: math.floor(v / k * 10)
        found = {}
        for x in range(t(x0 - d, K[0]), t(x1 + d, K[0]) + 1):
            for y in range(t(y0 - d, K[1]), t(y1 + d, K[1]) + 1):
                # A mine in scattered pieces can span hundreds of tiles and touch only a few.
                if square(x / 10 * K[0], y / 10 * K[1], (x + 1) / 10 * K[0], (y + 1) / 10 * K[1]).distance(g) > d:
                    continue
                self.tile(x, y)
                ids, tree = self.trees[(x, y)]
                for n in tree.query(g, predicate='dwithin', distance=d):
                    found[ids[n]] = self.lines[ids[n]]['g'].distance(g)
        return sorted((m, i) for i, m in found.items() if m <= d)

    def downstream(self, source, km):
        """{line: metres from the source to the line's start}, negative on the line it starts on."""
        near = self.near(source['g'], PIN)
        begin = [i for d, i in near if d <= START] or [i for _, i in near[:1]]
        dist, todo = {}, []
        for i in begin:
            dist[i] = -self.lines[i]['g'].project(source['g'].centroid)
            heapq.heappush(todo, (dist[i], i))
        while todo:
            d, i = heapq.heappop(todo)
            if d > dist[i]:
                continue
            line = self.lines[i]
            end = d + line['g'].length
            if end > km * 1000:
                continue
            self.tile(math.floor(line['b'][0] * 10), math.floor(line['b'][1] * 10))
            with self.lock:
                after = list(self.starts[line['b']])
            for j in after:
                if end < dist.get(j, math.inf):
                    dist[j] = end
                    heapq.heappush(todo, (end, j))
        return dist

    def small(self, i):
        """True for a first or second order creek: at most two branches of headwater feed it.

        Walks up the map from the line. Stops as soon as it is third order."""
        def order(i, seen):
            line = self.lines[i]
            self.tile(math.floor(line['a'][0] * 10), math.floor(line['a'][1] * 10))
            with self.lock:
                up = [j for j in self.ends[line['a']] if j not in seen]
            if not up or len(seen) > 400:
                return 3 if len(seen) > 400 else 1
            found = []
            for j in up:
                seen.add(j)
                found.append(order(j, seen))
                if max(found) >= 3:
                    return 3
            top = max(found)
            return top + 1 if found.count(top) > 1 else top
        if i not in self.orders:
            self.orders[i] = order(i, {i})
        return self.orders[i] <= 2


def creek_names(ids):
    """{line: 'Bargo River'}: the shared creek tiles hold the name without its kind."""
    if not ids:
        return {}
    q = urllib.parse.urlencode({'where': f"topoid in ({','.join(map(str, sorted(ids)))})", 'outFields': 'topoid,hydroname,hydronametype', 'returnGeometry': 'false', 'f': 'json'})
    got = json.loads(fetch(f'{streams.HYDRO}/query?{q}')).get('features')
    if got is None:
        raise SystemExit('creek names could not be read')
    return {a['topoid']: place(f"{a['hydroname']} {'' if '/' in a['hydroname'] else a['hydronametype'] or ''}") for a in (f['attributes'] for f in got) if a['hydroname']}


def pollution(routes, cache):
    """{spot id: {option id: {sources: [...], smallHit: n}}} for the routes given."""
    out = {}
    start = lambda r: tuple(r['options'][0]['path'][0])
    for lat, band in streams.states.bands(routes, start, LAT):
        K[0] = 111320 * math.cos(math.radians(lat))
        out.update(pollution_band(band, cache))
    K[0] = 111320 * math.cos(math.radians(LAT))
    return out


def pollution_band(routes, cache):
    """The same, for routes that share one scale."""
    known, silent = [], set()
    pts = [p for r in routes for o in r['options'] for p in o['path']]
    box = (min(p[1] for p in pts) - 0.1, min(p[0] for p in pts) - 0.1, max(p[1] for p in pts) + 0.1, max(p[0] for p in pts) + 0.1)
    for state in (['NSW'] if 'NSW' in streams.states.states_in(box) else []) + streams.states.beyond(box):
        got = sources(cache) if state == 'NSW' else state_sources(state, cache)
        if got is None:
            silent.add(state)
        known += got or []
    lines, who = [], []
    for r in routes:
        for o in r['options']:
            lines.append(LineString([(b * K[0], a * K[1]) for a, b in o['path']]))
            who.append((r['id'], o['id']))
    tree = STRtree(lines)
    todo = [s for s in known if len(tree.query(s['g'].buffer(KINDS[s['kind']][0] * 1000)))]
    creeks = Creeks(cache)
    with ThreadPoolExecutor(4) as pool:
        traces = list(pool.map(lambda s: creeks.downstream(s, KINDS[s['kind']][0]), todo))
    out = {w[0]: {} for w in who}
    for r in routes:
        for o in r['options']:
            out[r['id']][o['id']] = {'sources': [], 'small': set()}
    for s, dist in zip(todo, traces):
        limit, warn = KINDS[s['kind']]
        best = {}
        for n in tree.query(s['g'].buffer(NEAR)):
            m = lines[n].distance(s['g'])
            if m <= NEAR:
                best[n] = {'besideM': round(m)}
        for i, d in dist.items():
            g = creeks.lines[i]['g']
            for n in tree.query(g.buffer(WIDE)):
                m = g.distance(lines[n])
                if m > WIDE:
                    continue
                km = (d + g.project(nearest_points(g, lines[n])[0])) / 1000
                if km < 0 or km > limit:  # upstream of the source, or too far down
                    continue
                if s['kind'] != 'pfas' and creeks.small(i):
                    out[who[n][0]][who[n][1]]['small'].add(i)
                if m <= NEAR and 'besideM' not in best.get(n, {}) and km < best.get(n, {}).get('km', math.inf):
                    best[n] = {'km': km, 'line': i}
        for n, b in best.items():
            if 'km' in b:
                b['km'] = round(b['km'], 1)
            if not s.get('place'):
                s['place'] = streams.states.adapter(s['state']).locality(*s['centre']) or 'an unnamed locality'
            item = {'kind': s['kind'], 'what': s['what'], 'place': s['place'], **b, 'warn': bool(warn and ('besideM' in b or b['km'] <= warn))}
            item.update({k: s[k] for k in ('licence', 'url') if k in s})
            out[who[n][0]][who[n][1]]['sources'].append(item)
    used = {b for spot in out.values() for o in spot.values() for b in (x.get('line') for x in o['sources']) if b}
    title = {i: place(creeks.lines[i]['full']) for i in used if creeks.lines[i]['full']}  # other states' lines come with their whole name
    title.update(creek_names({i for i in used if creeks.lines[i]['nsw']}))
    for spot in out.values():
        for o in spot.values():
            for x in o['sources']:
                name = title.get(x.pop('line', None))
                if name:
                    x['creek'] = name
            o['sources'].sort(key=lambda x: (not x['warn'], x.get('km', 0), x['kind'], x['place']))
            o['smallHit'] = len(o.pop('small'))
    for r in routes:
        if streams.states.state_of(*reversed(r['options'][0]['path'][0])) in silent:
            for o in out[r['id']].values():
                o['unknown'] = True  # nobody publishes a list there: never read as none
    return out


def main(cache, ids):
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    sync = ['node', ROOT / 'scripts/records/sync.mjs']
    subprocess.run(sync, check=True)
    routes = [r for r in json.loads((ROOT / 'data/routes.json').read_text())['routes'] if not ids or r['id'] in ids]
    out = ROOT / 'data' / 'spot-habitat.json'
    d = json.loads(out.read_text())
    found = pollution(routes, cache)
    for c in d['checks']:
        for o in c['options']:
            if o['id'] in found.get(c['id'], {}):
                o['pollution'] = found[c['id']][o['id']]
    head = '{"schemaVersion":1,"source":"%s","checks":[\n' % d['source']
    out.write_text(head + ',\n'.join(json.dumps(c, separators=(',', ':')) for c in d['checks']) + '\n]}\n')
    subprocess.run(sync, check=True)
    some = [i for i, v in found.items() if any(o['sources'] for o in v.values())]
    warned = [i for i in some if any(x['warn'] for o in found[i].values() for x in o['sources'])]
    print(f'{len(found)} spots: {len(some)} with a known source, {len(warned)} warned')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2:])
