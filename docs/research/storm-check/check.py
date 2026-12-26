"""Do the models' storms match thunder reported at airports?

docs/research/scoring-model.md, "Storm check". Run in an empty folder; the
downloads are kept there. Open-Meteo keeps 92 days of short-range runs, so a
later run tests later days and will not give the same table.
"""
import csv
import datetime as dt
import json
import os
import re
import subprocess
import time

# Airports with regular reports (METAR): latitude, longitude.
STATIONS = {
    'YSSY': (-33.946, 151.177), 'YSRI': (-33.6, 150.781), 'YWLM': (-32.795, 151.834),
    'YSCB': (-35.307, 149.195), 'YSTW': (-31.084, 150.847), 'YCFS': (-30.321, 153.116),
    'YSDU': (-32.217, 148.575), 'YBBN': (-27.384, 153.118), 'YMML': (-37.673, 144.843),
    'YAMB': (-27.64, 152.712),
}
MODELS = ['ecmwf_ifs', 'icon_seamless', 'ukmo_seamless']  # as in src/scoring/storms.js
WINDOWS = {'night': (9, 12), 'day': (1, 9)}  # UTC hours: 8 to 11pm and 12 to 8pm at UTC+11
THUNDER = re.compile(r'(^|\s)[-+]?(VC|RE)?TS')


def fetch(url, path):
    if not os.path.exists(path):
        subprocess.run(['curl', '-sf', '-m', '100', url, '-o', path], check=True)
        time.sleep(1.5)


def reports(station, first, last):
    """(time, thunder reported) for each report; the remarks part is left out."""
    span = f'year1={first.year}&month1={first.month}&day1={first.day}&year2={last.year}&month2={last.month}&day2={last.day}'
    fetch(f'https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?station={station}&data=metar&{span}'
          '&tz=Etc/UTC&format=onlycomma&report_type=3&report_type=4', f'{station}.csv')
    with open(f'{station}.csv') as f:
        rows = [r for r in csv.reader(f) if len(r) >= 3 and r[0] == station]
    return [(dt.datetime.strptime(r[1], '%Y-%m-%d %H:%M'), bool(THUNDER.search(r[2].split(' RMK')[0]))) for r in rows]


def main():
    lat, lng = (','.join(str(p[i]) for p in STATIONS.values()) for i in (0, 1))
    fetch(f'https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lng}&timezone=GMT&past_days=92'
          f'&forecast_days=1&hourly=weather_code&models={",".join(MODELS)}', 'forecasts.json')
    with open('forecasts.json') as f:
        places = json.load(f)
    events = {name: [] for name in WINDOWS}  # (thunder seen, ECMWF alone, models agreeing within an hour)
    for place, station in zip(places, STATIONS):
        times = [dt.datetime.strptime(t, '%Y-%m-%dT%H:%M') for t in place['hourly']['time']]
        thunder = {m: [(c or 0) >= 95 for c in place['hourly'][f'weather_code_{m}']] for m in MODELS}
        seen = reports(station, times[0], times[-1])
        for day in range(len(times) // 24 - 2):
            for name, (a, b) in WINDOWS.items():
                start, end = times[day * 24 + a], times[day * 24 + b]
                inside = [ts for t, ts in seen if start <= t < end]
                if len(inside) < b - a - 1:
                    continue  # too few reports to say no thunder
                hours = range(day * 24 + a, day * 24 + b)
                votes = max(sum(any(thunder[m][max(0, i - 1):i + 2]) for m in MODELS) for i in hours)
                events[name].append((any(inside), any(thunder['ecmwf_ifs'][i] for i in hours), votes))
    for name, rows in events.items():
        storms = sum(r[0] for r in rows)
        print(f'{name}: {len(rows)} windows, {storms} with thunder')
        tests = {'ECMWF alone': lambda r: r[1], '2 or more': lambda r: r[2] >= 2, '1 only': lambda r: r[2] == 1, 'none': lambda r: r[2] == 0}
        for label, test in tests.items():
            hit = [r for r in rows if test(r)]
            right = sum(r[0] for r in hit)
            print(f'  {label:12} {right:3} of {len(hit):3} had thunder ({100 * right / max(1, len(hit)):.0f}%), {100 * right / max(1, storms):.0f}% of storms')


if __name__ == '__main__':
    main()
