"""Fetch walkable OpenStreetMap ways around spots from Overture Maps.

Usage: python3 -I scripts/routes/fetch-overture.py <spotId> [<spotId> ...]

Overture's transportation theme is OpenStreetMap data (ODbL 1.0), published as
GeoParquet on a public S3 bucket. The Claude cloud container cannot reach the
Overpass API, so this is how OSM tracks get in. Output matches fetch-osm.mjs:
scripts/routes/cache/osm/<spotId>.json, read by build.py for options with
"source": "osm". Requires pyarrow and shapely.
"""
import json, os, runpy, subprocess, sys
from datetime import date
import pyarrow.dataset as ds, pyarrow.compute as pc, pyarrow.fs as pfs
from shapely import wkb

PAD = 0.02
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
extra = runpy.run_path(os.path.join(ROOT, 'scripts', 'trails', 'extra.py'))  # trails only government or park maps have
RELEASE = runpy.run_path(os.path.join(ROOT, 'scripts', 'overture.py'))['latest']()
SYNC = ['node', os.path.join(ROOT, 'scripts/records/sync.mjs')]
subprocess.run(SYNC, check=True)  # data/spots.json and the like, from records/
OUT = os.path.join(ROOT, 'scripts', 'routes', 'cache', 'osm')
WALKABLE = {'footway', 'path', 'steps', 'track', 'cycleway', 'pedestrian', 'bridleway', 'service', 'residential',
            'unclassified', 'living_street', 'tertiary', 'secondary', 'primary'}

def denied_on_foot(restrictions):
    # A general "no" is lifted when the same way says people on foot are allowed.
    denied = allowed = False
    for r in restrictions or []:
        when = r.get('when') or {}
        modes = when.get('mode') or []
        if r.get('access_type') == 'denied':
            if 'foot' in modes: return True
            if not when: denied = True
        elif 'foot' in modes:
            allowed = True
    return denied and not allowed

def main(ids):
    spots = {s['id']: s for s in json.load(open(os.path.join(ROOT, 'data', 'spots.json')))['spots']}
    recipes = os.path.join(ROOT, 'scripts', 'routes', 'recipes.json')  # a long walk or drive can leave the box around its parking
    points = {}
    for r in json.load(open(recipes))['routes'] if os.path.exists(recipes) else []:
        points.setdefault(r['spotId'], []).extend(p for o in r['options'] for p in o.get('waypoints') or [])
    s3 = pfs.S3FileSystem(anonymous=True, region='us-west-2')
    data = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment/', filesystem=s3, format='parquet')
    os.makedirs(OUT, exist_ok=True)
    for sid in ids:
        s = spots[sid]
        lats = [s['location']['lat'], s['parking']['lat']]; lngs = [s['location']['lng'], s['parking']['lng']]
        lngs += [p[0] for p in points.get(sid, [])]; lats += [p[1] for p in points.get(sid, [])]
        w, so, e, n = min(lngs) - PAD, min(lats) - PAD, max(lngs) + PAD, max(lats) + PAD
        f = ((pc.field('bbox', 'xmin') < e) & (pc.field('bbox', 'xmax') > w) & (pc.field('bbox', 'ymin') < n)
             & (pc.field('bbox', 'ymax') > so) & (pc.field('subtype') == 'road'))
        rows = data.to_table(filter=f, columns=['id', 'names', 'class', 'access_restrictions', 'geometry']).to_pylist()
        ways = []
        for r in extra['join'](rows, (w, so, e, n)):
            if r['class'] not in WALKABLE: continue
            g = wkb.loads(r['geometry'])
            if g.geom_type != 'LineString': continue
            tags = {'highway': r['class']}
            name = (r['names'] or {}).get('primary')
            if name: tags['name'] = name
            if denied_on_foot(r['access_restrictions']): tags['access'] = 'no'
            more = r.get('extra')
            ways.append({'id': more['id'] if more else r['id'], **({'from': {k: more[k] for k in ('source', 'sourceUrl', 'licence')}} if more else {}), 'tags': tags, 'coords': [[round(x, 6), round(y, 6)] for x, y in g.coords]})
        json.dump({'spotId': sid, 'bbox': [round(v, 4) for v in (so, w, n, e)], 'fetched': date.today().isoformat(),
                   'osmBase': f'Overture Maps release {RELEASE}', 'licence': 'OpenStreetMap contributors, ODbL 1.0 (via Overture Maps)',
                   'ways': ways}, open(os.path.join(OUT, f'{sid}.json'), 'w'), separators=(',', ':'))
        print(sid, len(ways), 'ways')

main(sys.argv[1:])
