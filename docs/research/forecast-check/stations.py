"""Station readings as arrays, from Iowa Environmental Mesonet (metar_<id>.csv) and NOAA GHCN-Daily (gd/<id>.csv)."""
import csv,json,numpy as np
from datetime import date,datetime,timedelta
st=json.load(open('stations.json')); T0=datetime(2026,10,2); ND=95; NH=ND*24
# hourly METAR on UTC hours: temp nearest the hour, wind; gust = most over the hour before; rain = any reported in hour before
o=np.full((len(st),5,NH+1),np.nan)
for k,s in enumerate(st):
    if len(s['id'])!=4: continue
    for r in csv.DictReader(open(f"metar_{s['id']}.csv")):
        t=datetime.strptime(r['valid'],'%Y-%m-%d %H:%M'); h=(t-T0).total_seconds()/3600
        if h<0 or h>NH: continue
        i=round(h)
        if abs(h-i)<=.17:
            if r['tmpc']: o[k,0,i]=float(r['tmpc'])
            if r['tmpc'] and r['dwpc']:
                a,b=float(r['tmpc']),float(r['dwpc']); e=lambda t:np.exp(17.625*t/(243.04+t)); o[k,4,i]=min(100,100*e(b)/e(a))
            if r['sknt']: o[k,3,i]=float(r['sknt'])*1.852
        j=int(np.ceil(h-1e-9)); g=float(r['gust'] or 0)*1.852; w=float(r['sknt'] or 0)*1.852
        o[k,2,j]=np.nanmax([o[k,2,j],g,w]); o[k,1,j]=np.nanmax([o[k,1,j],float(any(x in r['wxcodes'] for x in('RA','DZ','TS')) )])
np.save('obs_metar.npy',o)
d=np.full((len(st),3,ND),np.nan)
for k,s in enumerate(st):
    if len(s['id'])!=11: continue
    for l in open(f"gd/{s['id']}.csv"):
        f=l.split(','); 
        if f[5]: continue
        i=(datetime.strptime(f[1],'%Y%m%d')-T0).days
        if 0<=i<ND: d[k,'TMAX TMIN PRCP'.split().index(f[2]),i]=float(f[3])/10
np.save('obs_daily.npy',d); print(np.isfinite(o[:,0]).sum(1)[44:], np.isfinite(d).sum((0,2)))
