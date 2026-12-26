"""Does rain in the days before change how many snakes and lizards are found?
(27 Dec 2026, after Lucas saw blank rain charts for reptiles.)

Usage: python3 scripts/fit-prior-rain.py <day-cache.json> <day-hourly-counts.json> <night-hist.json>

- Day rows: Sydney daylight hours 8am to 5pm; night rows: 7pm to midnight; 2016 on.
  Counts per hour from iNaturalist histograms (same box as fit-day-weather.mjs),
  effort = all taxa in the same hour, Open-Meteo hourly weather at 33.78 S 151.12 E.
- Poisson GLM, log(effort) offset, month, hour, temperature bins, rain in the
  hour, year trend; then adds rain in the previous 24 hours, 72 hours or 7 days.
- Fitted on 2016 to 2022 and scored on 2023 on: heldOutGain is the gain in
  held-out log likelihood over the model without it, divided by overdispersion.
  A curve is kept only when the gain is clear and the direction holds.
Results: docs/research/prior-rain-fit.json and docs/research/scoring-model.md.
"""
import sys
import json, numpy as np, pandas as pd, statsmodels.api as sm
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
C=json.load(open(sys.argv[1]))
H=json.load(open(sys.argv[2]))['hist']
N=json.load(open(sys.argv[3]))
W=C['wx']['hourly']; eff=C['hist']['effort']
P=np.array([p if p is not None else np.nan for p in W['precipitation']]); T=np.array([t if t is not None else np.nan for t in W['temperature_2m']])
cum=np.concatenate([[0],np.nancumsum(P)])
syd=ZoneInfo('Australia/Sydney')
rows=[]
for i in range(170,len(W['time'])-1):
  key=W['time'][i]+':00Z'; e=eff.get(key,0)
  if e<3: continue
  dt=datetime.fromisoformat(W['time'][i]).replace(tzinfo=timezone.utc).astimezone(syd)
  h=dt.hour
  part='day' if 8<=h<=17 else 'night' if (19<=h<=23) else None
  if not part: continue
  # precip[i+1] is the hour i->i+1 (rain now); prior = hours ending at i
  r=lambda n: cum[i+1]-cum[i+1-n]
  rows.append(dict(key=key,part=part,eff=e,h=h,m=dt.month,y=dt.year,temp=(T[i]+T[i+1])/2,now=P[i+1],r24=r(24),r72=r(72),r7d=r(168)))
D=pd.DataFrame(rows).dropna()
GROUPS={'day snakes':('day',H['snakes']),'dragons':('day',H['dragons']),'monitors':('day',H['monitors']),'big skinks':('day',H['blue']),'small skinks':('day',H['skinks']),'turtles':('day',H['turtles']),'dusk/crepuscular':('day',H['crep']),'night snakes':('night',N['snakes']),'geckos':('night',N['geckos'])}
BINS={'r24':[0.2,2,10,25],'r72':[0.2,5,25,50],'r7d':[1,10,50,100]}
def cut(v,c): return np.searchsorted(c,v,side='right')
def design(d,term):
  X=pd.get_dummies(pd.DataFrame({'m':d.m.astype(str),'h':d.h.astype(str),'t':cut(d.temp,[10,13,16,19,22,25,28,31]).astype(str),'n':cut(d.now,[0.1,0.5,2]).astype(str)}),drop_first=True).astype(float)
  X['y']=d.y-2020
  if term: X=pd.concat([X,pd.get_dummies(pd.Series(cut(d[term],BINS[term]).astype(str),index=d.index,name=term),prefix=term,drop_first=True).astype(float)],axis=1)
  return sm.add_constant(X,has_constant='add')
out={}
for g,(part,hist) in GROUPS.items():
  d=D[D.part==part].copy(); d['c']=d.key.map(lambda k: hist.get(k,0))
  tr,te=d[d.y<=2022],d[d.y>=2023]
  res={}
  base=None
  for term in [None,'r24','r72','r7d']:
    Xa=design(d,term); Xtr,Xte=Xa.loc[tr.index],Xa.loc[te.index]
    keep=Xtr.columns[Xtr.sum()>0]
    m=sm.GLM(tr.c,Xtr[keep],family=sm.families.Poisson(),offset=np.log(tr.eff)).fit()
    disp=m.pearson_chi2/m.df_resid
    mu=np.exp(Xte[keep]@m.params+np.log(te.eff))
    ll=float((te.c*np.log(mu)-mu).sum())
    if term is None: base=ll; res['base']={'records':int(d.c.sum()),'disp':round(disp,2)}; continue
    coefs={k:(round(float(np.exp(m.params[k])),2),round(float(np.exp(m.params[k]-1.96*m.bse[k]*disp**.5)),2),round(float(np.exp(m.params[k]+1.96*m.bse[k]*disp**.5)),2)) for k in keep if k.startswith(term)}
    res[term]={'heldOutGain':round((ll-base)/disp,1),'mult':coefs}
  out[g]=res
  print(g,res['base'])
  for t in BINS: print('  ',t,res[t]['heldOutGain'],res[t]['mult'])
json.dump(out,open('docs/research/prior-rain-fit.json','w'),indent=1)

print('--- binary / simple checks')
BINS['r7d']=[1]; BINS['r72']=[1]
for g in ['geckos','small skinks','turtles','night snakes','day snakes']:
  part,hist=GROUPS[g]; d=D[D.part==part].copy(); d['c']=d.key.map(lambda k: hist.get(k,0))
  tr,te=d[d.y<=2022],d[d.y>=2023]
  for term in ['r72','r7d']:
    lls=[]
    for t in [None,term]:
      Xa=design(d,t); keep=Xa.loc[tr.index].columns[Xa.loc[tr.index].sum()>0]
      m=sm.GLM(tr.c,Xa.loc[tr.index][keep],family=sm.families.Poisson(),offset=np.log(tr.eff)).fit(); disp=m.pearson_chi2/m.df_resid
      mu=np.exp(Xa.loc[te.index][keep]@m.params+np.log(te.eff)); lls.append(float((te.c*np.log(mu)-mu).sum()))
    k=[c for c in keep if c.startswith(term)][0]
    print(g,term,'wet vs dry',round(float(np.exp(m.params[k])),2),round(float(np.exp(m.params[k]-1.96*m.bse[k]*disp**.5)),2),round(float(np.exp(m.params[k]+1.96*m.bse[k]*disp**.5)),2),'heldout',round((lls[1]-lls[0])/disp,1))
