#!/usr/bin/env python3
"""Does the day's weather say anything about night snakes and geckos that the
evening's temperature does not? Picks the side of the ideal weather chart.

  python3 -I scripts/fit-day-heat.py <day-cache.json> <night-counts.json> <out.json>

day-cache.json: the cache scripts/fit-day-weather.mjs writes (hourly weather in
UTC and iNaturalist records of everything, "effort"). night-counts.json:
{group: iNaturalist hourly histogram for the same box}. Diamond Python and the
other night snakes go in apart: pooled, the python speaks for all of them.

One row per evening: the group's share of records timed 7pm to midnight, with
season (2 harmonics), a year trend and evening temperature held constant. Each
extra condition is judged on years its fit never saw. Write-up:
docs/research/scoring-model.md, "Ideal weather chart".
"""
import datetime as dt
import json
import sys
from zoneinfo import ZoneInfo

import numpy as np

SYDNEY = ZoneInfo("Australia/Sydney")
RIDGE = 0.1


def local(iso):
    return dt.datetime.fromisoformat(iso.replace("Z", "")).replace(tzinfo=dt.timezone.utc).astimezone(SYDNEY)


def by_evening(hist):
    out = {}
    for iso, n in hist.items():
        t = local(iso)
        if t.hour >= 19:
            out[t.date()] = out.get(t.date(), 0) + n
    return out


def evenings(cache):
    hourly = cache["wx"]["hourly"]
    at = {(t.date(), t.hour): i for i, t in enumerate(map(local, hourly["time"]))}

    def read(key, day, hours):
        vals = [hourly[key][at[(day, h)]] for h in hours if (day, h) in at]
        return np.array([v for v in vals if v is not None], float)

    rows = []
    for day, effort in by_evening(cache["hist"]["effort"]).items():
        temp = read("temperature_2m", day, (20, 21, 22))
        light = read("temperature_2m", day, range(8, 20))
        if effort < 5 or len(temp) < 3 or not len(light):
            continue
        rows.append({
            "date": day, "effort": effort, "temp": temp.mean(), "dayMax": light.max(),
            # Rain is given for the hour before each label.
            "rain": read("precipitation", day, (21, 22, 23)).max(),
            "wind": read("wind_speed_10m", day, (20, 21, 22)).max(),
            "cloud": read("cloud_cover", day, range(8, 18)).mean(),
        })
    return rows


def fit(x, y, n):
    beta = np.zeros(x.shape[1])
    ridge = np.eye(x.shape[1]) * RIDGE
    for _ in range(60):
        mu = 1 / (1 + np.exp(-x @ beta))
        info = x.T * (n * mu * (1 - mu)) @ x + ridge
        step = np.linalg.solve(info, x.T @ (y - n * mu) - ridge @ beta)
        beta += np.clip(step, -2, 2)
        if abs(step).max() < 1e-7:
            break
    return beta, np.linalg.inv(info)


def left_out(x, y, n, years):
    """Deviance of each year under a fit to all the others."""
    out = []
    for year in sorted(set(years)):
        test = years == year
        beta, _ = fit(x[~test], y[~test], n[~test])
        eta = x[test] @ beta
        out.append(-2 * (y[test] * eta - n[test] * np.logaddexp(0, eta)).sum())
    return np.array(out)


def main(cache_path, counts_path, out_path):
    with open(cache_path) as f:
        rows = evenings(json.load(f))
    with open(counts_path) as f:
        counts = {g: by_evening(h) for g, h in json.load(f).items()}
    col = lambda key: np.array([r[key] for r in rows], float)
    years = np.array([r["date"].year for r in rows])
    a = np.array([2 * np.pi * r["date"].timetuple().tm_yday / 365.25 for r in rows])
    season = [np.ones(len(a)), np.sin(a), np.cos(a), np.sin(2 * a), np.cos(2 * a), (years - 2021) / 5]
    edges = [12, 14, 16, 18, 20, 22, 24]
    bins = [(np.digitize(col("temp"), edges) == k + 1).astype(float) for k in range(len(edges))]
    warm = (col("temp") - 20) / 10
    # Evening temperature held constant two ways, so the answer doesn't hang on one.
    bases = {"temperature in 2 C bins": np.stack(season + bins, 1), "smooth temperature": np.stack(season + bins + [warm, warm**2], 1)}
    extras = {
        "dayMax, per 10 C past 24 C": np.clip(col("dayMax") - 24, 0, 12) / 10,
        "any rain falling": (col("rain") >= 0.2).astype(float),
        "rain of 3 mm an hour or more": np.minimum(col("rain"), 3) / 3,
        "wind at 25 km/h against 5": np.clip(col("wind") - 5, 0, 20) / 20,
        "full cloud by day against 60%": np.maximum(col("cloud") - 60, 0) / 40,
    }
    result = {"evenings": len(rows), "years": len(set(years)), "groups": {}}
    n = col("effort")
    for group, seen in counts.items():
        y = np.array([min(seen.get(r["date"], 0), r["effort"]) for r in rows], float)
        out = result["groups"][group] = {"records": int(y.sum())}
        for held, base in bases.items():
            before = left_out(base, y, n, years)
            out[held] = {}
            for label, extra in extras.items():
                x = np.column_stack([base, extra])
                gain = before - left_out(x, y, n, years)
                beta, cov = fit(x, y, n)
                lo, mid, hi = np.exp(beta[-1] + np.array([-1.96, 0, 1.96]) * np.sqrt(cov[-1, -1]))
                out[held][label] = {"times": round(mid, 2), "low": round(lo, 2), "high": round(hi, 2), "leftOutGain": round(gain.sum(), 1), "yearsBetter": int((gain > 0).sum())}
    with open(out_path, "w") as f:
        json.dump(result, f, indent=2)
        f.write("\n")


if __name__ == "__main__":
    main(*sys.argv[1:4])
