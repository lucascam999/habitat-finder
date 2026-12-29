"""How thoroughly has each area been searched, and what is still to be looked at?

Usage: python3 -I scripts/areas/progress.py <squares.json> <decisionsDir> <outDir> <shortlist-ranked.json> [<another list> ...]

Lucas, 28 Dec 2026: every part of the country gets the same thorough search, with as many spots as its own habitat and
access support. So nothing here compares one area with another or aims for a number. An area is done when all its
reachable good bush has been looked at and every candidate is live or left out for an allowed reason.

squares.json comes from screen.py (the whole country), the lists from the area finder. <decisionsDir> holds one CSV per
person or thread checking places, with the columns
    id,name,lat,lng,decision,reason,url,date,recheck
decision is `live`, `left out` or `waiting`. id is the finder's; with no id, the nearest place within 300 m of lat,lng is meant.
Private working data: the lists and decisions stay out of the repo and the app.

Writes areas.csv (most work left first), areas.json and queries.csv (decisions that don't count, and why).
"""
import csv, json, math, subprocess, sys
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SIZE = 0.5      # degrees, as in screen.py
NEAR_KM = 0.5   # bush this close to a walk or drive that was looked at has been looked at too (judgement call)
SAME_KM = 0.3
# The only reasons a place may be left out (Lucas, 29 Dec 2026). Anything else goes in with a note, or waits for him.
ALLOWED = {'not enough bush', 'closed now'}
ASK = 'look for real access first; if there is none mark it waiting, and Lucas decides by name'
NEVER = {'crocodiles': 'crocodiles go in with a red warning', 'closing hours': 'closing hours never rule a place out', 'gate may lock': 'a gate that may lock the car in goes in with the big warning',
         'aboriginal site': 'a public track is judged like any other', 'no car park mapped': 'find where to stop: a missing car park on the map is not a reason', 'few records': 'sightings are support only',
         'no parking': 'find any legal stop, even with a longer walk, and say so', 'no track': 'look again: OpenStreetMap, government maps, aerial photos; one on Google Maps means there is something to find',
         'too short': 'short walks go in', 'near a live spot': 'near is fine; if it is the same path, write live with a link to that spot', 'same as a live spot': 'write live with a link to that spot',
         'beside houses': 'goes in with a note when the bush is good', 'cliffs': 'goes in with the red warning', 'steep': 'goes in with the red warning', 'rough 4wd': 'goes in with the 4WD note',
         'not confirmed open': 'goes in with a note', 'land owner not shown': 'an established track goes in with a note',
         'private land': ASK, 'no entry': ASK, 'gate stops you': ASK, 'dangerous water': ASK, 'unsafe': ASK}


def km(a, b): return math.hypot((a[0] - b[0]) * 110.574, (a[1] - b[1]) * 111.32 * math.cos(math.radians(a[0])))


def square(at): return tuple(math.floor(v / SIZE) for v in at)


class Near:
    """Whether a point lies within NEAR_KM of any of these lines, on a 0.005 degree grid."""
    def __init__(self, paths):
        self.cells = defaultdict(list)
        for p in paths:
            for a, b in zip(p, p[1:] or p):
                n = max(1, int(km(a, b) / 0.2))
                for i in range(n + 1):
                    q = (a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)
                    self.cells[(int(q[0] // 0.005), int(q[1] // 0.005))].append(q)

    def __contains__(self, at):
        x, y = int(at[0] // 0.005), int(at[1] // 0.005)
        return any(km(at, q) <= NEAR_KM for i in (-1, 0, 1) for j in (-1, 0, 1) for q in self.cells.get((x + i, y + j), []))


def read_decisions(folder, today):
    good, odd = [], []
    for f in sorted(Path(folder).glob('*.csv')):
        for r in csv.DictReader(f.open(newline='')):
            what, why = (r.get('decision') or '').strip().lower(), (r.get('reason') or '').strip().lower()
            fault = None
            if what not in ('live', 'left out', 'waiting'): fault = f'"{what}" is not a decision'
            elif what == 'left out' and why in NEVER: fault = NEVER[why]
            elif what == 'left out' and why not in ALLOWED: fault = 'not an allowed reason: ask Lucas first'
            elif what == 'left out' and why == 'closed now' and not r.get('recheck'): fault = 'closed now needs a recheck date'
            elif what == 'left out' and r.get('recheck') and r['recheck'] <= today: fault = 'its recheck date has come'
            if fault: odd.append({**r, 'file': f.name, 'query': fault})
            elif what != 'waiting': good.append(r)
    return good, odd


def main(squares, decisions, out_dir, *lists):
    subprocess.run(['node', ROOT / 'scripts/records/sync.mjs'], check=True)
    today = date.today().isoformat()
    routes = json.loads((ROOT / 'data' / 'routes.json').read_text())['routes']
    live = Near([o['path'] for r in routes for o in r['options']])
    good, odd = read_decisions(decisions, today)
    by_id = {r['id']: r for r in good if r.get('id')}
    placed = [(float(r['lat']), float(r['lng']), r) for r in good if not r.get('id') and r.get('lat') and r.get('lng')]
    areas = {square(q['at']): {**q, 'searched': False, 'bushKm': 0, 'lookedAtKm': 0, 'waitingKm': 0, 'noWalkKm': 0, 'waitingWalks': 0, 'waitingDrives': 0, 'waitingPlaces': 0, 'leftOut': Counter(), 'best': []}
             for q in json.loads(Path(squares).read_text())['squares']}
    spots, tracks = {}, set()
    for f in lists:
        d = json.loads(Path(f).read_text())
        for r in d['spots']: spots.setdefault(r['id'], r)
        tracks |= {tuple(p) for p in d.get('bushTrack', [])}
        for a in areas.values():
            if d['fromKm'] <= min(km(a['at'], c) for c in d['centres']) <= d['radiusKm']: a['searched'] = d['built']
    for la, ln, x in placed:  # with no id it means one candidate, the nearest
        away, i = min(((min(km((la, ln), p) for p in r['path']), i) for i, r in spots.items() if km((la, ln), r['path'][0]) < 20), default=(99, None))
        if away <= SAME_KM: by_id.setdefault(i, x)
    done, todo = [], []
    for r in spots.values():
        a = areas.get(square(r['path'][0]))
        ruling = by_id.get(r['id'])
        if ruling:
            done.append(r['path'])
            if a and ruling['decision'].strip().lower() == 'left out': a['leftOut'][ruling['reason'].strip().lower()] += 1
            continue
        todo.append(r['path'])
        if not a: continue
        a[{'walk': 'waitingWalks', 'cruise': 'waitingDrives'}.get(r['kind'], 'waitingPlaces')] += 1
        a['best'].append((r['rank'], r['name']))
    decided, waiting = Near(done), Near(todo)
    for i, j in tracks:  # one point for every 0.001 degree square with reachable track in bush, about 0.1 km of it
        at = (i / 1000, j / 1000)
        a = areas.get(square(at))
        if not a: continue
        a['bushKm'] += 0.1
        a['lookedAtKm' if at in live or at in decided else 'waitingKm' if at in waiting else 'noWalkKm'] += 0.1
    rows = []
    for a in areas.values():
        waits = a['waitingWalks'] + a['waitingDrives'] + a['waitingPlaces']
        for k in ('bushKm', 'lookedAtKm', 'waitingKm', 'noWalkKm'): a[k] = round(a[k], 1)
        a['lookedAtPct'] = round(100 * a['lookedAtKm'] / a['bushKm']) if a['bushKm'] else None
        a['best'] = [n for _, n in sorted(a['best'], reverse=True)[:3]]
        tracks_km = a['walkKm'] + a['trackKm']
        a['status'] = ('not searched yet' if not a['searched'] else 'waiting for checks' if waits else 'done')
        a['kind'] = 'walks and drives' if tracks_km >= 5 else 'mostly drives: little public land with tracks' if a['roadKm'] >= 20 else 'little public land or road'
        rows.append(a)
    # Searched areas by bush still waiting, then areas not searched by track on public land.
    rows.sort(key=lambda a: (-a['waitingKm'] - a['waitingDrives'] * 2 if a['searched'] else 0, bool(a['searched']) is False and -(a['walkKm'] + a['trackKm'] / 3 + a['roadKm'] / 50)))
    rows.sort(key=lambda a: not a['searched'])
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    (out / 'areas.json').write_text(json.dumps(rows, separators=(',', ':')))
    head = ['state', 'lat', 'lng', 'status', 'kind', 'live', 'waitingWalks', 'waitingDrives', 'waitingPlaces', 'bushKm', 'lookedAtPct', 'waitingKm', 'noWalkKm', 'leftOut', 'best', 'publicHa', 'walkKm', 'trackKm', 'roadKm', 'searched']
    with open(out / 'areas.csv', 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(head)
        for a in rows:
            a = {**a, 'lat': a['at'][0], 'lng': a['at'][1], 'leftOut': '; '.join(f'{k} {n}' for k, n in a['leftOut'].items()), 'best': '; '.join(a['best']), 'searched': a['searched'] or ''}
            w.writerow([a[k] if a[k] is not None else '' for k in head])
    with open(out / 'queries.csv', 'w', newline='') as f:
        w = csv.DictWriter(f, ['file', 'id', 'name', 'lat', 'lng', 'decision', 'reason', 'url', 'date', 'recheck', 'query'], extrasaction='ignore')
        w.writeheader(); w.writerows(odd)
    print(dict(Counter(a['status'] for a in rows)), len(odd), 'decisions to look at again')


if __name__ == '__main__':
    main(*sys.argv[1:])
