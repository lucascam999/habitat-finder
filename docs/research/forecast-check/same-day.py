import json,numpy as np,warnings;warnings.filterwarnings('ignore')
st=json.load(open('stations.json'));O=np.load('obs.npy');S=len(st)
F=[np.load(f'run_{m}_18.npy') for m in('ecmwf_ifs','dwd_icon','ukmo_global_deterministic_10km')]
t,d=F[0][:,:,0],F[0][:,:,4]
e=lambda x:np.exp(17.625*x/(243.04+x)); F[0][:,:,4]=np.clip(100*e(d)/e(t),0,100)
lng=np.array([s['lng'] for s in st]);lat=np.array([s['lat'] for s in st]);el=np.array([s['e'] for s in st])
B={'T':np.nanmean([f[:,:,0] for f in F],0),'RH':np.nanmean([f[:,:,4] for f in F],0),'W':np.nanmean([F[0][:,:,3],F[2][:,:,3]],0),'G':1.15*np.nanmean([f[:,:,2] for f in F],0)}
vi={'T':0,'RH':1,'W':2,'G':3}; R=86
sun=lambda k:round(lng[k]/15)   # hour offset by the sun
def err(q):
  """[run,station,hour by sun 8..24] forecast minus reading, for the day after the 18Z run"""
  out=np.full((R,S,17),np.nan); fo=out.copy()
  for k in range(S):
    for j,h in enumerate(range(8,25)):
      l=h-sun(k)+6  # 18Z is 6 h before 00Z
      for r in range(R):
        a=r*24+18+l
        if 0<l<151 and a<O.shape[2]:
          f=B[q][r,k,l]
          if q=='T' and 7<=h<=16: f=f+.5
          out[r,k,j]=f-O[k,vi[q],a]; fo[r,k,j]=f
  return out
E_={q:err(q) for q in B}; np.savez('E.npz',**E_)
mo=np.arange(R)<44
km=np.hypot(lat[:,None]-lat,(lng[:,None]-lng)*np.cos(np.radians(lat))[:,None])*111.2
for q in('T','RH','W','G'):
  x=E_[q]; eve=np.nanmean(x[:,:,11:15],2)     # 7 to 10pm by the sun = 8 to 11 daylight time
  aft=np.nanmean(x[:,:,6:9],2)                 # 2 to 4pm
  late=np.nanmean(x[:,:,9:11],2)               # 5 to 6pm
  for nm,p in(('2-4pm',aft),('5-6pm',late)):
    ok=np.isfinite(eve)&np.isfinite(p); tr=ok&mo[:,None]; te=ok&~mo[:,None]
    a=(eve[tr]*p[tr]).sum()/(p[tr]**2).sum()
    print(q,nm,f'corr {np.corrcoef(eve[ok],p[ok])[0,1]:.2f} a {a:.2f} test miss {abs(eve[te]).mean():.2f} -> {abs(eve[te]-a*p[te]).mean():.2f}',end=' | ')
    for lo,hi in((1,30),(30,60),(60,100),(100,180)):
      P=np.full_like(eve,np.nan)
      for k in range(S):
        c=[j for j in np.argsort(km[k]) if lo<=km[k,j]<hi and abs(el[j]-el[k])<300][:3]
        if c: P[:,k]=np.nanmean(p[:,c],1)
      ok=np.isfinite(eve)&np.isfinite(P); tr=ok&mo[:,None]; te=ok&~mo[:,None]
      a=(eve[tr]*P[tr]).sum()/(P[tr]**2).sum(); print(f'{lo}-{hi}km n{len(set(np.where(ok)[1]))} a{a:.2f} {abs(eve[te]).mean():.2f}->{abs(eve[te]-a*P[te]).mean():.2f}',end=' ')
    print()
  # standing station bias learnt from the 30 days before
  C=np.full_like(eve,np.nan)
  for r in range(15,R): C[r]=np.nanmean(eve[max(0,r-30):r],0)
  ok=np.isfinite(eve)&np.isfinite(C); ok[:44]=False
  print(q,'own 30-day bias removed',f'{abs(eve[ok]).mean():.2f} -> {abs(eve[ok]-.8*C[ok]).mean():.2f}',f'bias {np.nanmean(eve):+.2f}')
i=[s['id'] for s in st].index('ASM00095686')
for q in E_: print('Marrangaroo 955 m',q,'eve miss',round(float(np.nanmean(abs(np.nanmean(E_[q][:,i,11:15],1)))),2),'bias',round(float(np.nanmean(E_[q][:,i,11:15])),2))
