"""Trails and bush roads that OpenStreetMap lacks, from government, park and fire trail maps.

Read by the area finder, the feasibility check and the route builder, so all three know the same tracks as the map.
The files are trails-<STATE>.parquet, one row per missing piece, on the `habitat-data` release. scripts/trails/get.sh
fetches them into the folder named in TRAILS (default ~/.cache/herp-trails). With no file, nothing is added.

Columns: id, name, type (path, track or road), public and cars (yes, no or unknown, only as the source says), source,
sourceUrl, licence, sourceDate, trust (high, medium or low), inBush, xmin, ymin, xmax, ymax (degrees) and geometry (WKB LineString, longitude first).

A piece the source marks as not public stays in, refused: nobody may walk it, and it must not look like a gap.
High means the park service's own track, surveyed, or seen on an aerial photo. Medium means it has an official name, or only part
of it shows: the area finder counts it as half and asks for a look at a photo. Low trust pieces are left out here: on aerial photos only 1 or 2 in 10 of them still show on the ground (28 Dec 2026).
"""
import math, os
from pathlib import Path
import numpy as np
import pyarrow.compute as pc
import pyarrow.parquet as pq
import shapely
from shapely.strtree import STRtree

JOIN_M = 30  # an end this close to another line meets it: the maps disagree by up to this much (judgement call)
NO_CROSSING = {'motorway', 'trunk'}  # usually crossed on a bridge or in a tunnel
FIELDS = ['id', 'name', 'type', 'public', 'cars', 'source', 'sourceUrl', 'licence', 'trust', 'geometry']
CLOSED = {'access_type': 'denied', 'when': None}
NO_CARS = {'access_type': 'denied', 'when': {'mode': ['motor_vehicle']}}


def folder(): return Path(os.environ.get('TRAILS') or Path.home() / '.cache' / 'herp-trails')


def read(box):
    """Every extra piece touching (west, south, east, north), as plain records."""
    w, s, e, n = box
    hit = (pc.field('xmin') < e) & (pc.field('xmax') > w) & (pc.field('ymin') < n) & (pc.field('ymax') > s) & pc.field('trust').isin(['high', 'medium'])
    rows, d = {}, folder()
    for f in sorted(d.glob('trails-*.parquet')) if d.exists() else []:
        for r in pq.read_table(f, columns=FIELDS, filters=hit).to_pylist(): rows.setdefault(r['id'], r)
    return list(rows.values())


def as_segment(r):
    """The shape Overture gives a road or track, so the readers of its map need no special case.
    A road whose source says nothing about cars counts as a service road: a start only on land shown to be public.
    A track is never a start, and counts for a drive only in a State Forest, the same as one on OpenStreetMap."""
    kind = {'path': 'path', 'track': 'track'}.get(r['type']) or ('unclassified' if r['cars'] == 'yes' else 'service')
    stops = [CLOSED] if r['public'] == 'no' else [NO_CARS] if r['cars'] == 'no' else []
    return {'names': {'primary': r['name'] or None}, 'class': kind, 'subclass': None, 'access_restrictions': stops, 'speed_limits': None,
            'geometry': r['geometry'], 'extra': {k: r[k] for k in ('id', 'source', 'sourceUrl', 'licence', 'public', 'trust')}}


def with_vertices(line, at):
    """The line with a corner added at each of these points along it."""
    have = shapely.get_coordinates(line)
    along = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(have, axis=0).T))])
    todo = {float(line.project(shapely.Point(p))): p for p in at}
    for d, p in sorted(todo.items(), reverse=True):
        i = int(np.searchsorted(along, d))
        for j in (i - 1, i):
            if 0 <= j < len(have) and math.dist(have[j], p) < 0.05: have[j] = p; break  # already a corner: make it exact
        else: have = np.insert(have, min(max(i, 1), len(have) - 1), p, axis=0); along = np.insert(along, min(max(i, 1), len(along) - 1), d)
    return shapely.LineString(have)


def join(segments, box):
    """These Overture segments plus the extra pieces in the box, sharing a corner wherever they meet, so a walk can go from one to the other."""
    extra = [as_segment(r) for r in read(box)]
    extra = [r for r in extra if shapely.from_wkb(r['geometry']).geom_type == 'LineString']
    if not extra: return segments
    k = np.array([111320 * math.cos(math.radians((box[1] + box[3]) / 2)), 110574])
    rows = list(segments) + extra
    lines = shapely.transform(shapely.from_wkb([r['geometry'] for r in rows]), lambda a: a * k)
    first, tree, new = len(segments), STRtree(lines), {}
    can = [g.geom_type == 'LineString' and r['class'] not in NO_CROSSING for g, r in zip(lines, rows)]
    for i in range(first, len(rows)):
        ends = shapely.get_coordinates(lines[i])[[0, -1]]
        near = [j for j in tree.query(lines[i], predicate='dwithin', distance=JOIN_M) if j != i and can[j]]
        for j in near:
            for p in shapely.get_coordinates(shapely.get_parts(shapely.intersection(lines[i], lines[j]))):  # they cross
                new.setdefault(i, []).append(tuple(p)); new.setdefault(j, []).append(tuple(p))
        for end, p in zip((0, -1), ends):
            spot = shapely.Point(p)
            best = min(near, key=lambda j: spot.distance(lines[j]), default=None)
            if best is None or spot.distance(lines[best]) > JOIN_M: continue
            q = lines[best].interpolate(lines[best].project(spot)).coords[0]
            new.setdefault(best, []).append(q)
            new.setdefault((i, end), []).append(q)
    out = list(rows)
    for j in {x[0] if isinstance(x, tuple) else x for x in new}:
        g = with_vertices(lines[j], new.get(j, []))
        c = [tuple(p) for p in shapely.get_coordinates(g)]
        for end, where in ((0, 0), (-1, len(c))):
            for q in new.get((j, end), [])[:1]:
                if math.dist(c[end], q) > 0.05: c.insert(where if end == 0 else len(c), q)
                else: c[end] = q
        if len(c) > 1: out[j] = {**rows[j], 'geometry': shapely.to_wkb(shapely.LineString([(x / k[0], y / k[1]) for x, y in c]))}
    return out
