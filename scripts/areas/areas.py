"""Share a shortlist out into areas, each with a check order and what it needs before a spot there can go live.

Usage: python3 -I scripts/areas/areas.py <shortlist-ranked.json> <ring-areas.json> <outDir>

Check order, per area: the best walk and best cruise of every 20 km square first, then each square's second, then its
third, then the rest. Official National Parks walks come before other walks, and walks that fail the house rule come
last. Official walks the search could not place itself are in the same order, marked "official, not found".
Needs: scoring regions, habitat tiles, and species recorded around the places with no Intel profile.
Private working data: nothing here reaches the app.
"""
import csv, importlib.util, json, math, sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SQUARE_KM, KM_LAT, KM_LNG = 20, 110.574, 92.5
REGION_KM = 40   # the biggest circle data/regional-profiles.json uses
MAP_KM = 8       # habitat map wanted around each place


def km(a, b):
    return math.hypot((a[0] - b[0]) * KM_LAT, (a[1] - b[1]) * 111.32 * math.cos(math.radians((a[0] + b[0]) / 2)))


def square(at):
    return math.floor((at[0] + 33.8688) * KM_LAT / SQUARE_KM), math.floor((at[1] - 151.2093) * KM_LNG / SQUARE_KM)


def closed_note(points, boxes):
    return ' '.join(b['why'] for b in boxes if any(b['box'][0] < p[0] < b['box'][2] and b['box'][1] < p[1] < b['box'][3] for p in points))


def order(rows):
    """Rows as (round, row), best first in each round, spread over the squares."""
    groups = defaultdict(lambda: ([], []))
    for r in rows:
        groups[square(r['at'])][r['kind'] == 'cruise'].append(r)
    out = []
    for walks, cruises in groups.values():
        walks.sort(key=lambda r: (r['failsHouses'], not r['official'], r['kind'] == 'place', -r['rank']))
        cruises.sort(key=lambda r: -r['rank'])
        for some in (walks, cruises):
            out += [(n, r) for n, r in enumerate(some, 1)]
    return sorted(out, key=lambda x: (min(x[0], 4), x[1]['failsHouses'], not x[1]['official'], -x[1]['rank']))


def circles(points, radius):
    """Few circles of one size that hold every point, each centred on the middle of what it holds."""
    left, out = list(points), []
    while left:
        best = max(left, key=lambda c: sum(km(c, p) <= radius * 0.8 for p in left))
        mine = [p for p in left if km(best, p) <= radius * 0.8]
        mid = (sum(p[0] for p in mine) / len(mine), sum(p[1] for p in mine) / len(mine))
        centre = mid if all(km(mid, p) <= radius for p in mine) else best
        inside = [p for p in left if km(centre, p) <= radius]
        out.append((round(centre[0], 2), round(centre[1], 2), len(inside)))
        left = [p for p in left if p not in inside]
    return out


def species_gaps():
    """A function from places to the recorded species with no Intel profile (same rule as species-coverage.test.js)."""
    species = json.loads((ROOT / 'data/species.json').read_text())['species']
    done = {p['id'] for p in json.loads((ROOT / 'data/species-profiles.json').read_text())['profiles']}
    names = json.loads((ROOT / 'scripts/species-coverage/names.json').read_text())
    known = {s['scientificName'] for s in species if s['id'] in done}
    known |= {'Litoria ' + s['scientificName'].split(' ')[1] for s in species if s.get('family') == 'Pelodryadidae'}
    known |= set(names['alias']) | set(names['leftOut'])
    squares = {tuple(round(v * 5) for v in r['square']): r['species'] for r in json.loads((ROOT / 'scripts/species-coverage/recorded.json').read_text())['squares']}

    def gaps(points):
        cells = {(math.floor(p[0] * 5 + 1e-6) + i, math.floor(p[1] * 5 + 1e-6) + j) for p in points for i in (-1, 0, 1) for j in (-1, 0, 1)}
        found = Counter()
        for c in cells:
            found.update({n: k for n, k in squares.get(c, {}).items() if n not in known})
        return found
    return gaps


def main(src, areas_file, out_dir):
    d, plan = json.loads(Path(src).read_text()), json.loads(Path(areas_file).read_text())
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    spec = importlib.util.spec_from_file_location('region', ROOT / 'scripts/habitat/region.py')
    region = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(region)
    live_tiles = {t for c in d['centres'] for t in region.tiles_in_circle(*c, d['fromKm'])}
    regions = json.loads((ROOT / 'data/regional-profiles.json').read_text())['regions']
    gaps = species_gaps()

    rows = [{'at': r['path'][0], 'path': r['path'], 'kind': r['kind'], 'id': r['id'], 'name': r['name'], 'land': '; '.join(x or '' for x in r['land']), 'rank': r['rank'],
             'official': bool(r.get('published')), 'url': (r.get('published') or {}).get('url', ''), 'km': r['distanceKm'] or '', 'failsHouses': bool(r.get('besideHouses')), 'check': '; '.join(r['check'])} for r in d['spots']]
    rows += [{'at': [r['lat'], r['lng']], 'path': [[r['lat'], r['lng']]], 'kind': 'official, not found', 'id': '', 'name': r['name'], 'land': r.get('park') or '', 'rank': 0,
              'official': True, 'url': r['url'], 'km': r.get('distance') or '', 'failsHouses': False, 'check': 'choose the start and route by hand; check cliffs, length and houses'} for r in d['publishedNotFound']]
    by_area = defaultdict(list)
    for r in rows:
        by_area[min(plan['areas'], key=lambda a: km(a['centre'], r['at']))['id']].append(r)

    needs = []
    for a in plan['areas']:
        mine = by_area[a['id']]
        ordered = order(mine)
        with open(out / f"check-order-{a['id']}.csv", 'w', newline='') as f:
            w = csv.writer(f)
            w.writerow('round,id,kind,name,land,rank,lat,lng,distance,official_url,fails_house_check,closed_area_warning,check'.split(','))
            for n, r in ordered:
                w.writerow([n if n < 4 else 'later', r['id'], r['kind'], r['name'], r['land'], r['rank'] or '', *r['at'], r['km'], r['url'], 'yes' if r['failsHouses'] else '', closed_note(r['path'], plan['closed']), r['check']])
        points = [tuple(r['at']) for r in mine]
        inside = lambda p: min(km((g['centre']['lat'], g['centre']['lng']), p) / g['radiusKm'] for g in regions) <= 1
        outside = [p for p in points if not inside(p)]
        first = [tuple(r['at']) for n, r in ordered if n == 1]
        tiles = lambda ps: sorted({t for p in ps for t in region.tiles_in_circle(*p, MAP_KM)} - live_tiles)
        found = gaps(points)
        needs.append({'id': a['id'], 'label': a['label'], 'places': len(mine), 'kinds': dict(Counter(r['kind'] for r in mine)), 'squares': len({square(p) for p in points}),
                      'rounds': dict(Counter(str(n) if n < 4 else 'later' for n, _ in ordered)), 'failHouses': sum(r['failsHouses'] for r in mine), 'closedWarnings': sum(bool(closed_note(r['path'], plan['closed'])) for r in mine),
                      'alreadyInARegion': len(points) - len(outside), 'newRegions': circles(outside, REGION_KM),
                      'newTilesFirstRound': len(tiles(first)), 'newTilesAll': len(tiles(points)), 'mapCircles': [f'{c[0]} {c[1]} {REGION_KM + MAP_KM}' for c in circles(points, REGION_KM)],
                      'speciesToWriteUp': found.most_common()})
    (out / 'needs.json').write_text(json.dumps(needs, indent=1))
    for n in needs:
        print({k: v for k, v in n.items() if k != 'speciesToWriteUp'}, len(n['speciesToWriteUp']), 'species')


if __name__ == '__main__':
    main(*sys.argv[1:4])
