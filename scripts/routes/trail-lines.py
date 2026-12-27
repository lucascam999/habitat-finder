"""Trail and road lines the route drawer snaps to: data/trails/<tile>.json.

Usage: python3 -I scripts/routes/trail-lines.py [west south east north]

OpenStreetMap ways from Overture Maps (ODbL 1.0), like fetch-overture.py, cut
into the habitat map's tiles (src/tiles.js, zoom 12). Shipping them with the
app means a drawn route never has to be sent anywhere to be snapped, and it
works offline. With no box: every tile within 3 km of a spot or an unverified
candidate, so run it again after adding spots further out. Needs pyarrow and
shapely.

Each line is [kind, lat, lng, dlat, dlng, ...] in 1e-5 degrees, the first point
whole and the rest as steps. Kinds: 0 path, 1 vehicle track, 2 street.
"""
import json, math, os, runpy, subprocess, sys
import pyarrow.dataset as ds, pyarrow.compute as pc, pyarrow.fs as pfs
from shapely import wkb

Z = 12
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
RELEASE = runpy.run_path(os.path.join(ROOT, 'scripts', 'overture.py'))['latest']()
SYNC = ['node', os.path.join(ROOT, 'scripts/records/sync.mjs')]
subprocess.run(SYNC, check=True)  # data/spots.json and the like, from records/
OUT = os.path.join(ROOT, 'data', 'trails')
KIND = {**dict.fromkeys(['footway', 'path', 'steps', 'cycleway', 'pedestrian', 'bridleway'], 0), 'track': 1,
        **dict.fromkeys(['service', 'residential', 'unclassified', 'living_street', 'tertiary', 'secondary', 'primary', 'trunk'], 2)}
SKIP = {'driveway', 'parking_aisle', 'alley', 'sidewalk', 'crosswalk', 'cycle_crossing'}

def tx(lng): return math.floor((lng + 180) / 360 * 2 ** Z)
def ty(lat):
    r = math.radians(lat)
    return math.floor((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 2 ** Z)
def tiles(w, s, e, n): return {(x, y) for x in range(tx(w), tx(e) + 1) for y in range(ty(n), ty(s) + 1)}
def edge(x, y): return x / 2 ** Z * 360 - 180, math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 2 ** Z))))

def wanted(args):
    if args: return tiles(*map(float, args))
    out = set()
    for name in ('spots', 'candidates'):
        for s in json.load(open(os.path.join(ROOT, 'data', f'{name}.json')))[name]:
            lat, lng = s['location']['lat'], s['location']['lng']
            out |= tiles(lng - 0.033, lat - 0.027, lng + 0.033, lat + 0.027)
    return out

def main(args):
    want = wanted(args)
    w, n = edge(min(x for x, _ in want), min(y for _, y in want))
    e, s = edge(max(x for x, _ in want) + 1, max(y for _, y in want) + 1)
    s3 = pfs.S3FileSystem(anonymous=True, region='us-west-2')
    data = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment/', filesystem=s3, format='parquet')
    f = ((pc.field('bbox', 'xmin') < e) & (pc.field('bbox', 'xmax') > w) & (pc.field('bbox', 'ymin') < n)
         & (pc.field('bbox', 'ymax') > s) & (pc.field('subtype') == 'road'))
    by = {t: [] for t in want}
    for r in data.to_table(filter=f, columns=['class', 'subclass', 'geometry']).to_pylist():
        if r['class'] not in KIND or r['subclass'] in SKIP: continue
        g = wkb.loads(r['geometry'])
        if g.geom_type != 'LineString': continue
        pts = [(round(y * 1e5), round(x * 1e5)) for x, y in g.coords]
        flat = [KIND[r['class']], *pts[0]]
        for a, b in zip(pts, pts[1:]):
            if a != b: flat += [b[0] - a[0], b[1] - a[1]]
        if len(flat) < 5: continue
        for t in tiles(*g.bounds) & want: by[t].append(flat)
    os.makedirs(OUT, exist_ok=True)
    for old in os.listdir(OUT): os.remove(os.path.join(OUT, old))
    for (x, y), lines in by.items():
        json.dump(sorted(lines), open(os.path.join(OUT, f'{x}_{y}.json'), 'w'), separators=(',', ':'))
    json.dump({'source': f'OpenStreetMap contributors, ODbL 1.0, via Overture Maps release {RELEASE}', 'url': 'https://www.openstreetmap.org/copyright', 'checked': '2026-12-24',
               'tiles': sorted(f'{x}_{y}' for x, y in want)}, open(os.path.join(OUT, 'index.json'), 'w'), indent=1)
    print(len(want), 'tiles', sum(map(len, by.values())), 'lines')

main(sys.argv[1:])
