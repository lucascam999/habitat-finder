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
    row = lambda i, r: [i, r['rank'], r['id'], r['kind'], r['name'], r['road'], *r['path'][0], min(r['kmFrom']), r['distanceKm'] or '', r.get('level', ''), r.get('confidence', ''),
                        '; '.join(x or '' for x in r['land']), (r.get('published') or {}).get('url', ''), '; '.join(r['check']), band(r['path'][0]), r.get('housesPct', ''), r.get('bushStartM', ''), 'yes' if r.get('besideHouses') else '']
    head = 'place,rank,id,kind,name,start_road,lat,lng,km_from_centre,distance_km,level,confidence,land,published_url,check,band,houses_pct,bush_start_m,fails_house_check'
    rows = [row(i, r) for i, r in enumerate(d['spots'], 1)]
    table(out + '.csv', head, rows)
    table(out + '-cruises.csv', head, [r for r in rows if r[3] == 'cruise'])
    table(out + '-published-not-found.csv', 'name,park,lat,lng,km_from_centre,distance,grade,url',
          [[r['name'], r.get('park'), r['lat'], r['lng'], min(r['kmFrom']), r.get('distance'), r.get('grade'), r['url']] for r in d.get('publishedNotFound', [])])
    table(out + '-coverage.csv', 'name,kind,status,why_left_out,lat,lng,km_from_centre,track_m,track_in_bush_m,habitat_score,band',
          [[p['name'], p['kind'], p['status'], p.get('why', '') if p['status'] in ('left out', 'waiting') else '', *p['at'], min(p['kmFrom']), p['trackM'], p['bushTrackM'], p['habitatScore'], band(p['at'])] for p in d['places']])
    # Named tracks and quiet roads the search saw but made no spot from, for a person to look down.
    table(out + '-trails-not-listed.csv', 'name,lat,lng,bush_m,cliff_m,meets_road', [[t['name'], *t['at'], t['bushM'], t.get('cliffM', ''), t.get('meetsRoad', '')] for t in d.get('trailsNotListed', [])])
    table(out + '-roads-not-listed.csv', 'name,lat,lng,km,bush_pct,both_sides_pct', [[x['name'], *x['at'], x['km'], x['bushPct'], x['bothSidesPct']] for x in d.get('roadsNotListed', [])])


if __name__ == '__main__':
    main(*sys.argv[1:3])
