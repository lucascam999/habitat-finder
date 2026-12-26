"""What the ground is within 100 m of a spot's routes, from NSW Seamless Geology.

Usage: python3 -I scripts/spot-habitat/ground.py <cacheDir> [<spotId> ...]
(no ids = every spot). check.py calls ground() too, for the spots it checks.

The top mapped unit wins: Cenozoic cover (alluvium, clay, gravel, coastal sand)
over the bedrock under it. Each unit is put in one class by its dominant rock:
- sandstone: sandstone and conglomerate (Hawkesbury, Narrabeen Group and the
  like; Narrabeen units mapped only as clastic rock count unless named for
  claystone), where Red-crowned Toadlets, Broad-tailed Geckos and
  Broad-headed Snakes live (their profiles' sources);
- rock: other hard rock that makes outcrops (granite, volcanics, metasediments,
  limestone, quartzite);
- sand: coastal and windblown sand;
- clay: shale, claystone, mudstone, siltstone, coal, alluvium, clay and gravel.
Shares are of the mapped ground within 100 m; null when nothing is mapped.

Source: NSW Seamless Geology (Geological Survey of NSW, CC BY 4.0).
"""
import hashlib, importlib.util, json, math, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from shapely import transform
from shapely.geometry import LineString, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('streams', ROOT / 'scripts' / 'streams' / 'build.py')
streams = importlib.util.module_from_spec(spec)
spec.loader.exec_module(streams)

GEOLOGY = 'https://spatial.industry.nsw.gov.au/arcgis/rest/services/Minerals/NSW_SeamlessGeology_Zone56_%s/MapServer/%d'
# Top first: Cenozoic sediments, then Cenozoic and Mesozoic igneous rock, then
# the Sydney Basin, then the older fold belts it lies on (their layers run on under it).
LAYERS = [('CSP', 2), ('CIP', 3), ('MIP', 2), ('PTB', 5), ('LAO', 5), ('NEO', 5)]
NEAR = 100
FIELDS = 'Unit_Name,Dominant_Lithology'

SAND = re.compile(r'\bsand\b|coastal|dune|beach|barrier', re.I)
SOFT = re.compile(r'shale|claystone|mudstone|siltstone|coal|laminite|clay|gravel|alluvi|silt|mud|colluvi|regolith|soil|lake|swamp|estuar', re.I)
SANDSTONE = re.compile(r'sandstone|conglomerate|quartz arenite', re.I)


def classify(props, cover):
    name, rock = props.get('Unit_Name') or '', props.get('Dominant_Lithology') or ''
    text = f'{rock} {name}'
    if cover:
        return 'sand' if SAND.search(text) and not re.search(r'alluvi', text, re.I) else 'clay'
    if SANDSTONE.search(rock):
        return 'sandstone'
    # Narrabeen Group formations mapped only as clastic rock (Terrigal, Tuggerah):
    # sandstone unless the unit is named for claystone or shale (judgement call).
    if rock == 'Clastic sedimentary rock':
        return 'clay' if SOFT.search(name) else 'sandstone'
    if SOFT.search(rock):
        return 'clay'
    return 'rock'


def metres(lat):
    k = (111320 * math.cos(math.radians(lat)), 110574)
    return lambda g: transform(g, lambda xy: xy * k)


def ground(route, cache):
    paths = [o['path'] for o in route['options'] if len(o['path']) > 1]
    ys, xs = zip(*(p for path in paths for p in path))
    box = (round(min(xs) - 0.002, 4), round(min(ys) - 0.002, 4), round(max(xs) + 0.002, 4), round(max(ys) + 0.002, 4))
    m = metres((min(ys) + max(ys)) / 2)
    near = unary_union([m(LineString([(b, a) for a, b in path])) for path in paths]).buffer(NEAR)
    tag = hashlib.sha1(repr(box).encode()).hexdigest()[:10]
    parts, above = [], None
    for kind, layer in LAYERS:
        mine = []
        for f in streams.query(GEOLOGY % (kind, layer), box, '1=1', FIELDS, cache, f'geo_{kind}_{tag}'):
            if f['geometry']:
                g = m(shape(f['geometry']).buffer(0)).intersection(near)
                if above is not None:
                    g = g.difference(above)
                if not g.is_empty:
                    mine.append((classify(f['properties'], kind == 'CSP'), f['properties'].get('Unit_Name'), g))
        parts += mine
        if mine:
            here = unary_union([g for _, _, g in mine])
            above = here if above is None else above.union(here)
    total = sum(g.area for _, _, g in parts)
    if total < 0.2 * near.area:
        return None
    share = lambda c: round(100 * sum(g.area for k, _, g in parts if k == c) / total)
    units = {}
    for _, n, g in parts:
        units[n] = units.get(n, 0) + g.area
    return {'sandstonePct': share('sandstone'), 'rockPct': share('rock'), 'sandPct': share('sand'), 'clayPct': share('clay'),
            'units': [n for n, a in sorted(units.items(), key=lambda x: -x[1]) if n and a >= 0.05 * total][:4]}


def main(cache, ids):
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    routes = {r['id']: r for r in json.loads((ROOT / 'data/routes.json').read_text())['routes']}
    out = ROOT / 'data' / 'spot-habitat.json'
    d = json.loads(out.read_text())
    todo = [c for c in d['checks'] if (not ids or c['id'] in ids) and c['id'] in routes]
    with ThreadPoolExecutor(6) as pool:
        found = list(pool.map(lambda c: ground(routes[c['id']], cache), todo))
    for c, g in zip(todo, found):
        if g is None:
            c.pop('ground', None)
        else:
            c['ground'] = g
    head = '{"schemaVersion":1,"source":"%s","checks":[\n' % d['source']
    out.write_text(head + ',\n'.join(json.dumps(c, separators=(',', ':')) for c in d['checks']) + '\n]}\n')
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    print(f'{len(todo)} spots, {sum(g is None for g in found)} with no mapped ground')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2:])
