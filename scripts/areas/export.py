"""Write a shortlist as the private working files a checker reads (CSV, best first).

Usage: python3 -I scripts/areas/export.py <shortlist-ranked.json> <outPrefix>
"""
import csv, json, sys


def band(at): return 'north' if at[0] > -33.45 else 'south' if at[0] < -33.95 else 'middle'


def table(path, head, rows):
    with open(path, 'w', newline='') as f:
        w = csv.writer(f); w.writerow(head.split(',')); w.writerows(rows)
    print(len(rows), path)


def main(src, out):
    d = json.load(open(src))
    with open(out + '.json', 'w') as f: json.dump(d, f, separators=(',', ':'))
    row = lambda i, r: [i, r['rank'], r['id'], r['kind'], r['name'], r['road'], *r['path'][0], *r['kmFrom'], r['distanceKm'] or '', r.get('level', ''), r.get('confidence', ''),
                        '; '.join(x or '' for x in r['land']), (r.get('published') or {}).get('url', ''), '; '.join(r['check']), band(r['path'][0]), r.get('housesPct', ''), r.get('bushStartM', ''), 'yes' if r.get('besideHouses') else '']
    head = 'place,rank,id,kind,name,start_road,lat,lng,km_from_wahroonga,km_from_mount_wilson,distance_km,level,confidence,land,published_url,check,band,houses_pct,bush_start_m,fails_house_check'
    rows = [row(i, r) for i, r in enumerate(d['spots'], 1)]
    table(out + '.csv', head, rows)
    table(out + '-cruises.csv', head, [r for r in rows if r[3] == 'cruise'])
    table(out + '-published-not-found.csv', 'name,park,lat,lng,km_from_wahroonga,km_from_mount_wilson,distance,grade,url',
          [[r['name'], r.get('park'), r['lat'], r['lng'], *r['kmFrom'], r.get('distance'), r.get('grade'), r['url']] for r in d['publishedNotFound']])
    table(out + '-coverage.csv', 'name,kind,status,why_left_out,lat,lng,km_from_wahroonga,km_from_mount_wilson,track_m,track_in_bush_m,habitat_score,band',
          [[p['name'], p['kind'], p['status'], p.get('why', '') if p['status'] == 'left out' else '', *p['at'], *p['kmFrom'], p['trackM'], p['bushTrackM'], p['habitatScore'], band(p['at'])] for p in d['places']])


if __name__ == '__main__':
    main(*sys.argv[1:3])
