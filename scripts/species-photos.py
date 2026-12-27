#!/usr/bin/env python3
"""Find and add species ID photos (data/species-photos.json).

  python3 -I scripts/species-photos.py find <workDir> <speciesId> [...]
      Saves 14 openly licensed candidates per species and one contact sheet each
      (needs Pillow). Look at the sheets and choose different views, by eye:
      whole animal, head or pattern, underside, juvenile or other colouring.
  python3 -I scripts/species-photos.py pick <workDir> <speciesId> 2:whole 6:head 0:belly
      Writes the choices, with credit and licence. The first is the main photo.
  python3 -I scripts/species-photos.py features <workDir> <speciesId> [...]
      Saves 30 more candidates per species for its ID features, leaving out the
      photos it already has. Close-ups are mostly the later photos of an
      observation, so those come first. Same contact sheets as find.
  python3 -I scripts/species-photos.py add <workDir> <picks.json>
      Adds feature photos after the ones a species has. picks.json is
      {speciesId: [[candidate number, view, what to look for, focus], ...]}. Say
      only what its Intel profile or a lookalike record says and the photo shows.
      focus is where the feature is, [across, down, width] in percent of the
      photo, for the page to zoom in on. Leave it out to show the whole photo.
      It is dropped for ND licences, which allow no altered copies.

Candidates are iNaturalist's chosen species photos plus research-grade
observations, New South Wales first so local forms come up.
"""
import concurrent.futures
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


def observations(taxon, place, extra='', count=12):
    time.sleep(1)
    return json.loads(get(f'{API}observations?quality_grade=research&order_by=votes&per_page={count}&taxon_id={taxon}'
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


def feature_candidates(taxon, have, most=48):
    """Close-ups: extra species photos, then later photos of well-photographed observations."""
    out = {}

    def add(photo, obs=None):
        if len(out) < most and photo['id'] not in have and photo.get('license_code') in LICENCES and 'open-data' in (photo['url'] or ''):
            out.setdefault(photo['id'], {'id': photo['id'], 'url': photo['url'], 'licence': photo['license_code'],
                                         'by': photo['attribution'], 'obs': obs})

    for tp in json.loads(get(f'{API}taxa/{taxon}'))['results'][0].get('taxon_photos', [])[:8]:
        add(tp['photo'])
    seen = {o['id']: o for o in observations(taxon, AUSTRALIA, '', 60)}
    rest = sorted(seen.values(), key=lambda o: -min(len(o['photos']), 5))
    for o in rest:
        for p in o['photos'][1:4]:
            add(p, o['id'])
    for o in rest:
        add(o['photos'][0], o['id'])
    return list(out.values())


def small_images(cands):
    from PIL import Image, ImageOps
    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        files = list(pool.map(lambda c: get(c['url'].replace('/square.', '/small.')), cands))
    return [ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert('RGB') for raw in files]


def without_repeats(cands, images, most=30):
    """Drops frames from the same burst: a coarse light and dark print that barely differs."""
    kept, prints = [], []
    for c, im in zip(cands, images):
        g = list(im.convert('L').resize((13, 12)).tobytes())
        bits = [g[r * 13 + k] > g[r * 13 + k + 1] for r in range(12) for k in range(12)]
        if len(kept) < most and all(sum(a != b for a, b in zip(bits, q)) > 32 for q in prints):
            kept.append((c, im))
            prints.append(bits)
    return [c for c, _ in kept], [im for _, im in kept]


def contact_sheet(images, path, height, width=1540):
    """Candidates side by side in rows of one height, numbered."""
    from PIL import Image, ImageDraw
    placed, x, y = [], 0, 0
    for i, im in enumerate(images):
        im = im.resize((max(1, min(width, round(im.width * height / im.height))), height))
        if x + im.width > width:
            x, y = 0, y + height + 4
        placed.append((i, im, x, y))
        x += im.width + 4
    sheet = Image.new('RGB', (width, y + height), 'white')
    draw = ImageDraw.Draw(sheet)
    for i, im, left, top in placed:
        sheet.paste(im, (left, top))
        draw.text((left + 3, top), str(i), fill='yellow', stroke_width=2, stroke_fill='black', font_size=20)
    sheet.save(path)


def find(work, sp, features=False):
    if features:
        have = {p['photoId'] for r in json.loads(OUT.read_text())['photos'] if r['id'] == sp['id'] for p in r['photos']}
        cands = feature_candidates(sp['inatTaxonId'], have)
        cands, images = without_repeats(cands, small_images(cands))
    else:
        cands = candidates(sp['inatTaxonId'])
        images = small_images(cands)
    contact_sheet(images, work / f'{sp["id"]}.jpg', 195)
    (work / f'{sp["id"]}.json').write_text(json.dumps(cands))
    print(f'{sp["id"]}: {len(cands)} candidates, {work / (sp["id"] + ".jpg")}', flush=True)


def record(sp, c, view, shows=None, focus=None):
    by = c['by'].replace('(c) ', '').replace('no rights reserved, uploaded by ', '').split(', some rights')[0].split(', no rights')[0].strip()
    rec = {'photoId': c['id'], 'ext': c['url'].rsplit('.', 1)[1].split('?')[0], 'view': view, 'by': by, 'licence': c['licence']}
    if shows:
        rec['shows'] = shows
    if focus and '-nd' not in c['licence']:
        rec['focus'] = focus
    if c['obs'] and not sp['threatened']:
        rec['observationId'] = c['obs']
    return rec


def save(recs):
    recs.sort(key=lambda r: r['id'])
    lines = ',\n'.join('    ' + json.dumps(r, ensure_ascii=False) for r in recs)
    OUT.write_text('{\n  "schemaVersion": 1,\n  "photos": [\n' + lines + '\n  ]\n}\n')


def pick(work, sp, choices):
    cands = json.loads((work / f'{sp["id"]}.json').read_text())
    photos = []
    for choice in choices:
        n, view = choice.split(':')
        c = cands[int(n)]
        photos.append(record(sp, c, view))
    recs = [r for r in json.loads(OUT.read_text())['photos'] if r['id'] != sp['id']]
    recs.append({'id': sp['id'], 'checked': datetime.date.today().isoformat(), 'photos': photos})
    save(recs)


def add(work, species, picks):
    recs = json.loads(OUT.read_text())['photos']
    for r in recs:
        if r['id'] not in picks:
            continue
        cands = json.loads((work / f'{r["id"]}.json').read_text())
        new = [record(species[r['id']], cands[n], *rest) for n, *rest in picks[r['id']]]
        ids = {p['photoId'] for p in new}
        r['photos'] = [p for p in r['photos'] if p['photoId'] not in ids] + new
        r['checked'] = datetime.date.today().isoformat()
    save(recs)


if __name__ == '__main__':
    if len(sys.argv) < 4 or sys.argv[1] not in ('find', 'pick', 'features', 'add'):
        sys.exit(__doc__)
    folder = pathlib.Path(sys.argv[2])
    folder.mkdir(parents=True, exist_ok=True)
    species = {s['id']: s for s in json.loads((ROOT / 'data' / 'species.json').read_text())['species']}
    if sys.argv[1] in ('find', 'features'):
        for name in sys.argv[3:]:
            find(folder, species[name], sys.argv[1] == 'features')
    elif sys.argv[1] == 'add':
        add(folder, species, json.loads(pathlib.Path(sys.argv[3]).read_text()))
    else:
        pick(folder, species[sys.argv[3]], sys.argv[4:])
