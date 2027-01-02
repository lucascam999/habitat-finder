import json,numpy as np,warnings,itertools;warnings.filterwarnings('ignore')
st=json.load(open('stations.json'));O=np.load('obs.npy');S=len(st);R=86
M={'EC':'ecmwf_ifs_18','IC':'dwd_icon_global_native_18','UK':'ukmo_global_deterministic_10km_18','AIC':'dwd_aicon_global_native_18','AIFS':'ecmwf_aifs025_single_18'}
lng=np.array([s['lng'] for s in st]);el=np.array([s['e'] for s in st]);lat=np.array([s['lat'] for s in st])
def get(m,hrs,L):
  f=np.load(f'run_{m}.npy',mmap_mode='r')[:,:,0]; sh=6 if m.endswith('_12') else 0
  o=np.full((R,S,len(hrs)),np.nan); ob=o.copy()
  for k in range(S):
    for j,h in enumerate(hrs):
      l=h-round(lng[k]/15)+6+24*L; 
      if l+sh<151: o[:,k,j]=f[:R,k,l+sh]
      for r in range(R):
        a=r*24+18+l
        if a<O.shape[2]: ob[r,k,j]=O[k,0,a]
  return o,ob
for nm,hrs in(('evening',range(19,23)),('afternoon',range(12,16)),('dawn',range(5,8))):
  for L in((0 if nm!='dawn' else 1,)):
    X={};
    for k,m in M.items(): X[k],ob=get(m,list(hrs),L)
    base=('EC','IC','UK')
    cs=[('EC',),base,base+('AIC',),base+('AIFS',),base+('AIC','AIFS'),('EC','UK','AIC','AIFS'),('EC','AIC','AIFS'),('AIC','AIFS')]
    ok=np.all([np.isfinite(x) for x in X.values()],0)&np.isfinite(ob)
    e0=None; print(nm,'day',L+1,int(ok.sum()))
    res={}
    for c in cs:
      e=np.where(ok,np.mean([X[i] for i in c],0)-ob,np.nan); e=np.nanmean(e,2); res[c]=e
    b=abs(res[base]); rng=np.random.default_rng(0); idx=rng.integers(0,R,(400,R))
    for c in cs:
      e=res[c]; a=abs(e); d=np.nanmean(a,1)-np.nanmean(b,1); bs=np.nanmean(d[idx],1)
      dec=slice(59,86); dd=f'DEC {np.nanmean(a[dec]):.3f} high {np.nanmean(a[dec][:,el>250]):.2f}'
      se=(lat<-28)&(lng>140)
      print('  ',' '.join(c).ljust(26),f'{np.nanmean(a):.3f} bias {np.nanmean(e):+.2f} big(>2) {100*np.nanmean((a>2)[np.isfinite(a)]):.0f}% | halves {np.nanmean(a[:43]):.2f} {np.nanmean(a[43:]):.2f} | SE {np.nanmean(a[:,se]):.2f} high {np.nanmean(a[:,el>250]):.2f} | {dd} | change {np.nanmean(d):+.3f} [{np.nanpercentile(bs,2.5):+.3f},{np.nanpercentile(bs,97.5):+.3f}]')
