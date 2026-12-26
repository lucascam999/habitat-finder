"""Which reptiles and frogs are recorded near each named place, to catch places the ranking may have missed.

Usage:
  python3 -I scripts/areas/records.py get <shortlist-ranked.json> <records.json>
      Research-grade iNaturalist reptile and frog records over the whole area (about 1 request a second).
  python3 -I scripts/areas/records.py flag <shortlist-ranked.json> <records.json> <reserves.json> <out.csv>

Records never set a rank. Few or none means unknown, because records follow people. Hidden positions are blurred by
many kilometres, so records with a hidden or vague position are left out. Every kind counts the same, day or night. For a reserve with an outline only records
inside it raise a flag: records next door are mostly houses. The result names reserves, never positions.
"""
import csv, json, math, sys, time, urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException
from pathlib import Path

NEAR_KM, VAGUE_M = 1.0, 300
STRIPS = 3  # asked at once, which stays near iNaturalist's limit of about 1 request a second
MANY = 5  # this many kinds inside a reserve is worth a second look (judgement call)
SCARCE = 60  # a kind with fewer records than this in the whole area is named, whatever it is


def get(src, out):
    d = json.loads(Path(src).read_text())
    dy = (d['radiusKm'] + 2) / 110.574
    dx = (d['radiusKm'] + 2) / 92.0
    c = d['centres']
    s, n, w, e = min(x[0] for x in c) - dy, max(x[0] for x in c) + dy, min(x[1] for x in c) - dx, max(x[1] for x in c) + dx
    step = (n - s) / STRIPS
    with ThreadPoolExecutor(STRIPS) as pool:
        strips = list(pool.map(lambda i: strip(s + i * step, w, s + (i + 1) * step, e), range(STRIPS)))
    rows = [r for x in strips for r in x]
    Path(out).write_text(json.dumps(rows, separators=(',', ':')))
    print(len(rows), 'records')


def strip(s, w, n, e):
    rows, last = [], 0
    while True:
        url = (f'https://api.inaturalist.org/v1/observations?iconic_taxa=Reptilia,Amphibia&quality_grade=research&swlat={s}&swlng={w}&nelat={n}&nelng={e}'
               f'&geoprivacy=open&taxon_geoprivacy=open&acc_below={VAGUE_M}&per_page=200&order_by=id&order=asc&id_above={last}')
        for i in range(6):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'area-shortlist'}), timeout=60) as r: got = json.load(r)['results']
                break
            except (OSError, HTTPException, ValueError):  # a busy or cut-off answer: ask again
                time.sleep(5 * (i + 1))
        else:
            raise RuntimeError('iNaturalist did not answer')
        for o in got:
            if o.get('location') and not o.get('obscured'):
                a, b = map(float, o['location'].split(','))
                t = o['taxon']
                rows.append([round(a, 5), round(b, 5), (t.get('preferred_common_name') or t['name']), t['iconic_taxon_name'][0]])
        if len(got) < 200: return rows
        last = got[-1]['id']
        time.sleep(0.8)


def flag(src, records, reserves, out):
    from shapely import STRtree
    from shapely.geometry import Point, shape
    d = json.loads(Path(src).read_text())
    everything = json.loads(Path(records).read_text())
    total = Counter(o[2] for o in everything)
    grid = defaultdict(list)
    for a, b, name, group in everything:
        grid[(math.floor(a * 100), math.floor(b * 100))].append((a, b, name, group))
    outlines = {'osm:' + f['properties']['id']: shape(f['geometry']) for f in json.loads(Path(reserves).read_text())['features']}
    tree = STRtree([Point(o[1], o[0]) for o in everything])
    order = {}
    for i, r in enumerate(d['spots'], 1):
        for name in r['land']: order.setdefault(name, i)
    half, rows = len(d['spots']) / 2, []
    for p in d['places']:
        near, (a, b) = {}, p['at']
        for i in range(-2, 3):
            for j in range(-2, 3):
                for o in grid.get((math.floor(a * 100) + i, math.floor(b * 100) + j), []):
                    if math.hypot((a - o[0]) * 110.574, (b - o[1]) * 92.6) <= NEAR_KM: near[o] = 1
        kinds = {(o[2], o[3]) for o in near}
        outline = outlines.get(p['key'])
        inside = {everything[i][2] for i in tree.query(outline, predicate='contains')} if outline is not None else None
        scarce = sorted(k for k, _ in kinds if total[k] < SCARCE)
        place = order.get(p['name'])
        # Places already high on the list need no flag.
        low = p['status'] in ('left out', 'put back') or (p['status'] == 'listed' and (place or 1e9) > half)
        second_look = low and p.get('why') != 'no entry, or a cultural site' and len(inside or ()) >= MANY
        rows.append({'name': p['name'], 'kind': p['kind'], 'status': p['status'], 'whyLeftOut': p.get('why', ''), 'placeOnList': place or '', 'kmFromWahroonga': p['kmFrom'][0], 'kmFromMountWilson': p['kmFrom'][1],
                     'band': 'north' if p['at'][0] > -33.45 else 'south' if p['at'][0] < -33.95 else 'middle', 'bushTrackM': p['bushTrackM'],
                     'kindsRecordedInside': '' if inside is None else len(inside) or 'unknown', 'kindsRecordedNear': len(kinds) or 'unknown', 'reptileKinds': sum(g == 'R' for _, g in kinds), 'frogKinds': sum(g == 'A' for _, g in kinds), 'scarceKindsNear': '; '.join(scarce), 'secondLook': 'yes' if second_look else ''})
    with open(out, 'w', newline='') as f:
        w = csv.DictWriter(f, rows[0].keys()); w.writeheader(); w.writerows(rows)
    print(len(rows), 'places,', sum(r['secondLook'] == 'yes' for r in rows), 'worth a second look')


if __name__ == '__main__':
    get(*sys.argv[2:4]) if sys.argv[1] == 'get' else flag(*sys.argv[2:6])
