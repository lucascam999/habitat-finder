"""Does a walk or cruise enter a no-entry water catchment, or come near a declared Aboriginal Place?

Usage: python3 -I scripts/feasibility/protected.py [--save] [<spotId> ...]
(no ids = every spot). Prints what it finds. check.py runs the same measure and
saves it with the rest; --save writes only these two measures, for spots already
checked, and keeps their reviews. src/feasibility.js turns them into problems.
Needs shapely.

Tested for every spot: the parking pin, each drawn line, and any walk in from
the car or from outside a gate.
- No-entry catchment: WaterNSW Schedule 1 special and controlled areas. noEntryM
  is how many metres of the line are inside one, with at least 1 when any point is.
- Aboriginal Place: places declared under the National Parks and Wildlife Act and
  the Aboriginal places and items on council heritage maps (NSW heritage map).
  'inside', 'near' (under 250 m) or 'clear'. A public track that leads to or past
  a site is fine (Lucas, 27 Dec 2026). 'inside' needs a reviewed reason linking the
  land manager's own page that invites visitors onto that track; 'near' is only noted.
Outside NSW both come from that state's maps: no_entry() and aboriginal_places() in
scripts/states/<state>.py. A state that keeps its list private gives 'no-list', never 'clear'.
Some places have their location withheld. An official, open public track is
judged like any other, wherever they are. When run by hand the script prints which
spots need that extra care: keep to the official track, with no stops, side trips or
off-track searching added. Unofficial tracks there stay out. That line is for the
person running it: never copy it into the repo, a commit, a pull request or the app.
A map cannot show every site, so also read what is written about the area.
"""
import copy, importlib.util, json, math, subprocess, sys, urllib.parse, urllib.request
from pathlib import Path
from shapely import transform
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
CATCHMENTS = 'https://portal.data.nsw.gov.au/arcgis/rest/services/Hosted/SpecialAndControlled/FeatureServer/0'
HERITAGE = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/HMS/Heritage/MapServer'
NEAR_M = 250
spec = importlib.util.spec_from_file_location('states', ROOT / 'scripts' / 'states' / 'states.py')
states = importlib.util.module_from_spec(spec)
spec.loader.exec_module(states)


def features(url, where):
    """Every matching feature in the state, so an empty answer always means the service failed."""
    q = {'where': where, 'outFields': '*', 'outSR': 4326, 'returnGeometry': 'true', 'f': 'json'}
    with urllib.request.urlopen(f'{url}/query', urllib.parse.urlencode(q).encode(), timeout=90) as r: d = json.load(r)
    if not d.get('features') or d.get('exceededTransferLimit'): raise SystemExit(f'{url}: no complete answer, so nothing was checked. {d.get("error", "")}')
    return [f for f in d['features'] if f.get('geometry')]


def area_of(geometry):
    # Even-odd rings, so holes stay holes.
    out = Polygon()
    for ring in geometry.get('rings', []):
        if len(ring) >= 4: out = out.symmetric_difference(Polygon(ring).buffer(0))
    return out


class Protected:
    silent = frozenset()  # states that keep their list of Aboriginal places private

    def __init__(self):
        self.no_entry = [area_of(f['geometry']) for f in features(CATCHMENTS, 'schedule=1')]
        mapped = features(f'{HERITAGE}/8', '1=1')
        names = {f['attributes']['NAME'] for f in mapped}
        self.places = [area_of(f['geometry']) for f in mapped + features(f'{HERITAGE}/9', "LAY_CLASS LIKE '%Aborig%'")]
        # Places with no mapped boundary: a circle of the declared size around the point.
        withheld = features(f'{HERITAGE}/2', '1=1')
        names |= {f['attributes']['NAME'] for f in withheld}
        self.places += [self.circle(f) for f in features(f'{HERITAGE}/1', '1=1') if f['attributes']['NAME'] not in names]
        self.withheld = [self.circle(f) for f in withheld]

    @staticmethod
    def circle(f):
        x, y = f['geometry']['x'], f['geometry']['y']
        r = max(math.sqrt((f['attributes'].get('Hectares') or 0) * 1e4 / math.pi), 1)
        return transform(Point(0, 0).buffer(r), lambda a: a / [111320 * math.cos(math.radians(y)), 110574] + [x, y])

    def with_states(self, box):
        """This, and what the other states in the box have."""
        extra, places = states.joined('no_entry', box), states.joined('aboriginal_places', box)
        silent = {s for s in states.states_in(box) if s != 'NSW' and states.adapter(s).aboriginal_places(box) is None}
        if not extra and not places and not silent: return self
        out = copy.copy(self)
        out.silent = silent
        out.no_entry, out.places = self.no_entry + extra, self.places + places
        return out

    def measure(self, lines):
        """{noEntryM, aboriginalPlace}, plus withheld (never saved), for these [[lat, lng], ...] lines and points."""
        lat0 = lines[0][0][0]
        k = [111320 * math.cos(math.radians(lat0)), 110574]
        here = unary_union([(LineString if len(l) > 1 else lambda p: Point(p[0]))([(b * k[0], a * k[1]) for a, b in l]) for l in lines])
        w, s, e, n = here.buffer(NEAR_M + 50).bounds
        def close(shapes):
            for g in shapes:
                x0, y0, x1, y1 = g.bounds
                if x0 * k[0] <= e and x1 * k[0] >= w and y0 * k[1] <= n and y1 * k[1] >= s: yield transform(g, lambda a: a * k)
        def nearest(shapes): return min((g.distance(here) for g in close(shapes)), default=math.inf)
        def word(d): return 'inside' if d == 0 else 'near' if d < NEAR_M else 'clear'
        shut = [g for g in close(self.no_entry) if g.intersects(here)]
        place = word(nearest(self.places))
        if place == 'clear' and states.state_of(*reversed(lines[0][0])) in self.silent: place = 'no-list'
        return {'noEntryM': max(1, round(unary_union(shut).intersection(here).length)) if shut else 0,
                'aboriginalPlace': place, 'withheld': word(nearest(self.withheld))}


def lines_of(spot, route, option):
    pin = option.get('parking') or spot['parking']
    legs = [option['path'], (option.get('accessLeg') or {}).get('path'), (route.get('afterGate') or {}).get('path')]
    return [[(pin['lat'], pin['lng'])]] + [l for l in legs if l]


def measure_all(spots, routes):
    """{spot id: {option id: {noEntryM, aboriginalPlace}}}. Prints, and never saves, the spots that must keep strictly to an official track."""
    out, care = {}, []
    # One box for the spots in each square degree, no wider than their lines need, so a run over
    # several states never asks one for the whole country, or asks a state no walk comes near.
    lines = {s['id']: {o['id']: lines_of(s, routes.get(s['id'], {}), o) for o in routes.get(s['id'], {}).get('options', [])} for s in spots}
    cells = {}
    for s in spots: cells.setdefault((math.floor(s['parking']['lat']), math.floor(s['parking']['lng'])), []).append(s)
    base = Protected()
    for group in cells.values():
        at = [(s['parking']['lat'], s['parking']['lng']) for s in group] + [p for s in group for ls in lines[s['id']].values() for l in ls for p in l]
        lats, lngs = [p[0] for p in at], [p[1] for p in at]
        p = base.with_states((min(lngs) - 0.02, min(lats) - 0.02, max(lngs) + 0.02, max(lats) + 0.02))
        for s in group:
            out[s['id']] = {k: p.measure(ls) for k, ls in lines[s['id']].items()}
            if any([m.pop('withheld') != 'clear' for m in out[s['id']].values()]): care.append(s['id'])
    if care: print(f"OFFICIAL OPEN TRACK ONLY, no added stops or side trips. Do not write this down anywhere (see protected.py): {', '.join(care)}")
    return out


if __name__ == '__main__':
    sync = ['node', str(ROOT / 'scripts/records/sync.mjs')]
    subprocess.run(sync, check=True)  # data/*.json, from records/
    save, ids = '--save' in sys.argv, {a for a in sys.argv[1:] if a != '--save'}
    load = lambda n: json.loads((ROOT / 'data' / f'{n}.json').read_text())
    spots = [s for s in load('spots')['spots'] if not ids or s['id'] in ids]
    found = measure_all(spots, {r['id']: r for r in load('routes')['routes']})
    for i, options in found.items():
        for o, m in options.items():
            if m['noEntryM'] or m['aboriginalPlace'] != 'clear': print(f"{i} / {o}: {m['noEntryM']} m in a no-entry catchment, Aboriginal Place {m['aboriginalPlace']}")
    print(f'{len(found)} spots tested')
    if save:
        d = load('feasibility')
        for c in d['checks']:
            for o in c['options']: o.update(found.get(c['id'], {}).get(o['id'], {}))
        head = json.dumps({k: v for k, v in d.items() if k != 'checks'}, separators=(',', ':'))[:-1]
        (ROOT / 'data' / 'feasibility.json').write_text(head + ',"checks":[\n' + ',\n'.join(json.dumps(c, separators=(',', ':')) for c in d['checks']) + '\n]}\n')
        subprocess.run(sync, check=True)
