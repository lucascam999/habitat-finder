#!/usr/bin/env python3
"""Rebuild recorded.json: every frog and reptile the Atlas of Living Australia
holds records of, per 0.2 degree square (about 20 km), across the area the app
covers. tests/unit/species-coverage.test.js compares it with Intel.

  python3 -I scripts/species-coverage/fetch.py

Run it again when a spot goes in outside BOX (widen BOX first), or now and
then to pick up new records. Takes a few minutes.
"""
import concurrent.futures
import json
import pathlib
import time
import urllib.parse
import urllib.request

OUT = pathlib.Path(__file__).resolve().parent / 'recorded.json'
CELL = 0.2
# Tenths of a degree, so the edges stay exact.
BOX = {'south': -348, 'north': -322, 'west': 1490, 'east': 1526}
MIN_RECORDS = 2


def square(key):
    lat, lng = key
    params = [('q', 'class:(Amphibia OR Reptilia)'), ('fq', 'year:[1980 TO *]'),
              ('fq', f'decimalLatitude:[{lat} TO {round(lat + CELL - 1e-6, 6)}]'),
              ('fq', f'decimalLongitude:[{lng} TO {round(lng + CELL - 1e-6, 6)}]'),
              ('pageSize', 0), ('facets', 'species'), ('flimit', 500)]
    url = 'https://api.ala.org.au/occurrences/occurrences/search?' + urllib.parse.urlencode(params)
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'species-coverage'})
            with urllib.request.urlopen(req, timeout=60) as res:
                found = json.load(res)
            break
        except OSError as err:
            if attempt == 4:
                raise SystemExit(f'{key}: {err}')
            time.sleep(15 * (attempt + 1))  # the Atlas limits how fast it can be asked
    rows = [f for facet in found.get('facetResults') or [] for f in facet['fieldResult']]
    return key, {f['label']: f['count'] for f in rows if f['count'] >= MIN_RECORDS and ' ' in f['label'] and f['label'] != 'Not supplied'}


def main():
    keys = [(a / 10, b / 10) for a in range(BOX['south'], BOX['north'], 2) for b in range(BOX['west'], BOX['east'], 2)]
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        rows = [{'square': list(k), 'species': dict(sorted(v.items()))} for k, v in pool.map(square, keys)]
    lines = ',\n'.join('    ' + json.dumps(r) for r in rows)
    OUT.write_text(f'{{\n  "source": "https://api.ala.org.au/",\n  "checked": "{time.strftime("%Y-%m-%d")}",\n  "squares": [\n{lines}\n  ]\n}}\n')
    print(len(rows), 'squares,', len({n for r in rows for n in r['species']}), 'names')


if __name__ == '__main__':
    main()
