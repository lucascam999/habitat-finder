#!/usr/bin/env python3
"""Make data/range-maps.json: the small Australia-wide range map on every
species page in Intel.

  python scripts/range-maps.py <cacheDir>               every species
  python scripts/range-maps.py <cacheDir> <id> <id>     only these, the rest kept
  python scripts/range-maps.py <cacheDir> --missing     only species with no map yet

Needs numpy, shapely and pyshp. A new species gets its map by itself, from
.github/workflows/range-maps.yml.

Lizards, snakes and freshwater turtles use the expert-checked ranges of the
Global Assessment of Reptile Distributions, GARD 1.7 (public domain, 850 MB,
fetched once into cacheDir). Frogs, sea animals, and reptiles named or split
since 2022 have none, so theirs is our own estimate: an area drawn around
where the Atlas of Living Australia has records since 1950. The app says which.

An outline is always broad. Nothing here is finer than about 25 km, and it is
never drawn from a precise record, so threatened species need nothing special.
"""
import importlib.util
import json
import math
import pathlib
import re
import sys
import time
import urllib.parse
import urllib.request

import numpy as np
import shapefile
from shapely import affinity, clip_by_rect, coverage_simplify, make_valid, transform, unary_union
from shapely.geometry import MultiPolygon, Point, Polygon, box, shape

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'data' / 'range-maps.json'
FIXES = json.loads((ROOT / 'scripts' / 'range-maps.json').read_text())
GARD = 'https://zenodo.org/records/6499637/files/Gard_1_7_ranges.{}?download=1'
STATES_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson'
CODES = {'AU-NSW': 'NSW', 'AU-ACT': 'ACT', 'AU-QLD': 'QLD', 'AU-VIC': 'VIC', 'AU-SA': 'SA', 'AU-WA': 'WA', 'AU-NT': 'NT', 'AU-TAS': 'TAS', 'AU-X02~': 'ACT'}
FRAME = box(112, -44.2, 154.5, -9)
WIDE = 4000  # the whole country is this many units across: one is about 1 km
ROUGH, FINE = 5, 1.5  # how much an outline is thinned for the whole country, and for a state by itself

# The Atlas names each of our species goes by in each part of the country are
# already worked out for the 20 km squares, so ask the same way.
spec = importlib.util.spec_from_file_location('species_ranges', ROOT / 'scripts' / 'species-ranges.py')
near = importlib.util.module_from_spec(spec)
spec.loader.exec_module(near)

CELL = 0.25  # degrees, about 25 km
JOIN = 1.5  # gaps smaller than twice this are filled, less in a small range
REACH = 0.4  # how far past a record the area is drawn
FAR = 2.5  # a lone record this far from the rest is left out


def albers(xy):
    """Australia's usual equal-area map projection."""
    p1, p2, p0, l0 = (math.radians(v) for v in (-18, -36, -27, 134))
    n = (math.sin(p1) + math.sin(p2)) / 2
    c = math.cos(p1) ** 2 + 2 * n * math.sin(p1)
    rho = lambda p: np.sqrt(c - 2 * n * np.sin(p)) / n
    t = n * (np.radians(xy[:, 0]) - l0)
    r = rho(np.radians(xy[:, 1]))
    return np.column_stack([r * np.sin(t), rho(p0) - r * np.cos(t)])


def fetch(url, path):
    if not path.exists():
        print('fetching', path.name)
        part = path.with_suffix(path.suffix + '.part')
        urllib.request.urlretrieve(url, part)
        part.rename(path)
    return path


def solid(g):
    """Only the areas of a shape: cutting can leave stray lines and points."""
    g = make_valid(g)
    parts = [p for p in getattr(g, 'geoms', [g]) for p in getattr(p, 'geoms', [p]) if isinstance(p, Polygon) and not p.is_empty]
    return unary_union(parts) if parts else Polygon()


def ask(name, cache):
    """One Atlas name: tenth-degree points with how many records each has, across the country."""
    path = cache / 'atlas' / f'{name}.json'
    if path.exists():
        return json.loads(path.read_text())
    path.parent.mkdir(exist_ok=True)
    q = [('q', f'species:"{name}" OR subspecies:"{name}"'), ('fq', 'year:[1950 TO *]'), ('fq', 'decimalLatitude:[-44.2 TO -9]'), ('fq', 'decimalLongitude:[112 TO 154.5]'),
         ('pageSize', 0), ('facets', 'point-0.1'), ('flimit', 30000)]
    url = 'https://api.ala.org.au/occurrences/occurrences/search?' + urllib.parse.urlencode(q)
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'range-maps'}), timeout=90) as res:
                got = json.load(res)
            break
        except OSError as err:
            if attempt == 4:
                raise SystemExit(f'{name}: {err}')
            time.sleep((60 if getattr(err, 'code', 0) == 429 else 5) * (attempt + 1))
    points = []
    for f in (f for facet in got.get('facetResults') or [] for f in facet['fieldResult']):
        try:
            points.append([*map(float, f['label'].split(',')), f['count']])
        except ValueError:
            continue
    path.write_text(json.dumps(points))
    return points


def atlas(sp, cache):
    """The records of one species, each name counted only where it means this animal."""
    if sp['id'] in FIXES['names']:
        return [p for n in FIXES['names'][sp['id']] for p in ask(n, cache)]
    points = []
    for part in near.where(sp, TILES):
        south, north, west, east = (float(v) for pair in re.findall(r'\[(\S+) TO (\S+)\]', part) for v in pair)
        for name in re.findall(r'"([^"]+)"', part):
            points += [p for p in ask(name, cache) if south - 1e-6 <= p[0] < north + 1e-3 and west - 1e-6 <= p[1] < east + 1e-3]
    return points


def around(points):
    """An area around the records: strays dropped, small gaps filled."""
    cells, blocks = {}, {}
    for lat, lng, n in points:
        if FRAME.contains(Point(lng, lat)):
            k = (math.floor(lat / CELL + 1e-6), math.floor(lng / CELL + 1e-6))
            cells[k] = cells.get(k, 0) + n
            b = (k[0] // 2, k[1] // 2)
            blocks[b] = blocks.get(b, 0) + n
    if not cells:
        return Polygon()
    total = sum(cells.values())
    # The more often an animal is reported, the less one odd record means: a
    # place needs up to 8 of them within about 75 km.
    need = min(8, total * 0.0008)
    around_it = lambda a, b: sum(blocks.get((a // 2 + i, b // 2 + j), 0) for i in (-1, 0, 1) for j in (-1, 0, 1))
    good = {k: n for k, n in cells.items() if around_it(*k) >= need}
    spots = [box(b * CELL, a * CELL, (b + 1) * CELL, (a + 1) * CELL) for a, b in good]
    joined = unary_union([s.buffer((FAR if total < 500 else FAR / 2) / 2, quad_segs=2) for s in spots])
    keep = []
    for group in getattr(joined, 'geoms', [joined]):
        inside = [(s, n) for s, n in zip(spots, good.values()) if group.contains(s.centroid)]
        # A small far-off group is usually a pet, a stowaway or a wrong name.
        if sum(n for _, n in inside) >= max(3, total * 0.004) and (len(inside) > 1 or len(spots) < 6):
            keep += [s for s, n in inside]
    whole = unary_union(keep or spots)
    a, b, c, d = whole.bounds
    join = min(JOIN, max(0.4, max(c - a, d - b) / 8))  # small ranges keep their gaps
    return whole.buffer(join).buffer(min(REACH, 0.15 + join / 4) - join)


def path(g):
    """Whole-number SVG path."""
    out = []
    for poly in getattr(g, 'geoms', [g]):
        for ring in (poly.exterior, *poly.interiors):
            pts = []
            for x, y in ring.coords:
                p = (round(x), round(y))
                if not pts or p != pts[-1]:
                    pts.append(p)
            if len(pts) < 4:
                continue
            x, y = pts[0]
            d = f'M{x} {y}l'
            step = []
            for a, b in pts[1:-1]:
                step.append(f'{a - x} {b - y}')
                x, y = a, b
            out.append(d + ' '.join(step) + 'z')
    return ''.join(out)


def frame(g, pad):
    a, b, c, d = g.bounds
    return [math.floor(a - pad), math.floor(b - pad), math.ceil(c - a + 2 * pad), math.ceil(d - b + 2 * pad)]


TILES = [(float(a), a + 1.9999, float(b), b + 1.9999) for a in range(-44, -9, 2) for b in range(112, 154, 2)]


def main():
    args = sys.argv[1:]
    cache = pathlib.Path(args[0])
    want = set(args[1:])
    if '--missing' in want:
        have = {r['id'] for r in json.loads(OUT.read_text())['ranges']}
        want = {s['id'] for s in json.loads((ROOT / 'data' / 'species.json').read_text())['species'] if not s.get('escapee')} - have
        if not want:
            return print('every species has a map')
    cache.mkdir(parents=True, exist_ok=True)

    raw = json.loads(fetch(STATES_URL, cache / 'states.geojson').read_text())
    lands = {}
    for f in raw['features']:
        code = CODES.get(f['properties'].get('iso_3166_2'))
        if code == 'ACT':
            act = make_valid(shape(f['geometry']))
        if code:
            code = 'NSW' if code == 'ACT' else code  # too small to draw apart, but named when a range takes it in
            lands[code] = unary_union([lands.get(code, Polygon()), make_valid(shape(f['geometry'])).intersection(FRAME)])
    country = unary_union(list(lands.values())).buffer(0.01)
    left, _, right, _ = transform(country, albers).bounds
    scale = WIDE / (right - left)
    flat = lambda g: affinity.scale(transform(g, albers), scale, -scale, origin=(0, 0))
    states = {k: flat(g) for k, g in lands.items()}
    # Specks of islands go. Shared borders are thinned together, so no gap opens between two states.
    big = [MultiPolygon([p for p in getattr(g, 'geoms', [g]) if p.area > 190]) for g in states.values()]
    drawn, ground = {}, {}
    for how in (ROUGH, FINE):
        drawn[how] = {k: solid(g) for k, g in zip(states, coverage_simplify(big, how))}
        ground[how] = solid(unary_union([g.buffer(0.8) for g in drawn[how].values()]))
    base = {k: {'d': path(drawn[ROUGH][k]), 'fine': path(drawn[FINE][k]), 'box': frame(drawn[FINE][k], 48)} for k in states}

    for ext in ('dbf', 'shx', 'shp'):
        fetch(GARD.format(ext), cache / f'gard.{ext}')
    gard = shapefile.Reader(str(cache / 'gard.shp'), encoding='utf-8', encodingErrors='replace')
    at = {r['binomial']: i for i, r in enumerate(gard.iterRecords())}

    species = [s for s in json.loads((ROOT / 'data' / 'species.json').read_text())['species'] if not s.get('escapee')]
    kept = {r['id']: r for r in json.loads(OUT.read_text())['ranges']} if want else {}
    rows, notes = [], []
    for sp in species:
        if want and sp['id'] not in want:
            if sp['id'] in kept:
                rows.append(kept[sp['id']])
            continue
        sea = sp['family'] in FIXES['seaFamilies'] or sp['id'] in FIXES['sea']
        name = FIXES['gardNames'].get(sp['id'], sp['scientificName'])
        by = 'experts' if name in at and sp['id'] not in FIXES['useRecords'] and not sea else 'records'
        if by == 'experts':
            full = shape(gard.shape(at[name]).__geo_interface__)
            whole = solid(clip_by_rect(full.simplify(0.02, preserve_topology=False), *FRAME.bounds))
            if whole.is_empty:  # a tiny range thinned away
                whole = solid(clip_by_rect(make_valid(full), *FRAME.bounds))
            if whole.is_empty:
                by = 'records'
        if by == 'records':
            whole = around(atlas(sp, cache))
            if sea:  # pins in towns, and rescues, are not where it lives
                whole = whole.difference(country.buffer(-0.3))
            else:
                whole = unary_union([Polygon(p.exterior) for p in getattr(whole, 'geoms', [whole])])
        for x in FIXES['cut'].get(sp['id'], []):
            whole = solid(whole.difference(box(*x)))
        g = solid(flat(whole))
        if g.is_empty:
            notes.append(f'{sp["id"]}: nothing in Australia ({by})')
            continue
        inside = {k: g.buffer(-4).intersection(s).area for k, s in states.items()}
        size = sum(inside.values()) or 1
        lives = [k for k, a in inside.items() if a > 400 or a > size * 0.03]
        lives.sort(key=lambda k: -inside[k])
        if not lives:  # a small island
            lives = [min(states, key=lambda k: states[k].distance(g))]
        alone = len(lives) == 1 and not sea
        if 'NSW' in lives and g.intersection(flat(act)).area > flat(act).area / 4:
            lives.insert(lives.index('NSW') + 1, 'ACT')
        if not sea:
            on = solid(g.intersection(ground[FINE if alone else ROUGH]))
            g = g if on.is_empty else on  # an island too small to draw
        if g.area < 1000:  # small enough to miss: a dot a finger can find
            g = g.buffer(16)
        row = {'id': sp['id'], 'by': by, 'states': lives, 'd': path(solid(g.simplify(FINE if alone else ROUGH)))}
        if sea:
            row['sea'] = True
        if sp['id'] in FIXES['lastSeen']:
            row['lastSeen'] = FIXES['lastSeen'][sp['id']]
        rows.append(row)
    lines = ',\n'.join('    ' + json.dumps(r, separators=(',', ':')) for r in rows)
    whole = frame(unary_union(list(drawn[ROUGH].values())), 48)
    OUT.write_text('{\n  "schemaVersion": 1,\n  "box": ' + json.dumps(whole) + ',\n  "states": ' + json.dumps(base, separators=(',', ':')) + ',\n  "ranges": [\n' + lines + '\n  ]\n}\n')
    print(f'{len(rows)} species, {OUT.stat().st_size // 1000} kB,', sum(r['by'] == 'records' for r in rows), 'from records')
    print('\n'.join(notes))


if __name__ == '__main__':
    main()
