"""The shared forecast's weather, read from Open-Meteo's own data files.

Open-Meteo's web service allows 10,000 calls a day and counts every spot, so it
runs out near 2,000 spots. The same data is public on AWS as plain files
(https://registry.opendata.aws/open-meteo/, CC BY 4.0) with no published limit.
Three forecasts are read and averaged (Lucas, 29 Dec 2026: the app's weather did
not match the real weather): ECMWF (9 km, Europe), DWD ICON (13 km, Germany) and
the UK Met Office (10 km). Together they came closer to Australian weather
stations than ECMWF alone: docs/research/forecast-check.md, which also holds
where each number in blend() comes from. Each is read as the web service reads
it: same grid square, same height correction, same rounding. ECMWF must be
there; without one of the others the average is of the rest. At night two
forecasts made by AI, from Germany (AICON) and Europe (AIFS), join the average
for the temperature: that brought evenings about 6% closer (2 Jan 2027).

  python3 -I scripts/forecast/open_data.py <places.json> <out.json> [--unless <run>] [--past <days>]

places.json: {"-33.652,151.256": 123 or null}, the height the web service gave
for that spot, or null to look it up. out.json: {"run", "places": {key: answer}}.
--unless: stop with nothing written when the newest model runs are still these.
--past: days before today to read (10 without it).

weather_code is not in the files. The storm check brings it (forecast-feed.mjs).
"""
import json
import math
import sys
import tempfile
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

BUCKET = 'openmeteo/data'
SITE = 'https://openmeteo.s3.amazonaws.com/data'
MAIN = 'ecmwf_ifs'
ICON, UK = 'dwd_icon_global_native', 'ukmo_global_deterministic_10km'
MODELS = [MAIN, ICON, UK]
UK_GRID = (-90, 180 / 1920, -180, 360 / 2560)  # first latitude, step, first longitude, step
ZONE = 'Australia/Sydney'
PAST_DAYS, AHEAD_DAYS = 10, 7
UV = ['wind_u_component_10m', 'wind_v_component_10m']
VARIABLES = {
    MAIN: ['temperature_2m', 'dew_point_2m', 'precipitation', *UV, 'wind_gusts_10m', 'cloud_cover', 'temperature_2m_min'],
    ICON: ['temperature_2m', 'relative_humidity_2m', 'precipitation', 'wind_gusts_10m'],
    UK: ['temperature_2m', 'relative_humidity_2m', 'precipitation', 'wind_speed_10m', 'wind_gusts_10m'],
}
# Forecasts made by AI, in steps of 3 and 6 hours. Closer at night on every lead and in both halves of the
# test, further out by day, so they only join for the temperature at night (docs/research/forecast-check.md).
AICON, AIFS = 'dwd_aicon_global_native', 'ecmwf_aifs025_single'
NIGHT_MODELS = [AICON, AIFS]
AIFS_GRID = (-90, 0.25, -180, 0.25)
NIGHT_SUN_HOURS = (17.5, 5.5)  # from, to, by the sun
# The average runs cool by day in every season tested. Nights change with the season, so they are left alone.
DAY_COOL = 0.5
DAY_SUN_HOURS = (7, 16)  # by the sun, so the same everywhere
MAIN_GUST_HOURS = 90  # after this many hours ECMWF comes in steps of 3
TOO_OLD_H = 30  # a forecast this old has stopped coming (each is made every 6 hours)
GUST_SCALE = 1.15  # averaging flattens gusts; this brings gusty nights back to as many as there are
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


def mean(xs):
    """Mean of what there is; nan when there is nothing."""
    xs = [x for x in xs if math.isfinite(x)]
    return sum(xs) / len(xs) if xs else math.nan


def series(raw, ground, elevation):
    """One model's hours at a spot, at the spot's own height. raw: variable to hourly values."""
    lift = (ground - elevation) * LAPSE if ground > SEA else 0
    temp = raw['temperature_2m']
    out = {'temp': [t + lift for t in temp], 'rain': raw['precipitation'], 'gust': [g * 3.6 for g in raw['wind_gusts_10m']]}
    if 'relative_humidity_2m' in raw:
        out['humid'] = raw['relative_humidity_2m']
    else:
        out['humid'] = [humidity(t + lift, d + lift) if math.isfinite(t + d) else math.nan for t, d in zip(temp, raw['dew_point_2m'])]
    if UV[0] in raw:
        out['wind'] = [math.hypot(u, v) * 3.6 for u, v in zip(raw[UV[0]], raw[UV[1]])]
    elif 'wind_speed_10m' in raw:
        out['wind'] = [w * 3.6 for w in raw['wind_speed_10m']]
    if LOWEST in raw:
        out['lowest'] = [t + lift for t in raw[LOWEST]]
    return out


def hourly(values, step, skip, hours):
    """A forecast in steps of several hours, drawn straight from one step to the next. skip: hours before the first wanted."""
    out = []
    for i in range(skip, skip + hours):
        at, past = divmod(i, step)
        a = values[at] if at < len(values) else math.nan
        b = values[at + 1] if at + 1 < len(values) else math.nan
        out.append(a if past == 0 else a + (b - a) * past / step)
    return out


def blend(parts, sun_hours, main_gusts=math.inf, night=()):
    """
    The forecasts of one spot made into one. parts: series(), the main one first.
    sun_hours: the hour by the sun, 0 to 24, of each hour. ICON's wind is left out
    (it reads well under the stations), so VARIABLES does not fetch it.
    main_gusts: hours the main forecast's gusts are for one hour each. After
    those they are the strongest in 3 or 6 hours, far too gusty, so the others decide.
    night: hourly temperatures of the forecasts that only join at night.
    """
    main = parts[0]
    pick = lambda name: [mean(hour) for hour in zip(*(p[name] for p in parts if name in p))]
    warmer = lambda h: DAY_COOL if DAY_SUN_HOURS[0] <= h <= DAY_SUN_HOURS[1] else 0

    def gust(i):
        others = [p['gust'][i] for p in parts[1:] if math.isfinite(p['gust'][i])]
        if not others:
            return main['gust'][i]
        return GUST_SCALE * mean(others if i > main_gusts else [main['gust'][i], *others])

    dark = lambda h: h >= NIGHT_SUN_HOURS[0] or h < NIGHT_SUN_HOURS[1]
    temps = [mean([p['temp'][i] for p in parts] + ([n[i] for n in night] if dark(h) else [])) for i, h in enumerate(sun_hours)]

    return {
        'temp': [t + warmer(h) for t, h in zip(temps, sun_hours)],
        'humid': pick('humid'), 'rain': pick('rain'), 'wind': pick('wind'),
        'gust': [gust(i) for i in range(len(main['gust']))],
        # Hourly readings miss the very lowest: how far below them the main forecast's own lowest goes.
        'under': [t - low for t, low in zip(main['temp'], main['lowest'])],
    }


def answer(got, cloud, elevation, labels, offset):
    """One spot's forecast in the web service's shape. got: blend()."""
    hourly = {
        'time': labels,
        'temperature_2m': [rounded(t, 1) for t in got['temp']],
        'relative_humidity_2m': [rounded(h, 0) for h in got['humid']],
        'precipitation': [rounded(p, 1) for p in got['rain']],
        'wind_speed_10m': [rounded(w, 1) for w in got['wind']],
        'wind_gusts_10m': [rounded(g, 1) for g in got['gust']],
        'cloud_cover': [rounded(c, 0) for c in cloud],
        'weather_code': [None] * len(labels),
    }
    days = [labels[i][:10] for i in range(0, len(labels), 24)]
    each = [slice(i, i + 24) for i in range(0, len(labels), 24)]
    daily = {
        'time': days,
        'temperature_2m_min': [rounded(min(t - u for t, u in zip(got['temp'][s], got['under'][s])), 1) for s in each],
        'precipitation_sum': [rounded(sum(got['rain'][s]), 2) for s in each],
    }
    return {'elevation': elevation, 'utc_offset_seconds': offset, 'timezone': ZONE, 'hourly': hourly, 'daily': daily}


def nearest(lats, lngs, lat, lng):
    """The nine nearest of a list of points: (number, km away)."""
    import numpy as np
    km = np.hypot(lats - lat, (lngs - lng) * math.cos(math.radians(lat))) * KM_PER_DEG
    return [(int(i), float(km[i])) for i in np.argpartition(km, 9)[:9]]


def on_grid(grid, across, lat, lng):
    """The nine points round a place on an even grid, numbered row by row: (number, km away)."""
    lat0, dy, lng0, dx = grid
    y0, x0 = round((lat - lat0) / dy), round((lng - lng0) / dx)
    return [(y * across + x, math.hypot(lat0 + y * dy - lat, (lng0 + x * dx - lng) * math.cos(math.radians(lat))) * KM_PER_DEG)
            for y in (y0 - 1, y0, y0 + 1) for x in (x0 - 1, x0, x0 + 1)]


def started_at(info):
    return datetime.fromtimestamp(info['last_run_initialisation_time'], timezone.utc)


def runs_of(infos):
    """The model runs a feed is made from, main one first, as one label (newestRun in forecast-feed.mjs writes the same)."""
    return ' '.join(started_at(infos[m]).strftime('%Y-%m-%dT%H:%MZ') if m in infos else 'none' for m in MODELS)


def main(places_file, out_file, unless=None, past_days=PAST_DAYS):
    import fsspec
    import numpy as np
    import omfiles

    def meta(model):
        with urllib.request.urlopen(f'{SITE}/{model}/static/meta.json', timeout=60) as r:
            return json.load(r)

    fs = fsspec.filesystem('s3', anon=True, config_kwargs={'max_pool_connections': 64})
    opened = {}

    def reader(path):
        if path not in opened:
            opened[path] = omfiles.OmFileReader.from_fsspec(fs, path)
        return opened[path]

    def whole(path):
        """A small file fetched in one go: a piece at a time takes minutes."""
        with tempfile.NamedTemporaryFile(suffix='.om') as f:
            f.write(fs.cat(path))
            f.flush()
            r = omfiles.OmFileReader.from_path(f.name)
            if r.is_array:
                return np.asarray(r[:]).ravel()
            parts = [r.get_child_by_index(i) for i in range(r.num_children)]
            return {c.name: np.asarray(c[:]).ravel() for c in parts if c.is_array}

    started = time.time()
    now = datetime.now(timezone.utc)
    infos = {MAIN: meta(MAIN)}
    for model in MODELS[1:] + NIGHT_MODELS:
        try:
            info = meta(model)
        except Exception as err:
            print(f'::warning::{model} could not be read ({err}): averaging without it')
            continue
        if now - started_at(info) > timedelta(hours=TOO_OLD_H):
            print(f'::warning::{model} has had no new run since {started_at(info):%Y-%m-%d %H:%M}: averaging without it')
            continue
        infos[model] = info
    run = runs_of(infos)
    if run == unless:
        print(f'no newer model runs than {run}')
        return
    places = json.load(open(places_file))
    offset = int(now.astimezone(ZoneInfo(ZONE)).utcoffset().total_seconds())
    today = (now + timedelta(seconds=offset)).replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None)
    first = today - timedelta(days=past_days)
    hours = 24 * (past_days + AHEAD_DAYS)
    labels = [(first + timedelta(hours=i)).strftime('%Y-%m-%dT%H:%M') for i in range(hours)]
    start = int((first - datetime(1970, 1, 1)).total_seconds() - offset) // 3600
    # Every second run of ECMWF and the Met Office stops short of seven days. The files then still hold
    # the run before for the days after, so nothing is missing (gaps in ECMWF are looked for below).

    def dem(key):
        # Single precision, like the web service, so a spot on the edge of two heights gets the same one.
        lat, lng = (np.float32(v) for v in key.split(','))
        r = reader(f"{BUCKET}/copernicus_dem90/static/lat_{math.floor(float(key.split(',')[0]))}.om")
        y = int((lat + np.float32(90)) * np.float32(1200)) % 1200
        x = int((lng + np.float32(180)) * np.float32(1200))
        v = float(np.asarray(r[y:y + 1, x:x + 1]).ravel()[0])
        return v if math.isfinite(v) else 0

    def squares(model):
        """Every spot's grid point in a model, and how high the ground is there."""
        # AICON is on ICON's own grid, and only ICON's folder has its map.
        home = ICON if model == AICON else model
        ground = whole(f'{BUCKET}/{home}/static/HSURF.om')
        if model == MAIN:
            around = squares_around
        elif model == UK:
            around = lambda lat, lng: on_grid(UK_GRID, 2560, lat, lng)
        elif model == AIFS:
            around = lambda lat, lng: on_grid(AIFS_GRID, 1440, lat, lng)
        else:
            points = whole(f'{BUCKET}/{home}/static/coordinates.om')
            here = np.flatnonzero((points['lat'] > -48) & (points['lat'] < -8) & (points['lon'] > 95) & (points['lon'] < 170))
            lats, lngs = points['lat'][here], points['lon'][here]
            around = lambda lat, lng: [(int(here[i]), km) for i, km in nearest(lats, lngs, lat, lng)]
        height = lambda i: float(ground[i])
        square = {k: pick_square(around(*map(float, k.split(','))), height, e) for k, e in places.items()}
        return square, {k: height(i) for k, i in square.items()}

    def read(model, square, pool):
        """The hours of every variable at every grid point asked for; nan where the files have none."""
        size = infos[model]['chunk_time_length']
        stretches = range(start // size, (start + hours) // size + 1)

        def open_one(job):
            v, c = job
            try:
                return job, reader(f'{BUCKET}/{model}/{v}/chunk_{c}.om')
            except FileNotFoundError:
                if model == MAIN:
                    raise
                return job, None

        files = dict(pool.map(open_one, [(v, c) for v in VARIABLES[model] for c in stretches]))
        across = {f.shape[1] for f in files.values() if f is not None}.pop() if any(f is not None for f in files.values()) else 1
        # Values are stored by a few neighbouring squares and one stretch of hours at a time.
        wide = {MAIN: 6}.get(model, 1)

        def fetch(job):
            v, c, b = job
            a, z = max(start, c * size), min(start + hours + 1, (c + 1) * size)
            r = files[(v, c)]
            if r is None:
                return job, np.full((1, z - a), np.nan)
            y, x = divmod(b * wide, across)
            for attempt in range(4):
                try:
                    return job, np.asarray(r[y:y + 1, x:min(x + wide, across), a - c * size:z - c * size])[0]
                except Exception:
                    if attempt == 3:
                        raise
                    time.sleep(2 ** attempt)

        jobs = [(v, c, b) for v in VARIABLES[model] for c in stretches for b in sorted({i // wide for i in square.values()})]
        got = dict(pool.map(fetch, jobs))
        out = {}
        for i in set(square.values()):
            raw = {v: np.concatenate([got[(v, c, i // wide)][i % wide] for c in stretches]).astype(float).tolist() for v in VARIABLES[model]}
            out[i] = {v: xs[1:] if v == LOWEST else xs[:-1] for v, xs in raw.items()}
        return out, len(jobs)

    def read_night(model, square, pool):
        """The hourly temperature of a forecast that comes in steps of several hours."""
        step, size = infos[model]['temporal_resolution_seconds'] // 3600, infos[model]['chunk_time_length']
        a, z = start // step, (start + hours) // step + 2
        files = {}
        for c in range(a // size, (z - 1) // size + 1):
            try:
                files[c] = reader(f'{BUCKET}/{model}/temperature_2m/chunk_{c}.om')
            except FileNotFoundError:
                files[c] = None

        def fetch(i):
            got = []
            for c, r in files.items():
                t0, t1 = max(a, c * size) - c * size, min(z, (c + 1) * size) - c * size
                if r is None:
                    got += [math.nan] * (t1 - t0)
                    continue
                y, x = divmod(i, r.shape[1])
                for attempt in range(4):
                    try:
                        got += np.asarray(r[y:y + 1, x:x + 1, t0:t1]).ravel().astype(float).tolist()
                        break
                    except Exception:
                        if attempt == 3:
                            raise
                        time.sleep(2 ** attempt)
            return i, hourly(got, step, start - a * step, hours)

        jobs = set(square.values())
        return dict(pool.map(fetch, jobs)), len(jobs) * len(files)

    reads = 0
    models, nights = {}, {}
    with ThreadPoolExecutor(64) as pool:
        unknown = [k for k, e in places.items() if e is None]
        places.update(zip(unknown, pool.map(dem, unknown)))
        for model in infos:
            try:
                square, ground = squares(model)
                raw, n = (read_night if model in NIGHT_MODELS else read)(model, square, pool)
            except Exception as err:
                if model == MAIN:
                    raise
                print(f'::warning::{model} could not be read ({err}): averaging without it')
                continue
            (nights if model in NIGHT_MODELS else models)[model] = (square, ground, raw)
            reads += n
    if started_at(meta(MAIN)) != started_at(infos[MAIN]):
        raise SystemExit('a new model run arrived while reading: try again next time')

    main_gusts = int(started_at(infos[MAIN]).timestamp()) // 3600 + MAIN_GUST_HOURS - start
    out = {}
    for k, e in places.items():
        square, _, raw = models[MAIN]
        gaps = [v for v, xs in raw[square[k]].items() if not all(map(math.isfinite, xs))]
        if gaps:
            raise SystemExit(f'{k}: hours missing in {", ".join(gaps)}')
        sun = [(start + i + float(k.split(',')[1]) / 15) % 24 for i in range(hours)]
        parts = [series(raw[square[k]], ground[k], e) for square, ground, raw in models.values()]
        lift = lambda height: (height - e) * LAPSE if height > SEA else 0
        night = [[t + lift(ground[k]) for t in raw[square[k]]] for square, ground, raw in nights.values()]
        out[k] = answer(blend(parts, sun, main_gusts, night), raw[square[k]]['cloud_cover'], e, labels, offset)
    json.dump({'run': run, 'models': len(models), 'places': out}, open(out_file, 'w'), separators=(',', ':'))
    print(f'{len(out)} spots from {len(models)} forecasts and {len(nights)} at night ({run}), {reads} reads, {time.time() - started:.0f} s')


if __name__ == '__main__':
    args = sys.argv[1:]
    option = lambda name, other: args[args.index(name) + 1] if name in args else other
    main(args[0], args[1], option('--unless', None), int(option('--past', PAST_DAYS)))
