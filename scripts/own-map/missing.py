"""The tracks, trails and bush roads on official maps that OpenStreetMap lacks.

tracks.py calls fill() with its map of where bush is. Reads <work>/official/*.parquet
(official.py) and writes <work>/trails/trails-<STATE>.parquet and extra.json, the count for
each state's map. photos.py then says which are still there, and hands them to the map.

Two maps never draw one track in quite the same place, so a piece counts as missing only
where nothing in OpenStreetMap is close (SAME_M), or runs alongside within BESIDE_M. That can
leave out a real second track beside the first. Drawing each track twice would be worse.
What is left is joined to the track it meets, and a piece shorter than SHORT_M goes.

- A track or path has to run through or beside bush the public may enter: public habitat, a
  park, or a state forest. Through private bush it is left out. A road may pass any bush.
- A track the official map calls private, or inside a no-entry area, says public: no, and is drawn faint.
- Not drawn: a track OpenStreetMap's mappers marked as gone or overgrown.
"""
import json
import multiprocessing
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor

import geopandas as gpd
import numpy as np
import shapely

import official

SAME_M = 25
BESIDE_M = 60
ANGLE = 30  # degrees: more than this and the two cross, not run together
STEP_M = 15
SHORT_M = 100
BUSH = 0.5  # share of a missing piece that is beside bush
DOT_M = 40075017 / (4096 * 256)  # metres across a dot at the equator
LINK_M = 1000
CELL = 512  # dots: work is shared out in squares of two map tiles

OLD, WAYS = None, None  # each worker's share, handed over when it forks


def metres(y):
    """Metres across a dot, by how far south it is."""
    return DOT_M / np.cosh(np.pi * (1 - 2 * np.asarray(y) / (4096 * 256)))


def sample(line, m):
    """Places every STEP_M along a line of dots, with its direction there."""
    p = shapely.get_coordinates(line)
    seg = np.hypot(*np.diff(p, axis=0).T)
    d = np.concatenate([[0], np.cumsum(seg)])
    t = np.linspace(0, d[-1], max(2, int(d[-1] * m / STEP_M) + 1))
    i = np.clip(np.searchsorted(d, t, side='right') - 1, 0, len(seg) - 1)
    way = np.diff(p, axis=0)[i]
    return np.stack([np.interp(t, d, p[:, 0]), np.interp(t, d, p[:, 1])], 1), t * m, np.arctan2(way[:, 1], way[:, 0])


def lacking(places, angles, tree, lines, m):
    """Which places have no line of `tree` on them or running alongside, and how far the nearest is."""
    n = len(places)
    far = np.full(n, np.inf)
    same = np.zeros(n, bool)
    if len(lines) and n:
        pts = shapely.points(places)
        i, j = tree.query(pts, predicate='dwithin', distance=BESIDE_M / m)
        if len(i):
            near, other = pts[i], lines[j]
            d = shapely.distance(near, other) * m
            at = shapely.line_locate_point(other, near)
            a, b = (shapely.get_coordinates(shapely.line_interpolate_point(other, np.maximum(at + s, 0))) for s in (-10 / m, 10 / m))
            turn = np.abs(np.arctan2(b[:, 1] - a[:, 1], b[:, 0] - a[:, 0]) - angles[i]) % np.pi
            along = np.minimum(turn, np.pi - turn) < np.radians(ANGLE)
            np.minimum.at(far, i, d)
            np.logical_or.at(same, i, (d < SAME_M) | along)
    return ~same, far


def day(date):
    """2018-07-23 from milliseconds or from text, or None."""
    if date is None or date != date: return None
    text = str(date)
    return text[:10] if '-' in text[1:] else str(np.datetime64(int(float(text)), 'ms'))[:10]


def runs(on):
    """[(first, last)] of each stretch of True."""
    edge = np.flatnonzero(np.diff(np.concatenate([[0], on.astype(int), [0]])))
    return list(zip(edge[::2], edge[1::2] - 1))


def pieces(job):
    """The missing pieces of some official lines, one map after another so each only fills what is still lacking."""
    ids, box = job
    m = float(metres((box[1] + box[3]) / 2))
    pad = 4 * BESIDE_M / m
    lines = list(OLD[1][OLD[0].query(shapely.box(box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad))])
    out = []
    order = defaultdict(list)
    for i in ids: order[WAYS[i][0]].append(i)
    for rank in sorted(order):
        known = np.array(lines, dtype=object)
        tree = shapely.STRtree(known)
        found = []
        for i in order[rank]:
            line = WAYS[i][1]
            places, t, angles = sample(line, m)
            miss, far = lacking(places, angles, tree, known, m)
            # A few places in a row that happen to be close, as where two tracks cross, don't break a piece.
            for a, b in runs(~miss):
                if a and b < len(miss) - 1 and t[b] - t[a] < 50: miss[a:b + 1] = True
            for a, b in runs(miss):
                if t[b] - t[a] < SHORT_M: continue
                # On to the track it meets.
                while a and far[a] > 8 and far[a - 1] < far[a]: a -= 1
                while b < len(miss) - 1 and far[b] > 8 and far[b + 1] < far[b]: b += 1
                found.append((i, line if not a and b == len(miss) - 1 else shapely.LineString(places[a:b + 1])))
        ends = defaultdict(int)
        for _, g in found:
            c = shapely.get_coordinates(g)
            for e in (c[0], c[-1]): ends[tuple(np.round(e, 1))] += 1
        for i, g in found:
            c = shapely.get_coordinates(g)
            for first in (True, False):
                e = c[0] if first else c[-1]
                if ends[tuple(np.round(e, 1))] > 1 or not len(known): continue
                near = tree.query_nearest(shapely.Point(e), max_distance=BESIDE_M / m)
                if len(near):
                    to = shapely.get_coordinates(shapely.shortest_line(shapely.Point(e), known[near[0]]))[1]
                    if np.hypot(*(to - e)) * m > 1: c = np.vstack([to, c] if first else [c, to])
            g = shapely.LineString(c)
            out.append((i, g))
            lines.append(g)
    return out


def fill(work, dots, open_bush, any_bush, shut_land, osm):
    """The masks say, for places in dots, what is there: open_bush is bush the public may enter.

    osm: every road, track and path OpenStreetMap has, as lines in dots, and those its mappers marked as gone.
    Returns the pieces as a table, lines in dots."""
    global OLD, WAYS
    OLD = shapely.STRtree(osm), np.array(osm, dtype=object)
    WAYS, seen = [], defaultdict(float)
    for rank, src in enumerate([*official.MAPS, 'sa']):
        d = gpd.read_parquet(work / 'official' / f'{src}.parquet')
        d = d[shapely.length(d.geometry.values) > 1e-6]
        if d.empty: continue
        lines = shapely.transform(d.geometry.values, dots)
        long = shapely.length(lines) * metres(shapely.get_y(shapely.centroid(lines)))
        anywhere = (d.kind.values == 'road') | (d.public.values == 'yes')
        # A quick first look, at a place every 60 m or so, for any bush at all.
        at, which = shapely.get_coordinates(shapely.segmentize(lines, 2), return_index=True)
        share = np.bincount(which, np.where(anywhere[which], any_bush.near(at), open_bush.near(at)), len(d)) / np.bincount(which, minlength=len(d))
        seen[src] = (long * share).sum() / 1000
        # And the short lines that lead to one of those: often the link from the road.
        by_bush = share > 0
        ends = np.round(np.stack([shapely.get_coordinates(shapely.get_point(lines, n)) for n in (0, -1)], 1), 1)
        key = ends[..., 0] * 1e8 + ends[..., 1]
        link = (long < LINK_M) & np.isin(key, key[by_bush]).any(1)
        pick = by_bush | link
        some = d[pick]
        WAYS += zip([rank] * len(some), lines[pick], [src] * len(some), *(some[c].tolist() for c in ('id', 'kind', 'name', 'public', 'cars', 'date', 'sure')))
        print(f'{src}: {len(d)} lines, {by_bush.sum()} by bush, about {seen[src]:.0f} km of them in it', flush=True)

    squares = defaultdict(list)
    for i, w in enumerate(WAYS):
        x, y = shapely.get_coordinates(w[1])[0]
        squares[int(x // CELL), int(y // CELL)].append(i)
    jobs = [(ids, tuple(shapely.total_bounds(np.array([WAYS[i][1] for i in ids], dtype=object)))) for ids in squares.values()]
    jobs.sort(key=lambda j: -len(j[0]))
    found = []
    with ProcessPoolExecutor(mp_context=multiprocessing.get_context('fork')) as pool:
        for some in pool.map(pieces, jobs, chunksize=4): found += some

    rows, shapes, count = [], [], defaultdict(lambda: defaultdict(float))
    parts = defaultdict(int)
    for i, g in found:
        _, _, src, sid, kind, name, public, cars, date, sure = WAYS[i]
        places, t, _ = sample(g, float(metres(g.coords[0][1])))
        in_bush = bool((any_bush if kind == 'road' or public == 'yes' else open_bush).near(places).mean() >= BUSH)
        if shut_land.near(places).mean() >= 0.5: public = cars = 'no'
        title, url, licence = official.CREDITS[src]
        parts[src, sid] += 1
        rows.append((f'{src}-{sid}' + (f'-{parts[src, sid]}' if parts[src, sid] > 1 else ''), name, kind, public, cars, in_bush, title, url, licence, day(date), bool(sure), src))
        shapes.append(g)
        if in_bush: count[src]['closed' if public == 'no' else kind] += t[-1] / 1000
    report = {src: {'inBushKm': round(km), **{k: round(v) for k, v in count[src].items()}} for src, km in seen.items()}
    print(json.dumps(report, indent=1), flush=True)
    (work / 'extra.json').write_text(json.dumps(report))
    return gpd.GeoDataFrame(rows, columns=['id', 'name', 'type', 'public', 'cars', 'inBush', 'source', 'sourceUrl', 'licence', 'sourceDate', 'sure', 'src'], geometry=shapes)


def save(work, d):
    """One file per state, every piece, in bush or not: for photos.py, then the map and the spot finder."""
    d = d.set_crs(4326)
    folder = work / 'trails'
    folder.mkdir(exist_ok=True)
    for old in folder.glob('*.parquet'): old.unlink()
    d[['xmin', 'ymin', 'xmax', 'ymax']] = d.bounds.values
    for state, some in d.groupby(d.src.str.split('-').str[0].str.upper()):
        some.drop(columns='src').to_parquet(folder / f'trails-{state}.parquet', index=False)
