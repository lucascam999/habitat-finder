import csv,glob,json,numpy as np
from datetime import datetime
from multiprocessing import Pool
T0=datetime(2026,10,2);NH=92*24
def one(f):
  o=np.full((6,NH),np.nan); best=[99]*NH; s=None  # T RH wind gust rain src
  with open(f) as h:
    r=csv.reader(h,delimiter='|'); hd=next(r); ix={n:i for i,n in enumerate(hd)}
    for x in r:
      if x[2]<'2026-10-01T23': continue
      s=(x[0],x[1],float(x[8]),float(x[9]),float(x[10])); t=(datetime.fromisoformat(x[2])-T0).total_seconds()/3600; i=round(t)
      if not 0<=i<NH: continue
      g=x[ix['wind_gust']]
      # gust: most in the hour up to i
      j=int(np.ceil(t-1e-9))
      if j<NH:
        w=x[ix['wind_speed']]; v=max([float(a)*3.6 for a in(g,w) if a] or [np.nan]); o[3,j]=np.nanmax([o[3,j],v]) if v==v else o[3,j]
      if abs(t-i)>.17 or abs(t-i)>=best[i]: continue
      best[i]=abs(t-i); num=lambda n: float(x[ix[n]]) if x[ix[n]] else np.nan
      T,D=num('temperature'),num('dew_point_temperature'); e=lambda t:np.exp(17.625*t/(243.04+t))
      o[0,i]=T; o[1,i]=min(100,100*e(D)/e(T)); o[2,i]=num('wind_speed')*3.6
  return s,o
if __name__=='__main__':
  with Pool() as p: R=[x for x in p.map(one,sorted(glob.glob('/tmp/w/gh/*.psv')),2) if x[0]]
  ok=[(s,o) for s,o in R if np.isfinite(o[0]).mean()>.4 and -44.5<s[2]<-10 and 112<s[3]<154.5]
  json.dump([dict(id=s[0],name=s[1],lat=s[2],lng=s[3],e=s[4]) for s,_ in ok],open('stations.json','w')); np.save('obs.npy',np.array([o for _,o in ok]))
  print(len(R),len(ok),[round(float(np.isfinite(o[3]).mean()),2) for _,o in ok[:5]],sum('ASI' in s[0] for s,_ in ok))
