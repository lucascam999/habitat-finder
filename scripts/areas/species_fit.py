"""Which shortlist places suit a reptile or frog best, from mapped habitat. Works for any species in the app.

Usage:
  python3 -I scripts/areas/species_fit.py <shortlist-ranked.json> <out-dir> <cache.json> [<species id> ...]

With no species it does every wild species in data/species-profiles.json, all by the same rules, and writes one CSV each
plus species-fit.csv (the best few places for each). Needs come from the "where" part of each profile. A species in
species-needs.json has its needs read from the sources by hand instead. Weights are judgement calls.
It never changes which places are found or how they are ranked. Sightings only say whether the species lives in the
region. Private working data: a good fit does not say an animal is there.
Threatened species are listed by reserve name only, with no place id or position.
"""
import csv, json, math, re, sys, time, urllib.parse, urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

HERE = Path(__file__).parent
ROOT = HERE.parents[1]
SPEC = json.loads((HERE / 'species-needs.json').read_text())
# Words in a profile's habitat text, and the mapped need they point to.
CLUES = [('outcrop', 3, r'outcrop|rock crevice|cliff|escarpment|boulder|rocky (area|hill|ridge)|rock ledge|rock shel'), ('sandstone', 2, r'sandstone'), ('rainforest', 2, r'rainforest'),
         ('creek', 2, r'stream|creek|river'), ('swamp', 2, r'swamp|bog|soak|wetland|marsh|pond|lagoon'), ('shrubs', 1, r'shrub|heath|low vegetation|dense vegetation'), ('unburnt', 1.5, r'leaf litter|\blogs?\b|fallen timber|tree hollow|loose bark')]
ENV = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services'
SPATIAL = 'https://portal.spatial.nsw.gov.au/server/rest/services'
ROCKS = 'https://spatial.industry.nsw.gov.au/arcgis/rest/services/Minerals/NSW_SeamlessGeology_Zone56_%s/MapServer/%d'
KM_LAT = 110.574
NAMES = {'wet-forest-gully': 'wet forest and gully', 'woodland-ridge': 'woodland and ridge', 'heath-rock': 'heath and rock', 'wetland-creek': 'wetland and creek', 'grassy-woodland': 'grassy woodland and grassland', 'mallee-woodland': 'mallee and dry inland woodland', 'saltbush-mulga': 'saltbush and mulga', 'spinifex': 'spinifex country'}


def km(a, b):
    return math.hypot((a[0] - b[0]) * KM_LAT, (a[1] - b[1]) * 111.32 * math.cos(math.radians(a[0])))


def fetch(url, q=None):
    data = urllib.parse.urlencode(q).encode() if q else None
    for i in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=data, headers={'User-Agent': 'area-shortlist'}), timeout=90) as r:
                j = json.load(r)
            if 'error' not in j: return j
        except Exception:  # busy server: back off and retry
            pass
        time.sleep(2 * (i + 1))
    raise RuntimeError(f'no answer from {url}')


def along(url, path, fields, metres=0, where='1=1'):
    q = {'geometry': json.dumps({'paths': [[[b, a] for a, b in path]], 'spatialReference': {'wkid': 4326}}), 'geometryType': 'esriGeometryPolyline', 'inSR': 4326, 'where': where,
         'outFields': fields, 'returnGeometry': 'false', 'f': 'json'}
    if metres: q |= {'distance': metres, 'units': 'esriSRUnit_Meter'}
    return [f['attributes'] for f in fetch(f'{url}/query', q).get('features', [])]


def facts(r):
    """What the maps say along one place's route."""
    path = r['path'] if len(r['path']) > 1 else [r['path'][0], [r['path'][0][0] + 0.002, r['path'][0][1] + 0.002]]
    if len(path) > 60: path = path[::math.ceil(len(path) / 60)] + [path[-1]]
    veg = {(v['vegForm'], v['vegClass']) for v in along(f'{ENV}/VIS/SVTM_NSW_Extant_PCT/MapServer/3', path, 'vegForm,vegClass') if v['vegForm'] != 'Not classified'}
    rock = set()
    for kind, n in (('PTB', 5), ('LAO', 5), ('NEO', 5)):  # the Sydney Basin first: the older layers also draw the basement under it
        rock |= {f"{x.get('Unit_Name') or ''}|{x.get('Dominant_Lithology') or ''}" for x in along(ROCKS % (kind, n), path, '*')}
        if rock: break
    fires = [int(str(f['FireYear'])[:4]) + (len(str(f['FireYear'])) > 4) for f in along(f'{ENV}/Fire/NPWS_Fire_History/MapServer/0', path, 'FireYear') if f['FireYear']]
    cliffs = along(f'{SPATIAL}/NSW_Physiography_Category/MapServer/3', path, 'classsubtype', 150, 'classsubtype=1')
    creeks = along(f'{SPATIAL}/NSW_Water_Theme/MapServer/5', path, 'hydroname', 300, 'classsubtype in (1,2)')
    return {'veg': sorted(map(list, veg)), 'rock': sorted(rock), 'fire': max(fires, default=None), 'cliff': len(cliffs) > 0,
            'smallCreek': any(not (c['hydroname'] or '').strip() for c in creeks), 'creek': bool(creeks)}


def measure(r, f):
    """Every need as 0 to 1, with words for the reason."""
    mix = {z: v / 100 for z, v in (r.get('habitatMix') or {}).items()}
    forms = ' '.join(a + ' ' + b for a, b in f['veg']).lower()
    rock = ' '.join(f['rock']).lower()
    known = bool(mix)
    has = lambda *words: any(w in forms for w in words)
    if not known:  # a named place with no route yet: its map classes only
        mix = {'wet-forest-gully': 0.5 * has('rainforest', 'wet sclerophyll'), 'woodland-ridge': 0.5 * has('dry sclerophyll', 'woodland'), 'heath-rock': 0.5 * has('heath'), 'wetland-creek': 0.5 * has('wetland', 'swamp')}
    wet, dry, heath, swamp = (mix.get(z, 0) for z in ('wet-forest-gully', 'woodland-ridge', 'heath-rock', 'wetland-creek'))
    years = None if f['fire'] is None else date.today().year - f['fire']
    sandstone = any(w in rock for w in ('hawkesbury sandstone', 'narrabeen', 'banks wall', 'burra-moko', 'terrigal formation', 'nowra sandstone')) or 'sandstone' in rock
    clay = any(w in rock for w in ('shale', 'claystone', 'siltstone', 'mudstone')) and not sandstone
    fire = 0.6 if years is None else min(1, max(0.1, years / 12))
    fire_words = 'no fire on the parks fire map' if years is None else f'last mapped fire about {years} years ago'
    m = {
        'dry': (min(1, dry + heath), 'dry forest, woodland or heath along the route'),
        'bush': (min(1, dry + heath + wet), 'forest, woodland or heath along the route'),
        'wet': (min(1, 1.3 * wet), 'wet forest or gully along the route'),
        'rainforest': (float(has('rainforest', 'wet sclerophyll')), 'rainforest or wet sclerophyll forest mapped'),
        'shrubs': (1.0 if has('shrubby', 'heath') else 0.3, 'a shrubby understorey or heath mapped'),
        'unburnt': (fire, fire_words),
        'sandstone': (float(sandstone), 'sandstone underfoot'),
        'notClay': (0.0 if clay else 1.0 if sandstone else 0.6, 'sandstone, not clay soil' if sandstone else 'no clay rock mapped'),
        'outcrop': (1.0 if f['cliff'] else min(0.6, 1.5 * heath), 'cliff line within 150 m, so rock outcrops likely' if f['cliff'] else 'heath and rock along the route'),
        'headwater': (1.0 if f['smallCreek'] else 0.0, 'small unnamed creeks within 300 m'),
        'swamp': (1.0 if swamp or has('swamp', 'bog', 'fens') else 0.0, 'swamp or soak vegetation mapped'),
        'creek': (1.0 if f['creek'] else 0.0, 'creek within 300 m'),
        'edge': (1.0 if wet > 0.1 and dry + heath > 0.1 else 0.3, 'wet and dry forest side by side'),
    }
    return m


def needs_for(p):
    if p['id'] in SPEC['species']: return SPEC['species'][p['id']]
    text = f"{p['where']['text']} {p['where'].get('microhabitat') or ''}".lower()
    return [{'need': 'zones', 'weight': 4, 'must': True}] + [{'need': n, 'weight': w} for n, w, words in CLUES if re.search(words, text)]


def region_points(taxon, box):
    w, s, e, n = box
    out = []
    for page in range(1, 4):  # a random 600 is plenty to see where a species lives
        j = fetch(f'https://api.inaturalist.org/v1/observations?taxon_id={taxon}&quality_grade=research&order_by=random&swlat={s}&swlng={w}&nelat={n}&nelng={e}&per_page=200&page={page}')
        out += [tuple(map(float, o['location'].split(','))) for o in j['results'] if o.get('location')]
        if len(j['results']) < 200: break
    return out


def main():
    d, out = json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    cache = Path(sys.argv[3])
    got = json.loads(cache.read_text()) if cache.exists() else {}
    spots = [r for r in d['spots'] if r['habitatScore'] >= SPEC['minHabitatScore']]
    todo = [r for r in spots if r['id'] not in got]
    with ThreadPoolExecutor(16) as pool:
        for i in range(0, len(todo), 200):
            part = todo[i:i + 200]
            got.update(zip([r['id'] for r in part], pool.map(facts, part)))
            cache.write_text(json.dumps(got))
            print(len(got), 'places read', flush=True)
    lat, lng = [r['path'][0][0] for r in spots], [r['path'][0][1] for r in spots]
    box = (min(lng) - 0.3, min(lat) - 0.3, max(lng) + 0.3, max(lat) + 0.3)
    listing = {x['id']: x for x in json.loads((ROOT / 'data' / 'species.json').read_text())['species']}
    profiles = [p for p in json.loads((ROOT / 'data' / 'species-profiles.json').read_text())['profiles'] if p['where'].get('zones') and not re.search(r'sea-(turtle|snake)', p['id']) and 'not part of the local wild fauna' not in p['where']['text']]
    ask = set(sys.argv[4:])
    if ask - {p['id'] for p in profiles}: sys.exit(f"not a wild species in the app: {ask - {p['id'] for p in profiles}}")
    facts_of = {r['id']: measure(r, got[r['id']]) for r in spots}
    best = []
    for p in profiles:
        if ask and p['id'] not in ask: continue
        t, needs = listing[p['id']], needs_for(p)
        key = f"region:{p['id']}"
        if key not in got:
            got[key] = region_points(t['inatTaxonId'], box)
            cache.write_text(json.dumps(got))
        seen, rows = got[key], []
        for r in spots:
            m = dict(facts_of[r['id']])
            mix = r.get('habitatMix') or {}
            share = sum(mix.get(z, 0) for z in p['where']['zones']) / 100 if mix else max({'wet-forest-gully': m['wet'], 'woodland-ridge': m['dry'], 'heath-rock': m['outcrop'], 'wetland-creek': m['swamp']}[z][0] for z in p['where']['zones']) / 2
            m['zones'] = (min(1, 1.2 * share), ' or '.join(NAMES[z] for z in p['where']['zones']) + ' along the route')
            fit = 10 * sum(n['weight'] * m[n['need']][0] for n in needs) / sum(n['weight'] for n in needs)
            if any(n.get('must') and m[n['need']][0] < 0.3 for n in needs): fit *= 0.4
            near = min((km(r['path'][0], q) for q in seen), default=999) <= SPEC['regionKm']
            if not near: fit *= 0.5
            rows.append({'fit': round(fit, 1), 'r': r, 'inRegion': near, 'why': [m[n['need']][1] for n in sorted(needs, key=lambda n: -n['weight']) if m[n['need']][0] >= 0.6]})
        rows.sort(key=lambda x: (-x['fit'], -x['r']['rank'], x['r']['id']))
        # Spread out: the best few in each 20 km square, not many beside each other.
        count, names, pick = defaultdict(int), set(), []
        for x in rows:
            at, area = x['r']['path'][0], x['r']['land'][0]
            sq = (math.floor(at[0] * KM_LAT / 20), math.floor(at[1] * 92.6 / 20))
            if x['fit'] < SPEC['minFit'] or count[sq] >= SPEC['perSquare'] or (area, sq) in names: continue
            count[sq] += 1; names.add((area, sq))
            pick.append(x)
        band = lambda a: 'north' if a > -33.45 else 'south' if a < -33.95 else 'middle'
        listed = [{'place': i, 'fit': x['fit'], 'band': band(x['r']['path'][0][0]), 'reserve': '; '.join(x['r']['land'][:2]), 'kmFromWahroonga': x['r']['kmFrom'][0], 'kmFromMountWilson': x['r']['kmFrom'][1],
                   'speciesKnownInRegion': x['inRegion'], 'why': '; '.join(x['why']),
                   **({} if t['threatened'] else {'id': x['r']['id'], 'kind': x['r']['kind'], 'name': x['r']['name'], 'lat': x['r']['path'][0][0], 'lng': x['r']['path'][0][1]})} for i, x in enumerate(pick, 1)]
        if listed:
            with open(out / f"{p['id']}.csv", 'w', newline='') as f:
                w = csv.DictWriter(f, listed[0].keys()); w.writeheader(); w.writerows(listed)
        best += [{'species': t['commonName'], 'group': t['group'], 'activity': t['activity'], 'fit': x['fit'], 'band': x['band'], 'reserve': x['reserve'], 'name': x.get('name', ''), 'id': x.get('id', ''), 'why': x['why']} for x in listed[:6]]
        print(p['id'], len(seen), 'regional records,', len(listed), 'listed', flush=True)
    if best and not ask:
        with open(out / 'species-fit.csv', 'w', newline='') as f:
            w = csv.DictWriter(f, best[0].keys()); w.writeheader(); w.writerows(best)


if __name__ == '__main__':
    main()
