#!/usr/bin/env python3
"""Rebuild data/species-ranges.json: the 0.2 degree squares (about 20 km) each
species has been recorded in, so Intel can list what lives near a start point.

  python3 -I scripts/species-ranges.py               every species
  python3 -I scripts/species-ranges.py <id> <id>     only these, the rest kept

Counts come from the Atlas of Living Australia (museum, survey and citizen
science records) since 1980. A square needs MIN_RECORDS, which drops most
stray pins. Squares are the size iNaturalist blurs threatened species to, so
nothing here is finer than what is already public.
"""
import concurrent.futures
import json
import math
import pathlib
import sys
import time
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'data' / 'species-ranges.json'
# South, north, west, east. A box for each part of the country the app has walks in.
BOXES = [
    (-35.8, -32.0001, 149.5, 152.9999),  # 200 km of Sydney and Mount Wilson (26 Dec)
    (-35.8, -32.0001, 147.8, 149.4999),  # its inland side
    (-32.0, -31.2001, 147.8, 151.5999),  # the same circle, inland
    (-32.0, -30.0001, 151.6, 153.5999),  # North coast, Crowdy Bay to Dorrigo (27 Dec)
    (-30.0, -29.0001, 151.6, 153.5999),  # North coast, Gibraltar Range and the Clarence (27 Dec)
    (-29.0, -27.8001, 152.2, 153.5999),  # Border Ranges, for Explore (27 Dec)
    (-27.8, -26.0001, 152.2, 153.5999),  # South-east Queensland: Tamborine, D'Aguilar and the Sunshine Coast hinterland (28 Dec)
    (-18.0, -16.0001, 145.0, 146.1999),  # Wet Tropics: Atherton Tablelands, Cairns and the Daintree (28 Dec)
    (-19.6, -18.0001, 145.8, 147.1999),  # Townsville, Paluma and Magnetic Island (28 Dec)
    (-21.6, -20.0001, 148.0, 149.3999),  # Eungella, Mackay and the Whitsundays (28 Dec)
    (-27.4, -26.4001, 151.2, 152.1999),  # Bunya Mountains (28 Dec)
    (-26.0, -25.6001, 152.8, 153.3999),  # Cooloola and Rainbow Beach (28 Dec)
    (-25.0, -24.4001, 150.6, 151.3999),  # Cania Gorge (28 Dec)
    (-24.4, -24.0001, 150.6, 151.3999),  # Kroombit Tops (28 Dec)
    (-25.2, -24.8001, 148.0, 148.3999),  # Carnarvon Gorge (28 Dec)
    (-24.0, -23.4001, 148.8, 149.3999),  # Blackdown Tableland (28 Dec)
    (-23.6, -23.0001, 150.2, 150.9999),  # Rockhampton (28 Dec)
    (-15.8, -15.2001, 145.0, 145.5999),  # Cooktown (28 Dec)
    (-17.4, -17.0001, 144.2, 144.7999),  # Chillagoe (28 Dec)
    (-25.6, -24.8001, 152.2, 153.1999),  # Woodgate and Hervey Bay (28 Dec)
    (-26.0, -25.4001, 151.8, 152.1999),  # Mount Walsh (28 Dec)
    (-20.6, -20.0001, 144.0, 144.7999),  # Porcupine Gorge (28 Dec)
    (-27.6, -27.0001, 150.8, 151.1999),  # Dalby and Lake Broadwater (28 Dec)
    (-26.0, -25.4001, 150.8, 151.3999),  # Auburn River (28 Dec)
    (-27.8, -27.4001, 151.4, 152.1999),  # Toowoomba (28 Dec)
    (-31.2, -29.8001, 148.4, 150.5999),  # Warrumbungles, Pilliga and Kaputar (27 Dec)
    (-29.6, -28.6001, 150.8, 151.5999),  # New England tablelands, inland side (27 Dec)
    (-29.0, -28.6001, 151.6, 152.1999),  # New England tablelands, Bald Rock and Boonoo Boonoo (27 Dec)
    (-37.2, -35.8001, 147.8, 148.9999),  # Snowy Mountains (27 Dec)
    (-35.8, -33.2001, 145.6, 147.7999),  # Riverina, Cocoparra to Weddin and The Rock (27 Dec)
    (-31.8, -30.8001, 141.6, 142.9999),  # Mutawintji (27 Dec)
    (-34.2, -33.2001, 142.4, 143.7999),  # Mungo (27 Dec)
    (-31.0, -30.0001, 145.2, 146.3999),  # Gundabooka (27 Dec)
    (-37.8, -35.8001, 149.0, 150.5999),  # South coast to Eden (27 Dec)
    (-36.2, -34.2001, 141.0, 142.9999),  # Victorian Mallee: Hattah, Murray-Sunset and Wyperfeld (27 Dec)
    (-36.8, -35.8001, 145.6, 147.1999),  # North-east Victoria: Warby Range, Chiltern and Beechworth (28 Dec)
    (-37.4, -35.8001, 143.4, 145.0999),  # Victoria's Goldfields: Terrick Terrick to Castlemaine (28 Dec)
    (-37.8, -36.2001, 141.4, 142.7999),  # Victoria: the Grampians, Mount Arapiles and Little Desert (28 Dec)
    (-38.1, -37.2001, 147.1, 148.2999), (-38.1, -37.2001, 148.3, 149.1999),
    (-38.1, -37.2001, 149.2, 150.0999),  # East Gippsland: Mitchell River to Mallacoota (28 Dec)
    (-38.0, -37.2001, 144.0, 146.1999),  # Ranges around Melbourne: Brisbane Ranges to Bunyip and Cathedral Range (28 Dec)
    (-39.0, -38.2001, 143.0, 144.3999),  # Otways: Anglesea to Moonlight Head (28 Dec)
    (-39.2, -38.8001, 146.2, 146.5999),  # Wilsons Promontory (28 Dec)
    (-38.6, -38.2001, 146.4, 146.7999),  # Tarra-Bulga (28 Dec)
    (-37.2, -36.8001, 146.6, 147.7999),  # Victorian Alps: Bogong High Plains and Hotham (28 Dec)
    (-38.0, -37.6001, 146.2, 146.5999),  # Baw Baw (28 Dec)
    (-38.6, -38.0001, 144.8, 145.5999),  # Mornington Peninsula and Western Port (28 Dec)
    (-35.8, -34.2001, 138.0, 139.3999),  # South Australia: Fleurieu, Adelaide Hills and Barossa (28 Dec)
    (-36.0, -34.0001, 139.4, 140.9999),  # South Australia: Riverland, Brookfield and the Mallee (28 Dec)
    (-36.2, -35.4001, 136.4, 137.9999),  # South Australia: Kangaroo Island (28 Dec)
    (-35.4, -34.0001, 135.0, 136.3999),  # South Australia: southern Eyre Peninsula (28 Dec)
    (-35.4, -34.0001, 136.8, 137.9999),  # South Australia: Yorke Peninsula (28 Dec)
    (-33.4, -32.0001, 137.8, 138.5999),  # South Australia: Telowie, Mount Remarkable and Quorn (28 Dec)
    (-33.2, -32.8001, 137.2, 137.7999),  # South Australia: Whyalla (28 Dec)
    (-30.8, -30.2001, 139.0, 139.3999),  # South Australia: Gammon Ranges (28 Dec)
    (-29.2, -28.6001, 134.6, 135.1999),  # South Australia: Coober Pedy (28 Dec)
    (-31.8, -31.2001, 138.2, 138.9999),  # South Australia: Wilpena and Ikara-Flinders Ranges (28 Dec)
    (-38.6, -37.8001, 140.8, 142.1999),  # South-west Victoria: Nelson to Budj Bim (28 Dec)
    (-33.2, -31.4001, 115.6, 117.3999),  # Western Australia: Perth Hills, Dryandra and Dwellingup (28 Dec)
    (-35.4, -33.2001, 114.8, 120.7999),  # Western Australia: Margaret River to Fitzgerald River (28 Dec)
    (-34.4, -33.4001, 120.8, 123.9999),  # Western Australia: Esperance to Cape Arid (28 Dec)
    (-16.0, -15.8001, 145.0, 145.5999),  # Bloomfield (28 Dec)
    (-15.8, -15.2001, 144.6, 144.9999),  # Battlecamp Road (28 Dec)
    (-16.8, -16.2001, 144.8, 144.9999),  # Hurricane Road, Mount Carbine (28 Dec)
    (-19.6, -18.0001, 145.4, 145.7999),  # Mount Fox and Kirrama (28 Dec)
    (-20.0, -19.6001, 146.6, 147.1999),  # South of Townsville (28 Dec)
    (-43.8, -40.4001, 144.4, 148.5999),  # Tasmania (28 Dec)
    (-30.6, -28.4001, 114.6, 116.1999),  # Western Australia: Lesueur, Geraldton and Coalseam (28 Dec)
    (-28.4, -27.0001, 113.8, 115.1999),  # Western Australia: Kalbarri (28 Dec)
    (-27.0, -25.2001, 113.0, 114.7999),  # Western Australia: Shark Bay (28 Dec)
    (-23.0, -21.6001, 113.4, 114.5999),  # Western Australia: Cape Range (28 Dec)
    (-23.2, -21.0001, 116.4, 119.1999),  # Western Australia: Karijini and Millstream (28 Dec)
    (-29.2, -28.2001, 143.6, 145.1999),  # Currawinya and Hungerford (28 Dec)
    (-23.0, -22.2001, 142.4, 143.5999),  # Bladensburg, Winton (28 Dec)
    (-37.6, -35.8001, 150.6, 151.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-37.6, -35.8001, 151.6, 153.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-36.8, -35.8001, 147.6, 147.7999),  # New South Wales, the rest of it (1 Jan 2027)
    (-36.6, -35.8001, 147.4, 147.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-36.4, -35.8001, 147.2, 147.3999),  # New South Wales, the rest of it (1 Jan 2027)
    (-36.2, -34.2001, 145.0, 145.1999),  # New South Wales, the rest of it (1 Jan 2027)
    (-36.2, -34.2001, 145.2, 145.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-35.8, -34.2001, 144.0, 144.9999),  # New South Wales, the rest of it (1 Jan 2027)
    (-35.8, -34.2001, 149.4, 149.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-35.8, -34.2001, 153.0, 153.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-35.6, -34.2001, 143.6, 143.9999),  # New South Wales, the rest of it (1 Jan 2027)
    (-35.4, -34.2001, 143.4, 143.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-35.2, -34.2001, 143.0, 143.3999),  # New South Wales, the rest of it (1 Jan 2027)
    (-34.2, -32.0001, 141.0, 142.3999),  # New South Wales, the rest of it (1 Jan 2027)
    (-34.2, -32.0001, 143.8, 145.1999),  # New South Wales, the rest of it (1 Jan 2027)
    (-34.2, -32.0001, 145.2, 145.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-34.2, -32.0001, 149.4, 149.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-34.2, -32.0001, 153.0, 153.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-33.2, -32.0001, 142.4, 143.3999),  # New South Wales, the rest of it (1 Jan 2027)
    (-33.2, -32.0001, 143.4, 143.7999),  # New South Wales, the rest of it (1 Jan 2027)
    (-33.2, -32.0001, 145.6, 146.9999),  # New South Wales, the rest of it (1 Jan 2027)
    (-33.2, -32.0001, 147.0, 147.7999),  # New South Wales, the rest of it (1 Jan 2027)
    (-32.0, -31.8001, 141.0, 143.3999),  # New South Wales, the rest of it (1 Jan 2027)
    (-32.0, -30.0001, 143.4, 145.1999),  # New South Wales, the rest of it (1 Jan 2027)
    (-32.0, -31.0001, 145.2, 146.9999),  # New South Wales, the rest of it (1 Jan 2027)
    (-32.0, -30.0001, 147.0, 147.7999),  # New South Wales, the rest of it (1 Jan 2027)
    (-31.8, -30.0001, 141.0, 141.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-31.8, -30.0001, 143.0, 143.3999),  # New South Wales, the rest of it (1 Jan 2027)
    (-31.2, -30.0001, 147.8, 148.3999),  # New South Wales, the rest of it (1 Jan 2027)
    (-31.2, -30.0001, 150.6, 151.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-31.0, -30.0001, 146.4, 146.9999),  # New South Wales, the rest of it (1 Jan 2027)
    (-30.8, -30.0001, 141.6, 142.9999),  # New South Wales, the rest of it (1 Jan 2027)
    (-30.0, -29.0001, 141.0, 143.3999),  # New South Wales, the rest of it (1 Jan 2027)
    (-30.0, -29.2001, 143.4, 145.1999),  # New South Wales, the rest of it (1 Jan 2027)
    (-30.0, -29.0001, 145.2, 146.9999),  # New South Wales, the rest of it (1 Jan 2027)
    (-30.0, -29.0001, 147.0, 148.3999),  # New South Wales, the rest of it (1 Jan 2027)
    (-30.0, -29.6001, 150.6, 151.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-29.8, -29.0001, 148.4, 149.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-29.8, -29.0001, 149.6, 150.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-29.6, -29.0001, 150.6, 150.7999),  # New South Wales, the rest of it (1 Jan 2027)
    (-29.2, -29.0001, 143.4, 143.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-29.0, -28.8001, 149.0, 149.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-29.0, -28.6001, 149.6, 150.7999),  # New South Wales, the rest of it (1 Jan 2027)
    (-28.6, -28.4001, 150.0, 151.5999),  # New South Wales, the rest of it (1 Jan 2027)
    (-28.6, -28.4001, 151.6, 152.1999),  # New South Wales, the rest of it (1 Jan 2027)
    (-28.4, -28.2001, 152.0, 152.1999),  # New South Wales, the rest of it (1 Jan 2027)
]
CELL = 0.2
MIN_RECORDS = 2
ASK = 25  # boxes in one question: the Atlas refuses a longer address
# Names the Atlas still files some of our species under.
ALSO = {
    'colletts-snake': ['Pseudechis collettii'],  # the Atlas spells it with a double i
    'spotted-thighed-frog': ['Litoria cyclorhyncha'], 'diamond-python': ['Morelia spilota'], 'whites-skink': ['Liopholis whitii'],
    'southern-stuttering-frog': ['Mixophyes balbus'], 'three-toed-earless-skink': ['Hemiergis decresiensis'],
    'screaming-tree-frog': ['Litoria dentata'], 'snake-eyed-skink': ['Cryptoblepharus virgatus'],
    'sudells-frog': ['Neobatrachus sudellae'],
    'ruddy-tree-frog': ['Litoria rubella'],
    'leaf-green-tree-frog': ['Litoria phyllochroa'],
    'scarlet-sided-banjo-frog': ['Limnodynastes terraereginae'],
    'sphagnum-frog': ['Philoria sphagnicolus'],
    'glandular-frog': ['Litoria subglandulosa'],
    'eastern-tree-dtella': ['Gehyra variegata'],
    'freckled-monitor': ['Varanus tristis'],
    'water-holding-frog': ['Cyclorana platycephalus'],
    'moss-froglet': ['Crinia nimba'],
    'ribbon-ctenotus': ['Ctenotus brooksi'], 'yellow-tailed-slider': ['Lerista xanthura'],
}
# West of the ranges a plain carpet python is the inland one (isInland in src/scoring/local.js).
INLAND = {'Morelia spilota': 'inland-carpet-python'}
# Names that mean another animal in the north: up there these belong to the species in ONLY_NORTH.
SOUTH_NAMES = {'Morelia spilota', 'Litoria dentata', 'Mixophyes balbus', 'Philoria sphagnicolus'}
# Northern species: the few names filed near Sydney are strays, pets or mix-ups (scripts/species-coverage/names.json).
NAMES = json.loads((ROOT / 'scripts' / 'species-coverage' / 'names.json').read_text())
ONLY_NORTH = set(NAMES['north']['species'])
# Some of them also live on the coast and ranges down to about Taree (names.json, middle).
MIDDLE = set(NAMES['middle']['species'])
MIDDLE_NAMES = set(NAMES['middle']['alias'])
# Far-north species: stray names of them further south are not a range (names.json, tropics).
TROPICS = set(NAMES['tropics']['species'])
TROPICS_SOUTH = NAMES['tropics']['south']
CARPET_NORTH = NAMES['tropics']['carpet']['north']
# South of the Murray in the Mallee (names.json, mallee).
MALLEE = NAMES['mallee']
# Lowland Victoria, where one old name means a different animal (names.json, lowlands).
LOWLANDS = NAMES['lowlands']['alias']
# White's Skink's old name still means the southern animal a little further east, to Cape Conran.
CONRAN = {'Liopholis whitii': 'southern-whites-skink'}
# The Otways, where one old name means a frog split off in 2023 (names.json, otways).
OTWAYS = NAMES['otways']['alias']
# South Australia, where several old names are real animals of their own (names.json, southAustralia).
SA = NAMES['southAustralia']
# Western Australia, the same way (names.json, westernAustralia).
WA = NAMES['westernAustralia']
# Tasmania, the same way (names.json, tasmania).
TAS = NAMES['tasmania']


def where(sp, boxes):
    """The Atlas search for one species in the given boxes, under every name it is filed as there."""
    names = [sp['scientificName']] + ALSO.get(sp['id'], [])
    if sp.get('family') == 'Pelodryadidae':  # split from Litoria in 2025; the Atlas has not moved
        names.append('Litoria ' + sp['scientificName'].split()[1])
    if sp['id'] in TROPICS:
        names += [n for n, i in NAMES['alias'].items() if i == sp['id']]
    if sp['id'] in ('coastal-carpet-python', 'inland-carpet-python', 'jungle-carpet-python'):
        names.append('Morelia spilota')
    parts = []
    for south, north, west, east in boxes:
        south = max(south, sp.get('nativeNorthOf', south))  # south of it they are strays
        east = min(east, sp.get('nativeWestOf', east))  # and past this line too
        if south >= north or west >= east:
            continue
        if sp['id'] in (TROPICS if south < TROPICS_SOUTH else NAMES['tropics']['notHere']):
            continue
        if south < CARPET_NORTH if sp['id'] == 'jungle-carpet-python' else south >= CARPET_NORTH and sp['id'] == 'coastal-carpet-python':
            continue
        if east < WA['west']:  # old names of an eastern animal mean the local one here
            if sp['id'] in WA['notHere'] or sp['id'] in SA['species'] and sp['id'] not in WA['alias'].values():
                continue
            alias = {**WA['alias'], **(WA['northAlias'] if south >= WA['north'] else {})}
            use = [n for n in names if alias.get(n, sp['id']) == sp['id']] + [n for n, i in alias.items() if i == sp['id'] and n not in names]
            if not use:
                continue
            listed = ' OR '.join(f'"{n}"' for n in use)
            parts.append(f'(species:({listed}) AND decimalLatitude:[{south} TO {north}] AND decimalLongitude:[{west} TO {east}])')
            continue
        if east > WA['reach'] and sp['id'] in WA['species']:
            continue
        in_tas = north < TAS['north']
        if sp['id'] in (TAS['notHere'] if in_tas else TAS['species']):
            continue
        in_sa = east < SA['west']
        if sp['id'] in (SA['notHere'] if in_sa else SA['species']):
            continue
        in_north = south >= -30
        in_mallee = north < -34.2 and east < 143.5
        if in_mallee and sp['id'] in MALLEE['notHere']:
            continue
        in_lowlands = in_tas or east < 145.2 or (north <= -37.2 and east < 148.3)
        lowland = LOWLANDS if in_lowlands else CONRAN if north <= -37.2 and east < 149.2 else {}
        if sp['id'] in LOWLANDS.values() and sp['id'] not in lowland.values():
            continue
        in_otways = north <= -38.2 and west >= 143 and east < 144.4
        if in_otways and sp['id'] == 'eastern-smooth-froglet':
            continue
        in_middle = not in_north and south >= -32 and west >= 151.6
        other = SOUTH_NAMES if in_north else MIDDLE_NAMES if in_middle else set()
        inland = south < TROPICS_SOUTH and east < (147 if north <= -37.2 else 149.5 if south < -32 else 151.6 if south < -29 else 148)
        if inland:
            south_only = other - set(INLAND) if sp['id'] not in ONLY_NORTH else set()
            use = [n for n in names if INLAND.get(n, sp['id']) == sp['id'] and n not in south_only]
        else:
            use = [n for n in names if (sp['id'] in ONLY_NORTH or sp['id'] == 'jungle-carpet-python' or n not in other) and INLAND.get(n) != sp['id']]
        if sp['id'] in ONLY_NORTH and not (in_north or (in_middle and sp['id'] in MIDDLE)):
            continue
        if in_mallee:
            use = [n for n in use if MALLEE['alias'].get(n, sp['id']) == sp['id']] + [n for n, i in MALLEE['alias'].items() if i == sp['id']]
        if lowland:
            use = [n for n in use if lowland.get(n, sp['id']) == sp['id']]
        if in_sa:
            use = [n for n in use if SA['alias'].get(n, sp['id']) == sp['id']] + [n for n, i in SA['alias'].items() if i == sp['id'] and n not in use]
        if in_otways:
            use += [n for n, i in OTWAYS.items() if i == sp['id']]
        if south >= TROPICS_SOUTH and west >= NAMES['tropics']['aliasFrom']:
            use += [n for n, i in NAMES['tropics']['alias'].items() if i == sp['id']]
        if not use:  # every name of it means another animal here
            continue
        listed = ' OR '.join(f'"{n}"' for n in use)
        parts.append(f'(species:({listed}) AND decimalLatitude:[{south} TO {north}] AND decimalLongitude:[{west} TO {east}])')
    return parts


def ask(sp, parts):
    params = [('q', ' OR '.join(parts)), ('fq', 'year:[1980 TO *]'),
              ('pageSize', 0), ('facets', 'point-0.1'), ('flimit', 10000)]
    url = 'https://api.ala.org.au/occurrences/occurrences/search?' + urllib.parse.urlencode(params)
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'species-ranges'})
            with urllib.request.urlopen(req, timeout=60) as res:
                found = json.load(res)
            break
        except OSError as err:
            if attempt == 4:
                raise SystemExit(f'{sp["id"]}: {err}')
            # 429 is the Atlas asking us to slow down: give it a proper rest.
            time.sleep((60 if getattr(err, 'code', 0) == 429 else 5) * (attempt + 1))
    return found


def cells(sp):
    parts = where(sp, BOXES)
    counts = {}
    for facet in (f for i in range(0, len(parts), ASK) for f in ask(sp, parts[i:i + ASK]).get('facetResults') or []):
        for f in facet['fieldResult']:
            try:
                lat, lng = (float(x) for x in f['label'].split(','))
            except ValueError:
                continue
            # Tenth-degree points can sit on a square's edge, so nudge before flooring.
            key = (math.floor((lat + 1e-6) / CELL), math.floor((lng + 1e-6) / CELL))
            counts[key] = counts.get(key, 0) + f['count']
    return {'id': sp['id'], 'squares': sorted([round(a * CELL, 1), round(b * CELL, 1)] for (a, b), n in counts.items() if n >= MIN_RECORDS)}


def main():
    species = [s for s in json.loads((ROOT / 'data' / 'species.json').read_text())['species'] if not s.get('escapee')]
    want = set(sys.argv[1:])
    kept = {r['id']: r for r in json.loads(OUT.read_text())['ranges']} if want else {}
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        rows = [r for r in pool.map(lambda s: cells(s) if not want or s['id'] in want else kept.get(s['id']), species) if r]
    lines = ',\n'.join('    ' + json.dumps(r) for r in rows)
    OUT.write_text('{\n  "schemaVersion": 1,\n  "ranges": [\n' + lines + '\n  ]\n}\n')
    print(f'{len(rows)} species, {sum(len(r["squares"]) for r in rows)} squares; none for {[r["id"] for r in rows if not r["squares"]]}')


if __name__ == '__main__':
    main()
