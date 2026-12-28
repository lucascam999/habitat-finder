"""Make the folder of OpenStreetMap files scripts/states/osm.py reads.

For a state whose own road, creek and planning maps may not be shown to the
public or read by a script. Takes the state's OpenStreetMap file (ODbL 1.0) from
openstreetmap.fr and keeps what the checks use, one parquet file per kind with
each shape's box, so a small area reads quickly.

Usage: python3 -I scripts/states/osm_maps.py <out folder> <state, such as WA> [state ...]
Writes <out folder>/<state>/{roads,streams,places}.parquet. Needs pyogrio, pyarrow
and shapely. Run again to refresh the maps.
"""
import os, shutil, sys, tempfile, urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
os.environ.update(OSM_CONFIG_FILE=str(HERE / 'osmconf.ini'), OGR_INTERLEAVED_READING='YES')
import numpy as np
import pyarrow as pa, pyarrow.parquet as pq
import pyogrio, shapely

FILES = 'https://download.openstreetmap.fr/extracts/oceania/australia'
STATES = {'WA': 'western_australia', 'NT': 'northern_territory', 'TAS': 'tasmania'}
# What is kept: (kind of shape, which ones, columns)
KEEP = {
    'roads': ('lines', 'highway IS NOT NULL', ['osm_id', 'name', 'highway', 'surface', 'access', 'foot', 'motor_vehicle', '4wd_only', 'tracktype', 'service']),
    'streams': ('lines', "waterway IN ('stream','river','drain','ditch','canal','tidal_channel')", ['osm_id', 'name', 'waterway', 'intermittent', 'tidal']),
    'places': ('multipolygons', 'landuse IS NOT NULL OR leisure IS NOT NULL OR natural IS NOT NULL OR man_made IS NOT NULL OR golf IS NOT NULL',
               ['osm_id', 'osm_way_id', 'name', 'landuse', 'leisure', 'natural', 'water', 'wetland', 'intermittent', 'tidal', 'salt', 'man_made', 'access', 'golf', 'leaf_type', 'operator']),
    'falls': ('points', "waterway = 'waterfall' OR natural = 'waterfall'", ['osm_id', 'name'])
}


def convert(source, layer, where, columns, out):
    meta, _, wkb, cols = pyogrio.raw.read(source, layer=layer, where=where, columns=columns)
    g = shapely.force_2d(shapely.from_wkb(wkb))
    good = ~(shapely.is_missing(g) | shapely.is_empty(g))
    box = shapely.bounds(g)
    order = np.lexsort((box[:, 0], np.floor(box[:, 1] * 10)))
    order = order[good[order]]
    table = pa.table({'g': pa.array(shapely.to_wkb(g[order]), pa.binary()), **{f: pa.array([None if v is None else str(v) for v in c[order]]) for f, c in zip(meta['fields'], cols)},
                      **{k: box[order, j] for j, k in enumerate(('x0', 'y0', 'x1', 'y1'))}})
    pq.write_table(table, out, compression='zstd', row_group_size=5000)
    return table.num_rows


def main(out, states):
    for state in states:
        folder = Path(out) / state
        folder.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / f'{state}.osm.pbf'
            with urllib.request.urlopen(urllib.request.Request(f'{FILES}/{STATES[state]}-latest.osm.pbf', headers={'User-Agent': 'herp-data/0.1'}), timeout=300) as r, open(file, 'wb') as f:
                shutil.copyfileobj(r, f)
            for name, (layer, where, columns) in KEEP.items():
                print(state, name, convert(file, layer, where, columns, folder / f'{name}.parquet'), flush=True)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2:] or list(STATES))
