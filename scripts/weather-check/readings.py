"""Collect the last day's real weather readings, every Australian station that is shared.

  python3 readings.py <work folder>   writes <work folder>/<UTC day>.csv.gz

Hourly temperature, humidity and steady wind come from about 560 Bureau stations,
which the Bureau shares with the world's weather services and the German one
(DWD) passes on from its open data server, for one day. They are the Bureau's, so
they are used here and thrown away: only how far out each forecast was is kept
(score.py). Gusts are not in it. The only free ones are airport reports, from the US
aviation weather service. The Bureau's website itself is never asked: it turns
automatic visits away.
"""
import json
import math
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

from common import stations, text, write_rows

DWD = 'https://opendata.dwd.de/weather/weather_reports/synoptic/international/'
METAR = 'https://aviationweather.gov/api/data/metar'
# Airport to the station on the same ground.
AIRPORTS = {
    'YSRI': '95753', 'YSWS': '94752', 'YWLM': '94776', 'YSTW': '95762', 'YMLT': '95966', 'YBHM': '94368', 'YBSU': '94569',
    'YSSY': '94767', 'YSDU': '95719', 'YCFS': '95729', 'YMIA': '94693', 'YSCB': '94926', 'YMML': '94866', 'YMHB': '94619',
    'YPWR': '94659', 'YBBN': '94578', 'YBCS': '94287', 'YBMA': '94332', 'YBRK': '94374', 'YBTL': '94294', 'YBAS': '94326',
    'YPDN': '94120', 'YPPH': '94610', 'YPPD': '94312', 'YPKG': '94637', 'YESP': '95638', 'YGEL': '94403', 'YBRM': '94203',
    'YFRT': '95646', 'YPKU': '94216', 'YPLM': '94302', 'YPTN': '94131', 'YAYE': '94462', 'YHID': '94174', 'YPGV': '94150',
}
KNOT = 1.852
MIN_STATIONS = 300  # fewer than this means the feed has changed


def get(url):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'weather-check'}), timeout=60) as r:
                return r.read().decode('utf-8', 'replace')
        except Exception:
            if attempt == 3:
                raise
            time.sleep(3 * (attempt + 1))


def humidity(temp, dew):
    e = lambda t: math.exp(17.625 * t / (243.04 + t))
    return min(100, 100 * e(dew) / e(temp))


def degrees(group):
    """10129 is 12.9, 11021 is -2.1 (the second figure is the sign)."""
    return int(group[2:]) / 10 * (-1 if group[1] == '1' else 1)


def parse(bulletins, sent):
    """Station reports in the international SYNOP code: (station, hour) to [temp, humidity, steady wind km/h]."""
    out = {}
    for part in re.split(r'(?=AAXX)', bulletins.replace('\r', ''))[1:]:
        head = re.match(r'AAXX (\d\d)(\d\d)(\d)', part)
        if not head:
            continue
        day, hour, unit = (int(x) for x in head.groups())
        when = next((d for d in (sent, sent - timedelta(days=1), sent + timedelta(days=1)) if d.day == day), None)
        if when is None or hour > 23:
            continue
        label = when.replace(hour=hour, minute=0, second=0).strftime('%Y-%m-%dT%H')
        for report in part[10:].split('='):
            groups = report.split()
            if len(groups) < 4 or not re.fullmatch(r'9[45]\d{3}', groups[0]):
                continue
            speed = groups[2][3:]
            wind = int(speed) * (KNOT if unit in (3, 4) else 3.6) if re.fullmatch(r'\d\d', speed) and speed != '99' else math.nan
            temp = dew = None
            for g in groups[3:]:
                if g == '333':  # what follows is the day's highs and lows
                    break
                if temp is None and re.fullmatch(r'1[01]\d{3}', g):
                    temp = degrees(g)
                elif dew is None and re.fullmatch(r'2[01]\d{3}', g):
                    dew = degrees(g)
            if temp is not None:
                out[(groups[0], label)] = [temp, humidity(temp, dew) if dew is not None else math.nan, wind]
    return out


def airport_gusts():
    """Strongest gust reported in each hour; 0 when reports came and none had one."""
    out = {}
    codes = list(AIRPORTS)
    for i in range(0, len(codes), 5):
        # At most 400 reports an answer: 5 airports, 20 hours, up to four an hour.
        for r in json.loads(get(f"{METAR}?ids={','.join(codes[i:i + 5])}&format=json&hours=20") or '[]'):
            at = datetime.fromtimestamp(r['obsTime'], timezone.utc)
            label = (at + timedelta(minutes=59)).strftime('%Y-%m-%dT%H')  # the hour it ends in, as forecasts give gusts
            key = (AIRPORTS[r['icaoId']], label)
            out[key] = max(out.get(key, 0), (r.get('wgst') or 0) * KNOT)
    return out


def main(folder):
    known = {s[0] for s in stations()}
    names = sorted(set(re.findall(r'gda01-synop-(\d{12})\.txt', get(DWD))))
    sent = lambda name: datetime.strptime(name, '%Y%m%d%H%M')
    got = {}
    with ThreadPoolExecutor(6) as pool:
        for name, body in zip(names, pool.map(lambda n: get(f'{DWD}gda01-synop-{n}.txt'), names)):
            for key, row in parse(body, sent(name)).items():
                if key[0] in known:
                    got.setdefault(key, row)
    rows = {(k[0], k[1]): [text(x) for x in v] + [''] for k, v in got.items()}
    try:
        for k, v in airport_gusts().items():
            rows[k] = [*(rows[k][:3] if k in rows else ['', '', '']), text(v)]
    except Exception as err:
        print(f'::warning::airport gusts could not be read ({err})')
    days = sorted({hour[:10] for _, hour in rows})
    for day in days:
        write_rows(Path(folder) / f'{day}.csv.gz', [[station, hour[11:], *r] for (station, hour), r in sorted(rows.items()) if hour[:10] == day])
    heard = len({k[0] for k in got})
    print(f'{len(got)} readings from {heard} stations over {", ".join(days)}')
    if heard < MIN_STATIONS:
        raise SystemExit(f'only {heard} stations answered: the feed may have changed')


if __name__ == '__main__':
    main(sys.argv[1])
