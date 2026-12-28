"""Spots already in the app that a trail missing from OpenStreetMap could make bigger: a longer loop or another route.

Usage: TRAILS=<folder> python3 -I scripts/areas/extend.py <habitatDir> <out.json> [<west> <south> <east> <north>]

With no box it covers every habitat tile in the folder.

Every find is UNCHECKED and private, like the area finder's lists: a person builds the route and runs every normal check.
Trails come from scripts/trails/extra.py. One the source marks as not public is never offered, nor ground in a no-entry catchment.
What a walk in the app already covers is taken out first, so only new ground counts. All limits are judgement calls.
"""
import importlib.util, json, math, re, sys
from pathlib import Path
import shapely
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
SAME_M = 25     # this close to a walk in the app is the same ground
JOIN_M = 30     # meets the walk (the same as extra.py)
NEAR_M = 250    # close enough that a mapped track may link the two
NEW_M = 150     # less new trail than this is not worth a change
AWAY_M = 100    # a trail that never gets further than this from the walk is mostly the same track, drawn apart on two maps
REACH_M = 2000  # new trail further than this from the walk is another spot
HABITAT_PCT = 60
APART_M = 150   # a loop must leave and come back this far apart
KY = 110574
PLAIN = {'lookout', 'track', 'trail', 'walk', 'walking', 'road', 'circuit', 'creek', 'mount', 'park', 'loop', 'fire', 'ridge', 'river', 'falls', 'forestry', 'internal', 'roads'}


def load(path, *argv):
    sys.argv = [path, *argv]
    spec = importlib.util.spec_from_file_location(Path(path).stem.replace('-', '_'), ROOT / 'scripts' / path)
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    return mod


def parts(g): return [p for p in shapely.get_parts(g) if p.geom_type == 'LineString' and p.length > 0]


def joined(pieces):
    """The pieces in groups that meet end to end or cross, so a trail cut in many parts counts as one."""
    tree, group = STRtree(pieces), list(range(len(pieces)))
    def top(i):
        while group[i] != i: i = group[i]
        return i
    for i, g in enumerate(pieces):
        for j in tree.query(g, predicate='dwithin', distance=JOIN_M): group[top(int(j))] = top(i)
    out = {}
    for i in range(len(pieces)): out.setdefault(top(i), []).append(i)
    return list(out.values())


def telling(name): return {w for w in re.split(r'[^a-z]+', name.lower()) if len(w) > 3} - PLAIN


def meets(walk, trail):
    """Where the trail comes within reach of the walk, one point for each separate place."""
    found = []
    for p in parts(trail):
        for c in (shapely.Point(p.coords[0]), shapely.Point(p.coords[-1])):
            if walk.distance(c) <= JOIN_M + SAME_M and all(c.distance(o) > APART_M for o in found): found.append(c)
    return found


def main(habitat, out, *box):
    extra, houses, mix = load('trails/extra.py'), load('feasibility/houses.py'), load('routes/mix.py', habitat)
    zoom = json.loads((ROOT / 'data' / 'habitat' / 'index.json').read_text())['tileZoom']
    tiles = [f.stem for f in (Path(habitat) / 'zones').glob('*.json')]
    w, s, e, n = zip(*(mix.bounds(t, zoom) for t in tiles))
    box = tuple(map(float, box)) if box else (min(w), min(s), max(e), max(n))
    k = (111320 * math.cos(math.radians((box[1] + box[3]) / 2)), KY)
    metres = lambda g: shapely.transform(g, lambda a: a * k)
    latlng = lambda g: [[round(y / k[1], 5), round(x / k[0], 5)] for x, y in g.coords]
    walks = []
    for f in sorted((ROOT / 'records' / 'routes').glob('[!_]*.json')):
        r = json.loads(f.read_text())
        for o in r.get('options', []):
            a, b = o['path'][0]
            if o['mode'] == 'walk' and len(o['path']) > 1 and box[0] <= b <= box[2] and box[1] <= a <= box[3]:
                walks.append((r['id'], o, shapely.LineString([(y * k[0], x * k[1]) for x, y in o['path']])))
    if not walks or not extra.read(box): return Path(out).write_text('{"spots": []}')  # no walk, or no trail file for this state yet
    protected = load('feasibility/protected.py').Protected().with_states(box)
    lines = [w[2] for w in walks]
    tree = STRtree(lines)
    rows, pieces = [], []
    for r in extra.read(box):
        g = metres(shapely.from_wkb(r['geometry']))
        if r['public'] == 'no' or g.geom_type != 'LineString': continue
        for i in tree.query(g, predicate='dwithin', distance=SAME_M): g = g.difference(lines[i].buffer(SAME_M))
        for p in parts(g): rows.append(r); pieces.append(p)
    finds, left = {}, {'same track, drawn apart': 0, 'poor habitat': 0, 'no entry': 0}
    for group in joined(pieces):
        trail = shapely.union_all([pieces[i] for i in group])
        for w in tree.query(trail, predicate='dwithin', distance=NEAR_M):
            spot, option, line = walks[w]
            new = [(i, p) for i in group for p in parts(pieces[i].intersection(line.buffer(REACH_M)))]
            m = round(sum(p.length for _, p in new))
            if m < NEW_M: continue
            here = shapely.union_all([p for _, p in new])
            if shapely.distance(shapely.points(shapely.get_coordinates(here)), line).max() < AWAY_M: left['same track, drawn apart'] += 1; continue
            ends = meets(line, here)
            names = sorted({rows[i]['name'] for i, _ in new if rows[i]['name']})
            finds.setdefault(spot, []).append({'option': option['id'], 'walkKm': option['lengthKm'], 'newM': m, 'sameName': bool(set().union(*map(telling, names)) & set().union(*map(telling, [spot, *option.get('mappedNames', [])]))), 'awayM': round(max(0, here.distance(line) - SAME_M)),
                                              'kind': 'loop' if len(ends) > 1 else 'joins' if ends else 'near', 'meetsAt': [latlng(shapely.LineString([c, c]))[0] for c in ends],
                                              'trails': sorted({rows[i]['id'] for i, _ in new}), 'names': names,
                                              'sources': sorted({rows[i]['source'] for i, _ in new}), 'trust': 'high' if all(rows[i]['trust'] == 'high' for i, _ in new) else 'medium', 'public': 'yes' if all(rows[i]['public'] == 'yes' for i, _ in new) else 'unknown',
                                              'paths': [latlng(p) for _, p in new]})
    order = {'loop': 0, 'joins': 1, 'near': 2}
    spots = []
    for spot, found in finds.items():
        keep, seen = [], set()
        for x in sorted(found, key=lambda x: (order[x['kind']], -x['newM'])):
            if set(x['trails']) <= seen: continue  # another option of the same spot already has it
            seen |= set(x['trails'])
            size = [shapely.LineString([(b * k[0], a * k[1]) for a, b in p]).length for p in x['paths']]
            total = {}
            for p, m in zip(x['paths'], size):
                for z, v in mix.mix_of(p, tiles, zoom).items(): total[z] = total.get(z, 0) + v * m
            x['habitatMix'] = {z: round(v / sum(size)) for z, v in sorted(total.items(), key=lambda t: -t[1])}
            if 100 - x['habitatMix'].get('none', 0) < HABITAT_PCT: left['poor habitat'] += 1; continue
            if protected.measure(x['paths'])['noEntryM']: left['no entry'] += 1; continue
            keep.append(x)
        if keep: spots.append({'spot': spot, 'finds': keep})
    if spots: homes = houses.Homes(houses.box_of([p for s in spots for x in s['finds'] for p in x['paths']]))
    for s in spots:
        for x in s['finds']:
            scale, near, large = homes.near(x['paths'])
            got = [(houses.measure(p, scale, near, large)['housesPct'], len(p)) for p in x['paths']]
            x['housesPct'] = round(sum(a * n for a, n in got) / sum(n for _, n in got))
    spots.sort(key=lambda s: (order[s['finds'][0]['kind']], -s['finds'][0]['newM']))
    Path(out).write_text(json.dumps({'status': 'UNCHECKED: private list, never for the app until fully checked', 'box': box, 'leftOut': left, 'spots': spots}, separators=(',', ':')))
    kinds = [x['kind'] for s in spots for x in s['finds']]
    print(len(walks), 'walks,', len(spots), 'spots with a find:', {k: kinds.count(k) for k in order}, 'left out', left)


if __name__ == '__main__':
    main(*sys.argv[1:])
