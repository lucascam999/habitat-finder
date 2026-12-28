"""Second coverage check: named parks on the NSW government map that OpenStreetMap does not name, and named reserves
with no mapped track. Adds both to the `places` of a shortlist, and puts the ones with a track in bush on the list.

Usage: python3 -I scripts/areas/second_names.py <shortlist-ranked.json> <reserves.json> <habitatDir> <cacheDir> <out.json>

Outside NSW there is no such second map, so only the named reserves from OpenStreetMap are gone through again.
The government map gives a point, not an outline, so bush and tracks are measured within 200 m of it. That is a guide
to where to look, not a boundary: the full check still has to settle what is public.
"""
import importlib.util, json, subprocess, sys, urllib.parse, urllib.request
from collections import Counter
from pathlib import Path

import shapely
from shapely import STRtree
from shapely.geometry import LineString, Point, shape

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SYNC = ['node', ROOT / 'scripts/records/sync.mjs']
subprocess.run(SYNC, check=True)  # data/spots.json and the like, from records/
K = (92000, 110574)  # metres in a degree near Sydney, close enough for 200 m
POI = 'https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_POI/MapServer/0/query'
ESTATE = 'https://mapprod3.environment.nsw.gov.au/arcgis/rest/services/EDP/Estate/MapServer/0/query'
CATCHMENT = 'https://portal.data.nsw.gov.au/arcgis/rest/services/Hosted/SpecialAndControlled/FeatureServer/0/query'
ROUND_M, COVERED_M, MIN_BUSH_HA, MIN_TRACK_M = 200, 300, 2, 300  # judgement calls
FOOT = {'path', 'footway', 'track', 'steps', 'cycleway', 'bridleway', 'pedestrian'}


def load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / f'{name}.py')
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    return mod


def ask(url, **p):
    with urllib.request.urlopen(url + '?' + urllib.parse.urlencode({'f': 'json', **p}), timeout=90) as r: d = json.load(r)
    if 'error' in d: raise RuntimeError(d['error'])
    return d.get('features', [])


def inside(url, lat, lng, where='1=1'):
    return bool(ask(url, where=where, geometry=f'{lng},{lat}', geometryType='esriGeometryPoint', inSR=4326, spatialRel='esriSpatialRelIntersects', returnGeometry='false', outFields='*'))


def shut(states, lat, lng):
    state = states.state_of(lng, lat)
    if state == 'NSW': return inside(CATCHMENT, lat, lng, 'schedule=1')
    return any(g.contains(Point(lng, lat)) for g in states.adapter(state).no_entry((lng - 0.002, lat - 0.002, lng + 0.002, lat + 0.002)))


def in_park(states, lat, lng):
    state = states.state_of(lng, lat)
    if state == 'NSW': return inside(ESTATE, lat, lng)
    return any(shapely.make_valid(shape(f['geometry'])).contains(Point(lng, lat)) for f in states.adapter(state).estate((lng - 0.002, lat - 0.002, lng + 0.002, lat + 0.002)))


def government_parks(box):
    out = []
    while True:
        got = ask(POI, where="poitype='Park'", geometry=','.join(map(str, box)), geometryType='esriGeometryEnvelope', inSR=4326, outSR=4326,
                  outFields='objectid,poiname', orderByFields='objectid', resultOffset=len(out), resultRecordCount=1000)
        out += got
        if len(got) < 1000: return [(a['attributes']['poiname'], a['geometry']['y'], a['geometry']['x']) for a in out]


def main(src, reserves, habitat, cache, out):
    short, find = load('shortlist'), load('find')
    weight = json.loads((HERE / 'config.json').read_text())['zoneWeight']
    d = json.loads(Path(src).read_text())
    metres = lambda g: shapely.transform(g, lambda a: a[:, :2] * K)
    path = lambda p: metres(LineString([(b, a) for a, b in p]) if len(p) > 1 else Point(p[0][::-1]))
    c, r = d['centres'], d['radiusKm'] / 90
    box = (min(x[1] for x in c) - r, min(x[0] for x in c) - r, max(x[1] for x in c) + r, max(x[0] for x in c) + r)
    segs = [s for s in find.overture(box, Path(cache), ('seg',))['seg'] if s['class'] in FOOT and s['subclass'] not in ('sidewalk', 'crosswalk')]
    lines = [metres(shapely.from_wkb(s['geometry'])) for s in segs]
    line_tree = STRtree(lines)
    zones, kinds = [], []
    for f in (Path(habitat) / 'zones').glob('*.json'):
        for p in json.loads(f.read_text())['features']:
            if 'z' in p['properties']: zones.append(shapely.make_valid(metres(shape(p['geometry'])))); kinds.append(p['properties']['z'])
    zone_tree = STRtree(zones)
    routes = json.loads((ROOT / 'data' / 'routes.json').read_text())['routes']
    live = STRtree([path(o['path']) for x in routes for o in x['options'] if len(o['path']) > 1])
    listed = STRtree([path(x['path']) for x in d['spots'] if x['kind'] != 'cruise'])
    known = {p['key'] for p in d['places']}
    named = [(f['properties'], shapely.make_valid(metres(shape(f['geometry'])))) for f in json.loads(Path(reserves).read_text())['features']]
    named_tree = STRtree([g for _, g in named])

    todo = [('osm:' + p['id'], p['name'], g, g, 20) for p, g in named if 'osm:' + p['id'] not in known]
    for name, lat, lng in government_parks(box):
        at = metres(Point(lng, lat))
        if name and not len(named_tree.query(at, predicate='dwithin', distance=40)): todo.append((f'gov:{name}:{lat:.4f}', name.title().replace("'S", "'s"), at.buffer(ROUND_M), at, COVERED_M))
    added = Counter()
    for key, name, ground, at, reach in todo:
        p = at.representative_point()
        lat, lng = round(p.y / K[1], 5), round(p.x / K[0], 5)
        from_km = [round(short.km((lat, lng), x), 1) for x in c]
        if not d['fromKm'] <= min(from_km) <= d['radiusKm']: continue
        bits = [(kinds[i], zones[i].intersection(ground)) for i in zone_tree.query(ground, predicate='intersects')]
        area = sum(g.area for _, g in bits)
        if area < (1e4 if key.startswith('osm') else MIN_BUSH_HA * 1e4): continue
        bush = shapely.union_all([g for _, g in bits]).buffer(15)
        hits = line_tree.query(bush, predicate='intersects')
        track = sum(lines[i].intersection(bush).length for i in hits)
        rec = {'key': key, 'name': name, 'kind': 'reserve', 'at': [lat, lng], 'trackM': round(track), 'bushTrackM': round(track), 'live': [], 'kmFrom': from_km,
               'habitatScore': round(10 * sum(g.area * weight[z] for z, g in bits) / area, 1)}
        if len(live.query(at, predicate='dwithin', distance=reach)): rec['status'] = 'live'
        elif len(listed.query(at, predicate='dwithin', distance=reach)): rec['status'] = 'listed'
        elif track < MIN_TRACK_M: rec.update(status='left out', why=f'under {MIN_TRACK_M} m of track in bush on any map')
        elif shut(find.states, lat, lng): rec.update(status='left out', why='no entry')
        elif in_park(find.states, lat, lng): added['inside a national park, already checked as part of it'] += 1; continue
        else:
            rec.update(status='put back', why='its name is only on the government map' if key.startswith('gov') else 'no walk found on its land')
            d['spots'].append(short.place_entry(rec))
        d['places'].append(rec); added[rec['status']] += 1
    d['spots'].sort(key=lambda x: (-x['rank'], x['id']))
    d['places'].sort(key=lambda p: min(p['kmFrom']))
    Path(out).write_text(json.dumps(d, separators=(',', ':')))
    print(len(todo), 'extra names,', dict(added))


if __name__ == '__main__':
    main(*sys.argv[1:6])
