"""Named parks and reserves from OpenStreetMap (through Overture), for the area shortlist.

Usage:
  python3 -I scripts/areas/reserves.py <radius> <out.json> <lat,lng> [<lat,lng> ...]

Council reserves are on no NSW government layer by name, and their zoning alone does not show they are open to
everyone. This gives their name and outline, so none is missed and none is marked down as "unknown land".
Working data for the private shortlist only: the app's habitat map does not use it.
"""
import importlib.util, json, math, re, sys
from collections import defaultdict
from pathlib import Path

import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as pfs
import shapely
from shapely import wkb

ROOT = Path(__file__).resolve().parents[2]
CLASSES = ['park', 'nature_reserve', 'species_management_area', 'recreation_ground', 'environmental', 'conservation']
MAX_KM2 = 40  # bigger shapes are parks the NPWS layer has, or marine and world heritage areas
# National parks come from the NPWS layer. Clubs, schools and paid places are not open bush. Nature refuges, covenants
# and heritage agreements are private land under a conservation deal: nobody may walk in.
SKIP = re.compile(r'golf|school|college|private|cemetery|memorial gardens|scout|caravan|holiday|zoo|wildlife park|showground|racecourse|retirement|nature refuge|covenant|heritage agreement|trust for nature|bush heritage|wildlife conservancy|indigenous protected', re.I)


def main():
    radius, out, centres = float(sys.argv[1].split('-')[-1]) + 25, sys.argv[2], [tuple(map(float, s.split(','))) for s in sys.argv[3:]]
    spec = importlib.util.spec_from_file_location('feas', ROOT / 'scripts' / 'feasibility' / 'check.py')
    feas = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(feas)
    dy = radius / 110.574
    dx = radius / (111.32 * math.cos(math.radians(centres[0][0])))
    s, n = min(c[0] for c in centres) - dy, max(c[0] for c in centres) + dy
    w, e = min(c[1] for c in centres) - dx, max(c[1] for c in centres) + dx
    f = pc.field
    where = (f('bbox', 'xmin') < e) & (f('bbox', 'xmax') > w) & (f('bbox', 'ymin') < n) & (f('bbox', 'ymax') > s) & f('class').isin(CLASSES)
    table = ds.dataset(f'overturemaps-us-west-2/release/{feas.RELEASE}/theme=base/type=land_use/', filesystem=pfs.S3FileSystem(anonymous=True, region='us-west-2'), format='parquet')
    groups = defaultdict(list)
    for r in table.to_table(filter=where, columns=['id', 'names', 'class', 'source_tags', 'geometry']).to_pylist():
        name, tags, g = (r['names'] or {}).get('primary'), dict(r['source_tags'] or []), shapely.make_valid(wkb.loads(r['geometry']))
        if not name or SKIP.search(name) or tags.get('access') in ('private', 'no', 'customers') or tags.get('operator:type') == 'private' or g.geom_type not in ('Polygon', 'MultiPolygon', 'GeometryCollection') or g.area * 10250 > MAX_KM2:
            continue
        site = next((tags[k] for k in ('website', 'contact:website', 'url') if '.gov.au' in tags.get(k, '')), None)
        groups[name].append({'id': r['id'], 'c': r['class'], 'site': site, 'g': g})
    feats = []
    for name, rows in groups.items():
        # The same place is often mapped twice (as a park and as a protected area): join shapes of one name that touch.
        joined = shapely.union_all([r['g'].buffer(0.0003) for r in rows])
        for part in shapely.get_parts(joined):
            mine = [r for r in rows if r['g'].intersects(part)]
            shape = shapely.union_all([r['g'] for r in mine])
            feats.append({'type': 'Feature', 'properties': {'id': min(r['id'] for r in mine), 'name': name, 'class': mine[0]['c'], 'site': next((r['site'] for r in mine if r['site']), None)},
                          'geometry': shapely.geometry.mapping(shapely.set_precision(shape, 1e-6))})
    Path(out).write_text(json.dumps({'type': 'FeatureCollection', 'features': feats}, separators=(',', ':')))
    print(len(feats), 'named reserves')


if __name__ == '__main__':
    main()
