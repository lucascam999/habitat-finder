"""Last checks on a shortlist: take out anything in a no-entry catchment or a protected Aboriginal place
(feasibility/protected.py), then mark the walks that fail the exact house check (feasibility/houses.py).

Usage: python3 -I scripts/areas/mark_houses.py <shortlist.json> <out.json>

A walk should not run beside houses and should start near the bush. The search already picks for that with a quick form
of the same measure. A walk that still fails ranks lower and says why, but it is never dropped: a small reserve can be
good bush all the way through, and only a person can tell.
"""
import importlib.util, json, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MAX_PCT, MAX_START_M, COST = 33, 300, 1.5


def fails(m): return m['housesPct'] > MAX_PCT or m['bushStartM'] > MAX_START_M


def main(src, out):
    def load(name):
        spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / 'feasibility' / f'{name}.py')
        mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
        return mod
    houses, protected = load('houses'), load('protected').Protected()
    d = json.loads(Path(src).read_text())
    if d['spots']: protected = protected.with_states(houses.box_of([r['path'] for r in d['spots']]))

    def out_of_bounds(r):
        m = protected.measure([r['path']] + ([[(r['parking']['lat'], r['parking']['lng'])]] if (r.get('parking') or {}).get('lat') else []))
        if m['aboriginalPlace'] == 'inside': r['check'] = [*(r.get('check') or []), "inside a declared Aboriginal Place: find the land manager's page that invites visitors onto this track"]
        return m['noEntryM'] > 0
    shut = {r['id'] for r in d['spots'] if out_of_bounds(r)}
    names = {n for r in d['spots'] if r['id'] in shut and r['kind'] == 'place' for n in r['land']}
    d['spots'] = [r for r in d['spots'] if r['id'] not in shut]
    for p in d['places']:
        if p['name'] in names and p['status'] == 'put back': p.update(status='left out', why='no entry')
    walks = [r for r in d['spots'] if r['kind'] == 'walk']
    homes = houses.Homes(houses.box_of([r['path'] for r in walks]))

    def one(r):
        k, near, large = homes.near([r['path']])
        return houses.measure(r['path'], k, near, large)
    with ThreadPoolExecutor(8) as pool:
        for r, m in zip(walks, pool.map(one, walks)):
            r.update(m)
            if fails(m):
                r['besideHouses'] = True
                r['rank'] = round(r['rank'] - COST, 1)
                r['check'].insert(0, f"houses: {m['housesPct']}% of the track runs beside them and the bush starts {m['bushStartM']} m in. Look for a better entrance, or whether the bush is good all the way through")
    d['spots'].sort(key=lambda r: (-r['rank'], r['id']))
    Path(out).write_text(json.dumps(d, separators=(',', ':')))
    print(len(shut), 'taken out as no entry,', len(walks), 'walks measured,', sum('besideHouses' in r for r in walks), 'marked')


if __name__ == '__main__':
    main(*sys.argv[1:3])
