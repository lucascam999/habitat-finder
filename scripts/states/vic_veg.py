"""Make vic-evc.parquet, the vegetation file scripts/states/vic.py reads.

Victoria's own map of Ecological Vegetation Classes (EVCs) has no web service a
script may read. The national vegetation map (NVIS 7.0, CC BY 4.0) carries it
whole, shape for shape, in one 14 GB download that holds every state. This
keeps Victoria only, simplified to 4 m, as one file of about 300 MB.

The workflow vic-vegetation.yml runs it and puts the file on the habitat-data
release. Run it again only when a new NVIS comes out.

Usage: python3 -I scripts/states/vic_veg.py <folder with the .gdb> <out.parquet>
"""
import re, sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pyarrow as pa, pyarrow.parquet as pq
import pyogrio, shapely
from pyproj import Transformer

SHAPES, KEY = 'NVIS7_0_AUST_EXT_VIC', 'NVIS7_0_LUT_AUST_DETAIL'
STEP = 120000
SKIP = ('0990', '0969')  # no native vegetation
SMALL_M2, SIMPLIFY_M = 400, 4


def key(gdb):
    meta, _, _, cols = pyogrio.raw.read(gdb, layer=KEY, read_geometry=False)
    at = list(meta['fields']).index
    ids = [int(v) for v in cols[at('NVIS_ID')]]
    column = lambda name: dict(zip(ids, map(str, cols[at(name)])))
    # The last four digits of the source code are the EVC number.
    return {i: c[-4:] for i, c in column('SOURCE_CODE').items()}, column('SOURCE_DESCRIPTION'), column('MVS_NAME')


def part(job):
    gdb, skip, keep = job
    _, _, g, (ids,) = pyogrio.raw.read(gdb, layer=SHAPES, columns=['NVISDSC1'], skip_features=skip, max_features=STEP)
    want = np.isin(ids, keep)
    g, ids = shapely.force_2d(shapely.from_wkb(g[want])), ids[want]
    big = shapely.area(g) >= SMALL_M2
    g, ids = shapely.simplify(g[big], SIMPLIFY_M, preserve_topology=True), ids[big]
    to = Transformer.from_crs(9473, 4326, always_xy=True)
    g = shapely.transform(g, lambda c: np.column_stack(to.transform(c[:, 0], c[:, 1])))
    g = shapely.set_precision(g, 1e-6, mode='pointwise')
    return shapely.to_wkb(g), ids, shapely.bounds(g)


def main(gdb, out):
    code, name, mvs = key(gdb)
    keep = np.array([i for i, c in code.items() if c not in SKIP])
    total = pyogrio.read_info(gdb, layer=SHAPES)['features']
    with ProcessPoolExecutor(4) as pool: parts = list(pool.map(part, [(gdb, skip, keep) for skip in range(0, total, STEP)]))
    wkb, ids, box = (np.concatenate([p[i] for p in parts]) for i in range(3))
    # Neighbours sit together in the file, so a small box reads few row groups.
    x, y = (box[:, 0] + box[:, 2]) / 2, (box[:, 1] + box[:, 3]) / 2
    order = np.lexsort((((1 - np.arcsinh(np.tan(np.radians(y))) / np.pi) / 2 * 1024).astype(int), ((x + 180) / 360 * 1024).astype(int)))
    word = lambda f: pa.array([f(int(i)) for i in ids[order]]).dictionary_encode()
    table = pa.table({
        'g': pa.array(wkb[order], pa.binary()), 'evc': word(code.get),
        'name': word(lambda i: re.split(r' [-\u2013] ', name[i])[0].strip()), 'mvs': word(mvs.get),
        **{k: box[order, j].astype('f4') for j, k in enumerate(('x0', 'y0', 'x1', 'y1'))}
    })
    pq.write_table(table, out, compression='zstd', compression_level=9, row_group_size=20000)
    print(f'{table.num_rows} shapes written to {out}')
    if table.num_rows < 2000000: raise SystemExit('Far fewer shapes than the 2.09 million of NVIS 7.0: do not publish this')


if __name__ == '__main__':
    main(*sys.argv[1:3])
