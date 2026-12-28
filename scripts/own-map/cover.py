"""Which map tiles are inside a filled state, for scripts/own-map/bundle.mjs.

Usage: python3 -I scripts/own-map/cover.py <workDir>

Writes <workDir>/cover.json: { "10": {"in": ["x_y"], "out": [...]}, "12": ... }.
`in` tiles touch a state marked `filled` in src/states.js: the map has every
one of them, even with nothing on it, so the app can tell empty country from
country we have no map of. `out` tiles touch only the other states.
"""
import json, re, sys
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[2]


def filled():
    js = (ROOT / 'src/states.js').read_text()
    return [k for k, body in re.findall(r'^  ([A-Z]+): \{(.*?)(?=^  [A-Z]+: \{|^\};)', js, re.S | re.M) if 'filled: true' in body]


def tiles(z, area):
    n = 2 ** z
    lat = lambda y: np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * y / n))))
    row = lambda v: int((1 - np.arcsinh(np.tan(np.radians(v))) / np.pi) / 2 * n)
    w, s, e, t = area.bounds
    x, y = np.meshgrid(np.arange(int((w + 180) / 360 * n), int((e + 180) / 360 * n) + 1), np.arange(row(t), row(s) + 1))
    x, y = x.ravel(), y.ravel()
    boxes = shapely.box(x / n * 360 - 180, lat(y + 1), (x + 1) / n * 360 - 180, lat(y))
    shapely.prepare(area)
    hit = shapely.intersects(area, boxes)
    return {f'{a}_{b}' for a, b in zip(x[hit], y[hit])}


def main(work):
    states = json.loads((ROOT / 'scripts/states/borders.json').read_text())['states']
    have = filled()
    ours = shapely.clip_by_rect(shapely.union_all([shape(states[k]) for k in have]), 100, -45, 155, -9)  # not Lord Howe Island: build.sh
    rest = shapely.union_all([shape(v) for k, v in states.items() if k not in have]) if len(have) < len(states) else None
    out = {}
    for z in (10, 12):
        mine = tiles(z, ours)
        out[z] = {'in': sorted(mine), 'out': sorted(tiles(z, rest) - mine) if rest else []}
        print(z, len(out[z]['in']), len(out[z]['out']))
    (work / 'cover.json').write_text(json.dumps(out))


if __name__ == '__main__': main(Path(sys.argv[1]))
