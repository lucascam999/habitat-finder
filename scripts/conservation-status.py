#!/usr/bin/env python3
"""Threatened status of every species, from the official lists.

  python3 -I scripts/conservation-status.py           compare data/species.json with the lists
  python3 -I scripts/conservation-status.py --write   write the statuses into data/species.json

NSW and national: the NSW Government's BioNet species names service (one call).
Victoria: the Flora and Fauna Guarantee Act threatened list, through the Atlas of
Living Australia's copy, only for species on it. Queensland: the Nature
Conservation Act list, the same way. South Australia: the National Parks and
Wildlife Act list, the same way; what it calls Rare is saved as near threatened,
as the Atlas maps it, and the source line says so. A species BioNet does not know is not a NSW
animal, so it has no NSW line, and nor has one in NOT_NSW, which BioNet names
but does not keep up: their national status comes from the Atlas's copy of the
EPBC Act list.
World: the IUCN Red List, read through GBIF, which hosts a copy.
BioNet does not name the Indo-Pacific House Gecko (introduced), so it is always reported.
Where BioNet is behind or leaves an animal out, FIXES below holds the answer
from the primary source. Check each of those by hand when this is run again.
Escaped pets are skipped: they are not wild here and the app hides them.
"""
import datetime
import json
import pathlib
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from zoneinfo import ZoneInfo

FILE = Path(__file__).resolve().parent.parent / 'data' / 'species.json'
TODAY = datetime.datetime.now(ZoneInfo('Australia/Sydney')).date().isoformat()
BIONET = 'https://data.bionet.nsw.gov.au/biosvcapp/odata/SpeciesNames'
LEVEL = {'Not Listed': 'NL', 'Vulnerable': 'V', 'Endangered': 'E', 'Critically Endangered': 'CE'}
RED = {'LEAST_CONCERN': 'LC', 'NEAR_THREATENED': 'NT', 'VULNERABLE': 'V', 'ENDANGERED': 'E', 'CRITICALLY_ENDANGERED': 'CE', 'DATA_DEFICIENT': 'DD'}
LISTED = {'V', 'E', 'CE'}
LISTS = {'vic': 'dr655', 'qld': 'dr652', 'sa': 'dr653', 'wa': 'dr2201', 'tas': 'dr654', 'national': 'dr656'}
LIST_TITLE = {'vic': 'Victorian threatened list', 'qld': 'Queensland threatened list', 'sa': 'South Australian threatened list', 'wa': 'Western Australian threatened list', 'tas': 'Tasmanian threatened list', 'national': 'National (EPBC Act) threatened list'}
LIST_LEVEL = {'Near Threatened': 'NT', 'Rare': 'NT', 'Vulnerable': 'V', 'Endangered': 'E', 'Critically Endangered': 'CE'}
# Listed there under an older name, or as the subspecies the app has.
LIST_NAME = {'vic': {
    'inland-carpet-python': 'Morelia spilota metcalfei', 'diamond-python': 'Morelia spilota spilota',
    'southern-stuttering-frog': 'Mixophyes balbus', 'alpine-tree-frog': 'Litoria verreauxii alpina'
}, 'wa': {'olive-python': 'Liasis olivaceus barroni'}, 'national': {'olive-python': 'Liasis olivaceus barroni', 'white-bellied-frog': 'Geocrinia alba', 'orange-bellied-frog': 'Geocrinia vitellina'}, 'sa': {'inland-carpet-python': 'Morelia spilota', 'broad-shelled-turtle': 'Chelodina (Chelydera) expansa'}}

# BioNet keeps tree frogs in Litoria and a few others under older names.
OLD_NAME = {
    'fletchers-frog': 'Lechriodus fletcheri', 'sudells-frog': 'Neobatrachus sudellae', 'whites-skink': 'Liopholis whitii',
    'giant-burrowing-frog': 'Heleioporus australiacus australiacus', 'southern-stuttering-frog': 'Mixophyes balbus',
    'robust-velvet-gecko': 'Nebulifera robusta', 'sphagnum-frog': 'Philoria sphagnicolus'
}
# Animals BioNet has a name for, with no wild population in NSW (the Inland Taipan is presumed extinct there).
NOT_NSW = {'inland-taipan', 'baw-baw-frog', 'collared-delma', 'cooloola-tree-frog', 'great-sandy-blind-snake', 'white-throated-snapping-turtle',
           'ornamental-snake', 'fitzroy-river-turtle', 'brigalow-scaly-foot', 'rough-throated-leaf-tailed-gecko', 'bauhinia-dragon', 'chain-backed-dtella', 'short-necked-worm-skink',
           'short-footed-ctenotus', 'gravelly-soil-ctenotus', 'nullum-ctenotus', 'greater-black-whipsnake', 'hosmers-spiny-tailed-skink', 'lowlands-bar-lipped-skink', 'chillagoe-fine-lined-slider', 'black-mountain-rock-skink', 'translucent-litter-skink', 'chillagoe-litter-skink', 'endeavour-river-litter-skink', 'black-mountain-gecko', 'ornate-soil-crevice-skink', 'northern-soil-crevice-skink', 'storrs-monitor', 'shrill-whistling-frog', 'black-mountain-boulder-frog'}
# Nor do the far-north species, but for these few that reach inland NSW.
NOT_NSW |= set(json.loads((pathlib.Path(__file__).resolve().parent / 'species-coverage' / 'names.json').read_text())['tropics']['species']) - {
    'zigzag-velvet-gecko', 'eastern-fat-tailed-gecko', 'eastern-firetail-skink', 'short-footed-frog'}

for state in ('southAustralia', 'westernAustralia', 'tasmania'):
    NOT_NSW |= set(json.loads((pathlib.Path(__file__).resolve().parent / 'species-coverage' / 'names.json').read_text())[state]['species'])

TURTLES = {'url': 'https://www.dcceew.gov.au/environment/marine/marine-species/marine-turtles', 'title': 'Australian Government: Marine turtles in Australia', 'checked': '2026-12-27'}
FIXES = {
    # The Sydney subspecies was moved up on 30 Oct 2026. BioNet still said Vulnerable on 27 Dec 2026.
    'giant-burrowing-frog': {'nsw': {'level': 'E', 'listedAs': 'Heleioporus australiacus australiacus', 'source': {
        'url': 'https://www.environment.nsw.gov.au/sites/default/files/2026-10/final-determination-heleioporus-australiacus-australiacus-301026.pdf',
        'title': 'NSW Threatened Species Scientific Committee, final determination, 30 October 2026', 'checked': '2026-12-27'}}},
    # BioNet carries no national status for these two.
    'olive-ridley-sea-turtle': {'national': {'level': 'E', 'source': TURTLES}},
    'flatback-sea-turtle': {'national': {'level': 'V', 'source': TURTLES}}
}


def get(url):
    for left in (2, 1, 0):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return json.load(r)
        except OSError:
            if not left:
                raise


def bionet():
    q = urllib.parse.urlencode({
        '$filter': "class eq 'Reptilia' or class eq 'Amphibia'",
        '$select': 'scientificName,class,isCurrent,stateConservation,countryConservation,TSProfileID'}, quote_via=urllib.parse.quote)
    rows = get(f'{BIONET}?{q}')['value']
    out = {}
    for r in sorted(rows, key=lambda r: r['isCurrent'] == 'true'):  # a current name wins over an old one
        out[r['scientificName']] = r
    return out


def state_list(key):
    """{name: level} from one list. Whole species only, and the subspecies named in LIST_NAME."""
    out = {}
    for item in get(f'https://lists-ws.ala.org.au/ws/speciesListItems/{LISTS[key]}?max=9000&includeKVP=true'):
        level = next((LIST_LEVEL.get(k['value']) for k in item['kvpValues'] if k['key'] == 'status'), None)
        if level:
            out[item['name']] = level
    return out


def list_level(sp, listed, names):
    name = names.get(sp['id'], sp['scientificName'])
    if name in listed:
        return name, listed[name]
    genus, ep = name.split()[:2]
    other = 'Litoria' if sp['family'] == 'Pelodryadidae' else 'Parasuta' if genus == 'Suta' else None
    return next(((n, v) for n, v in listed.items() if other and len(n.split()) == 2 and n.split()[0] == other
                 and stem(n.split()[1]) == stem(ep)), (None, None))


def on_list(sp, key, lists):
    """This species' line for one state or national list, or nothing."""
    name, level = list_level(sp, lists[key], LIST_NAME.get(key, {}))
    if not level:
        return {}
    return {key: {'level': level, **({'listedAs': name} if name != sp['scientificName'] else {}),
                  'source': {'url': f'https://lists.ala.org.au/speciesListItem/list/{LISTS[key]}', 'title': f'{LIST_TITLE[key]}{" (listed as Rare)" if key in ("sa", "tas") and level == "NT" else ""}, copy in the Atlas of Living Australia', 'checked': TODAY}}}


def stem(word):
    for end in ('us', 'um', 'is', 'a', 'e'):
        if word.endswith(end):
            return word[:-len(end)]
    return word


def bionet_row(sp, rows):
    name = OLD_NAME.get(sp['id'], sp['scientificName'])
    if name in rows:
        return rows[name]
    ep = stem(name.split()[1])
    hits = [r for n, r in rows.items() if n.startswith('Litoria ') and len(n.split()) == 2 and stem(n.split()[1]) == ep]
    return hits[0] if sp['family'] == 'Pelodryadidae' and len(hits) == 1 else None


def red_list(names):
    """(level, GBIF key) under the first name GBIF knows as a species."""
    for name in filter(None, names):
        m = get('https://api.gbif.org/v1/species/match?' + urllib.parse.urlencode({'name': name}))
        if m.get('rank') not in ('SPECIES', 'SUBSPECIES'):
            continue
        key = m.get('acceptedUsageKey') if m['rank'] == 'SPECIES' and m.get('acceptedUsageKey') else m.get('speciesKey', m['usageKey'])
        level = RED.get(get(f'https://api.gbif.org/v1/species/{key}/iucnRedListCategory').get('category'))
        # Known but not assessed: an older, wider name's category is not this animal's.
        return (level, key) if level else None
    return None


def red_line(red):
    return {'level': red[0], 'source': {'url': f'https://www.gbif.org/species/{red[1]}', 'title': 'IUCN Red List, through GBIF', 'checked': TODAY}}


def status_for(sp, rows, lists):
    row = None if sp['id'] in NOT_NSW else bionet_row(sp, rows)
    out = {}
    out.update(on_list(sp, 'vic', lists))
    out.update(on_list(sp, 'qld', lists))
    out.update(on_list(sp, 'sa', lists))
    out.update(on_list(sp, 'wa', lists))
    out.update(on_list(sp, 'tas', lists))
    level = bool(out)
    if not row:
        out.update(on_list(sp, 'national', lists))
        red = red_list([sp['scientificName'], next(iter(out.values()), {}).get('listedAs')])
        if red and (out or red[0] in LISTED | {'NT'}):
            out['redList'] = red_line(red)
        return out or None, None if out or sp['id'] in NOT_NSW else 'no BioNet name matched'
    renamed = {'listedAs': row['scientificName']} if row['scientificName'] != sp['scientificName'] else {}
    page = f"https://threatenedspecies.bionet.nsw.gov.au/profile?id={row['TSProfileID']}" if row['TSProfileID'] else BIONET
    for key, field in (('nsw', 'stateConservation'), ('national', 'countryConservation')):
        out[key] = {'level': LEVEL[row[field]], **renamed, 'source': {'url': page, 'title': 'NSW Government BioNet', 'checked': TODAY}}
    if out['national']['level'] == 'NL':  # BioNet can miss a national listing of an animal from outside NSW
        out.update(on_list(sp, 'national', lists))
    out.update(FIXES.get(sp['id'], {}))
    red = red_list([sp['scientificName'], row['scientificName']])
    if red:
        out['redList'] = red_line(red)
    listed = {out['nsw']['level'], out['national']['level']} & LISTED
    return (out if listed or level or (red and red[0] in LISTED | {'NT'}) else None), None


def levels(status):
    return {k: v['level'] for k, v in (status or {}).items()}


def main():
    raw = json.loads(FILE.read_text())
    rows = bionet()
    lists = {k: state_list(k) for k in LISTS}
    wild = [s for s in raw['species'] if not s.get('escapee')]
    with ThreadPoolExecutor(6) as pool:
        found = list(pool.map(lambda s: status_for(s, rows, lists), wild))
    changed = 0
    for sp, (status, problem) in zip(wild, found):
        if problem:
            print(f"{sp['id']}: {problem}, check by hand")
            continue
        if levels(status) != levels(sp.get('status')):
            changed += 1
            print(f"{sp['id']}: {levels(sp.get('status')) or 'none'} -> {levels(status) or 'none'}")
        # Another state's list counts when NSW has no such animal.
        at_home = status and [v for k, v in status.items() if k in (('nsw', 'national') if 'nsw' in status else ('vic', 'qld', 'sa', 'wa', 'tas', 'national'))]
        on_a_list = bool(at_home and {x['level'] for x in at_home} & LISTED)
        if status and not {x['level'] for x in at_home} & (LISTED | {'NT'}):  # on no law's list: the Red List decides, as levelOf in src/status.js does
            on_a_list = status.get('redList', {}).get('level') in LISTED
        if on_a_list != sp['threatened']:
            print(f"{sp['id']}: threatened is {sp['threatened']} but the lists say {on_a_list}, check by hand")
        if '--write' in sys.argv:
            sp.pop('status', None)
            if status:
                items = list(sp.items())
                at = [k for k, _ in items].index('threatened') + 1
                sp.clear()
                sp.update(items[:at] + [('status', status)] + items[at:])
    print(f'{len(wild)} species checked, {changed} different from data/species.json')
    if '--write' in sys.argv:
        FILE.write_text(json.dumps(raw, indent=2, ensure_ascii=False) + '\n')


if __name__ == '__main__':
    main()
