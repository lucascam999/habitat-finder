#!/usr/bin/env python3
"""Rebuild recorded.json: every frog and reptile the Atlas of Living Australia
holds records of, per 0.2 degree square (about 20 km), across the area the app
covers. tests/unit/species-coverage.test.js compares it with Intel.

  python3 -I scripts/species-coverage/fetch.py          every square again
  python3 -I scripts/species-coverage/fetch.py --new    only squares not in the file yet

When a spot goes in outside BOXES, add a box and run it with --new. Run the
whole thing now and then to pick up new records. Takes a few minutes.
"""
import concurrent.futures
import json
import pathlib
import sys
import time
import urllib.parse
import urllib.request

OUT = pathlib.Path(__file__).resolve().parent / 'recorded.json'
CELL = 0.2
# Tenths of a degree, so the edges stay exact: south, north, west, east.
BOXES = [
    (-358, -316, 1480, 1534),  # 200 km of Sydney and Mount Wilson
    (-290, -278, 1522, 1536),  # Border Ranges, for Explore
    (-376, -358, 1490, 1506),  # South coast to Eden
    (-316, -290, 1516, 1536),  # North coast, Port Macquarie to the Clarence
    (-324, -290, 1500, 1516),  # New England and the Liverpool Range, Nundle to Walcha
    (-340, -290, 1410, 1484),  # Western NSW, for the walks out to the border
    (-360, -340, 1410, 1492),  # the Riverina and South West Slopes
    (-290, -282, 1484, 1538),  # NSW along the Queensland line
    (-318, -298, 1484, 1506),  # Warrumbungles, Pilliga and Kaputar
    (-296, -290, 1508, 1516),  # New England tablelands, Torrington and Kwiambal
    (-290, -286, 1508, 1522),  # the same, up to the Queensland line
    (-372, -354, 1480, 1490),  # Snowy Mountains
    (-344, -338, 1458, 1466),  # Riverina, Cocoparra
    (-342, -336, 1476, 1480),  # Weddin Mountains, west side
    (-356, -350, 1468, 1476),  # The Rock and Livingstone
    (-316, -310, 1418, 1428),  # Mutawintji
    (-340, -334, 1426, 1436),  # Mungo
    (-310, -302, 1454, 1462),  # Gundabooka
    (-296, -290, 1494, 1500),  # Midkin, by Moree
    (-298, -290, 1484, 1494),  # Lightning Ridge to Collarenebri (2 Jan)
    (-292, -288, 1408, 1410),  # Cameron Corner, just over the line
    (-350, -344, 1420, 1426),  # Victoria: Hattah-Kulkyne
    (-354, -348, 1414, 1420),  # Victoria: Murray-Sunset, Pink Lakes
    (-360, -352, 1418, 1424),  # Victoria: Wyperfeld
    (-278, -262, 1524, 1536),  # South-east Queensland: Tamborine, D'Aguilar and the Sunshine Coast hinterland
    (-180, -160, 1450, 1462),  # Wet Tropics: Cairns, the Tablelands and the Daintree
    (-366, -360, 1460, 1470),  # Victoria: Warby Range, Chiltern and Beechworth
    (-372, -360, 1436, 1449),  # Victoria: the Goldfields, Terrick Terrick to Castlemaine
    (-382, -372, 1482, 1502),  # Victoria: Cape Conran to Mallacoota
    (-380, -374, 1470, 1476),  # Victoria: Mitchell River
    (-384, -364, 1452, 1480),  # Victoria: Lake Eildon, the high country, Walhalla and Macalister (29 Dec)
    (-380, -364, 1422, 1442),  # Victoria: the Pyrenees and Mount Cole (29 Dec)
    (-384, -368, 1476, 1502),  # Victoria: East Gippsland forests up to the border (29 Dec)
    (-378, -366, 1418, 1428),  # Victoria: the Grampians and Mount Arapiles
    (-368, -362, 1414, 1424),  # Victoria: Little Desert
    (-196, -186, 1460, 1472),  # Townsville, Paluma and Magnetic Island
    (-380, -372, 1440, 1448),  # Victoria: Brisbane Ranges, Werribee Gorge, Lerderderg
    (-382, -372, 1450, 1462),  # Victoria: Dandenongs, Warrandyte, Kinglake, Bunyip, Cathedral Range
    (-216, -200, 1480, 1494),  # Eungella, Mackay and the Whitsundays
    (-274, -264, 1512, 1522),  # Bunya Mountains
    (-262, -258, 1528, 1534),  # Cooloola and Rainbow Beach (28 Dec)
    (-250, -244, 1506, 1514),  # Cania Gorge
    (-244, -240, 1506, 1514),  # Kroombit Tops (28 Dec)
    (-252, -248, 1480, 1484),  # Carnarvon Gorge
    (-240, -234, 1488, 1494),  # Blackdown Tableland
    (-236, -230, 1502, 1510),  # Rockhampton
    (-158, -152, 1450, 1456),  # Cooktown
    (-160, -158, 1450, 1456),  # Bloomfield
    (-158, -152, 1446, 1450),  # Battlecamp Road, west of Cooktown
    (-168, -164, 1448, 1450),  # Hurricane Road, Mount Carbine
    (-190, -180, 1456, 1462),  # Kirrama, Mount Fox and Ingham
    (-196, -186, 1456, 1460),  # Ewan road, west of Paluma
    (-200, -196, 1464, 1472),  # South of Townsville
    (-256, -248, 1524, 1532),  # Woodgate and Hervey Bay
    (-206, -200, 1440, 1448),  # Porcupine Gorge
    (-260, -254, 1518, 1524),  # Mount Walsh
    (-278, -270, 1508, 1514),  # Lake Broadwater
    (-260, -254, 1508, 1514),  # Auburn River
    (-290, -284, 1442, 1450),  # Currawinya and Hungerford (28 Dec)
    (-228, -222, 1428, 1434),  # Bladensburg, Winton (28 Dec)
    (-188, -182, 1454, 1460),  # Wallaman Falls
    (-174, -170, 1442, 1448),  # Chillagoe
    (-278, -272, 1514, 1524),  # Toowoomba
    (-392, -382, 1430, 1444),  # Otways: Anglesea to Moonlight Head (28 Dec)
    (-392, -388, 1460, 1466),  # Victoria: Wilsons Promontory
    (-386, -382, 1464, 1468),  # Victoria: Tarra-Bulga
    (-372, -366, 1466, 1476),  # Victoria: Mount Buffalo, Bogong High Plains and Hotham
    (-380, -376, 1462, 1466),  # Victoria: Baw Baw
    (-386, -382, 1448, 1456),  # Victoria: Mornington Peninsula and Western Port
    (-386, -380, 1408, 1420),  # South-west Victoria: Nelson, Cape Nelson and Budj Bim
    (-384, -382, 1446, 1448),  # Victoria: Point Nepean
    (-376, -374, 1480, 1482),  # Victoria: Buchan
    (-358, -342, 1380, 1394),  # South Australia: Fleurieu, Adelaide Hills and Barossa (28 Dec)
    (-332, -322, 1378, 1386),  # South Australia: Telowie, Mount Remarkable and Quorn
    (-318, -312, 1382, 1390),  # South Australia: Wilpena and Ikara-Flinders Ranges
    (-354, -350, 1390, 1394),  # South Australia: Monarto and Ferries-McDonald mallee
    (-346, -342, 1394, 1398),  # South Australia: Brookfield
    (-346, -342, 1404, 1408),  # South Australia: Katarapko, Riverland
    (-360, -350, 1406, 1410),  # South Australia: Karte and Ngarkat
    (-362, -356, 1364, 1370),  # South Australia: western Kangaroo Island
    (-354, -350, 1368, 1370),  # South Australia: Innes, Yorke Peninsula
    (-350, -346, 1356, 1360),  # South Australia: Lincoln
    (-348, -344, 1352, 1356),  # South Australia: Coffin Bay
    (-332, -328, 1374, 1378),  # South Australia: Whyalla
    (-308, -302, 1390, 1394),  # South Australia: northern Flinders and Gammon Ranges
    (-292, -286, 1346, 1352),  # South Australia: Coober Pedy
    (-366, -358, 1394, 1402),  # South Australia: the Coorong
    (-376, -368, 1394, 1402),  # South Australia: Robe and Little Dip
    (-376, -366, 1402, 1410),  # South Australia: Naracoorte and Bool Lagoon
    (-382, -376, 1404, 1410),  # South Australia: Mount Gambier
    (-332, -316, 1156, 1174),  # Perth Hills, Dwellingup and Dryandra
    (-318, -312, 1154, 1162),  # Western Australia: Yanchep
    (-346, -332, 1148, 1164),  # Western Australia: Wellington, Margaret River and Boranup
    (-354, -340, 1160, 1188),  # Western Australia: Shannon, Walpole, Denmark, Albany and the Stirling Range
    (-344, -334, 1194, 1216),  # Western Australia: Stokes and Fitzgerald River
    (-342, -334, 1216, 1234),  # Western Australia: Esperance, Cape Le Grand and Cape Arid
    (-438, -404, 1444, 1486),  # Tasmania
    (-304, -298, 1150, 1156),  # Western Australia: Lesueur
    (-280, -274, 1140, 1148),  # Western Australia: Kalbarri
    (-292, -286, 1152, 1158),  # Western Australia: Coalseam
    (-262, -254, 1134, 1142),  # Western Australia: Shark Bay
    (-226, -216, 1136, 1144),  # Western Australia: Cape Range
    (-230, -220, 1178, 1188),  # Western Australia: Karijini
    (-218, -210, 1166, 1174),  # Western Australia: Millstream
]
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
    keys = [(a / 10, b / 10) for south, north, west, east in BOXES for a in range(south, north, 2) for b in range(west, east, 2)]
    kept = json.loads(OUT.read_text())['squares'] if '--new' in sys.argv else []
    have = {tuple(r['square']) for r in kept}
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        rows = kept + [{'square': list(k), 'species': dict(sorted(v.items()))} for k, v in pool.map(square, [k for k in keys if k not in have])]
    lines = ',\n'.join('    ' + json.dumps(r) for r in rows)
    OUT.write_text(f'{{\n  "source": "https://api.ala.org.au/",\n  "checked": "{time.strftime("%Y-%m-%d")}",\n  "squares": [\n{lines}\n  ]\n}}\n')
    print(len(rows), 'squares,', len({n for r in rows for n in r['species']}), 'names')


if __name__ == '__main__':
    main()
