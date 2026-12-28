#!/usr/bin/env python3
"""Rebuild data/heat/<species>.json: where each species is reported, as a grid
for the red heatmap the map shows when that species is the target.

  python3 -I scripts/heatmap.py [speciesId ...]

Records are the Atlas of Living Australia's (museum, survey and citizen science)
since 1980. People report animals where people go, so a plain count mostly maps
towns and busy tracks. Each square is therefore compared with everything of the
same kind reported there (frogs with frogs, reptiles with reptiles): the
target-group method of Phillips et al. 2009 (doi.org/10.1890/07-2153.1). Lucas
picked this over the plain count on 27 Dec 2026.

Nothing here can point at one place. Squares are 0.04 degrees (about 4 km) and
are blurred into their neighbours, much wider where records are few. Threatened species, and any with fewer than
THIN records, are first pooled into 0.2 degree squares (about 20 km, the size
iNaturalist blurs threatened species to), and a square needs 2 records.
"""
import concurrent.futures
import datetime
import importlib.util
import io
import json
import pathlib
import sys
import time
import urllib.parse
import urllib.request
import zipfile

import numpy as np
from PIL import Image, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'data' / 'heat'
spec = importlib.util.spec_from_file_location('ranges', ROOT / 'scripts' / 'species-ranges.py')
ranges = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ranges)

SOUTH, NORTH, WEST, EAST = -44.0, -10.0, 112.8, 154.0  # all of Australia; only BOXES are asked for
CELL = 0.04
H, W = round((NORTH - SOUTH) / CELL), round((EAST - WEST) / CELL)
BROAD = 5  # squares across a 0.2 degree pool
# Split where some names start to mean another animal (species-ranges.py): the Western Australian and South Australian border, the Otways, lowland Victoria, the Mallee, about Taree on the coast, 30 S, the Queensland border, west of the ranges, 23 S, where the far-north species start, and 18.5 S, where carpet pythons change.
BOXES = [(-35.6, -26.0001, 112.8, 128.9999), (-26.0, -13.4001, 112.8, 128.9999),
         (-44.0, -40.0001, 143.6, 148.7999),  # Tasmania
         (-38.2, -26.0001, 129.0, 140.9999),
         (-39.2, -38.2001, 141.0, 142.9999), (-39.2, -38.2001, 143.0, 144.3999), (-39.2, -38.2001, 144.4, 148.2999),
         (-38.2, -37.2001, 141.0, 148.2999), (-38.2, -37.2001, 148.3, 153.7999),
         (-37.2, -34.2001, 141.0, 143.4999), (-37.2, -34.2001, 143.5, 145.1999), (-34.2, -32.0001, 141.0, 145.1999),
         (-37.2, -32.0001, 145.2, 149.4999), (-37.2, -32.0001, 149.5, 153.7999),
         (-32.0, -30.0001, 141.0, 151.5999), (-32.0, -30.0001, 151.6, 153.7999),
         (-30.0, -29.0001, 141.0, 151.5999), (-30.0, -29.0001, 151.6, 153.7999),
         (-29.0, -23.0001, 141.0, 147.9999), (-29.0, -23.0001, 148.0, 153.7999),
         (-23.0, -18.5001, 141.0, 153.7999), (-18.5, -15.2001, 141.0, 153.7999)]
# Judgement calls: they set how smooth the picture is, never a score.
THIN = 30
BLUR = 1.3  # squares, about 5 km
BLUR_BROAD = 4.0  # about 16 km
PLENTY = 12  # records within about 10 km: under 5 shows no fine detail, 17 shows it in full
PRIOR = 8  # records' worth of the average share mixed in, so 1 record of 1 is not 100%
ONE = 1 / (2 * np.pi * BLUR_BROAD ** 2)  # what one lone record comes to once blurred
ENOUGH = 3  # records of anything nearby before a square shows at full strength
LEVELS = '0123456789abcdefghijklmnopqrstuvwxyz'
LAND = 'https://naciscdn.org/naturalearth/10m/physical/ne_10m_land.zip'  # public domain


def fetch(url):
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'species-heatmap'}), timeout=120) as res:
                return res.read()
        except OSError as err:
            if attempt == 4:
                raise
            time.sleep((60 if getattr(err, 'code', 0) == 429 else 5) * (attempt + 1))  # 429: the Atlas asks us to slow down


def grid(q):
    params = [('q', q), ('fq', 'year:[1980 TO *]'), ('pageSize', 0), ('facets', 'point-0.02'), ('flimit', 200000)]
    found = json.loads(fetch('https://api.ala.org.au/occurrences/occurrences/search?' + urllib.parse.urlencode(params)))
    out = np.zeros((H, W))
    for facet in found.get('facetResults') or []:
        for f in facet['fieldResult']:
            try:
                lat, lng = (float(x) for x in f['label'].split(','))
            except ValueError:
                continue
            y, x = int((lat - SOUTH + 1e-6) / CELL), int((lng - WEST + 1e-6) / CELL)
            if 0 <= y < H and 0 <= x < W:
                out[y, x] += f['count']
    return out


def blur(a, sigma):
    r = int(np.ceil(sigma * 5))  # far enough that the cut-off never shows as an edge
    k = np.exp(-np.arange(-r, r + 1) ** 2 / (2 * sigma ** 2))
    k /= k.sum()
    for axis in (0, 1):
        a = np.apply_along_axis(lambda m: np.convolve(m, k, 'same'), axis, a)
    return a


def pool(a, least):
    b = a.reshape(H // BROAD, BROAD, W // BROAD, BROAD).sum((1, 3))
    b[b < least] = 0
    return np.repeat(np.repeat(b, BROAD, 0), BROAD, 1) / BROAD ** 2


def land():
    """Share of each square that is land, from the Natural Earth coastline."""
    z = zipfile.ZipFile(io.BytesIO(fetch(LAND)))
    shp = z.read('ne_10m_land.shp')
    k = 8
    img = Image.new('L', (W * k, H * k), 0)
    draw = ImageDraw.Draw(img)
    at = 100
    while at < len(shp):
        size = int.from_bytes(shp[at + 4:at + 8], 'big') * 2
        rec = shp[at + 8:at + 8 + size]
        at += 8 + size
        west, south, east, north = np.frombuffer(rec, '<f8', 4, 4)
        if west > EAST or east < WEST or south > NORTH or north < SOUTH:
            continue
        n, total = np.frombuffer(rec, '<i4', 2, 36)
        starts = [*np.frombuffer(rec, '<i4', n, 44), total]
        pts = np.frombuffer(rec, '<f8', total * 2, 44 + 4 * n).reshape(-1, 2)
        for a, b in zip(starts, starts[1:]):
            ring = [((x - WEST) / CELL * k, (y - SOUTH) / CELL * k) for x, y in pts[a:b]]
            draw.polygon(ring, fill=255)
    return np.asarray(img, float).reshape(H, k, W, k).mean((1, 3)) / 255


def levels(v):
    """0 to 35 per square: the square root of its part of the busiest 1% of squares."""
    seen = v[v > v.max() * 0.002] if v.max() > 0 else v
    top = np.quantile(seen, 0.99) if seen.size and v.max() > 0 else 1
    n = np.round(np.sqrt(np.clip(v / top, 0, 1)) * 35).astype(int)
    return [''.join(LEVELS[x] for x in row).rstrip('0') for row in n]


def trim(rows):
    """Only the part of the grid with something in it: first row, first column, rows."""
    full = [i for i, r in enumerate(rows) if r]
    if not full:
        return 0, 0, 0, []
    rows = rows[full[0]:full[-1] + 1]
    left = min(len(r) - len(r.lstrip('0')) for r in rows if r)
    return full[0], left, max(map(len, rows)) - left, [r[left:] for r in rows]


def build(sp, effort, mask):
    raw = grid(' OR '.join(ranges.where(sp, BOXES)))
    records = int(raw.sum())
    broad = bool(sp.get('threatened')) or records < THIN
    kind = effort['frog' if sp['taxon'] == 'frog' else 'reptile']
    if broad:
        a, e = blur(pool(raw, 2), BLUR_BROAD), blur(pool(kind, 0), BLUR_BROAD)
    else:
        # Fine detail only where there are plenty of records; a lone one melts into a wide faint patch.
        near = blur(raw, BLUR)
        w = np.clip(near * 4 * np.pi * BLUR ** 2 / PLENTY - 0.4, 0, 1)
        w = blur(w, BLUR)
        a = w * near + (1 - w) * blur(raw, BLUR_BROAD)
        e = w * blur(kind, BLUR) + (1 - w) * blur(kind, BLUR_BROAD)
    mean = a.sum() / e.sum()
    share = np.where(a > 1e-4, (a + PRIOR * mean / 8) / (e + PRIOR / 8), 0)  # blurred counts are per square, about 8 squares wide
    share = np.clip(share - mean * 0.15, 0, None) * np.clip(e / (ENOUGH / 8), 0, 1)
    share *= np.clip(a / ONE, 0, 1)  # fades out at the edges
    if broad:
        share = blur(share, BLUR)  # few reports of anything nearby can still leave a steep edge
    title = f'Atlas of Living Australia: {records} records of {sp["scientificName"]} since 1980, against all {"frogs" if sp["taxon"] == "frog" else "reptiles"} reported in the same place'
    up, right, across, rows = trim(levels(share if 'sea-' in sp['id'] else share * mask) if a.any() else [])
    row = {'schemaVersion': 1, 'id': sp['id'], 'records': records, 'broad': broad,
           'south': round(SOUTH + up * CELL, 2), 'west': round(WEST + right * CELL, 2), 'cell': CELL, 'across': across or W,
           'source': {'url': 'https://www.ala.org.au', 'title': title, 'checked': datetime.date.today().isoformat()},
           'rows': rows}
    (OUT / f'{sp["id"]}.json').write_text(json.dumps(row, indent=0) + '\n')
    return sp['id'], records, broad


def main():
    species = json.loads((ROOT / 'data' / 'species.json').read_text())['species']
    want = set(sys.argv[1:])
    todo = [s for s in species if not s.get('escapee') and (not want or s['id'] in want)]
    OUT.mkdir(exist_ok=True)
    # One box at a time: the Atlas can't count every frog in the country in one go.
    every = lambda kind: sum(grid(f'class:{kind} AND decimalLatitude:[{s} TO {n}] AND decimalLongitude:[{w} TO {e}]') for s, n, w, e in BOXES)
    effort = {'frog': every('Amphibia'), 'reptile': every('Reptilia')}
    print({k: int(v.sum()) for k, v in effort.items()})
    mask = land()
    with concurrent.futures.ThreadPoolExecutor(2) as jobs:
        for done in jobs.map(lambda s: build(s, effort, mask), todo):
            print(*done, flush=True)


if __name__ == '__main__':
    main()
