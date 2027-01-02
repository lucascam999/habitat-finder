"""What the weather check found, in plain words, and whether another mix of forecasts would do better.

  python3 report.py <folder> [--issue <file>]   writes <folder>/README.md

Runs by itself every day (.github/workflows/weather-check.yml), with no AI. --issue: written
only when something needs a look: another mix does better, or a source has stopped.

A better mix is only called when it is found on the first half of the days and still at
least 3% closer on the second half, by more than chance. With hundreds of mixes to pick
from, the best of them on the same days would always look good.

Each kind of place (kinds.py) and each state is judged on its own as well, so a mix that
is best for the country but not for one part of it shows up. That is many more looks, so
there it must be better by far more than chance (STRICT).
"""
import csv
import gzip
import io
import itertools
import math
import sys
from pathlib import Path

import numpy as np

from common import GUSTY, LIGHT, MODELS, stations

WINDOW = 90  # days looked at
MIN_DAYS = 28
MIN_GAIN = 0.03
MIN_STATIONS = 8  # fewer say more about the stations than about the kind of place
STRICT = 0.1  # percent: about 150 looks a day, against 2.5 for the whole country
DAY_COOL = 0.5  # the app warms afternoons by this (../forecast/open_data.py), so the other mixes get it too
SEASONS = {12: 'Summer', 1: 'Summer', 2: 'Summer', 3: 'Autumn', 4: 'Autumn', 5: 'Autumn', 6: 'Winter', 7: 'Winter', 8: 'Winter', 9: 'Spring', 10: 'Spring', 11: 'Spring'}
UNITS = {'temp': ('Temperature', 'C', 2), 'humid': ('Humidity', 'points', 1), 'wind': ('Steady wind', 'km/h', 1)}


def load(folder):
    """{(part, lead): {'day': [...], 'station': [...], column: array}} over every scored day."""
    out = {}
    for path in sorted((folder / 'scores').glob('*.csv.gz')):
        with gzip.open(path, 'rt') as f:
            for r in csv.DictReader(io.StringIO(f.read())):
                t = out.setdefault((r['part'], int(r['lead'])), {'day': [], 'station': []})
                t['day'].append(path.name[:10])
                t['station'].append(r['station'])
                for k, v in r.items():
                    if ' ' in k:
                        t.setdefault(k, []).append(float(v) if v else math.nan)
    return {k: {c: np.array(v) for c, v in t.items()} for k, t in out.items()}


def part_of(table, keep):
    return {c: v[keep] for c, v in table.items()}


def miss(table, who, what):
    """Average miss, average lean (above 0: forecast too high), number of readings."""
    d = table[f'{who} {what}']
    d = d[np.isfinite(d)]
    return (float(np.abs(d).mean()), float(d.mean()), len(d)) if len(d) else (math.nan, math.nan, 0)


def closer(table, late, was, now, low):
    """How much closer `now` is than `was` on the late days, and whether that is surely more than chance. Days are drawn whole."""
    gain = (np.abs(was) - np.abs(now))[late]
    before = float(np.abs(was[late]).mean())
    each = [gain[table['day'][late] == d] for d in np.unique(table['day'][late])]
    sums, counts = np.array([g.sum() for g in each]), np.array([len(g) for g in each])
    draw = np.random.default_rng(1).integers(0, len(each), (1000 if low > 1 else 10000, len(each)))
    least = float(np.percentile(sums[draw].sum(1) / counts[draw].sum(1), low))
    share = float(gain.mean()) / before
    return {'was': before, 'now': before - float(gain.mean()), 'share': share, 'sure': least > 0 and share >= MIN_GAIN}


def halves(table):
    days = np.unique(table['day'])
    return None if len(days) < MIN_DAYS else np.isin(table['day'], days[:len(days) // 2])


def lean(table, what, low=2.5):
    """Would taking off what the app leaned by on the first half of the days help on the second?"""
    early, app = halves(table), table[f'app {what}']
    ok = np.isfinite(app)
    if early is None or not (ok & early).any() or not (ok & ~early).any():
        return None
    by = float(app[ok & early].mean())
    return {'by': by, **closer(table, ok & ~early, app, app - by, low)}


def better_mix(table, what, warm=0.0, low=2.5):
    """The best other mix on the first half of the days, and how it does on the second. None with too few days."""
    early = halves(table)
    names = [m for m in MODELS if np.isfinite(table[f'{m} {what}']).mean() > 0.8]
    if early is None or not names:
        return None
    x = np.array([table[f'{m} {what}'] for m in names]) + warm
    app = table[f'app {what}']
    ok = np.isfinite(x).all(0) & np.isfinite(app)
    if not (ok & early).any() or not (ok & ~early).any():
        return None
    first = x[:, ok & early]
    mixes = [c for n in range(1, len(names) + 1) for c in itertools.combinations(range(len(names)), n)]
    best = list(min(mixes, key=lambda c: float(np.abs(first[list(c)].mean(0)).mean())))
    return {'mix': [names[i] for i in best], **closer(table, ok & ~early, app, x[best].mean(0), low)}


def places(table, place):
    """(name, which rows) for each kind of place and each state, where there are enough stations. Canberra counts with NSW."""
    kind = np.array([place[s][5] if s in place else '' for s in table['station']])
    state = np.array([place[s][4].replace('ACT', 'NSW') if s in place else '' for s in table['station']])
    return [(name, of == name) for of in (kind, state) for name in sorted(set(of)) if name and len(set(table['station'][of == name])) >= MIN_STATIONS]


def same_day(late, evening, km=40, height=300, weight=0.3):
    """Would readings at about 6pm from other stations nearby bring the evening's temperature closer? (before, after, readings)"""
    place = {s[0]: s for s in stations()}
    off = {(d, s): e for d, s, e in zip(late['day'], late['station'], late['app temp']) if math.isfinite(e)}
    near = {}
    for a in place.values():
        near[a[0]] = [b[0] for b in place.values() if b is not a and abs(a[3] - b[3]) < height
                      and math.hypot(a[1] - b[1], (a[2] - b[2]) * math.cos(math.radians(a[1]))) * 111.2 < km]
    before, after = [], []
    for d, s, e in zip(evening['day'], evening['station'], evening['app temp']):
        around = [off[(d, n)] for n in near.get(s, []) if (d, n) in off]
        if around and math.isfinite(e):
            before.append(abs(e))
            after.append(abs(e - weight * sum(around) / len(around)))
    return (float(np.mean(before)), float(np.mean(after)), len(before)) if before else None


def write(folder, issue=None):
    tables = load(folder)
    days = sorted({d for t in tables.values() for d in np.unique(t['day'])})
    if not days:
        print('nothing scored yet')
        return
    recent = {k: part_of(t, np.isin(t['day'], days[-WINDOW:])) for k, t in tables.items()}
    place = {s[0]: s for s in stations()}
    out = ['# Weather check', '',
           f'Every forecast against real readings at Australian weather stations, {days[max(0, len(days) - WINDOW)]} to {days[-1]} ({min(len(days), WINDOW)} days). Worked out each day with no AI by `scripts/weather-check` on main. App: the mix the app shows, as its forecast is made today. Evening is about 8 to 11pm in summer.', '']
    flags = []

    out += ['## Is there a better mix?', '']
    for (part, lead), t in sorted(recent.items()):
        if part == 'late':
            continue
        for what, (name, unit, digits) in UNITS.items():
            got = better_mix(t, what, DAY_COOL if what == 'temp' and part == 'afternoon' else 0)
            label = f"{name}, {part}, {lead} day{'s' if lead > 1 else ''} ahead"
            if got is None:
                continue
            line = f"{label}: {' + '.join(got['mix'])} misses by {got['now']:.{digits}f} {unit}, the app by {got['was']:.{digits}f} ({got['share'] * 100:+.0f}%)"
            out.append(f"- {'**Better.** ' if got['sure'] else ''}{line}")
            if got['sure']:
                flags.append(f'A better mix of forecasts: {line}.')
    if out[-1] == '':
        out.append(f'Not enough days yet: it needs {MIN_DAYS}.')
    out += ['', '## And in each kind of place?', '']
    looks = 0
    for (part, lead), t in sorted(recent.items()):
        if part == 'late':
            continue
        for name_of, keep in places(t, place):
            here = part_of(t, keep)
            for what, (name, unit, digits) in UNITS.items():
                label = f"{name_of}: {name.lower()}, {part}, {lead} day{'s' if lead > 1 else ''} ahead"
                got = better_mix(here, what, DAY_COOL if what == 'temp' and part == 'afternoon' else 0, STRICT)
                off = lean(here, what, STRICT)
                looks += got is not None
                if got and got['sure']:
                    line = f"{label}: {' + '.join(got['mix'])} misses by {got['now']:.{digits}f} {unit}, the app by {got['was']:.{digits}f} ({got['share'] * 100:+.0f}%)"
                    out.append(f'- **Better.** {line}')
                    flags.append(f'A better mix of forecasts in one kind of place. {line}.')
                if off and off['sure']:
                    line = f"{label}: the app keeps reading {abs(off['by']):.{digits}f} {unit} too {'high' if off['by'] > 0 else 'low'}. Taking that off: {off['was']:.{digits}f} to {off['now']:.{digits}f} ({off['share'] * 100:+.0f}%)"
                    out.append(f'- **Leans.** {line}')
                    flags.append(f'The app leans one way in one kind of place. {line}.')
    if out[-1] == '':
        out.append(f'Looked at {looks} ways: nothing beats the mix the app uses anywhere.' if looks else f'Not enough days yet: it needs {MIN_DAYS}.')
    out.append('')

    for (part, lead), t in sorted(recent.items()):
        if part == 'late':
            continue
        out += [f"## {part.capitalize()}, {lead} day{'s' if lead > 1 else ''} ahead", '', 'Average miss, and in brackets which way it leans.', '',
                '| | ' + ' | '.join(f'{n} ({u})' for n, u, _ in UNITS.values()) + ' | Readings |', '|---' * (len(UNITS) + 2) + '|']
        for who in ['app', *MODELS]:
            cells = [(miss(t, who, q), d) for q, (_, _, d) in UNITS.items()]
            if cells[0][0][2]:
                out.append(f"| {'**App**' if who == 'app' else who} | " + ' | '.join(f'{m:.{d}f} ({b:+.{d}f})' if n else '' for (m, b, n), d in cells) + f' | {cells[0][0][2]} |')
        out.append('')

    for part in ('evening', 'afternoon'):
        t = recent.get((part, 1))
        if not t:
            continue
        high = np.array([place[s][3] >= 900 if s in place else False for s in t['station']])
        out += [f'## The app in each kind of place, {part}, 1 day ahead', '', '| | ' + ' | '.join(f'{n} ({u})' for n, u, _ in UNITS.values()) + ' | Readings |', '|---' * (len(UNITS) + 2) + '|']
        for name, keep in [*places(t, place), ('900 m and up', high)]:
            cells = [(miss(part_of(t, keep), 'app', q), d) for q, (_, _, d) in UNITS.items()]
            if cells[0][0][2]:
                out.append(f'| {name} | ' + ' | '.join(f'{m:.{d}f} ({b:+.{d}f})' if n else '' for (m, b, n), d in cells) + f' | {cells[0][0][2]} |')
        out.append('')
    t = recent.get(('evening', 1))
    if t:
        whole = tables[('evening', 1)]
        season = np.array([SEASONS[int(d[5:7])] for d in whole['day']])
        out += ['## Each season so far, evening temperature, 1 day ahead', '', '| | App | ' + ' | '.join(MODELS) + ' | Days |', '|---' * (len(MODELS) + 3) + '|']
        for s in ('Summer', 'Autumn', 'Winter', 'Spring'):
            if (season == s).any():
                q = part_of(whole, season == s)
                out.append(f'| {s} | ' + ' | '.join('' if math.isnan(m := miss(q, w, 'temp')[0]) else f'{m:.2f}' for w in ['app', *MODELS]) + f" | {len(np.unique(q['day']))} |")
        out += ['', '## Gusts', '', f'The warning starts at {GUSTY} km/h. Real gusts come from {len(set(t["station"][np.isfinite(t["real gusty"])]))} airports only. Everywhere else, a gusty call is doubted when the steady wind stayed at {LIGHT} km/h or less.', '',
                '| | Airports: gusty evenings called | Called, and were | Called at a station with light wind | Called |', '|---|---|---|---|---|']
        for who in ['app', *MODELS]:
            g = t[f'{who} gust']
            if not np.isfinite(g).any():
                continue
            air = np.isfinite(g) & np.isfinite(t['real gusty'])
            real = t['real gusty'][air] > 0
            call = g[air] >= GUSTY
            every = np.isfinite(t['real light']) & (g >= GUSTY)
            out.append(f"| {'**App**' if who == 'app' else who} | {int((real & call).sum())} of {int(real.sum())} | {int((real & call).sum())} of {int(call.sum())} | {int((every & (t['real light'] > 0)).sum())} | {int(every.sum())} |")
    if t and ('late', 1) in recent and (got := same_day(recent[('late', 1)], t)):
        out += ['', '## Would the same day\'s readings help?', '', f'Evening temperature moved by 0.3 of what stations within 40 km were out by at about 6pm: the miss goes from {got[0]:.2f} to {got[1]:.2f} C ({got[2]} readings). Not in the app.']

    last = {k: part_of(v, v['day'] == days[-1]) for k, v in tables.items()}.get(('evening', 1))
    if last:
        gone = [m for m in list(MODELS)[:5] if not np.isfinite(last[f'{m} temp']).any()]
        if gone:
            flags.append(f"No forecast from {', '.join(gone)} on {days[-1]}. The app averages the rest, which is less accurate.")
    (folder / 'README.md').write_text('\n'.join(out) + '\n')
    if flags and issue:
        Path(issue).write_text('\n'.join(['The daily weather check found something to look at. The app is unchanged.', '', *(f'- {f}' for f in flags), '', 'The full report is on the [weather-check branch](../tree/weather-check).']) + '\n')
    print(f'{len(days)} days, {len(flags)} to look at')


if __name__ == '__main__':
    args = sys.argv[1:]
    write(Path(args[0]), args[args.index('--issue') + 1] if '--issue' in args else None)
