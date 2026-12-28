"""Is a track from the official maps still there? Looks along each one in the state's aerial photos.

    python3 -I scripts/own-map/photos.py <work-dir> [minutes]

Many tracks on government maps grew over years ago. For every missing track in the bush in a
state with open aerial photos (PHOTOS), this reads the photo along the line and looks for a
pale strip a few metres wide, on it or up to 14 m to the side. It does the same 45 m to the left
and to the right, where no track is known: bush looks a little like a track everywhere. The score
is how much better the strip on the line is than those two.

Tried on 59 Sydney fire trails that were looked at by eye on 28 Dec 2026: 14 of the 16 clear ones
score SEEN or more, and 26 of the 29 with nothing to see score less. Trees can hide a real track,
so a low score means "not seen", never "gone".

It fills in `photo` (seen, part, not seen, or empty when not looked at) and `trust` in
<work>/trails/trails-<STATE>.parquet, then writes <work>/extra.gpkg for the map. Scores are kept in
<work>/official/photos.json, so the monthly job looks only at new pieces. What it has no time for
stays empty until the next run.
"""
import io, json, math, sys, time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Lock

import geopandas as gpd
import numpy as np
import pandas as pd
import requests
import shapely
from PIL import Image
from scipy.ndimage import map_coordinates, uniform_filter1d

# NSW's photos are CC BY and Queensland's public ones are open once three years old. Victoria's need a paid licence and
# Tasmania's may not be reworked, so neither is read.
PHOTOS = {
    'NSW': 'https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_Imagery/MapServer/tile/{z}/{y}/{x}',
    'QLD': 'https://spatial-img.information.qld.gov.au/arcgis/rest/services/Basemaps/LatestStateProgram_AllUsers/ImageServer/tile/{z}/{y}/{x}',
}
AGENT = {'User-Agent': 'herp-data/0.1'}
ZOOM = 17  # about 1 m a dot
WORLD = 2 ** ZOOM * 256
STEP = 4  # metres between the places looked at
ASIDE = 45  # metres to each side for the comparison
REACH = 14  # metres the line may be out by
SEEN, PART = 0.5, 0.2
SHARP = 0.1  # less than this and it is a satellite picture, too coarse to show a track


class Photos:
    """Photo tiles, the newest few thousand kept."""

    def __init__(self, url):
        self.url, self.kept, self.lock, self.pool = url, OrderedDict(), Lock(), ThreadPoolExecutor(24)
        self.web = requests.Session()  # keeps its connections: several times quicker
        self.web.mount('https://', requests.adapters.HTTPAdapter(pool_maxsize=24))

    def tile(self, key):
        with self.lock:
            if key in self.kept: return self.kept[key]
        got = None
        for attempt in range(4):
            try:
                r = self.web.get(self.url.format(z=ZOOM, x=key[0], y=key[1]), headers=AGENT, timeout=40)
                r.raise_for_status()
                got = np.asarray(Image.open(io.BytesIO(r.content)).convert('L'))
                break
            except (OSError, ValueError): time.sleep(attempt)
        with self.lock:
            self.kept[key] = got
            while len(self.kept) > 4000: self.kept.popitem(last=False)
        return got

    def across(self, line):
        """Brightness across the line: a row for each place along it, a column for each metre from 75 left to 75 right."""
        lng, lat = shapely.get_coordinates(line).T
        dots = np.stack([(lng + 180) / 360, (1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2], 1) * WORLD
        m = 40075017 * math.cos(math.radians(lat[0])) / WORLD
        seg = np.diff(dots, axis=0)
        long = np.hypot(*seg.T)
        d = np.concatenate([[0], np.cumsum(long)])
        t = np.arange(0, d[-1], STEP / m)
        if len(t) < 20: return None
        i = np.clip(np.searchsorted(d, t, 'right') - 1, 0, len(seg) - 1)
        way = uniform_filter1d(seg[i] / np.maximum(long[i], 1e-9)[:, None], 7, axis=0)
        way /= np.maximum(np.hypot(*way.T), 1e-6)[:, None]
        side = np.stack([-way[:, 1], way[:, 0]], 1)
        off = np.arange(-75, 76)
        at = np.stack([np.interp(t, d, dots[:, 0]), np.interp(t, d, dots[:, 1])], 1)[:, None] + side[:, None] * (off[None, :, None] / m)
        x, y = (at.reshape(-1, 2) // 256).astype(np.int64).T
        keys = np.stack(np.divmod(np.unique(x << 20 | y), 1 << 20), 1)
        x0, y0 = keys.min(0)
        w, h = keys.max(0) - (x0, y0) + 1
        if w * h > 600: return None
        sheet = np.zeros((h * 256, w * 256), 'uint8')
        blank = 0
        for (x, y), a in zip(keys, self.pool.map(self.tile, map(tuple, keys.tolist()))):
            if a is None or a.shape != (256, 256): blank += 1
            else: sheet[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = a
        if blank > len(keys) * 0.2: return None
        at = at - np.array([x0, y0]) * 256
        return uniform_filter1d(map_coordinates(sheet, [at[..., 1], at[..., 0]], output=np.float32, order=1, mode='nearest'), 3, axis=0)


def strip(p):
    """How much each spot stands out as pale against the ground 7 m to both sides."""
    c = uniform_filter1d(p, 3, axis=1)
    right, left = c - np.roll(c, -7, 1), c - np.roll(c, 7, 1)
    return (np.minimum(right, left) + 0.175 * (right + left)) / (p.std() + 4)


def best(a):
    """The mean along the best path down the rows, which may drift a metre a step at a small cost."""
    total = a[0]
    for row in a[1:]:
        total = row + np.maximum(total, np.maximum(np.r_[-1e9, total[:-1]], np.r_[total[1:], -1e9]) - 0.05)
    return total.max() / len(a)


def score(photos, line):
    p = photos.across(line)
    if p is None or np.abs(np.diff(p, n=2, axis=1)).mean() < SHARP * (p.std() + 1e-3): return None
    a = strip(p)
    on, left, right = (best(a[:, 75 + o - REACH:75 + o + REACH + 1]) for o in (0, -ASIDE, ASIDE))
    return float(on - (left + right) / 2)


def name_of(line):
    """The same piece keeps its score next month, though ids and ends shift a little."""
    return ' '.join(f'{x:.4f},{y:.4f}' for x, y in shapely.get_coordinates(shapely.line_interpolate_point(line, [0, 0.5, 1], normalized=True)))


def look(state, d, scores, minutes, save):
    photos, stop = Photos(PHOTOS[state]), time.time() + minutes * 60
    todo = d[d.inBush & (d.public != 'no') & ~(d.sure & (d['type'] == 'path')) & ~d.key.isin(scores)]
    # Neighbours together, so tiles are read once. Fire trails first, then from the coast inland.
    todo = todo.assign(late=~todo.src.str.contains('fire'), a=-(todo.xmin * 20).round(), b=(todo.ymin * 20).round()).sort_values(['late', 'a', 'b'])
    print(f'{state}: {len(todo)} to look at', flush=True)

    def one(row):
        return (row[0], score(photos, row[1])) if time.time() < stop else (None, None)

    with ThreadPoolExecutor(16) as pool:
        for n, (key, s) in enumerate(pool.map(one, zip(todo.key, todo.geometry)), 1):
            if key: scores[key] = None if s is None else round(s, 2)  # None: no photo good enough
            if n % 1000 == 0 and key:
                print(f'{state}: {n} looked at', flush=True)
                save()


def judge(d):
    """trust: high, a track is there. medium, likely. low, only on an older map."""
    named = d.name.notna()
    checked = d.photo != ''
    managed = d.sure | d.src.str.contains('fire')
    return np.select([d.sure & (d['type'] == 'path'), d.photo == 'seen', d.sure, (d.photo == 'part') & (named | managed), checked, named | managed], ['high', 'high', 'medium', 'medium', 'low', 'medium'], 'low')


def main(work, minutes):
    kept = work / 'official' / 'photos.json'
    scores = json.loads(kept.read_text()) if kept.exists() else {}
    lock = Lock()

    def save():
        with lock: kept.write_text(json.dumps(dict(scores)))

    drawn, states = [], {}
    for file in sorted((work / 'trails').glob('trails-*.parquet')):
        d = states[file.stem.split('-')[1]] = gpd.read_parquet(file)
        d['src'] = d.id.str.replace(r'-\d+(-\d+)?$', '', regex=True)
        d['key'] = [name_of(g) for g in d.geometry]
    with ThreadPoolExecutor() as pool: list(pool.map(lambda s: look(s, states[s], scores, minutes, save), states.keys() & PHOTOS.keys()))
    save()
    for state, d in states.items():
        s = d.key.map(scores).astype(float)
        d['photo'] = np.select([s.isna(), s >= SEEN, s >= PART], ['', 'seen', 'part'], 'not seen')
        d['trust'] = judge(d)
        some = d[d.inBush]
        km = some.to_crs(3577).length / 1000
        print(state, json.dumps({k: round(v) for k, v in km.groupby(some.src + ' ' + some.trust + ' ' + some.photo).sum().items()}), flush=True)
        # Faint: closed to the public, or not to be relied on.
        drawn.append(gpd.GeoDataFrame({'kind': some['type'], 'n': some['name'], 'a': ((some.public == 'no') | (some.trust == 'low')).astype(int)}, geometry=some.geometry, crs=4326))
        d.drop(columns=['src', 'key']).to_parquet(work / 'trails' / f'trails-{state}.parquet', index=False)
    pd.concat(drawn, ignore_index=True).to_file(work / 'extra.gpkg', layer='extra', driver='GPKG', engine='pyogrio')


if __name__ == '__main__': main(Path(sys.argv[1]), float(sys.argv[2]) if len(sys.argv) > 2 else 60)
