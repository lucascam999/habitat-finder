#!/usr/bin/env python3
"""Find and add species ID photos (data/species-photos.json).

  python3 -I scripts/species-photos.py find <workDir> <speciesId> [...]
      Saves 14 openly licensed candidates per species and one contact sheet each
      (needs Pillow). Look at the sheets and choose different views, by eye:
      whole animal, head or pattern, underside, juvenile or other colouring.
  python3 -I scripts/species-photos.py pick <workDir> <speciesId> 2:whole 6:head 0:belly
      Writes the choices, with credit and licence. The first is the main photo.

Candidates are iNaturalist's chosen species photos plus research-grade
observations, New South Wales first so local forms come up.
"""
import datetime
import io
import json
import pathlib
import sys
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'data' / 'species-photos.json'
API = 'https://api.inaturalist.org/v1/'
LICENCES = ['cc0', 'cc-by', 'cc-by-sa', 'cc-by-nc', 'cc-by-nc-sa', 'cc-by-nd', 'cc-by-nc-nd']
NSW, AUSTRALIA, JUVENILE = 6825, 6744, '&term_id=1&term_value_id=8'


def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'species-photo-picker'})
    with urllib.request.urlopen(req, timeout=40) as res:
        return res.read()


def observations(taxon, place, extra=''):
    time.sleep(1)
    return json.loads(get(f'{API}observations?quality_grade=research&order_by=votes&per_page=12&taxon_id={taxon}'
                          f'&place_id={place}&photo_license={",".join(LICENCES)}{extra}'))['results']


def candidates(taxon):
    out = {}

    def add(photo, obs=None):
        if photo.get('license_code') in LICENCES and '/photos/' in photo['url'] and 'open-data' in photo['url']:
            out.setdefault(photo['id'], {'id': photo['id'], 'url': photo['url'], 'licence': photo['license_code'],
                                         'by': photo['attribution'], 'obs': obs})

    for tp in json.loads(get(f'{API}taxa/{taxon}'))['results'][0].get('taxon_photos', [])[:5]:
        add(tp['photo'])
    for o in observations(taxon, AUSTRALIA, JUVENILE)[:1] + observations(taxon, NSW) + observations(taxon, AUSTRALIA):
        for p in o['photos'][:3]:
            add(p, o['id'])
    return list(out.values())[:14]


def find(work, sp):
    from PIL import Image, ImageDraw
    cands = candidates(sp['inatTaxonId'])
    (work / f'{sp["id"]}.json').write_text(json.dumps(cands))
    sheet = Image.new('RGB', (7 * 220, 2 * 200), 'white')
    draw = ImageDraw.Draw(sheet)
    for i, c in enumerate(cands):
        im = Image.open(io.BytesIO(get(c['url'].replace('/square.', '/small.')))).convert('RGB')
        im.thumbnail((216, 196))
        at = (i % 7 * 220, i // 7 * 200)
        sheet.paste(im, at)
        draw.text(at, str(i), fill='yellow', stroke_width=2, stroke_fill='black')
    sheet.save(work / f'{sp["id"]}.jpg')
    print(f'{sp["id"]}: {len(cands)} candidates, {work / (sp["id"] + ".jpg")}')


def pick(work, sp, choices):
    cands = json.loads((work / f'{sp["id"]}.json').read_text())
    photos = []
    for choice in choices:
        n, view = choice.split(':')
        c = cands[int(n)]
        by = c['by'].replace('(c) ', '').replace('no rights reserved, uploaded by ', '').split(', some rights')[0].split(', no rights')[0].strip()
        rec = {'photoId': c['id'], 'ext': c['url'].rsplit('.', 1)[1].split('?')[0], 'view': view, 'by': by, 'licence': c['licence']}
        if c['obs'] and not sp['threatened']:
            rec['observationId'] = c['obs']
        photos.append(rec)
    recs = [r for r in json.loads(OUT.read_text())['photos'] if r['id'] != sp['id']]
    recs.append({'id': sp['id'], 'checked': datetime.date.today().isoformat(), 'photos': photos})
    recs.sort(key=lambda r: r['id'])
    lines = ',\n'.join('    ' + json.dumps(r, ensure_ascii=False) for r in recs)
    OUT.write_text('{\n  "schemaVersion": 1,\n  "photos": [\n' + lines + '\n  ]\n}\n')


if __name__ == '__main__':
    if len(sys.argv) < 4 or sys.argv[1] not in ('find', 'pick'):
        sys.exit(__doc__)
    folder = pathlib.Path(sys.argv[2])
    folder.mkdir(parents=True, exist_ok=True)
    species = {s['id']: s for s in json.loads((ROOT / 'data' / 'species.json').read_text())['species']}
    if sys.argv[1] == 'find':
        for name in sys.argv[3:]:
            find(folder, species[name])
    else:
        pick(folder, species[sys.argv[3]], sys.argv[4:])
