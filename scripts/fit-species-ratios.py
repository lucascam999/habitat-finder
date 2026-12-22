#!/usr/bin/env python3
# Species weather ratios for single-species guilds (data/scoring-model.json).
# Usage: python3 scripts/fit-species-ratios.py <cache.json> <species-id> [months]
# Caches: frog and snake caches from scripts/fit-guilds.mjs, gecko cache from the
# iNaturalist URL in evidence inat-sydney-target-fit; weather from scripts/fit-night-bands.mjs (/tmp/bands-cache.json).
import json, sys, math, datetime as dt
from collections import defaultdict
B=json.load(open('/tmp/bands-cache.json'))['weather']['hourly']
idx={t:i for i,t in enumerate(B['time'])}
P=B['precipitation']; T=B['temperature_2m']; RH=B['relative_humidity_2m']; W=B['wind_speed_10m']; G=B['wind_gusts_10m']
def wx(date):
    i=idx.get(date+'T20:00')
    if i is None or i<72: return None
    win=range(i,i+4)
    return dict(temp=sum(T[j] for j in win)/4, rh=sum(RH[j] for j in win)/4, wind=max(W[j] for j in win), gust=max(G[j] for j in win),
      rainNow=max(P[j] for j in win), rain24=sum(P[j] for j in range(i-24,i)), rain72=sum(P[j] for j in range(i-72,i)))
def local(t):
    d=dt.datetime.fromisoformat(t)
    if d.utcoffset() is None: return None
    u=d.astimezone(dt.timezone.utc)
    # Sydney offset: approximate DST Oct first Sun - Apr first Sun
    off=11 if (u.month>=10 or u.month<=3) or (u.month==4 and u.day<7) else 10
    l=u+dt.timedelta(hours=off); return l
def nights(recs, months):
    n=defaultdict(lambda: defaultdict(int))
    for r in recs:
        l=local(r['t'])
        if not l or l.hour<19: continue
        if l.month not in months: continue
        n[l.date().isoformat()][r['sp']]+=1
    return n
BINS=dict(temp=[14,16,18,20,22,24],rh=[60,75,90],rain24=[0.2,1,5,15],rain72=[1,5,15,30],wind=[5,10,15,20],rainNow=[0.1,1])
def run(recs, sp, months=range(1,13), keys=BINS):
    n=nights(recs, set(months))
    rows=[]
    for d,c in n.items():
        w=wx(d)
        if w: rows.append((w, c.get(sp,0), sum(c.values())))
    Y=sum(r[1] for r in rows); N=sum(r[2] for r in rows); base=Y/N if N else 0
    print(f'== {sp}: {Y} of {N} group records on {len(rows)} nights, months {list(months)}')
    for k,edges in keys.items():
        out=[]
        lo=-1e9
        for e in edges+[1e9]:
            y=sum(r[1] for r in rows if lo<=r[0][k]<e); m=sum(r[2] for r in rows if lo<=r[0][k]<e)
            nn=sum(1 for r in rows if lo<=r[0][k]<e and r[1]>0)
            if m: out.append(f'{"<" if lo<-1e8 else ">="+str(lo)}:{(y/m)/base:.2f}({y}/{m})')
            lo=e
        print('  ',k,' '.join(out))
if __name__=='__main__':
    src=sys.argv[1]; sp=sys.argv[2]; months=[int(x) for x in sys.argv[3].split(',')] if len(sys.argv)>3 else range(1,13)
    d=json.load(open(src)); recs=d.get('frogs') or d.get('records')
    run(recs, sp, months)
