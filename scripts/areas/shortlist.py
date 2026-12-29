"""Plan and join area finder runs into one ranked shortlist for a person to check.

Usage:
  python3 -I scripts/areas/shortlist.py plan <radius> <lat,lng> [<lat,lng> ...]
      Print {"cells": [...], "tiles": [...]}: 30 km squares covering the circles, and the habitat tiles they need.
  python3 -I scripts/areas/shortlist.py join <radius> <resultsDir> <out.json> <lat,lng> [<lat,lng> ...]
      Join results (one file per square), drop repeats and anything the app already has, and rank.
  python3 -I scripts/areas/shortlist.py publish <shortlist.json> <out.json>
      Mark walks National Parks publishes (published.json, from published.py), move them up, and add the
      published walks the finder missed, so none is lost.

<radius> is in km, or a ring such as 100-200 for only what lies between the two.

The list is private working data. Nothing in it goes in the app until it passes the full checks.
"""
import importlib.util, json, math, re, subprocess, sys
from collections import Counter
from datetime import date
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SYNC = ['node', ROOT / 'scripts/records/sync.mjs']
subprocess.run(SYNC, check=True)  # data/spots.json and the like, from records/
CELL_KM, REACH_KM = 30, 18  # each square is read 3 km past its edge, so walks that cross it are whole


def km(a, b):
    k = 111.32 * math.cos(math.radians((a[0] + b[0]) / 2))
    return math.hypot((a[0] - b[0]) * 110.574, (a[1] - b[1]) * k)


def ring(text):
    """'100' is everything within 100 km; '100-200' only what is between 100 and 200 km from the nearest centre."""
    a, _, b = text.partition('-')
    return (float(a), float(b)) if b else (0.0, float(a))


def plan(inner, radius, centres):
    spec = importlib.util.spec_from_file_location('region', ROOT / 'scripts' / 'habitat' / 'region.py')
    region = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(region)
    lat0, lng0 = centres[0]
    dy, dx = CELL_KM / 110.574, CELL_KM / (111.32 * math.cos(math.radians(lat0)))
    n = math.ceil((radius + max(km(centres[0], c) for c in centres)) / CELL_KM) + 1
    cells = [(round(lat0 + i * dy, 4), round(lng0 + j * dx, 4)) for i in range(-n, n + 1) for j in range(-n, n + 1)]
    cells = [c for c in cells if any(km(c, m) < radius + CELL_KM * 0.71 for m in centres)]
    tiles = {t for c in centres for t in region.tiles_in_circle(*c, radius + 2)}
    if inner:
        # A square or tile is not needed when all of it is inside the area already searched.
        cells = [c for c in cells if min(km(c, m) for m in centres) > inner - CELL_KM * 0.71]
        middle = lambda t: region.tile_bounds(*map(int, t.split('_')))
        tiles = {t for t in tiles for w, s, e, n in [middle(t)] if min(km(((s + n) / 2, (w + e) / 2), m) for m in centres) > inner - 10}
    tiles = sorted(tiles)
    return {'cells': cells, 'tiles': tiles}


# The only finds that keep a named place off the list (Lucas, 29 Dec 2026). Any other goes back on for a person to look at.
REAL = {'no mapped bush along its tracks', 'named in a current NPWS closure notice'}
# Not the script's call and not a reason by itself: someone looks for real access, else Lucas decides by name.
ASK = {'no entry', 'track names say no entry, canyon or climbing'}


def points(path):
    """About one point every 25 m, on a grid, to see whether two walks use the same track."""
    out = set()
    for a, b in zip(path, path[1:]):
        steps = max(1, int(km(a, b) * 1000 // 25))
        for i in range(steps + 1):
            out.add((round((a[0] + (b[0] - a[0]) * i / steps) * 2000), round((a[1] + (b[1] - a[1]) * i / steps) * 1700)))
    return out


def seen_share(mine, seen):
    near = lambda p: any((p[0] + i, p[1] + j) in seen for i in (-1, 0, 1) for j in (-1, 0, 1))
    return sum(map(near, mine)) / len(mine)


def rough(r):
    """A cruise that may be a management trail or need a four-wheel drive."""
    return bool(r['forestTrack'] or re.search(r'trail|track|stock route', r['road'], re.I))


@lru_cache(None)
def state_of(at):
    spec = importlib.util.spec_from_file_location('states', ROOT / 'scripts' / 'states' / 'states.py')
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m.state_of(at[1], at[0])


def crocodiles(at):
    """Crocodile country, roughly: Queensland from Gladstone north, the Top End, and Western Australia from Broome north."""
    lat, lng = at
    return lat > -24 and lng > 138 or lat > -18 and lng > 128.5 or lat > -19


def to_check(r):
    out = ['crocodile country: the red warning goes on the page'] if crocodiles(r['path'][0]) else []
    return out + faults(r)


# Never reasons to leave a walk out (Lucas, 29 Dec 2026): each goes on the page as a note or a warning.
NOTES = {'mostly outside parks and reserves': 'who owns the land: most of it is outside parks and reserves',
         'parking not on a road or car park': 'where to park: the nearest spot is off the mapped roads',
         'gap between the car and the track': 'the way from the car to the track: no map joins them',
         'walks along a main road': 'part of it runs along a main road: say so, or start somewhere else',
         'mostly streets': 'much of it is on streets: look for a start closer to the bush',
         'turns around beside a main road': 'it ends beside a main road'}


def forest_road(r):
    """A forest road or four-wheel-drive track cars use: better driven than walked, and there are hundreds of them."""
    return any('State Forest' in (x or '') for x in r['land']) and bool(re.search(r'\b(road|rd|4wd)\b', r['name'], re.I))


def faults(r):
    out = []
    if r['kind'] == 'cruise':
        out = ['a gate is mapped on this road: say when it shuts, with the big warning' if r.get('gateOnRoad') else 'whether a gate shuts at night', 'a safe place to stop']
        if r['throughRoad'] or r['topSpeed'] >= 80: out.append('how busy it is at night' + (f": signed {r['topSpeed']} km/h" if r['topSpeed'] else ''))
        if r.get('privateBushPct', 0) >= 25: out.append(f"{r['privateBushPct']}% of the bush beside it is private land: look from the road only, never step over a fence")
        if r.get('pastHomes'): out.append(f"it passes homes ({r['homesPerKm']} a km): say so on the page")
        if rough(r): out.append('that an ordinary car is allowed and can get through: ' + ('part is a forest track' if r['forestTrack'] else 'the name says trail'))
        return out
    if not r['parking']['mappedCarPark']: out.append('which street to park on: no car park is mapped, which is normal')
    if r['parking'].get('gateOnTheWay'): out.append('a gate on the drive in may lock the car in: find its hours and put the big warning on the page')
    if r['parking'].get('mainRoad'): out.append('where to stop: the track meets a main road and no car park is mapped there')
    elif r['fastRoad']: out.append('the start is on a main or fast road')
    if r['unprovenLandM'] > 60: out.append(f"who owns {r['unprovenLandM']} m of the route: " + ('only its conservation zoning is known' if state_of(tuple(r['path'][0])) == 'NSW' else 'the land map puts the track just inside a private lot, or a boundary is out'))
    if r.get('privateM', 0) > 60: out.append(f"{r['privateM']} m crosses land no map shows as public: look for real access on foot. If there is none, mark it waiting")
    out += [NOTES[n] for n in r.get('notes', []) if n in NOTES]
    pieces = r.get('notOnOsm', {}).get('pieces', [])
    if any(p.get('trust') != 'high' for p in pieces):
        out.append(f"that the trail is still there: {r['notOnOsm']['m']} m is only on a government map, so look at an aerial photo")
    if any(p['public'] != 'yes' for p in pieces): out.append('that people may walk the trail: the government map it comes from does not say')
    if r['nearCliffM'] or r.get('cliffEnd'): out.append((f"{r['nearCliffM']} m runs near a mapped cliff" if r['nearCliffM'] else 'it turns around near a mapped cliff') + ': the red warning goes on the page')
    if r.get('steep'): out.append('steep ground on or beside the track: the red warning goes on the page')
    if r['namedPct'] < 50 and r['twoMapsPct'] < 70: out.append('what the track is called: it has no name on the map')
    if any('State Forest' in (x or '') for x in r['land']): out.append('forest closures, logging and bike tracks')
    if r["kind"] == "walk" and state_of(tuple(r["path"][0])) != "NSW" and r["land"][:1] == ["council or Crown reserve"]: out.append("what this reserve is for and who looks after it")
    if any('Nature Reserve' in (x or '') for x in r['land']): out.append('whether this nature reserve lets walkers in')
    if forest_road(r): out.append('whether cars use this road at night: it may be better as a drive')
    if r['hours'] == 'unknown': out.append('opening hours')
    return out


def rank(r):
    """Habitat first. Points off for real problems only (judgement calls). A gap in the maps, such as no car park
    or a track missing from the government map, is something to confirm and never costs points."""
    s = r['habitatScore'] + 0.5 * (r.get('habitats', 1) - 1)
    if r['kind'] == 'cruise':
        s += r['bushBothSidesPct'] / 50 + (r['distanceKm'] >= 4) - 1.5 * (r['throughRoad'] or r['topSpeed'] >= 80) - 1.5 * rough(r) - 1.5 * r.get('pastHomes', False)
    if r['kind'] == 'walk':
        s -= 1.5 * (r['fastRoad'] or r['parking'].get('mainRoad', False)) + 1.5 * (r['unprovenLandM'] > 60) + 1.5 * (r['level'] == 'hard') + (r['nearCliffM'] > 0)
        s -= (r['distanceKm'] < 1) + (r['distanceKm'] < 0.6)
        s -= min(3, len(r.get('notes', []))) + 1.5 * (r.get('privateM', 0) > 60)
        s -= 2 * any('State Forest' in (x or '') for x in r['land'])
        s -= 1.5 * forest_road(r)
    return round(s, 1)


def join(inner, radius, results, out, centres):
    routes = json.loads((ROOT / 'data' / 'routes.json').read_text())['routes']
    live = {i: set().union(*(points(o['path']) for o in r['options'])) for i, r in ((r['id'], r) for r in routes)}
    live = set().union(*live.values())
    rows, seconds, files = [], 0, sorted(Path(results).rglob('cell_*.json'))
    left, missing, fate, places, trails, bush, patchy = Counter(), set(), {}, {}, {}, set(), {}
    for f in files:
        d = json.loads(f.read_text())
        seconds += d['seconds']['total']
        left.update(d['leftOut']); missing.update(d['missingHabitatTiles'])
        bush |= {tuple(p) for p in d.get('bushTrack', []) if inner <= min(km((p[0] / 1000, p[1] / 1000), c) for c in centres) <= radius}
        for x in d.get('patchyRoads', []):
            if not inner <= min(km(x['at'], c) for c in centres) <= radius: continue
            key = next((k for k, t in patchy.items() if t['name'] == x['name'] and km(t['at'], x['at']) < CELL_KM / 2), (x['name'], *x['at']))
            if key not in patchy or patchy[key]['km'] < x['km']: patchy[key] = x
        for x in d.get('trails', []):  # squares overlap: keep the one that saw most of the trail
            if not inner <= min(km(x['at'], c) for c in centres) <= radius: continue
            key = next((k for k, t in trails.items() if t['name'] == x['name'] and km(t['at'], x['at']) < CELL_KM / 2), (x['name'], *x['at']))
            if key not in trails or trails[key]['bushM'] < x['bushM']: trails[key] = x
        for x in d.get('places', []):
            if not inner <= min(km(x['at'], c) for c in centres) <= radius: continue
            p = places.setdefault(x['key'], {**x, 'live': [], 'spots': []})
            both = {'live': sorted({*p['live'], *x['live']}), 'spots': p['spots'] + x['spots']}
            places[x['key']] = {**(x if x['bushTrackM'] > p['bushTrackM'] else p), **both}
        for r in d['spots']:
            start = r['path'][0]
            if not inner <= min(km(start, c) for c in centres) <= radius or max(abs(start[0] - d['centre'][0]) * 110.574, km((d['centre'][0], start[1]), d['centre'])) > CELL_KM / 2 + 0.05:
                continue
            r['kmFrom'] = [round(km(start, c), 1) for c in centres]
            r['check'], r['rank'] = to_check(r), rank(r)
            rows.append(r)
    rows.sort(key=lambda r: (-r['rank'], r['id']))
    kept, seen, drops = [], {'walk': set(), 'cruise': set()}, Counter()
    for r in rows:
        mine = points(r['path'])
        if seen_share(mine, live) > 0.5: drops['already in the app'] += 1; fate[r['id']] = 'live'; continue
        if seen_share(mine, seen[r['kind']]) > 0.5: drops['same track as a better one'] += 1; fate[r['id']] = 'listed'; continue
        seen[r['kind']] |= mine
        kept.append(r); fate[r['id']] = 'listed'
    for t in trails.values(): t['listed'] = any((round(t['at'][0] * 2000) + i, round(t['at'][1] * 1700) + j) in seen['walk'] | live for i in (-1, 0, 1) for j in (-1, 0, 1))
    for p in places.values():
        got = {fate.get(i) for i in p.pop('spots')}
        p['status'] = 'live' if p['live'] or 'live' in got else 'listed' if 'listed' in got else 'left out'
        p['kmFrom'] = [round(km(p['at'], c), 1) for c in centres]
        if p['status'] != 'left out': p.pop('why', None)
        elif p['why'] in ASK: p['status'] = 'waiting'
        elif p['why'] not in REAL: p['status'] = 'put back'
    Path(out).write_text(json.dumps({'schemaVersion': 1, 'built': date.today().isoformat(), 'status': 'UNCHECKED: private shortlist, never for the app until fully checked',
                                     'centres': centres, 'fromKm': inner, 'radiusKm': radius, 'squares': len(files), 'finderSeconds': seconds, 'trailsNotListed': sorted((t for t in trails.values() if not t.pop('listed')), key=lambda t: -t['bushM']), 'roadsNotListed': sorted((x for x in patchy.values() if not any(k['kind'] == 'cruise' and k['road'] == x['name'] and km(k['path'][0], x['at']) < 20 for k in kept)), key=lambda x: -x['km'] * x['bushPct']), 'bushTrack': sorted(bush), 'dropped': dict(drops), 'leftOut': dict(left.most_common()),
                                     'places': sorted(places.values(), key=lambda p: min(p['kmFrom'])), 'spots': kept}, separators=(',', ':')))
    print(len(files), 'squares,', len(kept), 'kept', Counter(r['kind'] for r in kept), dict(drops), 'finder seconds', seconds)


WORDS = {'track', 'trail', 'walk', 'walking', 'fire', 'the', 'and', 'to', 'of', 'loop', 'road', 'circuit', 'off', 'from', 'route', 'lookout', 'creek', 'point', 'mount', 'mt', 'car', 'park',
         'management', 'firetrail', 'short', 'long', 'cycling', 'bike', 'horse', 'riding', 'ride', 'access', 'link', 'heritage', 'section', 'national', 'south', 'north', 'east', 'west'}


def words(s): return {w for w in re.split(r'[^a-z]+', (s or '').lower().replace("'", '')) if len(w) > 2} - WORDS


def official(r, walks):
    """The published walk this is: shares a telling word and lies within 1.5 km, or nothing."""
    mine = words(r['name'])
    best = None
    for w in walks:
        share = mine & words(w['name'])
        if not share: continue
        d = min(km((w['lat'], w['lng']), p) for p in r['path'][::5])
        if d <= 1.5 and (best is None or (-len(share), d) < best[0]): best = ((-len(share), d), w)
    return best and best[1]


def place_entry(p):
    """A list entry for a named place with track in bush but no walk found: someone has to choose the walk."""
    return {'id': 'area-place-' + re.sub(r'\W+', '-', p['key'].split(':', 1)[1])[:40], 'kind': 'place', 'name': p['name'], 'road': '', 'path': [p['at']], 'location': dict(zip(('lat', 'lng'), p['at'])),
            'distanceKm': None, 'land': [p['name']], 'habitatScore': p['habitatScore'], 'rank': round(p['habitatScore'] - (p['bushTrackM'] < 500), 1), 'kmFrom': p['kmFrom'],
            'check': [f"choose the walk: the script found none ({p['why']}), but {p['bushTrackM']} m of track runs through bush"]}


def publish(src, out):
    d = json.loads(Path(src).read_text())
    refuse = re.compile('|'.join(json.loads((ROOT / 'scripts' / 'areas' / 'config.json').read_text())['rejectNames']), re.I)
    walks = json.loads((ROOT / 'scripts' / 'areas' / 'published.json').read_text())['walks']
    walks = [w for w in walks if d['fromKm'] <= min(km((w['lat'], w['lng']), c) for c in d['centres']) <= d['radiusKm']]
    used = set()
    for r in d['spots']:
        w = r['kind'] == 'walk' and official(r, walks)
        if w:
            r['published'] = w
            used.add(w['url'])
        elif r.get('site'):
            r['published'] = {'name': r['land'][0], 'url': r['site']}
        if r.get('published'): r['rank'] = round(r['rank'] + 2, 1)
    for p in d.get('places', []):
        if p['status'] == 'put back':
            d['spots'].append(place_entry(p))
    d['spots'].sort(key=lambda r: (-r['rank'], r['id']))
    text = ''.join((ROOT / 'data' / f).read_text() for f in ('spots.json', 'routes.json'))
    d['publishedNotFound'] = sorted(({**w, 'kmFrom': [round(km((w['lat'], w['lng']), c), 1) for c in d['centres']]} for w in walks
                                     if w['url'] not in used and w['url'] not in text and not refuse.search(w['name'])), key=lambda w: min(w['kmFrom']))
    Path(out).write_text(json.dumps(d, separators=(',', ':')))
    print(len(walks), 'published in range,', len(used), 'matched,', len(d['publishedNotFound']), 'published but not on the list')


if __name__ == '__main__':
    centre = lambda s: tuple(map(float, s.split(',')))
    if sys.argv[1] == 'plan':
        print(json.dumps(plan(*ring(sys.argv[2]), [centre(s) for s in sys.argv[3:]])))
    elif sys.argv[1] == 'publish':
        publish(sys.argv[2], sys.argv[3])
    else:
        join(*ring(sys.argv[2]), sys.argv[3], sys.argv[4], [centre(s) for s in sys.argv[5:]])
