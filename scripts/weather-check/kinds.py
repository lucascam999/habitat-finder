"""Which kind of place each station is in, so the check can judge them apart. Run once, and again when stations.json changes.

  python3 -I kinds.py <koppen_geiger_0p1.tif> <ne_10m_coastline.geojson>   adds the kind to stations.json

The climate is Beck and others' map for 1991 to 2020 (https://doi.org/10.1038/s41597-023-02549-6, file
1991_2020/koppen_geiger_0p1.tif at https://figshare.com/articles/dataset/21789074), the coast is
Natural Earth's (https://www.naturalearthdata.com). Needs numpy and pillow.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HILLS = 600  # metres, judgement call: 43 stations are above it
COAST_KM = 25  # judgement call: about as far as a sea breeze matters most days


def climate(grid, lat, lng):
    """tropics, dry or mild, from the nearest land square."""
    step = 360 / grid.shape[1]
    y, x = int((90 - lat) / step), int((lng + 180) / step)
    for r in range(8):
        near = [(j * j + i * i, int(grid[y + j, x + i])) for j in range(-r, r + 1) for i in range(-r, r + 1) if grid[y + j, x + i]]
        if near:
            k = min(near)[1]
            return 'Tropics' if k <= 3 else 'Dry country' if k <= 7 else 'mild'
    return 'mild'


def main(tif, coast):
    here = Path(__file__).resolve().parent / 'stations.json'
    grid = np.asarray(Image.open(tif))
    shore = []
    for f in json.loads(Path(coast).read_text())['features']:
        p = np.array(f['geometry']['coordinates'], float)[:, :2]
        for a, b in zip(p[:-1], p[1:]):
            if 110 < a[0] < 156 and -45 < a[1] < -8:
                shore.append(a + (b - a) * np.linspace(0, 1, 2 + int(np.hypot(*(b - a)) / 0.02))[:, None])
    shore = np.concatenate(shore)
    rows = []
    for s in json.loads(here.read_text()):
        sid, lat, lng, height, state = s[:5]
        kind = 'Mountains' if height >= HILLS else climate(grid, lat, lng)
        if kind == 'mild':
            km = 111.2 * np.hypot(shore[:, 1] - lat, (shore[:, 0] - lng) * np.cos(np.radians(lat))).min()
            kind = 'Coast' if km < COAST_KM else 'Inland'
        rows.append([sid, lat, lng, height, state, kind])
    here.write_text('[\n' + ',\n'.join(json.dumps(r) for r in rows) + '\n]\n')
    for k in sorted({r[5] for r in rows}):
        print(k, sum(r[5] == k for r in rows))


if __name__ == '__main__':
    main(*sys.argv[1:3])
