"""The shape of the land beside a trail, from the NSW 5 m ground model.

Shared by trailwater.py (every spot's check) and anything else that has a
ground model and a line, such as the area finder:

    from landform import landform
    landform(dem_path, line_in_epsg28356)  ->  {ridge, valley, rockFace, sunny, flat, cellM}

Each is the share of the line (sampled every 10 m) where, within REACH of the
trail:
- ridge: the ground sits RIDGE_M or more above the mean of the ground within
  TPI_M (topographic position index);
- valley: RIDGE_M or more below it (gullies and valley floors);
- rockFace: a slope of ROCK_DEG or more (cliffs, rock walls and steep outcrops
  in sandstone country; the ground model cannot tell rock from steep soil);
- sunny: a north-facing slope (aspect 300 to 60 degrees) of SUN_DEG or more,
  which gets the most sun in the southern hemisphere;
- flat: a slope under FLAT_DEG.
cellM is the ground model's cell size: 5 m is the NSW LiDAR model; 10 m or
20 m where a big box had to be read coarser, which finds fewer small features
(less certain, never "none"). All thresholds are judgement calls, written
down in docs/research/spot-habitat.md.
"""
import numpy as np
import rasterio
from scipy.ndimage import maximum_filter, uniform_filter

TPI_M, RIDGE_M = 100, 4
ROCK_DEG, SUN_DEG, FLAT_DEG = 40, 8, 3
REACH = 20
STEP = 10


def surfaces(path):
    """Per-cell feature masks for a ground model file."""
    with rasterio.open(path) as d:
        z = d.read(1).astype('f8')
        t, cell = d.transform, abs(d.res[0])
    bad = z < -9000
    z[bad] = np.nan
    fill = np.where(bad, np.nanmean(z), z)
    gy, gx = np.gradient(fill, cell)
    slope = np.degrees(np.arctan(np.hypot(gx, gy)))
    # Rows run north to south, so +gy is downhill to the north: aspect 0 = facing north.
    aspect = (np.degrees(np.arctan2(-gx, gy)) + 360) % 360
    k = max(3, int(2 * TPI_M / cell) | 1)
    tpi = fill - uniform_filter(fill, k)
    near = max(1, int(REACH / cell))
    grow = lambda m: maximum_filter(m & ~bad, size=2 * near + 1)
    masks = {
        'ridge': grow(tpi >= RIDGE_M),
        'valley': grow(tpi <= -RIDGE_M),
        'rockFace': grow(slope >= ROCK_DEG),
        'sunny': grow((slope >= SUN_DEG) & ((aspect >= 300) | (aspect <= 60))),
        'flat': grow(slope < FLAT_DEG),
    }
    return masks, t, cell


def landform(path, line, cache=None):
    """Shares of a projected line (EPSG:28356) beside each land shape. `cache` may hold surfaces(path)."""
    masks, t, cell = cache if cache else surfaces(path)
    n = max(2, int(line.length / STEP) + 1)
    pts = [line.interpolate(i / (n - 1), normalized=True) for i in range(n)]
    inv = ~t
    cols, rows = zip(*(inv * (p.x, p.y) for p in pts))
    shp = next(iter(masks.values())).shape
    rows = np.clip(np.array(rows).astype(int), 0, shp[0] - 1)
    cols = np.clip(np.array(cols).astype(int), 0, shp[1] - 1)
    out = {k: round(100 * float(m[rows, cols].mean())) for k, m in masks.items()}
    out['cellM'] = round(cell)
    return out
