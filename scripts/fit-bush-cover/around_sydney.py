"""Step 2 of 3: which measure of the land around a walk tells later finds apart, near Sydney. (1 Jan 2027)

Usage: python3 scripts/fit-bush-cover/around_sydney.py <records cache.json>   (after around.py)

Joins bush into patches (cover.py's rule at 20 m), then compares patch size and
natural land within 500 m to 10 km (nat), its joined-up part (con) and the mean of
the two (half) the way fit.py does: fitted on records before 2022, tested on 2022
on, effort held level. Then it counts the kinds of animal in 20 observer-days at
each walk, small patches against large. Nothing it prints is loaded by the app.
"""
import importlib.util,json,math,sys,numpy as np,rasterio
from pathlib import Path
from rasterio.merge import merge
from scipy.ndimage import uniform_filter,label,binary_opening,binary_closing,maximum_filter
R=str(Path(__file__).resolve().parents[2])+'/'
sp=importlib.util.spec_from_file_location('c',R+'scripts/spot-habitat/cover.py');C=importlib.util.module_from_spec(sp);sp.loader.exec_module(C)
box=(150.0,-34.7,151.75,-32.9)
f=Path('/tmp/syd20.npy')
if not f.exists():
    s=[rasterio.open(C.COVER%n) for n in C.tiles(box)];a,t=merge(s,bounds=box,res=(1/6000,1/6000));np.save(f,a[0])
a=np.load(f);H,W=a.shape;res=1/6000
built=uniform_filter((a==50).astype('f4'),size=11)
bush=np.isin(a,C.BUSH)&(built<.1);del built
routes={r['id']:r for r in json.load(open(R+'data/routes.json'))['routes']}
px_ha=(res*110574)*(res*111320*math.cos(math.radians(33.8)))/1e4
def disk(r):
    y,x=np.ogrid[-r:r+1,-r:r+1];return x*x+y*y<=r*r
out={}
def pts(o):
    p=[]
    for (a1,b1),(a2,b2) in zip(o['path'],o['path'][1:]):
        n=max(1,int(math.hypot((a2-a1)*110574,(b2-b1)*92500)/40))
        p+=[(a1+(a2-a1)*k/n,b1+(b2-b1)*k/n) for k in range(n)]
    return p or [tuple(o['path'][0])]
variants={}
variants['plain']=bush
variants['core']=binary_opening(bush,disk(2))          # links under about 80 m wide don't join patches
variants['gap40']=binary_closing(bush,disk(1))         # small roads don't split them
for name,m in variants.items():
    lab,n=label(m,np.ones((3,3)));area=np.bincount(lab.ravel())*px_ha;area[0]=0
    am=area[lab].astype('f4');del lab
    near=maximum_filter(am,size=11)   # largest patch within 100 m of a point
    for i,r in routes.items():
        o=next((o for o in r['options'] if o.get('pick')=='main'),r['options'][0])
        v=[]
        for la,ln in pts(o):
            y=int((box[3]-la)/res);x=int((ln-box[0])/res)
            if 0<=y<H and 0<=x<W: v.append(float(near[y,x]))
        if len(v): out.setdefault(i,{})[name]=round(float(np.exp(np.mean(np.log(np.maximum(v,1))))),1)
    print(name,n,'patches',sorted(area)[-4:],flush=True)
json.dump(out,open('/tmp/patch.json','w'));print(len(out))

import collections,json,math,warnings,numpy as np,statsmodels.api as sm
warnings.filterwarnings('ignore')
R=str(Path(__file__).resolve().parents[2])+'/data/';L=lambda f:json.load(open(R+f))
raw=json.load(open(sys.argv[1]))
routes={r['id']:r for r in L('routes.json')['routes']};sp=L('species.json')['species'];patch=json.load(open('/tmp/patch.json'))
grp={s['id']:s['group'] for s in sp}
tm={s[k]:s['id'] for s in sp for k in('inatTaxonId','inatRollupId') if s.get(k)}
hab={}
for c in L('spot-habitat.json')['checks']:
    r=routes.get(c['id']);
    if not r: continue
    mid=next((o['id'] for o in r['options'] if o.get('pick')=='main'),r['options'][0]['id']);o=next((x for x in c['options'] if x['id']==mid),None)
    if o and 'bushCover' in o: hab[c['id']]=o['bushCover']
S='2022-01-01'
def segd(px,py,ax,ay,bx,by):
    dx,dy=bx-ax,by-ay;l=dx*dx+dy*dy;t=0 if l==0 else max(0,min(1,((px-ax)*dx+(py-ay)*dy)/l));return math.hypot(px-ax-t*dx,py-ay-t*dy)
def near(rid,la,ln):
    k=111320*math.cos(math.radians(la))
    return any(segd(ln*k,la*110574,b1*k,a1*110574,b2*k,a2*110574)<=300 for o in routes[rid]['options'] for (a1,b1),(a2,b2) in zip(o['path'],o['path'][1:]))
has={p:collections.defaultdict(set) for p in('pre','post','all')};eff={p:collections.defaultdict(set) for p in has}
cnt=collections.defaultdict(lambda:collections.defaultdict(set))
for rid,rows in raw.items():
    if rid not in hab or rid not in patch or rid not in routes: continue
    for o in rows:
        if o['obs'] or not o['loc'] or not o['d'] or (o['acc'] is not None and o['acc']>300): continue
        ids=[tm[t] for t in [o['t'],*(o['anc'] or [])] if t in tm]
        if not ids: continue
        la,ln=map(float,o['loc'].split(','))
        if not near(rid,la,ln): continue
        for p in('pre' if o['d']<S else 'post','all'): eff[p][rid].add((o['u'],o['d']));has[p][rid].add(ids[0])
        cnt[rid][ids[0]].add((o['u'],o['d']))
ws=[w for w in hab if w in patch]
NT=json.load(open('/tmp/nat3.json'));ws=[w for w in ws if w in NT]
X={**{'nat'+r:{w:math.log(max(2,NT[w][r][0])/100) for w in ws} for r in('500','1000','2000','3000','5000','10000')},**{'con'+r:{w:math.log(max(2,NT[w][r][3])/100) for w in ws} for r in('1000','2000','3000','5000','10000')},'m1000':{w:hab[w]['m1000']/100 for w in ws},'m2000':{w:hab[w]['m2000']/100 for w in ws}}
for v in('plain','core','gap40'): X['patch-'+v]={w:math.log10(max(1,min(1e5,patch[w][v])))/5 for w in ws}
X['patch>1000ha']={w:float(patch[w]['plain']>1000) for w in ws};X['patch>300ha']={w:float(patch[w]['plain']>300) for w in ws}
for nm,rs in(('avg1,3',('1000','3000')),('avg1,5',('1000','5000')),('avg1,3,10',('1000','3000','10000'))): X[nm]={w:sum(X['nat'+r][w] for r in rs)/len(rs) for w in ws}
for r in('2000','3000','5000'): X['half'+r]={w:math.log(max(2,(NT[w][r][0]+NT[w][r][3])/2)/100) for w in ws}
models={**{k:[k] for k in X},'nat1+5':['nat1000','nat5000'],'nat1+10':['nat1000','nat10000'],'nat1+3':['nat1000','nat3000']}
W={p:[w for w in ws if len(eff[p][w])>=5] for p in eff}
print({p:len(W[p]) for p in W}, 'corr',round(np.corrcoef([X['m1000'][w] for w in W['all']],[X['patch-plain'][w] for w in W['all']])[0,1],2))
def D(p,cols): return sm.add_constant(np.column_stack([[math.log(len(eff[p][w])) for w in W[p]]]+[[X[c][w] for w in W[p]] for c in cols]),has_constant='add')
def ll(m,cols,sid):
    y=np.array([sid in has['post'][w] for w in W['post']],float);q=np.clip(m.predict(D('post',cols)),1e-6,1-1e-6);return float((y*np.log(q)+(1-y)*np.log(1-q)).sum())
sids=[s for s,n in collections.Counter(i for w in W['all'] for i in has['all'][w]).items() if 5<=n<=len(W['all'])-5 and sum(s in has['pre'][w] for w in W['pre'])>=4]
T={}
for s in sids:
    y=np.array([s in has['pre'][w] for w in W['pre']],float)
    try:
        b=ll(sm.Logit(y,D('pre',[])).fit(disp=0),[],s)
        T[s]={k:(ll(m:=sm.Logit(y,D('pre',c)).fit_regularized(alpha=.3,disp=0),c,s)-b,float(m.params[2])) for k,c in models.items()}
    except Exception as e: pass
G={'frogs':['frogs'],'snakes':['snakes'],'geckos':['geckos'],'dusk':['dusk']}
for k in models: print(f'{k:14}','all',round(sum(T[s][k][0] for s in T),1),'better',sum(T[s][k][0]>0 for s in T),'/',len(T),{g:round(sum(T[s][k][0] for s in T if grp[s]==g),1) for g in set(grp[s] for s in T)})
# number of species at equal effort, by patch size
import random;random.seed(1);ROW={}
print('species expected from 20 observer-days, by patch size')
for lo,hi in((0,30),(30,300),(300,5000),(5000,1e9)):
    R1=collections.defaultdict(list);n=0
    for w in ws:
        if not lo<=patch[w]['plain']<hi: continue
        days=list(eff['all'][w]);
        if len(days)<20: continue
        n+=1;inv=collections.defaultdict(set)
        for s,ds in cnt[w].items():
            for d in ds: inv[d].add(s)
        r=collections.defaultdict(list)
        for _ in range(40):
            got=set().union(*(inv[d] for d in random.sample(days,20)))
            r['all'].append(len(got))
            for g in('frogs','snakes','geckos','dusk'): r[g].append(sum(grp.get(s)==g for s in got))
        for g in r:R1[g].append(np.mean(r[g]))
        ROW[w]={g:float(np.mean(v)) for g,v in r.items()}
    print(lo,hi,'walks',n,{g:round(float(np.mean(v)),1) for g,v in R1.items()})

import sys
from numpy.random import default_rng
rng=default_rng(2);wsx=list(ROW);small=[w for w in wsx if patch[w]['plain']<300];big=[w for w in wsx if patch[w]['plain']>=300]
for g in('all','frogs','snakes','geckos','dusk'):
    a=np.array([ROW[w][g] for w in small]);b=np.array([ROW[w][g] for w in big]);bs=[rng.choice(a,len(a)).mean()/rng.choice(b,len(b)).mean() for _ in range(4000)]
    lx=np.array([X['half3000'][w] for w in wsx]);y=np.array([ROW[w][g] for w in wsx]);m=sm.GLM(y,sm.add_constant(lx),family=sm.families.Poisson()).fit(scale='X2');la=np.log([max(1,patch[w]['plain']) for w in wsx]);m2=sm.GLM(y,sm.add_constant(la),family=sm.families.Poisson()).fit(scale='X2')
    print(g,'small/big',round(a.mean()/b.mean(),2),np.round(np.percentile(bs,[2.5,97.5]),2),'power on half3000',round(m.params[1],2),np.round(m.conf_int()[1],2),'power on patch area',round(m2.params[1],3),np.round(m2.conf_int()[1],3),'dev',round(m.deviance,2),round(m2.deviance,2))
print(sorted((round(patch[w]['plain']),w,round(ROW[w]['all'],1),round(ROW[w]['snakes'],1),NT[w]['1000'][1]) for w in small))
