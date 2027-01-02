"""Lay every forecast, and the app's own mix of them, over the real readings.

  python3 score.py <work folder> <folder>   writes <folder>/scores/<day>.csv.gz from readings.py's files, for a day not done yet

Each forecast is read as it was when made, 1 and 3 days before, from Open-Meteo's
run files (kept about 3 months). The app's mix is worked out by the app's own
code (blend in ../forecast/open_data.py), so a change there is checked as well.
Rows: station, part of day, days ahead, whether a gust over the app's limit was
reported (airports only) and whether the steady wind was light, then for the app and
each model how far above the reading its temperature, humidity and steady wind
were, and its strongest gust. The readings themselves are not kept.
"""
import json
import math
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

from common import GUSTY, LEADS, LIGHT, MODELS, PARTS, QUANTITIES, drop_old, number, read_rows, stations, text, write_rows
import open_data as od

RUN_HOUR = 12  # out by early morning in Australia
RUNS = 'openmeteo/data_run'
READS = 200  # at once: each is small, and most of the time is waiting
DONE_BY = 15  # UTC: the evening is over in the west too
FROM = 2  # UTC: the first hour of an afternoon in the east
# First latitude, step, first longitude, step, points across.
GRIDS = {
    'ukmo_global_deterministic_10km': od.UK_GRID, 'ecmwf_aifs025_single': od.AIFS_GRID,
    'ncep_gfs013': (-89.912125, 2 * 89.912125 / 1535, -180, .1171875), 'cmc_gem_gdps_15km': (-90, .15, -180, .15), 'meteofrance_arpege_world025': (-90, .25, -180, .25),
}


def dew_to_humidity(temp, dew):
    return [od.humidity(t, d) if math.isfinite(t + d) else math.nan for t, d in zip(temp, dew)]


def app_mix(models, sun):
    """What the app shows, from each model's own hours. models: name to {temp, humid, wind, gust}."""
    blank = [math.nan] * len(sun)
    parts = []
    for name in ('ECMWF', 'ICON', 'UK'):
        if name in models:
            m = models[name]
            part = {'temp': m['temp'], 'humid': m['humid'], 'gust': m['gust'], 'rain': blank}
            if name != 'ICON':  # the app leaves ICON's steady wind out
                part['wind'] = m['wind']
            if name == 'ECMWF':
                part['lowest'] = m['temp']
            parts.append(part)
    return od.blend(parts, sun, night=[models[n]['temp'] for n in ('AICON', 'AIFS') if n in models])


def main(work, folder):
    import fsspec
    import numpy as np
    import omfiles
    work, folder = Path(work), Path(folder)
    fs = fsspec.filesystem('s3', anon=True, config_kwargs={'max_pool_connections': READS})
    places = [(s[0], s[1], s[2], s[3]) for s in stations()]
    open_file = lambda path: omfiles.OmFileReader.from_fsspec(fs, path)

    def whole(path):
        with tempfile.NamedTemporaryFile(suffix='.om') as f:
            f.write(fs.cat(path))
            f.flush()
            r = omfiles.OmFileReader.from_path(f.name)
            if r.is_array:
                return np.asarray(r[:])
            return {c.name: np.asarray(c[:]).ravel() for c in (r.get_child_by_index(i) for i in range(r.num_children)) if c.is_array}

    def squares(model):
        """Each station's grid point, as the app picks it, and the height of the ground there."""
        home = od.ICON if model == od.AICON else model
        ground = whole(f'{od.BUCKET}/{home}/static/HSURF.om')
        across = ground.shape[-1]
        flat = ground.ravel()
        if model == od.MAIN:
            around = od.squares_around
        elif model in (od.ICON, od.AICON):
            points = whole(f'{od.BUCKET}/{home}/static/coordinates.om')
            here = np.flatnonzero((points['lat'] > -48) & (points['lat'] < -8) & (points['lon'] > 95) & (points['lon'] < 170))
            lats, lngs = points['lat'][here], points['lon'][here]
            around = lambda lat, lng: [(int(here[i]), km) for i, km in od.nearest(lats, lngs, lat, lng)]
        else:
            around = lambda lat, lng: od.on_grid(GRIDS[model], across, lat, lng)
        picked = [od.pick_square(around(lat, lng), lambda i: float(flat[i]), e) for _, lat, lng, e in places]
        return picked, [float(flat[i]) for i in picked]

    def run_of(model, started, squares_of, pool, first, hours):
        """One run at every station: {quantity: [station][hour]} from `first` on, or None when it was not kept."""
        picked, ground = squares_of
        base = f'{RUNS}/{model}/{started:%Y/%m/%d}/{started:%H}00Z'
        try:
            valid = [datetime.strptime(t, '%Y-%m-%dT%H:%MZ').replace(tzinfo=timezone.utc) for t in json.loads(fs.cat(f'{base}/meta.json'))['valid_times']]
        except FileNotFoundError:
            return None
        want = [(first + timedelta(hours=i) - started).total_seconds() / 3600 for i in range(hours)]

        def variable(name):
            try:
                f = open_file(f'{base}/{name}.om')
            except FileNotFoundError:
                return None
            at = [(t - started).total_seconds() / 3600 for t in valid][-f.shape[-1]:]
            keep = [i for i, h in enumerate(at) if want[0] - 6 <= h <= want[-1] + 6]
            if not keep:
                return None
            a, z = keep[0], keep[-1] + 1

            def one(i):
                y, x = divmod(i, f.shape[1])
                for attempt in range(4):
                    try:
                        return np.asarray(f[y:y + 1, x:x + 1, a:z]).ravel().astype(float)
                    except Exception:
                        if attempt == 3:
                            raise
                        time.sleep(2 ** attempt)

            each = sorted(set(picked))
            got = dict(zip(each, pool.map(one, each)))
            return np.array([np.interp(want, at[a:z], got[i], left=np.nan, right=np.nan) for i in picked])

        out = {}
        raw = variable('temperature_2m')
        if raw is None:
            return None
        lift = np.array([(g - p[3]) * od.LAPSE if g > od.SEA else 0 for g, p in zip(ground, places)])[:, None]
        out['temp'] = raw + lift
        out['humid'] = variable('relative_humidity_2m')
        if out['humid'] is None:
            dew = variable('dew_point_2m')
            out['humid'] = None if dew is None else np.array([dew_to_humidity(t, d) for t, d in zip(out['temp'], dew + lift)])
        speed = variable('wind_speed_10m')
        if speed is None:
            u, v = variable('wind_u_component_10m'), variable('wind_v_component_10m')
            speed = None if u is None or v is None else np.hypot(u, v)
        out['wind'] = None if speed is None else speed * 3.6
        gust = variable('wind_gusts_10m')
        out['gust'] = None if gust is None else gust * 3.6
        empty = np.full(out['temp'].shape, np.nan)
        return {q: empty if x is None else x for q, x in out.items()}

    have = {p.name for p in (folder / 'scores').glob('*.csv.gz')}
    now = datetime.now(timezone.utc)
    todo = []
    for path in sorted(work.glob('*.csv.gz')):
        over = now >= datetime.fromisoformat(path.name[:10]).replace(tzinfo=timezone.utc) + timedelta(hours=DONE_BY + 0.5)
        # The source holds one day, so the day before is usually there in part: too little to judge by.
        if path.name not in have and over and min(int(r[1]) for r in read_rows(path)) <= FROM:
            todo.append(path.name)
    if not todo:
        print('no whole day to score, or done already')
        return

    def find(model):
        try:
            return squares(model)
        except Exception as err:
            print(f'::warning::{model} could not be read ({err})')

    with ThreadPoolExecutor(len(MODELS)) as each_model:
        grid = {m: g for m, g in zip(MODELS.values(), each_model.map(find, MODELS.values())) if g}
    hours = 24
    with ThreadPoolExecutor(READS) as pool, ThreadPoolExecutor(len(MODELS)) as each_model:
        for name in todo:
            day = datetime.fromisoformat(name[:10]).replace(tzinfo=timezone.utc)
            readings = {(r[0], int(r[1])): [number(x) for x in r[2:]] for r in read_rows(work / name)}
            rows = []
            for lead in LEADS:
                started = day - timedelta(days=lead) + timedelta(hours=RUN_HOUR)

                def one_model(model):
                    # Now and then a run is missing. The one before is what the app would still hold.
                    return model in grid and (run_of(model, started, grid[model], pool, day, hours) or run_of(model, started - timedelta(hours=6), grid[model], pool, day, hours))

                got = dict(zip(MODELS, each_model.map(one_model, MODELS.values())))
                runs = {label: run for label, run in got.items() if run}
                for label in MODELS.keys() - runs.keys():
                    print(f'::warning::no {label} run from {started:%Y-%m-%d %H:%M}')
                if 'ECMWF' not in runs:
                    continue
                for k, (station, _, lng, _) in enumerate(places):
                    sun = [(i + lng / 15) % 24 for i in range(hours)]
                    mine = {m: {q: x[q][k].tolist() for q in QUANTITIES} for m, x in runs.items()}
                    shown = {'app': app_mix(mine, sun), **mine}
                    for part, wanted in PARTS.items():
                        at = [i for i in range(hours) if round(sun[i]) % 24 in wanted]
                        real = [readings.get((station, i), [math.nan] * 4) for i in at]
                        # Only hours that were read count, for the forecasts as well: many bush stations report every 3 hours.
                        at = [i for i, r in zip(at, real) if math.isfinite(r[0])]
                        if not at:
                            continue
                        real = [r for r in real if math.isfinite(r[0])]
                        truth = [od.mean([r[q] for r in real]) for q in range(3)]
                        gusts = [r[3] for r in real if math.isfinite(r[3])]
                        values = [max(gusts) >= GUSTY if gusts else math.nan, truth[2] <= LIGHT if math.isfinite(truth[2]) else math.nan]
                        for m in ['app', *MODELS]:
                            x = shown.get(m)
                            if not x:
                                values += [math.nan] * 4
                                continue
                            values += [od.mean([x[q][i] for i in at]) - truth[n] for n, q in enumerate(QUANTITIES[:3])]
                            values.append(max([x['gust'][i] for i in at if math.isfinite(x['gust'][i])], default=math.nan))
                        rows.append([station, part, str(lead), *(text(v) for v in values)])
            if rows:
                write_rows(folder / 'scores' / name, [['station', 'part', 'lead', 'real gusty', 'real light', *(f'{w} {q}' for w in ['app', *MODELS] for q in QUANTITIES)], *rows])
            print(f'{name[:10]}: {len(rows)} rows')
    drop_old(folder / 'scores')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
