"""The shared forecast's weather, read from Open-Meteo's own data files.

Open-Meteo's web service allows 10,000 calls a day and counts every spot, so it
runs out near 2,000 spots. The same data is public on AWS as plain files
(https://registry.opendata.aws/open-meteo/, CC BY 4.0) with no published limit.
This reads the ECMWF 9 km model from there, the one the web service uses for
Australia, and gives back what the web service would: same grid square, same
height correction, same rounding. Checked against it for every spot, 28 Dec 2026:
docs/research/scoring-model.md, "One shared forecast".

  python3 -I scripts/forecast/open_data.py <places.json> <out.json> [--unless <run>]

places.json: {"-33.652,151.256": 123 or null}, the height the web service gave
for that spot, or null to look it up. out.json: {"run", "places": {key: answer}}.
--unless: stop with nothing written when the newest model run is still this one.

weather_code is not in the files. The storm check brings it (forecast-feed.mjs).
"""
import json
import math
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

BUCKET = 'openmeteo/data'
MODEL = f'{BUCKET}/ecmwf_ifs'
META = 'https://openmeteo.s3.amazonaws.com/data/ecmwf_ifs/static/meta.json'
ZONE = 'Australia/Sydney'
PAST_DAYS, AHEAD_DAYS = 10, 7
VARIABLES = ['temperature_2m', 'dew_point_2m', 'precipitation', 'wind_u_component_10m', 'wind_v_component_10m', 'wind_gusts_10m', 'cloud_cover']
# The model's own lowest temperature since the hour before, so a day's runs from 1am to the next midnight.
LOWEST = 'temperature_2m_min'
LAPSE = 0.0065  # degrees C a metre, the web service's height correction
SEA = -999
# How the web service picks a square: the nearest, unless it is sea or more than
# 100 m off the spot's height, then the best of those around it, where each km
# away counts like 30 m of height.
NEAR_ENOUGH_M = 100
M_PER_KM = 30
KM_PER_DEG = 111.2
LINES = 1280  # ECMWF's O1280 grid: lines of latitude from pole to equator
STEP = 180 / (2 * LINES + 0.5)


def on_line(y):
    """Grid points on a line of latitude, counted from the north."""
    return 20 + 4 * (y if y < LINES else 2 * LINES - 1 - y)


def line_start(y):
    """Points on every line before this one."""
    if y <= LINES:
        return 20 * y + 2 * y * (y - 1)
    total = 2 * line_start(LINES)
    return total - line_start(2 * LINES - y)


def squares_around(lat, lng):
    """The nine grid points round a place: (number, km away), the place's own first line by line."""
    y0 = round(LINES - 1 - (lat - STEP / 2) / STEP)
    out = []
    for y in (y0 - 1, y0, y0 + 1):
        n = on_line(y)
        x0 = round(lng / (360 / n))
        for x in (x0 - 1, x0, x0 + 1):
            km = math.hypot((LINES - y - 1) * STEP + STEP / 2 - lat, x * 360 / n - lng) * KM_PER_DEG
            out.append((line_start(y) + x % n, km))
    return out


def pick_square(around, height_of, elevation):
    """The grid point the web service reads for a spot at this height."""
    nearest = min(around, key=lambda q: q[1])[0]
    if height_of(nearest) > SEA and abs(height_of(nearest) - elevation) <= NEAR_ENOUGH_M:
        return nearest
    land = [q for q in around if height_of(q[0]) > SEA]
    return min(land, key=lambda q: abs(height_of(q[0]) - elevation) + M_PER_KM * q[1])[0] if land else nearest


def rounded(x, digits):
    """Half away from zero, as the web service does it (Python rounds half to even)."""
    m = 10 ** digits
    y = math.floor(abs(x) * m + 0.5) / m
    y = -y if x < 0 else y
    return int(y) if digits == 0 else y + 0.0


def humidity(temp, dew):
    """Relative humidity in % (Magnus formula)."""
    e = lambda t: math.exp(17.625 * t / (243.04 + t))
    return min(100, max(0, 100 * e(dew) / e(temp)))


def answer(raw, ground, elevation, labels, offset):
    """One spot's forecast in the web service's shape. raw: variable to hourly values."""
    lift = (ground - elevation) * LAPSE if ground > SEA else 0
    temp = [t + lift for t in raw['temperature_2m']]
    hourly = {
        'time': labels,
        'temperature_2m': [rounded(t, 1) for t in temp],
        'relative_humidity_2m': [rounded(humidity(t, d + lift), 0) for t, d in zip(temp, raw['dew_point_2m'])],
        'precipitation': [rounded(p, 1) for p in raw['precipitation']],
        'wind_speed_10m': [rounded(math.hypot(u, v) * 3.6, 1) for u, v in zip(raw['wind_u_component_10m'], raw['wind_v_component_10m'])],
        'wind_gusts_10m': [rounded(g * 3.6, 1) for g in raw['wind_gusts_10m']],
        'cloud_cover': [rounded(c, 0) for c in raw['cloud_cover']],
        'weather_code': [None] * len(labels),
    }
    days = [labels[i][:10] for i in range(0, len(labels), 24)]
    each = [slice(i, i + 24) for i in range(0, len(labels), 24)]
    daily = {
        'time': days,
        'temperature_2m_min': [rounded(min(raw[LOWEST][s]) + lift, 1) for s in each],
        'precipitation_sum': [rounded(sum(raw['precipitation'][s]), 2) for s in each],
    }
    return {'elevation': elevation, 'utc_offset_seconds': offset, 'timezone': ZONE, 'hourly': hourly, 'daily': daily}


def main(places_file, out_file, unless=None):
    import fsspec
    import numpy as np
    import omfiles

    def meta():
        with urllib.request.urlopen(META, timeout=60) as r:
            return json.load(r)

    fs = fsspec.filesystem('s3', anon=True, config_kwargs={'max_pool_connections': 64})
    opened = {}

    def reader(path):
        if path not in opened:
            opened[path] = omfiles.OmFileReader.from_fsspec(fs, path)
        return opened[path]

    started = time.time()
    info = meta()
    run = datetime.fromtimestamp(info['last_run_initialisation_time'], timezone.utc).strftime('%Y-%m-%dT%H:%MZ')
    if run == unless:
        print(f'no newer model run than {run}')
        return
    places = json.load(open(places_file))
    now = datetime.now(timezone.utc)
    offset = int(now.astimezone(ZoneInfo(ZONE)).utcoffset().total_seconds())
    today = (now + timedelta(seconds=offset)).replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None)
    first = today - timedelta(days=PAST_DAYS)
    hours = 24 * (PAST_DAYS + AHEAD_DAYS)
    labels = [(first + timedelta(hours=i)).strftime('%Y-%m-%dT%H:%M') for i in range(hours)]
    start = int((first - datetime(1970, 1, 1)).total_seconds() - offset) // 3600
    if info['data_end_time'] // 3600 <= start + hours:
        raise SystemExit(f"the files stop at {info['data_end_time']}, before the seven days ahead are over")

    def dem(key):
        # Single precision, like the web service, so a spot on the edge of two heights gets the same one.
        lat, lng = (np.float32(v) for v in key.split(','))
        r = reader(f"{BUCKET}/copernicus_dem90/static/lat_{math.floor(float(key.split(',')[0]))}.om")
        y = int((lat + np.float32(90)) * np.float32(1200)) % 1200
        x = int((lng + np.float32(180)) * np.float32(1200))
        v = float(np.asarray(r[y:y + 1, x:x + 1]).ravel()[0])
        return v if math.isfinite(v) else 0

    with ThreadPoolExecutor(64) as pool:
        unknown = [k for k, e in places.items() if e is None]
        places.update(zip(unknown, pool.map(dem, unknown)))
        ground = np.asarray(reader(f'{MODEL}/static/HSURF.om')[:]).ravel()
        height = lambda i: float(ground[i])
        square = {k: pick_square(squares_around(*map(float, k.split(','))), height, e) for k, e in places.items()}

        # Values are stored by six squares and one stretch of hours at a time.
        size = info['chunk_time_length']
        stretches = range(start // size, (start + hours) // size + 1)
        jobs = [(v, c, b) for v in [*VARIABLES, LOWEST] for c in stretches for b in sorted({i // 6 for i in square.values()})]
        for v in [*VARIABLES, LOWEST]:
            for c in stretches:
                reader(f'{MODEL}/{v}/chunk_{c}.om')

        def fetch(job):
            v, c, b = job
            a, z = max(start, c * size), min(start + hours + 1, (c + 1) * size)
            r = reader(f'{MODEL}/{v}/chunk_{c}.om')
            for attempt in range(4):
                try:
                    return job, np.asarray(r[0:1, b * 6:min(b * 6 + 6, r.shape[1]), a - c * size:z - c * size])[0]
                except Exception:
                    if attempt == 3:
                        raise
                    time.sleep(2 ** attempt)

        got = dict(pool.map(fetch, jobs))
    if meta()['last_run_initialisation_time'] != info['last_run_initialisation_time']:
        raise SystemExit('a new model run arrived while reading: try again next time')

    out = {}
    for k, i in square.items():
        raw = {v: np.concatenate([got[(v, c, i // 6)][i % 6] for c in stretches]).astype(float).tolist() for v in [*VARIABLES, LOWEST]}
        raw = {v: xs[1:] if v == LOWEST else xs[:-1] for v, xs in raw.items()}
        gaps = [v for v, xs in raw.items() if not all(map(math.isfinite, xs))]
        if gaps:
            raise SystemExit(f'{k}: hours missing in {", ".join(gaps)}')
        out[k] = answer(raw, height(i), places[k], labels, offset)
    json.dump({'run': run, 'places': out}, open(out_file, 'w'), separators=(',', ':'))
    print(f'{len(out)} spots in {len(set(square.values()))} squares from the {run} run, {len(jobs)} reads, {time.time() - started:.0f} s')


if __name__ == '__main__':
    args = sys.argv[1:]
    main(args[0], args[1], args[args.index('--unless') + 1] if '--unless' in args else None)
