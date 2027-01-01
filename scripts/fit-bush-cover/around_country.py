"""Step 3 of 3: the same question over the whole country. (1 Jan 2027)

Usage: python3 scripts/fit-bush-cover/around_country.py <region km> <block km>   (after around.py; 300 and 50 is a good start)

Kinds of animal recorded near each walk against the natural land around it, with
the number of records and the part of the country held level, tested on blocks of
country left out of the fit. Records are gathered up to about 2 km from a walk, so
this can't tell 3 km from wider well. Nothing it prints is loaded by the app.
"""
import json,math,collections,warnings,numpy as np,statsmodels.api as sm
warnings.filterwarnings('ignore')
from pathlib import Path
R=str(Path(__file__).resolve().parents[2])+'/data/';L=lambda f:json.load(open(R+f))
nat=json.load(open('/tmp/nat3.json'));rec={r['id']:r for r in L('local-records.json')['spots']}
spots={s['id']:s for s in L('spots.json')['spots']};grp={s['id']:s for s in L('species.json')['species']}
import sys
REG=float(sys.argv[1]);BL=float(sys.argv[2])
RAD=['500','1000','2000','3000','5000','10000']
ids=[i for i in nat if i in rec and i in spots and rec[i]['herpTotal']>=20 and all(nat[i][r][0] is not None for r in RAD)]
rate=nat
def g(s):
    x=grp.get(s);return x and x['group']
xy=np.array([[spots[i]['location']['lat']*110.6,spots[i]['location']['lng']*92] for i in ids])
# places: spots within 100 km of each other share a region effect (k-means like grid)
reg=np.array([f"{int(a//REG)}_{int(b//REG)}" for a,b in xy]);c=collections.Counter(reg);keep=np.array([c[r]>=12 for r in reg])
ids=[i for i,k in zip(ids,keep) if k];xy=xy[keep];reg=reg[keep];print('walks',len(ids),'regions',len(set(reg)))
block=np.array([hash((int(a//BL),int(b//BL)))%997 for a,b in xy]);fold=block%6
n=np.log([rec[i]['herpTotal'] for i in ids]);rad=np.log([rec[i]['radiusKm'] for i in ids])
G=np.array([[r==q for q in sorted(set(reg))] for r in reg],float)
base=np.column_stack([G,n,n**2,rad])
V=lambda r,k:np.log(np.maximum([nat[i][r][k] for i in ids],2)/100)
lg={r:V(r,0) for r in RAD};lg.update({'c'+r:V(r,3) for r in RAD})

for r in ('2000','3000','5000'): lg['half'+r]=np.log(np.maximum([(nat[i][r][0]+nat[i][r][3])/2 for i in ids],2)/100)
old=np.log(np.maximum([nat[i]['1000'][1] for i in ids],2)/100)
snakes={'snakes'}
sets={'all':lambda s:True,'frogs':lambda s:g(s)=='frogs','night snakes':lambda s:g(s)=='snakes','geckos':lambda s:g(s)=='geckos','day reptiles':lambda s:g(s)=='dusk'}
def dev(y,X,tr,te):
    m=sm.GLM(y[tr],X[tr],family=sm.families.Poisson()).fit_regularized(alpha=1e-4,L1_wt=0);mu=np.clip(np.exp(X[te]@m.params),1e-6,None);yy=y[te]
    return 2*np.sum(np.where(yy>0,yy*np.log(np.maximum(yy,1e-9)/mu),0)-(yy-mu))
for name,f in sets.items():
    y=np.array([sum(1 for s in rec[i]['species'] if g(s['id']) and f(s['id'])) for i in ids],float)
    cv=lambda X:sum(dev(y,X,fold!=k,fold==k) for k in range(6))
    b=cv(base);row={r:round(b-cv(np.column_stack([base,lg[r]])),1) for r in lg};row['old bush 1km']=round(b-cv(np.column_stack([base,old])),1)
    pw={}
    for r in ('1000','3000','half3000'):
        m=sm.GLM(y,np.column_stack([base,lg[r]]),family=sm.families.Poisson()).fit(cov_type='cluster',cov_kwds={'groups':block});pw[r]=(round(m.params[-1],2),round(1.96*m.bse[-1],2))
    row={k:float(v) for k,v in row.items()};pw={k:tuple(float(x) for x in v) for k,v in pw.items()}
    print(name,'mean',round(y.mean(),1),'\n  held-out gain',row,'\n  power',pw)
