"""List the walks NSW National Parks officially publishes, with where they are.

Usage: python3 -I scripts/areas/published.py <cacheDir>
Reads each walking, cycling and horse trail page in the site's sitemap once
(cached), and writes facts only to scripts/areas/published.json: name, link,
point, park, length, grade and opening times. (c) State of NSW (DCCEEW), CC BY 4.0.
"""
import html, json, re, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

SITE = 'https://www.nationalparks.nsw.gov.au'
KINDS = 'walking-tracks|cycling-trails|horse-riding-trails'
OUT = Path(__file__).resolve().parent / 'published.json'


def get(url, f):
    if f.exists():
        return f.read_text()
    for i in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'habitat-finder-data/0.1'}), timeout=60) as r:
                s = r.read().decode('utf-8', 'replace')
            f.write_text(s)
            return s
        except OSError:
            time.sleep(3 * (i + 1))
    return None


def facts(url, s):
    geo = re.search(r'"latitude":"(-?[\d.]+)","longitude":"(-?[\d.]+)"', s)
    name = re.search(r'"@type":"TouristAttraction","name":"((?:[^"\\]|\\.)*)"', s)
    if not geo or not name:
        return None
    text = re.sub(r'\s+', ' ', html.unescape(re.sub(r'<script.*?</script>|<style.*?</style>|<[^>]+>', ' ', s, flags=re.S)))
    pick = lambda pat: (m.group(1).strip().replace('\u2013', '-').replace('\u2014', '-') if (m := re.search(pat, text)) else None)
    return {'name': json.loads(f'"{name.group(1)}"').replace('\u2013', '-').replace('\u2014', '-'), 'url': url, 'lat': round(float(geo.group(1)), 5), 'lng': round(float(geo.group(2)), 5),
            'park': pick(r' Where (.{3,120}?) in [A-Z]'), 'distance': pick(r' Distance (.{1,40}?) Time suggested'), 'grade': pick(r' Grade (Grade \d)'),
            'open': pick(r' Opening times (.{5,200}?\.) ')}


def main(cache):
    cache = Path(cache); cache.mkdir(parents=True, exist_ok=True)
    urls = sorted(set(re.findall(rf'{SITE}/things-to-do/(?:{KINDS})/[a-z0-9-]+', get(f'{SITE}/sitemap.xml', cache / 'sitemap.xml'))))
    with ThreadPoolExecutor(4) as pool:
        pages = list(pool.map(lambda u: get(u, cache / (u.split('things-to-do/')[1].replace('/', '_') + '.html')), urls))
    rows = [r for u, s in zip(urls, pages) if s and (r := facts(u, s))]
    failed = [u for u, s in zip(urls, pages) if not s]
    OUT.write_text('{"source":"NSW National Parks and Wildlife Service, CC BY 4.0","checked":"%s","walks":[\n' % date.today() + ',\n'.join(json.dumps(r, separators=(',', ':')) for r in rows) + '\n]}\n')
    print(len(urls), 'pages,', len(rows), 'with a point,', len(failed), 'could not be read', failed[:5])


if __name__ == '__main__':
    main(sys.argv[1])
