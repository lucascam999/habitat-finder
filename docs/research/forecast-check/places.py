# The evening test of night.py by kind of place and state. Run beside night.py and its files.
import sys,json,itertools,numpy as np,warnings;warnings.filterwarnings('ignore')
sys.path.insert(0,'../../../scripts/weather-check');
src=open('night.py').read().split("for nm,hrs in")[0];exec(src)
P=json.load(open('../../../scripts/weather-check/stations.json'))
def near(s):
  p=min(P,key=lambda p:(p[1]-s['lat'])**2+(p[2]-s['lng'])**2);return p
N=[near(s) for s in st]; print('far',sum(abs(p[1]-s['lat'])+abs(p[2]-s['lng'])>.3 for p,s in zip(N,st)))
kind=np.array(['Mountains' if s['e']>=600 else p[5] for p,s in zip(N,st)]);state=np.array([p[4] for p in N])
X={}
for k,m in M.items(): X[k],ob=get(m,list(range(19,23)),0)
five=('EC','IC','UK','AIC','AIFS');three=five[:3]
ok=np.all([np.isfinite(X[i]) for i in five],0)&np.isfinite(ob)
E={k:np.nanmean(np.where(ok,x-ob,np.nan),2) for k,x in X.items()}
mix=lambda c:np.nanmean([E[i] for i in c],0) if len(c)>1 else E[c[0]]
names=list(five)
cs=[c for n in range(1,6) for c in itertools.combinations(names,n)]
rng=np.random.default_rng(0);idx=rng.integers(0,43,(2000,43))
print('place, stations, ECMWF, old three, app now, lean now | best other mix picked on first half -> second half app vs it [95% range] | shift')
for lab,keep in [('ALL',np.ones(S,bool))]+[(k,kind==k) for k in sorted(set(kind))]+[(k,state==k) for k in sorted(set(state))]:
  A=lambda c,h,sh=0:np.nanmean(abs(mix(c)[h][:,keep]-sh))
  e,l,w=slice(0,43),slice(43,86),slice(0,86)
  b=min(cs,key=lambda c:A(c,e)); d=np.nanmean(abs(mix(five)[l][:,keep])-abs(mix(b)[l][:,keep]),1)
  q=np.nanpercentile(np.nanmean(d[idx],1),[2.5,97.5]); sh=np.nanmean(mix(five)[e][:,keep])
  print(f"{lab:12}{keep.sum():4} {A(('EC',),w):.2f} {A(three,w):.2f} {A(five,w):.2f} {np.nanmean(mix(five)[:,keep]):+.2f} | {'+'.join(b):22} {A(five,l):.3f}->{A(b,l):.3f} [{q[0]:+.3f},{q[1]:+.3f}] | shift {sh:+.2f} {A(five,l):.3f}->{A(five,l,sh):.3f}")
