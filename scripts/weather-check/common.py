"""Shared by the weather check: the stations, the models, and how files are kept. What it is for is at the top of report.py."""
import csv
import gzip
import json
import math
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'forecast'))

# Name in the files, name in Open-Meteo's bucket. The first five are in the app's forecast.
MODELS = {
    'ECMWF': 'ecmwf_ifs', 'ICON': 'dwd_icon_global_native', 'UK': 'ukmo_global_deterministic_10km',
    'AICON': 'dwd_aicon_global_native', 'AIFS': 'ecmwf_aifs025_single',
    'GFS': 'ncep_gfs013', 'GEM': 'cmc_gem_gdps_15km', 'ARPEGE': 'meteofrance_arpege_world025',
}
QUANTITIES = ['temp', 'humid', 'wind', 'gust']
# Parts of a day by the sun, so the same everywhere: evening is about 8 to 11pm daylight saving time.
# Afternoon takes in 4pm by the sun: half the stations report only every 6 hours, and in the east that is their one afternoon reading.
PARTS = {'evening': range(19, 23), 'afternoon': range(12, 17), 'late': range(17, 19)}
LEADS = [1, 3]  # days ahead
KEEP_DAYS = 400
GUSTY = 40  # the app's safety limit, km/h
LIGHT = 22  # with a steady wind this light, gusts that strong are very unlikely


def stations():
    """Id, lat, lng, height in metres, state, kind of place (kinds.py)."""
    return json.loads((HERE / 'stations.json').read_text())


def read_rows(path):
    with gzip.open(path, 'rt') as f:
        return list(csv.reader(f))


def write_rows(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    # No time in the file, so the same rows make the same file.
    with open(path, 'wb') as raw, gzip.GzipFile(fileobj=raw, mode='wb', mtime=0) as z:
        z.write('\n'.join(','.join(r) for r in rows).encode())


def number(text):
    return float(text) if text else math.nan


def text(x, digits=1):
    return f'{x:.{digits}f}' if x is not None and math.isfinite(x) else ''


def drop_old(folder):
    """A rolling year or so is enough to see every season."""
    for old in sorted(folder.glob('*.csv.gz'))[:-KEEP_DAYS]:
        old.unlink()
