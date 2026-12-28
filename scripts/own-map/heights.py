"""Hill shading and height lines for our own map (scripts/own-map/README.md).

Usage: python3 -I scripts/own-map/heights.py <workDir>

Reads Geoscience Australia's 1 second DEM-S (CC BY 4.0, the whole country, one
height about every 30 m) for every state marked `filled` in src/states.js.
Writes <workDir>/contours.gpkg (a line every 20 m) and <workDir>/shade/12_x_y.webp
(grey, lit from the north-west as topo maps are). Heights never change, so
this runs again only for a new state or a new method.
"""
import glob, io, json, os, sys, time
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import Pool
from pathlib import Path

import contourpy
import geopandas as gpd
import numpy as np
import rasterio
import shapely
from PIL import Image
from rasterio.windows import from_bounds
from shapely.geometry import LineString, box, shape

os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_MULTIPLEX='YES', CPL_VSIL_CURL_CHUNK_SIZE='1048576', GDAL_HTTP_MAX_RETRY='6', GDAL_HTTP_RETRY_DELAY='2')
DEM = '/vsicurl/https://dea-public-data.s3.ap-southeast-2.amazonaws.com/projects/elevation/ga_srtm_dem1sv1_0/dems1sv1_0.tif'
ROOT = Path(__file__).resolve().parents[2]
BLOCK = 0.5  # degrees read at once
PAD = 0.01
STEP = 20  # metres between lines: the heights are too coarse for 10
SECOND = 1 / 3600
BOUNDS = 137.9, -40, 154.2, -9  # the mainland: BOUNDS in build.sh, less open sea and Lord Howe Island
Z = 12  # shading is made for this zoom, about 32 m a dot, like the heights
SIDE = 8  # tiles worked out at once, each way
WEST, NORTH = 137.0, -8.5
COLS, ROWS = int(17.25 * 3600), int(31.5 * 3600)


def land():
    """Every filled state as one shape (states.js is read as text: this is Python)."""
    import re
    js = (ROOT / 'src/states.js').read_text()
    filled = [k for k, body in re.findall(r'^  ([A-Z]+): \{(.*?)(?=^  [A-Z]+: \{|^\};)', js, re.S | re.M) if 'filled: true' in body]
    b = json.loads((ROOT / 'scripts/states/borders.json').read_text())['states']
    return shapely.clip_by_rect(shapely.union_all([shape(b[k]) for k in filled]).buffer(0.003), *BOUNDS)


def fetch(job):
    w, n, folder = job
    f = folder / f'{w:.1f}_{n:.1f}.npy'
    if f.exists(): return
    for left in range(4, -1, -1):
        try:
            with rasterio.open(DEM) as d:
                win = from_bounds(w - PAD, n - BLOCK - PAD, w + BLOCK + PAD, n + PAD, d.transform).round_offsets().round_lengths()
                a, t = d.read(1, window=win, boundless=True, fill_value=0), d.window_transform(win)
            break
        except rasterio.errors.RasterioError:
            if not left: raise
            time.sleep(5)
    f.with_suffix('.json').write_text(json.dumps(list(t)[:6]))
    tmp = f.with_suffix('.tmp.npy')
    np.save(tmp, np.round(np.maximum(a, 0) * 4).astype('uint16'))
    tmp.rename(f)


def soften(a):
    """One light blur: without it lines and shading show the grain of the radar."""
    for axis in (0, 1): a = (np.roll(a, 1, axis) + 2 * a + np.roll(a, -1, axis)) / 4
    return a


def lines(f):
    a, t = soften(np.load(f).astype('float32') / 4), json.loads(Path(f).with_suffix('.json').read_text())
    w, n = map(float, Path(f).stem.split('_'))
    a = np.where(a % STEP == 0, a + 0.01, a)
    cell = box(w, n - BLOCK, w + BLOCK, n)
    here = LAND.intersection(cell)
    if here.is_empty: return []
    whole = here.equals(cell)
    x, y = t[2] + t[0] * (np.arange(a.shape[1]) + .5), t[5] + t[4] * (np.arange(a.shape[0]) + .5)
    maker, out = contourpy.contour_generator(x, y, a), []
    for h in range(STEP, int(a.max()) + 1, STEP):
        for l in maker.lines(h):
            if len(l) < 8: continue
            s = LineString(l)
            if s.length < 0.0025: continue  # a ring under about 250 m round is noise
            s = shapely.simplify(s, 0.00005)
            s = shapely.clip_by_rect(s, w, n - BLOCK, w + BLOCK, n) if whole else s.intersection(here)
            out += [(h, p) for p in getattr(s, 'geoms', [s]) if p.geom_type == 'LineString' and not p.is_empty]
    return out


def corner(px, py, z=Z):
    n = 256 * 2 ** z
    return px / n * 360 - 180, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * py / n))))


def shade(job):
    work, X, Y = job
    m, size = np.load(work / 'heights.npy', mmap_mode='r'), 256 * SIDE
    px, py = np.arange(X * size - 2, X * size + size + 2) + .5, np.arange(Y * size - 2, Y * size + size + 2) + .5
    x, y = (corner(px, 0 * px)[0] - WEST) / SECOND - .5, (NORTH - corner(0 * py, py)[1]) / SECOND - .5
    x, y = np.clip(x, 0, COLS - 2.01), np.clip(y, 0, ROWS - 2.01)
    x0, y0 = int(x[0]), int(y[0])
    d = soften(np.asarray(m[y0:int(y[-1]) + 2, x0:int(x[-1]) + 2]).astype('float32') / 4)
    ix, iy = (x - x0).astype(int), (y - y0).astype(int)
    fx, fy = (x - x0 - ix).astype('float32'), (y - y0 - iy).astype('float32')[:, None]
    e = (d[np.ix_(iy, ix)] * (1 - fx) + d[np.ix_(iy, ix + 1)] * fx) * (1 - fy) + (d[np.ix_(iy + 1, ix)] * (1 - fx) + d[np.ix_(iy + 1, ix + 1)] * fx) * fy
    metres = 156543.03 * np.cos(np.radians(corner(0 * py, py)[1].mean())) / 2 ** Z
    gy, gx = np.gradient(e, metres)
    gx, gy = gx * 1.6, gy * 1.6  # a little steeper than life, so low gullies show
    s = np.sqrt(.5)
    lit = (s + s * (gx * s + gy * s)) / np.sqrt(1 + gx * gx + gy * gy)
    grey = np.clip(lit / s * 160, 0, 255)[2:-2, 2:-2].astype('uint8')
    made = 0
    for j in range(SIDE):
        for i in range(SIDE):
            tx, ty = X * SIDE + i, Y * SIDE + j
            (w, n), (e_, s_) = corner(tx * 256, ty * 256), corner(tx * 256 + 256, ty * 256 + 256)
            tile = grey[j * 256:j * 256 + 256, i * 256:i * 256 + 256]
            if tile.min() >= 158 and tile.max() <= 162: continue  # flat or sea: nothing to shade
            if not LAND.intersects(box(w, s_, e_, n)): continue
            Image.fromarray(tile).save(work / 'shade' / f'{Z}_{tx}_{ty}.webp', 'WEBP', quality=20, method=4)
            made += 1
    return made


LAND = land()
shapely.prepare(LAND)


def main(work):
    dem = work / 'dem'
    for d in (dem, work / 'shade'): d.mkdir(parents=True, exist_ok=True)
    w0, s0, e0, n0 = LAND.bounds
    grid = [(i * BLOCK, j * BLOCK) for i in range(int(w0 // BLOCK), int(e0 // BLOCK) + 1) for j in range(int(s0 // BLOCK) + 1, int(n0 // BLOCK) + 2)]
    grid = [(w, n) for w, n in grid if LAND.intersects(box(w, n - BLOCK, w + BLOCK, n))]
    t = time.time()
    with ThreadPoolExecutor(20) as p: list(p.map(fetch, [(w, n, dem) for w, n in grid]))
    print(f'{len(grid)} blocks of heights, {time.time() - t:.0f} s', flush=True)
    files = sorted(str(dem / f'{w:.1f}_{n:.1f}.npy') for w, n in grid)

    if not (work / 'contours.gpkg').exists():
        with Pool() as p: got = [x for part in p.imap_unordered(lines, files, 2) for x in part]
        gpd.GeoDataFrame({'h': [h for h, _ in got]}, geometry=[g for _, g in got], crs=4326).to_file(work / 'contours.tmp.gpkg', layer='contours', driver='GPKG', engine='pyogrio')
        (work / 'contours.tmp.gpkg').rename(work / 'contours.gpkg')
        print(f'{len(got)} height lines, {time.time() - t:.0f} s', flush=True)

    m = np.lib.format.open_memmap(work / 'heights.npy', 'w+', 'uint16', (ROWS, COLS))
    for f in files:
        a, at = np.load(f), json.loads(Path(f).with_suffix('.json').read_text())
        i, j = round((at[2] - WEST) / SECOND), round((NORTH - at[5]) / SECOND)
        m[j:j + a.shape[0], i:min(COLS, i + a.shape[1])] = a[:, :COLS - i]
    m.flush()
    n = 2 ** Z // SIDE
    X = lambda lng: int((lng + 180) / 360 * n)
    Y = lambda lat: int((1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * n)
    jobs = [(work, x, y) for x in range(X(w0), X(e0) + 1) for y in range(Y(n0), Y(s0) + 1)]
    with Pool() as p: made = sum(p.imap_unordered(shade, jobs, 4))
    (work / 'heights.npy').unlink()
    print(f'{made} shaded tiles, {time.time() - t:.0f} s')


if __name__ == '__main__': main(Path(sys.argv[1]))
