#!/usr/bin/env python3
"""How weather changes which Sydney frogs call, from FrogID's public release.

  python3 -I scripts/frogid/fit-weather.py dr14760.zip names.json weather.json [finds.json]

Prints per-frog curves for data/scoring-model.json (frog guilds), and with
finds.json how the curves now in that file do on iNaturalist finds from 2023 on
that nothing here was fitted to. Written up in docs/research/frogid-data.md.
Run by hand: nothing reruns it on a schedule.

  names.json    FrogID's names to our ids: {"Litoria peronii": "perons-tree-frog"}
  weather.json  Open-Meteo archive, hourly precipitation and temperature_2m at
                -33.75, 151.1 from 2015, Sydney time
  finds.json    {"rows": [[ms, [taxon ids]]]}, iNaturalist frog records, Sydney box

A night is one person, one evening, one 2 km square. For each frog, a binomial
model of its nights out of all FrogID nights that evening: season (2 harmonics)
plus straight-line steps for evening temperature, 3-day rain and 10-day rain.
Humidity stays the frog group's own (project rule: never a gate). That says how a frog differs from frogs in general, not how many
people went out. The result is halved (shrunk halfway to no difference, which
did better on held-out finds than all of it) and laid over the frog group's own
curve.
"""
import collections
import datetime as dt
import json
import math
import pathlib
import subprocess
import sys
import zoneinfo

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent
CELL = 0.02
KNOTS = {'temp': [10, 13, 16, 19, 22, 25], 'rain72': [0, 5, 15, 35], 'rain240': [0, 20, 60]}
LOG = {'rain72', 'rain240'}  # the first millimetres matter most
KEYS = list(KNOTS)
SHRINK = 0.5
MIN_NIGHTS = 60
TEST_FROM = '2023'


def in_box(lat, lng):
    return -34.2 <= lat <= -33.4 and 150.6 <= lng <= 151.4


def nights(path, names):
    out, everyone = collections.defaultdict(lambda: collections.defaultdict(set)), collections.defaultdict(set)
    unzip = subprocess.Popen(['unzip', '-p', path, 'occurrence.tsv'], stdout=subprocess.PIPE, text=True, encoding='utf8')
    for line in unzip.stdout:
        c = [x.strip('"') for x in line.rstrip('\n').split('\t')]
        who, name, lat, lng, date, time = c[6], c[9], float(c[19]), float(c[20]), c[34], c[61]
        hour = int(time[:2])
        if not in_box(lat, lng) or 9 <= hour < 17:
            continue
        if hour < 9:
            date = str(dt.date.fromisoformat(date) - dt.timedelta(1))
        key = (who, int(lat // CELL), int(lng // CELL))
        everyone[date].add(key)
        if names.get(name):
            out[names[name]][date].add(key)
    if unzip.wait():
        raise SystemExit('could not read the release')
    return out, everyone


def weather(path):
    h = json.load(open(path))['hourly']
    at = {t: i for i, t in enumerate(h['time'])}
    num = lambda key: np.array([np.nan if x is None else x for x in h[key]], float)
    temp = num('temperature_2m')
    rain = np.concatenate([[0], np.cumsum(np.nan_to_num(num('precipitation')))])

    def on(date):
        i = at.get(f'{date}T19:00')
        if i is None or i < 240 or i + 4 > len(temp):
            return None
        v = {'temp': temp[i + 1:i + 4].mean(), 'rain72': rain[i] - rain[i - 72], 'rain240': rain[i] - rain[i - 240]}
        return None if any(math.isnan(x) for x in v.values()) else v
    return on


def scale(key, x):
    return math.log1p(x) if key in LOG else x


def steps(v):
    row = []
    for key in KEYS:
        k = [scale(key, x) for x in KNOTS[key]]
        row += [float(np.interp(scale(key, v[key]), k, np.eye(len(k))[j])) for j in range(1, len(k))]
    return row


def season(date):
    a = 2 * math.pi * dt.date.fromisoformat(date).timetuple().tm_yday / 365.25
    return [1, math.sin(a), math.cos(a), math.sin(2 * a), math.cos(2 * a)]


def fit(X, y, n, offset=None, penalty=None):
    X, y, n = np.array(X), np.array(y, float), np.array(n, float)
    offset = np.zeros(len(y)) if offset is None else np.array(offset)
    R = np.diag(penalty if penalty is not None else [1e-6] * X.shape[1])
    like = lambda b: float((y * (X @ b + offset) - n * np.logaddexp(0, X @ b + offset)).sum())
    goal = lambda b: like(b) - 0.5 * float(b @ R @ b)
    b = np.zeros(X.shape[1])
    for _ in range(60):
        mu = 1 / (1 + np.exp(-(X @ b + offset)))
        q = n * mu * (1 - mu) + 1e-9
        step = np.linalg.solve((X.T * q) @ X + R, X.T @ (y - n * mu) - R @ b)
        size = 1.0
        while goal(b + size * step) < goal(b) - 1e-9 and size > 1e-4:
            size /= 2
        b = b + size * step
        if abs(size * step).max() < 1e-6:
            break
    return b, like(b)


def response(frog, everyone, on, dates):
    days = [d for d in dates if on(d)]
    X = [season(d) + steps(on(d)) for d in days]
    b, _ = fit(X, [len(frog.get(d, ())) for d in days], [len(everyone[d]) for d in days], penalty=[1e-6] * 5 + [2.0] * (len(X[0]) - 5))
    out, i = {}, 5
    for key in KEYS:
        out[key] = [0.0, *b[i:i + len(KNOTS[key]) - 1]]
        i += len(KNOTS[key]) - 1
    return out


def curves(effect, group):
    out = {}
    for key in KEYS:
        base = [np.interp(x, [p[0] for p in group[key]], [p[1] for p in group[key]]) if key in group else 1 for x in KNOTS[key]]
        y = [g * math.exp(SHRINK * e) for g, e in zip(base, effect[key])]
        out[key] = [[x, max(0.05, round(v / max(y), 2))] for x, v in zip(KNOTS[key], y)]
    return out


def main():
    release, names, wx, *finds = sys.argv[1:]
    names = json.load(open(names))
    on = weather(wx)
    frogs, everyone = nights(release, names)
    model = next(g for g in json.load(open(ROOT / 'data/scoring-model.json'))['groups'] if g['id'] == 'frogs')
    group = {f['key']: f['points'] for f in model['factors']}
    at = lambda pts, x: math.log(np.interp(x, [p[0] for p in pts], [p[1] for p in pts]))
    against = lambda c, v: sum(at(p, v[k]) - (at(group[k], v[k]) if k in group else 0) for k, p in c.items() if k in v)

    seen, total = collections.defaultdict(collections.Counter), collections.Counter()
    if finds:
        ids = {s['inatTaxonId']: s['id'] for s in json.load(open(ROOT / 'data/species.json'))['species'] if s['group'] == 'frogs'}
        for ms, taxa in json.load(open(finds[0]))['rows']:
            t = dt.datetime.fromtimestamp(ms / 1000, zoneinfo.ZoneInfo('Australia/Sydney'))
            if 2 < t.hour < 18:
                continue
            d = str((t - dt.timedelta(hours=9)).date())
            total[d] += 1
            for x in taxa:
                if x in ids:
                    seen[ids[x]][d] += 1
                    break
    result = {}
    for frog in sorted(frogs, key=lambda s: -sum(map(len, frogs[s].values()))):
        early = [d for d in everyone if d < TEST_FROM]
        if sum(len(frogs[frog].get(d, ())) for d in early) < MIN_NIGHTS:
            continue
        held = curves(response(frogs[frog], everyone, on, early), group)
        guild = next((g for g in model['guilds'] if frog in g['species']), None)
        now = {f['key']: f['points'] for f in guild['factors']} if guild else {}
        rec = {'nights': sum(map(len, frogs[frog].values())), 'curves': curves(response(frogs[frog], everyone, on, everyone), group)}
        for label, hits, tries in (('finds', seen[frog], total), ('frogid', {d: len(k) for d, k in frogs[frog].items()}, {d: len(k) for d, k in everyone.items()})):
            days = [d for d in tries if d >= TEST_FROM and on(d)]
            count = sum(hits.get(d, 0) for d in days)
            if count < 15:
                continue
            like = lambda c: fit([season(d) for d in days], [hits.get(d, 0) for d in days], [tries[d] for d in days], [against(c, on(d)) for d in days])[1]
            rec[label] = {'n': count, 'inFileNow': round(like(now) - like({}), 1), 'fromFrogid': round(like(held) - like({}), 1)}
        result[frog] = rec
        print(frog, json.dumps(rec), flush=True)


main()
