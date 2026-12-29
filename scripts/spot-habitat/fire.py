"""Fire history along every walk option (26 Dec 2026).

Usage: python3 -I scripts/spot-habitat/fire.py <cacheDir> [<spotId> ...]

Lucas asked for fire to count in scoring, species by species, where there is
evidence of a preference from recently burnt to long unburnt. This stores what
the maps say for each walk option in data/spot-habitat.json as `fire`:

- fires: every fire season that burnt part of the walk, newest first, with the
  share of the walk burnt, wildfire or planned burn, and which map has it.
- lastSeason, lastPct, lastType: the newest of those that burnt at least
  MIN_PCT of the walk.
- seasons10, seasons20, seasons30: how many seasons burnt at least MIN_PCT
  in the last 10, 20 and 30 years.
- severity: for seasons from 2016-17 on, the share of the burnt part in each
  FESM class (low, moderate, high, extreme), sampled every SEVERITY_STEP m.
- outside NSW the fires come from that state's own map (scripts/states), with
  no severity and `state` as their source.
- parkPct: share of the walk inside NPWS estate, where the NPWS map is kept
  for every fire. Outside it the maps hold only the fires other agencies sent
  in, so a walk outside parks with no fire is unknown, never unburnt.

Sources, all public:
- NPWS Fire History, wildfires and prescribed burns (DCCEEW, CC BY 4.0,
  monthly): polygons often run outside the estate, with RFS and Forestry fires
  imported at times. FireYear is written 201920 for the 2019-20 season.
- NSW Fire History (NSW RFS on the NSW open data portal): wildfires and
  hazard reduction burns from every NSW agency, RFS ICON from 2006, BRIMS and
  GUARDIAN burns.
- FESM, Fire Extent and Severity Mapping (DCCEEW with NSW RFS, Sentinel 2),
  2016-17 on.
- NPWS Estate (DCCEEW).

Run it again to pick up newly mapped fires: check.py runs it for every new or
changed spot, and .github/workflows/fire.yml refreshes every spot monthly.
"""
import importlib.util, json, math, subprocess, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

from shapely import transform
from shapely.geometry import LineString, Point, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('streams', ROOT / 'scripts' / 'streams' / 'build.py')
streams = importlib.util.module_from_spec(spec)
spec.loader.exec_module(streams)

NPWS = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Fire/NPWS_Fire_History/MapServer/0'
RFS = 'https://portal.data.nsw.gov.au/arcgis/rest/services/Hosted/NSW_Fire_History/FeatureServer/0'
FESM = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/Fire/FESM/MapServer'
ESTATE = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/EDP/Estate/MapServer/0'
# FESM layer id for each season's severity map (layer 0 is the group).
FESM_LAYERS = {'2016-17': 1, '2017-18': 2, '2018-19': 3, '2019-20': 4, '2020-21': 5, '2021-22': 6, '2022-23': 7, '2023-24': 8, '2024-25': 9, '2025-26': 10}
SEVERITY = {'low': 'low', 'moderate': 'moderate', 'medium': 'moderate', 'high': 'high', 'extreme': 'extreme'}
MIN_PCT = 5           # a fire touching less of the walk than this is left out of the summary
SEVERITY_STEP = 100   # metres between severity samples
SEVERITY_MAX = 40     # samples per option at most
PAD = 0.01


def metres_of(lat):
    k = (111320 * math.cos(math.radians(lat)), 110574)
    return k, lambda g: transform(g, lambda xy: xy * k)


def season_of(npws_year=None, rfs_season=None, rfs_year=None):
    """'2019-20' from NPWS 201920, RFS '201920', or a bare year (the season it starts)."""
    v = str(npws_year or rfs_season or '')
    if len(v) == 6 and v.isdigit():
        return f'{v[:4]}-{v[4:]}'
    y = int(v) if v.isdigit() and len(v) == 4 else rfs_year
    if not y or y < 1900:
        return None
    return f'{y}-{str(y + 1)[2:]}'


def fires_near(box, cache):
    tag = '_'.join(f'{v:.2f}' for v in box)
    out = []
    # Outside NSW the query below is answered from that state's own fire map.
    own = 'npws' if streams.states.state_of((box[0] + box[2]) / 2, (box[1] + box[3]) / 2) == 'NSW' else 'state'
    for f in streams.query(NPWS, box, '1=1', 'FireYear,FireType,Label', cache, f'npwsfire_{tag}'):
        p = f['properties']
        s = season_of(npws_year=p['FireYear'])
        if s and f['geometry']:
            out.append((s, 'wildfire' if p['FireType'] == 1 else 'planned', own, shape(f['geometry']).buffer(0)))
    for f in streams.query(RFS, box, '1=1', 'fireseason,yearoffire,firetypecategory', cache, f'rfsfire_{tag}'):
        p = f['properties']
        s = season_of(rfs_season=p['fireseason'], rfs_year=p['yearoffire'])
        if s and f['geometry'] and p['firetypecategory'] in (1, 2):
            out.append((s, 'wildfire' if p['firetypecategory'] == 1 else 'planned', 'rfs', shape(f['geometry']).buffer(0)))
    return out


def estate_near(box, cache):
    tag = '_'.join(f'{v:.2f}' for v in box)
    return [shape(f['geometry']).buffer(0) for f in streams.query(ESTATE, box, '1=1', 'OBJECTID', cache, f'estate_{tag}') if f['geometry']]


def identify(lng, lat, layers):
    if streams.states.state_of(lng, lat) != 'NSW':
        return {}  # severity is only mapped for NSW
    q = urllib.parse.urlencode({'geometry': f'{lng},{lat}', 'geometryType': 'esriGeometryPoint', 'sr': 4326,
                                'layers': 'all:' + ','.join(map(str, layers)), 'tolerance': 0,
                                'mapExtent': f'{lng - 0.01},{lat - 0.01},{lng + 0.01},{lat + 0.01}', 'imageDisplay': '200,200,96',
                                'returnGeometry': 'false', 'f': 'json'})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(f'{FESM}/identify?{q}', headers={'User-Agent': 'herp-data/0.1'}), timeout=60) as r:
                d = json.load(r)
            break
        except OSError:
            if attempt == 3:
                return {}
            time.sleep(2 ** attempt)
    out = {}
    for r in d.get('results', []):
        label = (r['attributes'].get('Raster.LABEL') or '').strip().lower().split(' ')[0]
        if label in SEVERITY:
            out[r['layerId']] = SEVERITY[label]
    return out


def fire(route, cache):
    pts = [p for o in route['options'] for p in o['path']]
    lat = sum(p[0] for p in pts) / len(pts)
    k, m = metres_of(lat)
    box = (min(p[1] for p in pts) - PAD, min(p[0] for p in pts) - PAD, max(p[1] for p in pts) + PAD, max(p[0] for p in pts) + PAD)
    found = fires_near(box, cache)
    park = unary_union([m(g) for g in estate_near(box, cache)])
    now = date.today().year
    res = {}
    for o in route['options']:
        line = LineString([(b * k[0], a * k[1]) for a, b in o['path']])
        L = line.length or 1
        groups = {}
        for s, t, src, g in found:
            gm = m(g)
            if not gm.intersects(line):
                continue
            key = (s, t)
            groups.setdefault(key, {'g': [], 'src': set()})
            groups[key]['g'].append(gm)
            groups[key]['src'].add(src)
        fires = []
        burnt_by_season = {}
        for (s, t), v in groups.items():
            part = line.intersection(unary_union(v['g']))
            pct = round(100 * part.length / L)
            if pct < 1:
                continue
            fires.append({'season': s, 'type': t, 'pct': pct, 'source': sorted(v['src'])})
            burnt_by_season[s] = unary_union([burnt_by_season[s], part]) if s in burnt_by_season else part
        fires.sort(key=lambda f: (f['season'], f['pct']), reverse=True)
        season_pct = {s: round(100 * g.length / L) for s, g in burnt_by_season.items()}
        big = sorted((s for s, p in season_pct.items() if p >= MIN_PCT), reverse=True)
        out = {'parkPct': round(100 * line.intersection(park).length / L) if not park.is_empty else 0, 'fires': fires}
        if big:
            last = big[0]
            out.update({'lastSeason': last, 'lastPct': min(100, season_pct[last]),
                        'lastType': max((f for f in fires if f['season'] == last), key=lambda f: f['pct'])['type']})
        for n in (10, 20, 30):
            out[f'seasons{n}'] = sum(1 for s in big if int(s[:4]) >= now - n)
        sev = []
        todo = [s for s in big if s in FESM_LAYERS]
        if todo:
            # A fire that only touches the route leaves a point behind: keep the lines.
            burnt = unary_union([part for s in todo for part in getattr(burnt_by_season[s], 'geoms', [burnt_by_season[s]]) if part.length])
            n = min(SEVERITY_MAX, max(1, int(burnt.length // SEVERITY_STEP)))
            where = [burnt.interpolate((i + 0.5) * burnt.length / n) for i in range(n)]
            samples = [identify(p.x / k[0], p.y / k[1], [FESM_LAYERS[s] for s in todo]) for p in where]
            for s in todo:
                lid = FESM_LAYERS[s]
                # Only samples inside this season's burnt part count for it.
                inside = [smp.get(lid) for smp, p in zip(samples, where) if burnt_by_season[s].distance(p) < 1]
                got = [c for c in inside if c]
                if got:
                    sev.append({'season': s, **{c: round(100 * got.count(c) / len(got)) for c in ('low', 'moderate', 'high', 'extreme') if c in got}, 'n': len(got)})
        if sev:
            out['severity'] = sev
        res[o['id']] = out
    return res


def main(cache, ids):
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    routes = {r['id']: r for r in json.loads((ROOT / 'data/routes.json').read_text())['routes']}
    out = ROOT / 'data' / 'spot-habitat.json'
    d = json.loads(out.read_text())
    todo = [c for c in d['checks'] if (not ids or c['id'] in ids) and c['id'] in routes]
    with ThreadPoolExecutor(4) as pool:
        found = list(pool.map(lambda c: fire(routes[c['id']], cache), todo))
    for c, f in zip(todo, found):
        for o in c['options']:
            if o['id'] in f:
                o['fire'] = f[o['id']]
    head = '{"schemaVersion":1,"source":"%s","checks":[\n' % d['source']
    out.write_text(head + ',\n'.join(json.dumps(c, separators=(',', ':')) for c in d['checks']) + '\n]}\n')
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    print(f'{len(todo)} spots')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2:])
