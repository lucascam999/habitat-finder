"""Add the lie of the land to a ranked shortlist: water and gullies beside each line, rock, ridges and sunny slopes.

Usage:
  python3 -I scripts/areas/terrain.py rank <shortlist.json> <cacheDir> <out.json> [--within KM] [--workers N]
      Measure every walk and cruise (nearest the first centre first), say which kinds of animals each suits, and
      rank again. Measures are kept in <cacheDir>/terrain.json, so a stopped run picks up where it left off.
  python3 -I scripts/areas/terrain.py compare <cacheDir> <legs.json>
      Compare the legs one spot could take ({"name": [[lat, lng], ...], ...}), to pick the one that follows the
      small creek, gully, rock or ridge best. Each leg must still be a real track and pass every check.

Lucas (26 Dec 2026): he stays on the trail, so what counts is water and gullies right beside it, small streams
more than full rivers, and dips that hold water after rain even where no creek is mapped. Many species need other
ground, so rock, ridges and sunny dry slopes count the same way, and no one kind of walk takes over the list.

The measures are scripts/spot-habitat/trailwater.py (the same as every spot's check): near, wide and gully for
water, and land (ridge, valley, rockFace, sunny, flat) from the NSW 5 m ground model. Each kind of animal gets a
fit from 0 to 10 (GROUPS below); the rank goes up by up to BONUS for the best fit and a little for the second, so a
place good for two kinds of animals beats one good for one. A place that fails the bush rule
(scripts/feasibility/bush-rule.json: under 40% real bush within 100 m either side, or the backs of houses with no
creek, gully or rock to check) drops BUSH_OFF points and says why in `check`, so parks and suburban strips fall away. Where the ground model could only be read at 10 or 20 m
the fit is less certain, never lower. Where nothing could be read the place gets the middle bonus and says so.
All weights are judgement calls. The list stays private: a good fit does not say an animal is there.
"""
import importlib.util, json, math, sys
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BONUS, SECOND = 2.0, 0.5
BUSH_OFF = 4  # rank points off a place that fails the bush rule (judgement call)
SUITS = 6  # a fit of 6 or more is listed as suiting that kind of animal
LABEL = {'frogs': 'frogs', 'snakes': 'night snakes', 'rock': 'geckos and rock lizards', 'sun': 'day reptiles'}


def tw():
    spec = importlib.util.spec_from_file_location('trailwater', ROOT / 'scripts' / 'spot-habitat' / 'trailwater.py')
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def cap(x, full): return min(1.0, max(0.0, x / full))


def groups(t, mix):
    """Fit from 0 to 10 for each kind of animal, from the measures (shares of the line, 0 to 100) and the mapped
    habitat mix (shares, 0 to 100). Judgement calls:
    - frogs: water right beside the line, small streams first (near), gullies and dips that hold water after rain
      at half, water a few hundred metres off at a sixth; 35 (a third of the walk) or more is full marks. A quarter
      comes from the mapped wet forest, gully, wetland and creek habitat.
    - rock (geckos, rock skinks and others that shelter in crevices): rock faces and steep outcrops, ridges at 0.4;
      40 is full marks. Two fifths from mapped heath and rock.
    - sun (day reptiles and basking snakes): north-facing slopes and ridges; 50 is full marks. Two fifths from mapped
      heath, rock and woodland, the open country they bask in.
    - snakes (night snakes): they hunt frogs and lizards, so a mix of the three, frogs most."""
    land = t.get('land') or {}
    wet = mix.get('wet-forest-gully', 0) + mix.get('wetland-creek', 0)
    frogs = 10 * (0.75 * cap(t.get('near', 0) + 0.5 * t.get('gully', 0) + t.get('wide', 0) / 12, 50) + 0.25 * cap(wet, 60))
    a, b = cap(2 * land.get('rockFace', 0) + 0.4 * land.get('ridge', 0), 30), cap(mix.get('heath-rock', 0), 40)
    rock = 10 * (0.65 * max(a, b) + 0.35 * min(a, b))
    sun = 10 * (0.6 * cap(land.get('sunny', 0) + 0.5 * land.get('ridge', 0), 80) + 0.4 * cap(mix.get('heath-rock', 0) + mix.get('woodland-ridge', 0) + mix.get('grassy-woodland', 0) + mix.get('mallee-woodland', 0) + mix.get('saltbush-mulga', 0) + mix.get('spinifex', 0), 70))
    snakes = 0.4 * frogs + 0.3 * rock + 0.3 * sun
    return {k: round(v, 1) for k, v in (('frogs', frogs), ('snakes', snakes), ('rock', rock), ('sun', sun))}


def cv():
    spec = importlib.util.spec_from_file_location('cover', ROOT / 'scripts' / 'spot-habitat' / 'cover.py')
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def measure(job):
    rid, path, cache, old = job
    route = {'id': rid, 'options': [{'id': 'main', 'path': path}]}
    out = old
    try:
        if out is None: out = tw().trail_water(route, Path(cache)).get('main') or None
    except Exception as e:  # unknown here, never none
        print(rid, 'unreadable:', e, flush=True)
    try:
        b = cv().beside(route, Path(cache)).get('main')
        if b and out is not None: out = {**out, 'bushBeside': b}
        elif b: out = {'bushBeside': b}
    except Exception as e:
        print(rid, 'bush unreadable:', e, flush=True)
    return rid, out


RULE = json.loads((ROOT / 'scripts' / 'feasibility' / 'bush-rule.json').read_text())


def bush_faults(t, r):
    """The same rule as tests/unit/bush-beside.test.js, on a shortlist place (Lucas, 27 Dec 2026)."""
    b, out = t.get('bushBeside'), []
    if not b or r['kind'] != 'walk': return out  # the rule is for walks: a road through private bush reads as none
    if b['m100'] < RULE['minBeside100']: out.append(f"only {b['m100']}% real bush within 100 m either side: likely park or built-up ground")
    land, f = t.get('land') or {}, RULE['features']
    feature = t.get('near', 0) >= f['near'] or t.get('gully', 0) >= f['gully'] or land.get('rockFace', 0) >= f['rockFace']
    if r.get('housesPct', 0) >= RULE['housesFrom'] and b['m100'] < RULE['goodBeside100'] and not feature:
        out.append(f"{r['housesPct']}% beside houses with no creek, gully or rock face beside the trail")
    return out


def km(a, b):
    return math.hypot((a[0] - b[0]) * 110.574, (a[1] - b[1]) * 111.32 * math.cos(math.radians(a[0])))


def rank(src, cache, out, within=None, workers=3):
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    store = cache / 'terrain.json'
    got = json.loads(store.read_text()) if store.exists() else {}
    d = json.loads(Path(src).read_text())
    rows = [r for r in d['spots'] if r['kind'] in ('walk', 'cruise') and len(r['path']) > 1]
    if within: rows = [r for r in rows if km(r['path'][0], d['centres'][0]) <= within]
    todo = sorted((r for r in rows if r['id'] not in got or (got[r['id']] or {}).get('bushBeside') is None), key=lambda r: km(r['path'][0], d['centres'][0]))
    print(len(rows), 'to measure,', len(todo), 'not done yet', flush=True)
    with ProcessPoolExecutor(workers) as ex:
        for n, f in enumerate(as_completed([ex.submit(measure, (r['id'], r['path'], str(cache), got.get(r['id']))) for r in todo]), 1):
            rid, t = f.result()
            got[rid] = t
            if n % 10 == 0 or n == len(todo):
                store.write_text(json.dumps(got))
                print(n, 'of', len(todo), flush=True)
    store.write_text(json.dumps(got))
    done = {r['id'] for r in rows}
    bonuses = []
    for r in d['spots']:
        t = got.get(r['id']) if r['id'] in done else None
        if not t or 'near' not in t: continue
        g = groups(t, r.get('habitatMix') or {})
        top, second = sorted(g.values(), reverse=True)[:2]
        r['terrain'] = {**{k: t[k] for k in ('near', 'wide', 'gully') if k in t}, **(t.get('land') or {})}
        r['fit'] = g
        r['suits'] = [LABEL[k] for k, v in sorted(g.items(), key=lambda kv: -kv[1]) if v >= SUITS]
        r['terrainBonus'] = round(BONUS * top / 10 + SECOND * second / 10, 1)
        if t.get('bushBeside'): r['bushBeside'] = t['bushBeside']
        faults = bush_faults(t, r)
        if faults:  # not real bush either side: kept, but well down the list and marked
            r['terrainBonus'] = round(r['terrainBonus'] - BUSH_OFF, 1)
            r['check'] = r.get('check', []) + faults
        if (t.get('land') or {}).get('cellM', 5) > 5: r['check'] = r.get('check', []) + ['the land shapes: the ground model could only be read coarse here']
        bonuses.append(r['terrainBonus'])
    mid = sorted(bonuses)[len(bonuses) // 2] if bonuses else 0
    for r in d['spots']:
        if r['id'] in done and 'terrainBonus' not in r:
            r['terrainBonus'] = mid
            r['check'] = r.get('check', []) + ['the land shapes: the ground model could not be read']
        if 'terrainBonus' in r: r['rank'] = round(r['rank'] + r['terrainBonus'], 1)
    d['spots'].sort(key=lambda r: (-r['rank'], r['id']))
    d['terrain'] = {'measured': len(bonuses), 'withinKm': within, 'weights': 'judgement calls, in scripts/areas/terrain.py'}
    Path(out).write_text(json.dumps(d, separators=(',', ':')))
    print(len(bonuses), 'measured; middle bonus', mid)


def compare(cache, legs):
    legs = json.loads(Path(legs).read_text())
    m = tw()
    for name, path in legs.items():
        t = m.trail_water({'id': name, 'options': [{'id': 'main', 'path': path}]}, Path(cache)).get('main') or {}
        print(name, json.dumps({**{k: t.get(k) for k in ('near', 'wide', 'gully')}, **(t.get('land') or {})}), 'fit', groups(t, {}))


if __name__ == '__main__':
    a = sys.argv
    if a[1] == 'compare':
        compare(a[2], a[3])
    else:
        opt = lambda k, f, dflt: f(a[a.index(k) + 1]) if k in a else dflt
        rank(a[2], a[3], a[4], opt('--within', float, None), opt('--workers', int, 3))
