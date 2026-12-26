"""Measure every walk on a shortlist with the exact house check (feasibility/houses.py) and mark the ones that fail.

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
    spec = importlib.util.spec_from_file_location('houses', ROOT / 'scripts' / 'feasibility' / 'houses.py')
    houses = importlib.util.module_from_spec(spec); spec.loader.exec_module(houses)
    d = json.loads(Path(src).read_text())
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
    print(len(walks), 'walks measured,', sum('besideHouses' in r for r in walks), 'marked')


if __name__ == '__main__':
    main(*sys.argv[1:3])
