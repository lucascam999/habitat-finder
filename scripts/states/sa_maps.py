"""Make the folder of South Australian map files scripts/states/sa.py reads.

The state's map servers turn away visits from outside Australia, but it offers
the same maps as whole-state downloads on data.sa.gov.au (CC BY 4.0). This
fetches those (about 360 MB) and keeps the columns the checks use, one parquet
file per map with each shape's box, so a small area reads quickly.

Usage: python3 -I scripts/states/sa_maps.py <out folder>
Needs pyogrio, pyarrow, pyproj and shapely. Run again to refresh the maps.
"""
import shutil, sys, tempfile, urllib.request
from pathlib import Path

import numpy as np
import pyarrow as pa, pyarrow.parquet as pq
import pyogrio, shapely
from pyproj import CRS, Transformer

PORTAL = 'https://www.dptiapps.com.au/dataportal'
# name: (download, shapefile inside it, columns kept)
MAPS = {
    'roads': (f'{PORTAL}/Roads_shp.zip', 'Roads_GDA2020.shp', ['name', 'roadtype', 'class', 'surface', 'status', 'ontype', 'roadusetyp']),
    'zones': (f'{PORTAL}/PDCodeZones_shp.zip', 'PDCodeZones_GDA2020.shp', ['name']),
    'landuse': (f'{PORTAL}/LandUseGeneralised2025_shp.zip', 'LandUseGeneralised2025_GDA2020.shp', ['descriptio']),
    'suburbs': (f'{PORTAL}/Suburbs_shp.zip', 'Suburbs_GDA2020.shp', ['suburb']),
    'epa': ('https://data.sa.gov.au/data/dataset/8fdb86ff-d3d1-4f9e-85a5-bed4080d5ee1/resource/6bbbb440-9f67-446d-b43f-776689cac8ea/download/topo_epa_activities.zip',
            'EPA_Activities.shp', ['ACTIVITY', 'LICENCE_NA', 'PR_LINK'])
}


def fetch(url, to):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'herp-data/0.1'}), timeout=300) as r, open(to, 'wb') as f:
        shutil.copyfileobj(r, f)


def convert(zipped, inside, columns, out):
    meta, _, wkb, cols = pyogrio.raw.read(f'/vsizip/{zipped}/{inside}', columns=columns)
    g = shapely.force_2d(shapely.from_wkb(wkb))
    crs = CRS.from_user_input(meta['crs'])
    if crs.is_projected:
        to = Transformer.from_crs(crs, 4326, always_xy=True)
        g = shapely.transform(g, lambda c: np.column_stack(to.transform(c[:, 0], c[:, 1])))
    good = ~(shapely.is_missing(g) | shapely.is_empty(g))
    box = shapely.bounds(g)
    order = np.lexsort((box[:, 0], np.floor(box[:, 1] * 10)))
    order = order[good[order]]
    # GDA2020 and the GPS datum differ by well under a metre here, so degrees are used as they are.
    table = pa.table({'g': pa.array(shapely.to_wkb(shapely.set_precision(g[order], 1e-6, mode='pointwise')), pa.binary()),
                      **{f: pa.array([None if v is None or v != v else v for v in c[order]]) for f, c in zip(meta['fields'], cols)},
                      **{k: box[order, j] for j, k in enumerate(('x0', 'y0', 'x1', 'y1'))}})
    pq.write_table(table, out, compression='zstd', row_group_size=5000)
    return table.num_rows


def main(out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for name, (url, inside, columns) in MAPS.items():
            zipped = Path(tmp) / f'{name}.zip'
            fetch(url, zipped)
            print(name, convert(zipped, inside, columns, out / f'{name}.parquet'), 'shapes', flush=True)
            zipped.unlink()


if __name__ == '__main__':
    main(sys.argv[1])
