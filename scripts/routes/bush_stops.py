#!/usr/bin/env python3
"""Stops on walks and drives that are not a creek or a rock wall, from the maps.

    HABITAT_DIR=<habitatDir> python3 -I scripts/routes/bush_stops.py <cacheDir> [spotId ...]

Unpack habitat.tar.gz from the habitat-data release into habitatDir. No ids
means every spot. Safe to run again: it takes out its own stops first. Run it
after mix.py on a new walk. It adds, to every route option:

- habitat: the middle of the longest stretch of each kind of bush (150 m or more
  of the line, 400 m on a drive), up to three. The app lists the places to check
  there and the animals that use each (src/stops.js).
- pond: a mapped lake, pond, dam or swamp within 30 m, unless it is tidal or a
  stretch of river.
- swamp: 40 m or more of line through or within 10 m of a freshwater swamp plant
  community. Told by the community's own name: forest along a river is wetland
  on the map too, and is not a swamp.

Drives get only habitat stops. A stop goes in only when something on the spot's
night list uses such a place (data/stop-places.json). The distances and the
counts are judgement calls. Nothing here says a log, a leaf pile or a frog was
seen: the wording in the app says it comes from the map.
"""
import json, math, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts' / 'spot-habitat'))
import water as fresh  # noqa: E402  the NSW and state water maps, and HABITAT_DIR
from shapely import STRtree, transform  # noqa: E402
from shapely.geometry import LineString, Point, shape  # noqa: E402
from shapely.ops import unary_union  # noqa: E402

STEP = 20
RUN_M = {'walk': 150, 'cruise': 400}
APART = {'walk': 80, 'cruise': 300}  # metres between one of these stops and any other
MAX_BUSH = 3
POND_M, SWAMP_RUN = 30, 40
CROC_SOUTH = {'QLD': -24.2, 'NT': -19, 'WA': -19}  # Queensland's as in build.py
NAMES = {'wet-forest-gully': 'wet forest', 'woodland-ridge': 'woodland', 'heath-rock': 'heath', 'grassy-woodland': 'grassy woodland', 'mallee-woodland': 'mallee and dry woodland', 'saltbush-mulga': 'saltbush and mulga', 'spinifex': 'spinifex'}
SWAMP = re.compile(r'swamp|bog|\bfens?\b|sedge|wetland|moorland|(wet|damp) heath|reedland|rushland|peatland|lepironia', re.I)
NOT_SWAMP = re.compile(r'estuar|saline|mangrove|stream|\blake|river(flat| oak| red gum)|riparian|rocky creeks|intermittent|\bdry\b', re.I)
RUNNING = re.compile(r'\b(river|creek|rivulet|brook|stream|canal|channel|drain|estuary|inlet)\b', re.I)  # a wide river is drawn as an area too
MINE = {'pond', 'swamp', 'habitat'}  # kinds this script owns
PLACES = {'walk': {'open-ground', 'road', 'leaf-litter', 'fallen-timber', 'trees', 'shrubs', 'spinifex'}, 'cruise': {'road'}}
CROC = ' Crocodile country: stay on the track, more than 5 m from the edge.'


def bush_text(name, mode):
    if mode == 'cruise': return f'The longest stretch of {name} beside this road, from the habitat map. Slow right down and watch the road and both edges. Stop only where it is legal and safe, never on the road.'
    return f'The longest stretch of {name} beside this track, from the habitat map. Go slowly and look only: leave logs, rocks and leaves as they are.'


def tiles(box):
    """(zone or None, community name or '', shape in degrees) of everything the habitat map draws in a box."""
    index = tiles.index = getattr(tiles, 'index', None) or json.loads((fresh.HABITAT / 'index.json').read_text())
    built = tiles.built = getattr(tiles, 'built', None) or set(index['tiles'])
    n = 2 ** 12
    tx = lambda x: int((x + 180) / 360 * n)
    ty = lambda y: int((1 - math.asinh(math.tan(math.radians(y))) / math.pi) / 2 * n)
    for x in range(tx(box[0]), tx(box[2]) + 1):
        for y in range(ty(box[3]), ty(box[1]) + 1):
            if f'{x}_{y}' not in built: continue
            for kind in ('zones', 'communities'):
                f = fresh.HABITAT / kind / f'{x}_{y}.json'
                if not f.exists(): continue
                for p in json.loads(f.read_text())['features']:
                    q = p['properties']
                    if kind == 'zones' and 'z' in q: yield q['z'], '', shape(p['geometry'])
                    elif kind == 'communities' and q.get('z') == 'wetland-creek': yield None, index['communities'][q['c']], shape(p['geometry'])


def runs(flags, gap=2):
    """[(first, last)] of the true stretches in a list, joining across `gap` or fewer false ones."""
    out = []
    for i, on in enumerate(flags):
        if not on: continue
        if out and i - out[-1][1] <= gap + 1: out[-1][1] = i
        else: out.append([i, i])
    return out


def along(line, stops, m):
    """How far along the line each stop is. A line may pass a place twice, so they are read in order."""
    n = int(line.length // 5) + 1
    pts = [line.interpolate(i * 5) for i in range(n)]
    out, at = [], 0
    for s in stops:
        p = m(Point(s['at'][1], s['at'][0]))
        away = [pts[i].distance(p) for i in range(at, n)]
        best = min(away)
        at += next(i for i, d in enumerate(away) if d <= best + 3)
        out.append(at * 5)
    return out


def names_animal(spot, uses, places, habitat=None):
    return any(t['group'] != 'dusk' and places & uses.get(t['speciesId'], set()) for z in spot['zones'] if habitat in (None, z['habitat']) for t in z['targets'])


def stops_for(spot, option, bush, swamps, ponds, uses, m):
    """The option's stops with these ones worked in, numbered again."""
    mode = option['mode']
    line = m(LineString([(b, a) for a, b in option['path']]))
    kept = [s for s in option.get('stops', []) if s['kind'] not in MINE]
    old = [s for s in option.get('stops', []) if s['kind'] in MINE]
    have = list(zip(along(line, kept, m), kept))
    new = []
    clear = lambda d: min((abs(d - e) for e, _ in have + new), default=1e9)
    crocs = CROC if mode == 'walk' and option['path'][0][0] > CROC_SOUTH.get(spot.get('state'), 90) else ''

    def add(d, kind, title, habitat, text):
        p = line.interpolate(d)
        new.append((d, {'kind': kind, 'title': title, 'at': p, 'habitat': habitat, 'text': text}))

    samples = [line.interpolate(d) for d in range(0, int(line.length) + 1, STEP)]
    if mode == 'walk' and names_animal(spot, uses, {'still-water'}):
        near = sorted((line.project(g.centroid), name) for g, name in ponds if g.distance(line) <= POND_M)
        for d, name in near:
            if clear(d) >= APART[mode] and sum(s['kind'] == 'pond' for _, s in new) < 2:
                add(d, 'pond', f'Still water: {name}' if name else 'Pond or dam', 'wetland-creek', 'Mapped still water beside the track. Torch off and listen first, then scan the edge, the reeds and the plants over the water from the track.' + crocs)
    if mode == 'walk' and names_animal(spot, uses, {'still-water', 'soak'}):
        found = runs([any(swamps[1][i].distance(p) <= 10 for i in swamps[0].query(p.buffer(10))) for p in samples])
        found = sorted((r for r in found if (r[1] - r[0] + 1) * STEP >= SWAMP_RUN), key=lambda r: r[0] - r[1])
        for a, b in found[:1]:
            d = max((i * STEP for i in range(a, b + 1)), key=lambda x: (min(clear(x), APART[mode]), -abs(x - (a + b) / 2 * STEP)))
            if clear(d) >= APART[mode]: add(d, 'swamp', 'Swamp beside the track', 'wetland-creek', 'The plant map shows swamp, bog or wet heath here. Listen from the track, then scan the sedges, wet ground and any shallow water. Stay on the track.' + crocs)
    # The kind of bush at each sample: the closest within 10 m, as in mix.py. A drive's verge is wider.
    reach = 40 if mode == 'cruise' else 10
    kinds = [min(((bush[1][i][0].distance(p), bush[1][i][1]) for i in bush[0].query(p.buffer(reach))), default=(1e9, None)) for p in samples]
    kinds = [z if d <= reach else None for d, z in kinds]
    # Nothing drawn here (a road between cattle leases, or a map not made yet): when
    # the measured mix is nearly all one kind of bush, any part of the line is in it.
    if not any(kinds):
        z, pct = max((option.get('habitatMix') or {'none': 100}).items(), key=lambda kv: kv[1])
        if z in NAMES and pct >= 90: kinds = [z] * len(kinds)
    stretches = []
    for z in NAMES:
        if not names_animal(spot, uses, PLACES[mode], z): continue
        best = max(runs([k == z for k in kinds]), key=lambda r: r[1] - r[0], default=None)
        if best and (best[1] - best[0]) * STEP >= RUN_M[mode]: stretches.append((best[1] - best[0], best, z))
    for _, (a, b), z in sorted(stretches, key=lambda s: -s[0])[:MAX_BUSH]:
        d = max((i * STEP for i in range(a, b + 1)), key=lambda x: (min(clear(x), APART[mode]), -abs(x - (a + b) / 2 * STEP)))
        if clear(d) < APART[mode]: continue
        add(d, 'habitat', NAMES[z][0].upper() + NAMES[z][1:], z, bush_text(NAMES[z], mode))
    if not new and not kept: return old  # nothing better: the walk keeps the one it had
    out = []
    back = m(Point(1, 1))
    for i, (_, s) in enumerate(sorted(have + new, key=lambda x: x[0])):
        s = {**s}
        if isinstance(s['at'], Point): s['at'] = [round(s['at'].y / back.y, 5), round(s['at'].x / back.x, 5)]
        out.append({'n': i + 1, **{k: s[k] for k in ('kind', 'title', 'at', 'habitat', 'text', 'source') if k in s}})
    return out


def work(spot, route, uses, cache):
    paths = [o['path'] for o in route['options'] if len(o['path']) > 1]
    if not paths: return {}
    ys, xs = zip(*(p for path in paths for p in path))
    pad = 0.0006
    box = (min(xs) - pad, min(ys) - pad, max(xs) + pad, max(ys) + pad)
    m = fresh.metres((box[1] + box[3]) / 2)
    near = unary_union([m(LineString([(b, a) for a, b in p])) for p in paths]).buffer(45)
    bush, swamps = [], []
    for z, community, g in tiles(box):
        if z not in NAMES and not (community and SWAMP.search(community) and not NOT_SWAMP.search(community)): continue
        g = m(g).buffer(0)
        if g.intersects(near): (swamps.append(g) if community else bush.append((g, z)))
    ponds = still_water(box, m, cache) if any(o['mode'] == 'walk' for o in route['options']) else []
    grounds = (STRtree([g for g, _ in bush]), bush), (STRtree(swamps), swamps)
    return {o['id']: stops_for(spot, o, *grounds, ponds, uses, m) for o in route['options'] if len(o['path']) > 1}


def still_water(box, m, cache):
    """[(shape, name)] of mapped lakes, ponds, dams and swamps, tidal ones left out."""
    tag = '_'.join(f'{v:.4f}' for v in box)
    q = fresh.streams.query
    areas = {f['properties']['topoid']: f for f in q(fresh.AREAS, box, 'classsubtype = 1', 'topoid,hydroname', cache, f'pond_{tag}') if f['geometry']}
    if not areas: return []
    salt = unary_union([shape(f['geometry']).buffer(0) for f in q(fresh.streams.ESTUARY, box, "TYPE='ESTUARY'", 'TYPE', cache, f'salt_{tag}') if f['geometry']])
    out = []
    for f in areas.values():
        g = shape(f['geometry']).buffer(0)
        if g.is_empty or g.intersection(salt).area >= 0.5 * g.area: continue
        name = (f['properties'].get('hydroname') or '').strip()
        g = m(g)
        if RUNNING.search(name) or 4 * math.pi * g.area / g.length ** 2 < 0.05: continue  # long and thin: a stretch of river
        out.append((g, name.title() if name.isupper() else name))
    return out


def main(cache, only):
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    read = lambda f: json.loads((ROOT / 'data' / f).read_text())
    spots = {s['id']: s for s in read('spots.json')['spots']}
    uses = {r['id']: {u['place'] for u in r['uses']} for r in read('stop-places.json')['records']}
    data = read('routes.json')
    todo = [r for r in data['routes'] if not only or r['id'] in only]
    count, failed = {}, []

    def one(r):
        try: return work(spots[r['id']], r, uses, cache)
        except (Exception, SystemExit) as e: return e
    with ThreadPoolExecutor(12) as pool:
        for r, got in zip(todo, pool.map(one, todo)):
            if isinstance(got, BaseException):
                failed.append(f"{r['id']}: {type(got).__name__} {str(got)[:160]}")
                continue
            for o in r['options']:
                if o['id'] in got and got[o['id']]:
                    o['stops'] = got[o['id']]
                    for s in o['stops']: count[s['kind']] = count.get(s['kind'], 0) + 1
    (ROOT / 'data' / 'routes.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')))
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    print(len(todo) - len(failed), 'routes done', count)
    if failed: raise SystemExit('Not done, left as they were:\n' + '\n'.join(failed))


if __name__ == '__main__':
    main(sys.argv[1], set(sys.argv[2:]))
