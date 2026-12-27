#!/usr/bin/env python3
"""Small copies of the photos a downloaded state carries, kept in a folder that
the workflow pack-photos.yml stores as a release file. Only what is missing is
fetched, and photos no longer used are dropped.

Species ID photos: iNaturalist's 500 px size, saved as WebP. A licence that
allows no changes (ND) keeps iNaturalist's own file, byte for byte.
Explore photos: the app's own files in data/explore, saved as WebP the same way.
Every photo keeps the credit and licence the app already shows with it.

Usage: python3 -I scripts/packs/photos.py <folder>
"""
import io
import json
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[2]
BUCKET = 'https://inaturalist-open-data.s3.amazonaws.com/photos'
QUALITY = 62  # judgement call: checked by eye against the 500 px originals
EXPLORE_PX = 800


def get(url):
    for wait in (1, 4, None):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'field-app-photo-copy/1.0'})
            with urllib.request.urlopen(req, timeout=30) as res:
                return res.read()
        except (urllib.error.URLError, TimeoutError):
            if wait is None:
                raise
            time.sleep(wait)


def webp(data, longest=None):
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert('RGB')
    if longest:
        im.thumbnail((longest, longest), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, 'WEBP', quality=QUALITY, method=6)
    return out.getvalue()


def id_photo(out, photo):
    keep = 'nd' in photo['licence'].split('-')
    ext = photo['ext'].lower() if keep else 'webp'
    file = out / 'id' / f"{photo['photoId']}.{ext}"
    if not file.exists():
        data = get(f"{BUCKET}/{photo['photoId']}/medium.{photo['ext']}")
        file.write_bytes(data if keep else webp(data))
    return file


def explore_photo(out, src):
    file = out / 'explore' / f'{src.stem}.webp'
    if not file.exists():
        file.write_bytes(webp(src.read_bytes(), EXPLORE_PX))
    return file


def main(folder):
    out = Path(folder)
    for d in ('id', 'explore'):
        (out / d).mkdir(parents=True, exist_ok=True)
    species = json.loads((ROOT / 'data/species-photos.json').read_text())['photos']
    jobs = [(id_photo, p) for s in species for p in s['photos']]
    jobs += [(explore_photo, f) for f in sorted((ROOT / 'data/explore').glob('*.jpg'))]
    used, failed = set(), []

    def run(job):
        fn, arg = job
        try:
            used.add(fn(out, arg))
        except Exception as err:  # one bad photo must not stop the rest
            failed.append(f'{arg}: {err}')

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(run, jobs))
    # Only tidy up after a clean run: a photo that failed to load is still wanted.
    if not failed:
        for f in [*out.glob('id/*'), *out.glob('explore/*')]:
            if f not in used:
                f.unlink()
    for d in ('id', 'explore'):
        files = list((out / d).iterdir())
        print(f"{d}: {len(files)} photos, {sum(f.stat().st_size for f in files) / 1e6:.1f} MB")
    for line in failed:
        print('failed:', line, file=sys.stderr)
    return 1 if len(failed) > len(jobs) * 0.02 else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1]))
