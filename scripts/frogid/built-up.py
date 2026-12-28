"""How built-up the ground is around points: the share of 10 m pixels within
about 100 m that are buildings or roads in ESA WorldCover 2021 (CC BY 4.0), the
same measure as scripts/spot-habitat/cover.py.

Usage: python3 -I scripts/frogid/built-up.py < points.json > shares.json

Reads [[lat, lng], ...] and writes one share (0 to 1) each, in order.
scripts/frogid/atlases.mjs runs it, so a snake found in someone's house never
counts for the bush near it.
"""
import collections, json, math, sys, time
from concurrent.futures import ThreadPoolExecutor

import rasterio
from rasterio.windows import Window
from scipy.ndimage import uniform_filter

COVER = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_%s_Map.tif'
BUILT = 50
NEAR_PX = 21
SQUARE = 0.05  # degrees: points are read a square at a time
PX = 600       # pixels across a square
PAD = 12

points = json.load(sys.stdin)
squares = collections.defaultdict(list)
for i, (lat, lng) in enumerate(points):
    squares[math.floor(lat / SQUARE), math.floor(lng / SQUARE)].append(i)


def shares(square):
    y, x = square
    south, west = y * SQUARE, x * SQUARE
    name = 'S%02dE%03d' % (-math.floor(south / 3 + 1e-9) * 3, math.floor(west / 3 + 1e-9) * 3)
    for attempt in range(4):
        try:
            with rasterio.open(COVER % name) as d:
                r0, c0 = (v - PAD for v in d.index(west, south + SQUARE))
                a = d.read(1, window=Window(c0, r0, PX + 2 * PAD, PX + 2 * PAD), boundless=True, fill_value=0)
                built = uniform_filter((a == BUILT).astype('f4'), NEAR_PX)
                out = {}
                for i in squares[square]:
                    r, c = d.index(points[i][1], points[i][0])
                    out[i] = round(float(built[min(max(r - r0, 0), a.shape[0] - 1), min(max(c - c0, 0), a.shape[1] - 1)]), 3)
                return out
        except rasterio.errors.RasterioError:
            if attempt == 3:
                raise
            time.sleep(5 * (attempt + 1))


found = {}
with ThreadPoolExecutor(12) as pool:
    for part in pool.map(shares, squares):
        found.update(part)
json.dump([found[i] for i in range(len(points))], sys.stdout)
