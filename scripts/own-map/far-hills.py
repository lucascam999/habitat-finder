"""Hill shape for further out: each zoom from 11 to 8 is the one before at half the size (README.md here).

Usage: python3 -I scripts/own-map/far-hills.py <workDir>

Reads <workDir>/shade/12_x_y.webp (heights.py) and writes 11_, 10_, 9_ and 8_ beside them.
Without these, hill shape was only there close in, and went out as the map was
zoomed out (Lucas, 28 Dec 2026).
"""
import re, sys
from multiprocessing import Pool
from pathlib import Path

import numpy as np
from PIL import Image

FLAT = 160  # flat ground in heights.py
KEEP = 1.18  # halving evens hills out, so they are made this much stronger again


def half(job):
    folder, z, x, y = job
    big = Image.new('L', (512, 512), FLAT)
    for a in (0, 1):
        for b in (0, 1):
            f = folder / f'{z + 1}_{x * 2 + a}_{y * 2 + b}.webp'
            if f.exists(): big.paste(Image.open(f).convert('L'), (a * 256, b * 256))
    grey = np.asarray(big.resize((256, 256), Image.BOX)).astype('float32')
    out = np.clip(FLAT + (grey - FLAT) * KEEP, 0, 255).round().astype('uint8')
    Image.fromarray(out).save(folder / f'{z}_{x}_{y}.webp', 'WEBP', quality=30, method=4)


def main(folder):
    for z in range(11, 7, -1):
        near = [tuple(map(int, m.groups())) for f in folder.iterdir() if (m := re.fullmatch(rf'{z + 1}_(\d+)_(\d+)\.webp', f.name))]
        jobs = sorted({(folder, z, x >> 1, y >> 1) for x, y in near})
        with Pool() as p: p.map(half, jobs, 32)
        print(f'zoom {z}: {len(jobs)} tiles, {sum((folder / f"{z}_{x}_{y}.webp").stat().st_size for _, _, x, y in jobs) / 1e6:.1f} MB')


if __name__ == '__main__': main(Path(sys.argv[1]) / 'shade')
