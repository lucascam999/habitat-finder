"""How each species' records follow the bush around a walk (27 Dec 2026).

Usage: python3 -I scripts/fit-bush-cover/fit.py <records cache.json> [--save]

Lucas: a walk with next to no bush around it is not a good spot, whatever its
records say. Sightings follow people, so a plain count would reward busy urban
walks. For each species this fits, across Sydney walks, whether it has been
recorded within 300 m of the walk against two things: how many observer-days
of reptile and frog records the walk has (effort) and the share of bush within
1 km (data/spot-habitat.json bushCover.m1000, scripts/spot-habitat/cover.py).
Logistic regression, the bush slope per unit share.

Held out: fitted on records before 2022, tested on 2022 on (log likelihood
against effort alone). Bush within 1 km beat bush beside the trail (30 m and
100 m were tried, docs/research/spot-habitat.md).

Kept for scoring: species recorded at 5 or more walks whose slope is above 0
and whose held-out test gained (as fire was kept only where it held up). The slope is halved (shrunk, as the other fits here) and capped at 6. A species
whose records rise in built-up places gets nothing: records there follow
people, so the fit never lifts a walk. ref is the median bush share among the
walks where it was recorded.

--save writes bush {slope, ref, walks, source} into data/species-profiles.json
and the full table to docs/research/bush-cover-fit.json.
"""
import collections, json, math, sys, warnings
from pathlib import Path

import numpy as np
import statsmodels.api as sm

warnings.filterwarnings('ignore')
ROOT = Path(__file__).resolve().parents[2]
R = ROOT / 'data'
MIN_WALKS = 5
MIN_EFFORT = 5
SHRINK = 0.5
CAP = 6.0
SPLIT = '2022-01-01'
NEAR_M = 300
ACC_M = 300


def load(f):
    d = json.loads((R / f).read_text())
    return d[next(k for k in d if isinstance(d[k], list))]


def segd(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def main(cache, save):
    raw = json.loads(Path(cache).read_text())
    routes = {r['id']: r for r in load('routes.json')}
    sp = load('species.json')
    tmap = {}
    for s in sp:
        for k in ('inatTaxonId', 'inatRollupId'):
            if s.get(k):
                tmap[s[k]] = s['id']
    cover = {}
    for c in load('spot-habitat.json'):
        r = routes.get(c['id'])
        if not r:
            continue
        main_id = next((o['id'] for o in r['options'] if o.get('pick') == 'main'), r['options'][0]['id'])
        o = next((x for x in c['options'] if x['id'] == main_id), None)
        if o and 'bushCover' in o:
            cover[c['id']] = o['bushCover']['m1000'] / 100

    def near(rid, lat, lng):
        k = 111320 * math.cos(math.radians(lat))
        for o in routes[rid]['options']:
            p = o['path']
            for (a1, b1), (a2, b2) in zip(p, p[1:]):
                if segd(lng * k, lat * 110574, b1 * k, a1 * 110574, b2 * k, a2 * 110574) <= NEAR_M:
                    return True
        return False

    has = {'pre': collections.defaultdict(set), 'post': collections.defaultdict(set), 'all': collections.defaultdict(set)}
    eff = {'pre': collections.defaultdict(set), 'post': collections.defaultdict(set), 'all': collections.defaultdict(set)}
    for rid, rows in raw.items():
        if rid not in cover or rid not in routes:
            continue
        for o in rows:
            if o['obs'] or not o['loc'] or not o['d'] or (o['acc'] is not None and o['acc'] > ACC_M):
                continue
            ids = [tmap[t] for t in [o['t'], *(o['anc'] or [])] if t in tmap]
            if not ids:
                continue
            lat, lng = map(float, o['loc'].split(','))
            if not near(rid, lat, lng):
                continue
            key = (o['u'], o['d'])
            for per in ('pre' if o['d'] < SPLIT else 'post', 'all'):
                eff[per][rid].add(key)
                has[per][rid].add(ids[0])

    def design(per, walks, bush=True):
        e = np.array([math.log(len(eff[per][w])) for w in walks])
        cols = [e, np.array([cover[w] for w in walks])] if bush else [e]
        return sm.add_constant(np.column_stack(cols))

    def fit(per, walks, sid, bush=True):
        y = np.array([sid in has[per][w] for w in walks], float)
        return sm.Logit(y, design(per, walks, bush)).fit(disp=0), y

    pre = [w for w in cover if len(eff['pre'][w]) >= MIN_EFFORT]
    post = [w for w in cover if len(eff['post'][w]) >= MIN_EFFORT]
    walks = [w for w in cover if len(eff['all'][w]) >= MIN_EFFORT]
    table = []
    for sid, n in collections.Counter(i for w in walks for i in has['all'][w]).items():
        if n < MIN_WALKS or n > len(walks) - MIN_WALKS:
            continue
        try:
            m, _ = fit('all', walks, sid)
        except Exception:
            continue
        row = {'id': sid, 'walks': n, 'slope': round(float(m.params[2]), 2)}
        try:
            m1, _ = fit('pre', pre, sid)
            m0, _ = fit('pre', pre, sid, False)
            yo = np.array([sid in has['post'][w] for w in post], float)
            ll = lambda mm, x: float(np.sum(yo * np.log(np.clip(mm.predict(x), 1e-6, 1)) + (1 - yo) * np.log(np.clip(1 - mm.predict(x), 1e-6, 1))))
            row['heldOutGain'] = round(ll(m1, design('post', post)) - ll(m0, design('post', post, False)), 2)
        except Exception:
            row['heldOutGain'] = None
        row['ref'] = round(float(np.median([cover[w] for w in walks if sid in has['all'][w]])), 2)
        row['kept'] = row['slope'] > 0 and (row['heldOutGain'] or 0) > 0
        table.append(row)
    table.sort(key=lambda r: -r['slope'])
    kept = [r for r in table if r['kept']]
    pos = [r['heldOutGain'] for r in table if r['slope'] > 0 and r['heldOutGain'] is not None]
    summary = {'walks': len(walks), 'species': len(table), 'kept': len(kept), 'positiveSlope': len(pos), 'positiveSlopeHeldOutGain': round(sum(pos), 1), 'positiveSlopeImproved': sum(g > 0 for g in pos)}
    print(json.dumps(summary))
    for r in table:
        print(r)
    if save:
        out = {'built': __import__('datetime').date.today().isoformat(), 'method': __doc__.split('\n\n')[1].replace('\n', ' '), 'summary': summary, 'species': table}
        (ROOT / 'docs/research/bush-cover-fit.json').write_text(json.dumps(out, indent=1) + '\n')
        pf = R / 'species-profiles.json'
        d = json.loads(pf.read_text())
        key = next(k for k in d if isinstance(d[k], list))
        best = {r['id']: r for r in kept}
        for p in d[key]:
            p.pop('bush', None)
            r = best.get(p['id'])
            if r:
                p['bush'] = {'slope': round(min(CAP, r['slope'] * SHRINK), 2), 'ref': r['ref'], 'walks': r['walks'], 'source': 'docs/research/bush-cover-fit.json'}
        pf.write_text(json.dumps(d, indent=2, ensure_ascii=False) + '\n')


if __name__ == '__main__':
    main(sys.argv[1], '--save' in sys.argv)
