"""Which tracks are bush tracks (Lucas, 28 Dec 2026: none of the paths within suburbia), and
the ones OpenStreetMap lacks (missing.py).

    python3 -I scripts/own-map/tracks.py <work-dir> <habitat-dir>

Reads <work>/osm.pbf and the app's habitat map, and writes <work>/town-paths.txt: the
OpenStreetMap ids of the paths and tracks to leave out, one a line, and shut-paths.txt, the ids
of those inside a no-entry area or on defence land, which are drawn faint. A track stays if

- half of it runs through or right beside mapped habitat, a national park or another
  protected area. Paved, foot and bike paths need nearly all of it, so the path along
  the front of a reserve goes;
- a walk in the app uses it;
- it joins two that stay, across a short gap: a road, a clearing, private bush.

Habitat is not mapped everywhere. Where it isn't, bush, heath and wetland as
OpenStreetMap has them stand in for it, and a rough track goes only if it runs through
a built-up area, so an unmapped square never reads as a suburb.
"""
import importlib.util
import json
import multiprocessing
import subprocess
import sys
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import geopandas as gpd
import numpy as np
import shapely
from rasterio.features import rasterize
from rasterio.transform import Affine
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[2]


def sibling(name):
    """A script from this folder: python -I doesn't look here."""
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(f'{name}.py'))
    sys.modules[name] = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sys.modules[name])
    return sys.modules[name]


sibling('official')
missing = sibling('missing')
SIDE = 256  # dots across a zoom 12 square: about 32 m each
WORLD = 4096 * SIDE
FOOT = 'path', 'footway', 'cycleway', 'bridleway', 'steps', 'pedestrian'
PAVED = 'paved', 'asphalt', 'concrete', 'concrete:plates', 'concrete:lanes', 'paving_stones', 'sett', 'bricks'
FORK = multiprocessing.get_context('fork')
COVER = None
STEP = 0.5  # dots between the places looked at along a track
BUSH = 0.5  # share beside bush that a rough track needs
SMOOTH = 0.85  # and a paved, foot or bike path
GAP = 25  # dots, about 800 m: the longest piece kept only because it joins two others
GAP_PRIVATE = 80  # and about 2.5 km through private bush
SCRAP = 6  # dots, about 200 m: less than this on its own is a stray
WILD = {'natural': ('wood', 'scrub', 'heath', 'wetland', 'grassland', 'bare_rock'), 'landuse': ('forest',), 'leisure': ('nature_reserve',)}

TOWN = 'residential', 'commercial', 'industrial', 'retail', 'farmyard'


def dots(lnglat):
    """Longitude and latitude to dots from the top left of the web map's world."""
    lnglat = np.asarray(lnglat, float)
    x = (lnglat[:, 0] + 180) / 360
    y = (1 - np.arcsinh(np.tan(np.radians(lnglat[:, 1]))) / np.pi) / 2
    return np.stack([x, y], 1) * WORLD


def lnglat(p):
    """And back."""
    x, y = p[:, 0] / WORLD, p[:, 1] / WORLD
    return np.stack([x * 360 - 180, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * y))))], 1)


def paint(shapes, key):
    x, y = key
    return rasterize([(s, 1) for s in shapes if not s.is_empty], out_shape=(SIDE, SIDE), transform=Affine(1, 0, x * SIDE, 0, 1, y * SIDE), all_touched=True, dtype='uint8') if shapes else None


def square(key):
    return shapely.box(key[0] * SIDE, key[1] * SIDE, (key[0] + 1) * SIDE, (key[1] + 1) * SIDE)


def habitat_square(job):
    file, key = job
    fc = json.loads(Path(file).read_text())
    shapes = [shapely.transform(shape(f['geometry']), dots) for f in fc['features'] if f.get('geometry') and not f['properties'].get('s')]
    a = paint(shapes, key)
    return key, None if a is None else np.packbits(a)


def exported(pbf, out, filters, kinds):
    """OpenStreetMap features as GeoJSON, one a line."""
    small = out.with_suffix('.pbf')
    subprocess.run(['osmium', 'tags-filter', str(pbf), *filters, '-o', str(small), '--overwrite'], check=True)
    subprocess.run(['osmium', 'export', str(small), '-f', 'geojsonseq', '-x', 'print_record_separator=false', '-u', 'type_id', f'--geometry-types={kinds}', '-o', str(out), '--overwrite'], check=True)
    small.unlink()
    with out.open() as f:
        for line in f:
            yield json.loads(line)
    out.unlink()


def every_way(work):
    """Every road, track and path in OpenStreetMap, and those marked as gone or overgrown, as lines in dots."""
    small, out = work / 'ways.pbf', work / 'ways.tsv'
    gone = [f'w/{k}:highway' for k in ('disused', 'abandoned', 'razed', 'removed', 'was')]
    subprocess.run(['osmium', 'tags-filter', str(work / 'osm.pbf'), 'w/highway', *gone, '-o', str(small), '--overwrite'], check=True)
    subprocess.run(['osmium', 'export', str(small), '-f', 'pg', '--geometry-types=linestring', '-o', str(out), '--overwrite'], check=True)
    with out.open() as f:
        lines = shapely.from_wkb([row.split('\t', 1)[0].strip() for row in f])
    small.unlink()
    out.unlink()
    return shapely.transform(lines, dots)


class Mask:
    """Dots that are bush, by zoom 12 square."""

    def __init__(self, *others):
        self.at = {}
        for o in others:
            for key, a in o.at.items():
                self.add(key, a)

    def add(self, key, a):
        if a is not None:
            self.at[key] = self.at[key] | a if key in self.at else a

    def seal(self):
        self.row = np.zeros((4096, 4096), np.int32)  # which sheet a square is on; 0 is empty
        for n, (x, y) in enumerate(self.at, 1):
            self.row[x, y] = n
        self.sheets = np.stack([np.zeros(SIDE * SIDE // 8, 'uint8'), *self.at.values()])
        self.at = None
        return self

    def near(self, p):
        """Whether each place is on, or one dot from, a bush dot."""
        out = np.zeros(len(p), bool)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                x, y = (p + (dx, dy)).astype(np.int64).T
                bit = y % SIDE * SIDE + x % SIDE
                out |= (self.sheets[self.row[x // SIDE, y // SIDE], bit >> 3] >> (7 - (bit & 7)) & 1).astype(bool)
        return out


def along(p):
    """Places every STEP dots along a line, and its length in dots."""
    d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))])
    t = np.linspace(0, d[-1], max(2, int(d[-1] / STEP) + 1))
    return np.stack([np.interp(t, d, p[:, 0]), np.interp(t, d, p[:, 1])], 1), d[-1]


def one_square(key):
    shapes, tree = COVER
    box = square(key)
    a = paint([shapely.clip_by_rect(shapes[i], *box.bounds) for i in tree.query(box)], key)
    return key, None if a is None else np.packbits(a)


def cover(mask, shapes, wanted):
    """Paint big shapes into the squares that have a track in them."""
    global COVER
    if not shapes:
        return
    COVER = shapes, shapely.STRtree(shapes)  # each worker has it from the start
    with ProcessPoolExecutor(mp_context=FORK) as pool:
        for key, a in pool.map(one_square, sorted(wanted), chunksize=32):
            mask.add(key, a)


def walks():
    """Dots within about 30 m of a line in the app, so a walk's own track always stays."""
    mask, lines = Mask(), defaultdict(list)

    def find(o):
        if isinstance(o, dict):
            if o.get('type') == 'LineString' and len(o.get('coordinates', [])) > 1:
                yield o['coordinates']
            for k, v in o.items():
                if k in ('line', 'path') and isinstance(v, list) and len(v) > 1 and isinstance(v[0], list):
                    yield [q[1::-1] if q[0] < 0 else q[:2] for q in v]  # the app keeps latitude first
                else:
                    yield from find(v)
        elif isinstance(o, list):
            for v in o:
                yield from find(v)

    for f in sorted((ROOT / 'records' / 'routes').glob('*.json')):
        for line in find(json.loads(f.read_text())):
            s = shapely.LineString(dots(line)).buffer(0.6)
            x0, y0, x1, y1 = (int(v // SIDE) for v in s.bounds)
            for x in range(x0, x1 + 1):
                for y in range(y0, y1 + 1):
                    lines[x, y].append(s)
    for key, shapes in lines.items():
        mask.add(key, np.packbits(paint(shapes, key)))
    return mask


def main(work, habitat):
    index = json.loads((habitat / 'index.json').read_text())
    mapped = {tuple(map(int, k.split('_'))) for k in [*index['tiles'], *index.get('privateTiles', [])]}

    ways, wanted = {}, set()
    for f in exported(work / 'osm.pbf', work / 'tracks.geojsonseq', [f'w/highway=track,{",".join(FOOT)}'], 'linestring'):
        q = f['properties']
        if not f['id'].startswith('w'):
            continue
        p = dots(f['geometry']['coordinates'])
        ways[int(f['id'][1:])] = p, q.get('highway') in ('track', 'path') and q.get('surface') not in PAVED and q.get('bicycle') != 'designated'
        wanted |= {tuple(k) for k in (p // SIDE).astype(int).tolist()}
    print(f'{len(ways)} paths and tracks in {len(wanted)} squares, {len(wanted & mapped)} of them with mapped habitat', flush=True)

    for name in [*missing.official.MAPS, 'sa']:
        d = gpd.read_parquet(work / 'official' / f'{name}.parquet').geometry.values
        wanted |= {tuple(k) for k in np.unique((dots(shapely.get_coordinates(d)) // SIDE).astype(int), axis=0).tolist()}

    bush = Mask()
    private = Mask()
    with ProcessPoolExecutor() as pool:
        for mask, folder, tiles in (bush, 'zones', index['tiles']), (private, 'private', index.get('privateTiles', [])):
            jobs = [(str(habitat / folder / f'{k}.json'), tuple(map(int, k.split('_')))) for k in tiles]
            for key, a in pool.map(habitat_square, jobs, chunksize=16):
                mask.add(key, a)
    parks, wild, built, forests, defence = [], [], [], [], []
    tags = [f'a/{k}={",".join(v)}' for k, v in WILD.items()] + ['a/boundary=national_park,protected_area', f'a/landuse={",".join(TOWN)},military']
    for f in exported(work / 'osm.pbf', work / 'bush.geojsonseq', tags, 'polygon'):
        s = shapely.transform(shape(f['geometry']), dots)
        q = f['properties']
        s = s if s.is_valid else shapely.make_valid(s)
        (parks if q.get('boundary') in ('national_park', 'protected_area') else built if q.get('landuse') in TOWN else defence if q.get('landuse') == 'military' else wild).append(s)
        if q.get('landuse') == 'forest' and 'state forest' in (q.get('name') or '').lower():
            forests.append(s)
    cover(bush, parks, wanted)
    # For the official maps: bush the public may enter, any bush at all, and land nobody may.
    open_bush = Mask(bush)
    cover(open_bush, forests, wanted - mapped)
    cover(bush, wild, wanted - mapped)
    any_bush = Mask(bush, private)
    no_entry = Mask()
    cover(no_entry, [*defence, *shapely.transform(gpd.read_parquet(work / 'official' / 'no-entry.parquet').geometry.values, dots)], wanted)

    for mask in (bush, private, open_bush, any_bush, no_entry):
        mask.seal()
    town = Mask()
    cover(town, built, wanted - mapped)
    town.seal()
    known = np.zeros((4096, 4096), bool)
    known[tuple(np.array(list(mapped)).T)] = True
    ours = walks().seal()
    print('squares painted', flush=True)
    keep, length, walked, fenced, shut_out = set(), {}, set(), set(), set()
    ids = list(ways)
    for n in range(0, len(ids), 20000):
        some = ids[n:n + 20000]
        places = []
        for i in some:
            q, length[i] = along(ways[i][0])
            places.append(q)
        starts = np.cumsum([0] + [len(q) for q in places[:-1]])
        counts = np.array([len(q) for q in places])
        every = np.concatenate(places)
        rough = np.repeat([ways[i][1] for i in some], counts)
        open_country = rough & ~known[tuple((every // SIDE).astype(int).T)] & ~town.near(every)
        good = bush.near(every) | open_country
        beside, used, shut, barred = (np.add.reduceat(on.astype(float), starts) / counts for on in (good, ours.near(every), good | private.near(every), no_entry.near(every)))
        for i, b, u, s, e in zip(some, beside, used, shut, barred):
            if e >= 0.5 and u < 0.5:
                shut_out.add(i)
            if s >= BUSH:
                fenced.add(i)
            if u >= 0.5:
                walked.add(i)
            if u >= 0.5 or b >= (BUSH if ways[i][1] else SMOOTH):
                keep.add(i)

    corner = {i: [tuple(c) for c in np.round(p, 2).tolist()] for i, (p, _) in ways.items()}
    joined = 0
    for _ in range(2):
        on = {c for i in keep for c in corner[i]}
        more = {i for i, (_, rough) in ways.items() if rough and i not in keep and length[i] <= (GAP_PRIVATE if i in fenced else GAP) and corner[i][0] in on and corner[i][-1] in on}
        keep |= more
        joined += len(more)

    # Pieces that touch count as one; a scrap on its own among streets goes, unless a walk uses it.
    root = {}

    def top(c):
        while root.setdefault(c, c) != c:
            root[c] = root[root[c]]
            c = root[c]
        return c

    for i in keep:
        for c in corner[i]:
            root[top(c)] = top(corner[i][0])
    size = defaultdict(float)
    for i in keep:
        size[top(corner[i][0])] += length[i]
    keep = {i for i in keep if size[top(corner[i][0])] >= SCRAP or i in walked}

    drop = sorted(set(ways) - keep)
    (work / 'town-paths.txt').write_text('\n'.join(map(str, drop)) + '\n')
    (work / 'shut-paths.txt').write_text('\n'.join(map(str, sorted(shut_out & keep))) + '\n')
    km = lambda ids: sum(length[i] for i in ids) * 0.0322
    print(f'{len(keep)} stay, about {km(keep):.0f} km ({joined} to join others); {len(drop)} left out, about {km(drop):.0f} km; {len(shut_out & keep)} faint because entry is not allowed', flush=True)
    return open_bush, any_bush, no_entry


def add_missing(work, open_bush, any_bush, no_entry):
    """The official maps' tracks that OpenStreetMap lacks. On its own, so what main() held is let go first: this needs the room."""
    extra = missing.fill(work, dots, open_bush, any_bush, no_entry, every_way(work))
    extra.geometry = shapely.transform(extra.geometry.values, lnglat)
    missing.save(work, extra)


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    add_missing(folder, *main(folder, Path(sys.argv[2])))
