"""Rain, gusts, wind and humidity for each mix: python3 compare.py 12"""
from ev import *
import warnings; warnings.filterwarnings('ignore')
sh={'EC':'ecmwf_ifs','ICON':'dwd_icon','UK':'ukmo_global_deterministic_10km','GFS':'ncep_gfs013','MF':'meteofrance_arpege_world025','GEM':'cmc_gem_gdps_15km','AIFS':'ecmwf_aifs025_single','AIGFS':'ncep_aigfs025'}
R0=59; A=np.array(A);B=np.array(B)
Q={k:F[m][:R0] for k,m in sh.items()}
# dew->rh for EC
t,d=Q['EC'][:,:,0],Q['EC'][:,:,4]
e=lambda t:np.exp(17.625*t/(243.04+t)); 
if np.nanmax(d)<45: Q['EC'][:,:,4]=np.clip(100*e(d)/e(t),0,100)
def comb(c,v,how):
    x=np.stack([Q[k][:,:,v] for k in c]); return x.mean(0) if how=='mean' else np.median(x,0)
def csi(f,o,t): h=((f>=t)&(o>=t)).sum(); return h/max(1,((f>=t)|(o>=t)).sum()), (f>=t).sum()/max(1,(o>=t).sum())
C=['EC','ICON','UK','GFS','MF','GEM','AIFS','EC ICON','EC UK','ICON UK','EC ICON UK','EC ICON UK AIFS','EC ICON UK GFS','EC ICON UK GEM','EC ICON UK MF','EC ICON UK GEM MF','EC ICON UK GFS GEM MF','EC ICON UK GFS GEM MF AIFS']
print('RAIN bush gauges 24h, lead day 1 and 3; 72h | night rain at airports')
for c in C:
  for how in (['mean','median'] if len(c.split())>2 else ['mean']):
    p=comb(c.split(),1,how); row=[]
    for L in(0,2):
        f=[];o=[]
        for k in B:
            s9=int(np.floor(24+9-off[k]-12))+24*L
            f.append(p[:,k,s9+1:s9+25].sum(-1)); o.append([od[k,2,r+2+L] for r in range(R0)])
        f=np.array(f);o=np.array(o);ok=np.isfinite(f)&np.isfinite(o);f,o=f[ok],o[ok]
        row+= [f'{abs(f-o).mean():.2f}',f'r{np.corrcoef(f,o)[0,1]:.2f}']+[f'{a:.2f}/{b:.1f}' for a,b in(csi(f,o,t) for t in(1,5,15))]
    # 3 day total ahead
    f=[];o=[]
    for k in B:
        s9=int(np.floor(24+9-off[k]-12)); f.append(p[:,k,s9+1:s9+73].sum(-1)); o.append([od[k,2,r+2:r+5].sum() for r in range(R0)])
    f=np.array(f);o=np.array(o);ok=np.isfinite(f)&np.isfinite(o);f,o=f[ok],o[ok]
    row+=['| 72h',f'{abs(f-o).mean():.2f}']+[f'{a:.2f}/{b:.1f}' for a,b in(csi(f,o,t) for t in(5,25))]
    f=[];o=[]
    for k in A:
        s=int(np.floor(24+20-off[k]-12)); f.append(p[:,k,s+1:s+4].max(-1)); o.append([np.nanmax(om[k,1,r*24+12+s+1:r*24+12+s+4]) for r in range(R0)])
    f=np.array(f);o=np.array(o);ok=np.isfinite(f)&np.isfinite(o);f,o=f[ok],o[ok]>0
    best=[]
    for t in(.2,.3,.5): h=(o&(f>=t)).sum(); best.append(f'{h/((f>=t)|o).sum():.2f}/{(f>=t).sum()/o.sum():.1f}')
    row+=['| night']+best
    print((c+' '+how[:3]).ljust(36),' '.join(row))
print('GUST >=40 km/h at night, airports; clear cases only: hit rate, false share, csi; leads 1,3,5')
CC=['EC','ICON','UK','MF','GEM','EC ICON UK','ICON UK','EC UK','ICON UK GEM','EC ICON UK GEM','ICON UK MF','ICON UK GEM MF','EC ICON UK GEM MF']
for c in CC:
  row=[]
  for L in(0,2,4):
    x=[Q[k][:,:,2] for k in c.split()]; p=np.nanmean(x,0); f=[];o=[]
    for k in A:
        s=int(np.floor(24+20-off[k]-12))+24*L; f.append(p[:,k,s+1:s+4].max(-1)); y=[]
        for r in range(R0):
            a=r*24+12+s; g=np.nanmax(om[k,2,a+1:a+4]); w=np.nanmax(om[k,3,a:a+4]); y.append(1 if g>=40 else 0 if w<=12*1.852 else np.nan)
        o.append(y)
    f=np.array(f);o=np.array(o);ok=np.isfinite(f)&np.isfinite(o);f,o=f[ok]>=40,o[ok]>0; row.append(f'hit {(f&o).sum()/o.sum():.2f} false {(f&~o).sum()/max(1,f.sum()):.2f} csi {(f&o).sum()/(f|o).sum():.2f} freq {f.sum()/o.sum():.1f}')
  print(c.ljust(20),' | '.join(row), o.sum(), len(o))
print('WIND max, RH mean at night MAE(bias) leads 1,3,5')
for c in C:
    row=[]
    for v,vo in((3,3),(4,4)):
      for L in(0,2,4):
        p=np.mean([Q[k][:,:,v] for k in c.split()],0); e=[]
        for k in A:
            s=int(np.floor(24+20-off[k]-12))+24*L
            for r in range(R0):
                a=r*24+12+s; fw=p[r,k,s:s+3]; ow=om[k,vo,a:a+3]; e.append(fw.max()-ow.max() if v==3 else fw.mean()-ow.mean())
        e=np.array(e);e=e[np.isfinite(e)]; row.append(f'{abs(e).mean():.2f}({e.mean():+.1f})' if len(e) else '-')
    print(c.ljust(36),' '.join(row))
print('GUST scaled')
for c in ['EC','EC ICON UK','ICON UK','EC ICON UK MF','EC ICON UK GEM']:
 for sc in (1,1.1,1.15,1.2):
  row=[]
  for L in(0,2,4):
    p=np.nanmean([Q[k][:,:,2] for k in c.split()],0)*sc; f=[];o=[]
    for k in A:
        s=int(np.floor(24+20-off[k]-12))+24*L; f.append(p[:,k,s+1:s+4].max(-1)); y=[]
        for r in range(R0):
            a=r*24+12+s; g=np.nanmax(om[k,2,a+1:a+4]); w=np.nanmax(om[k,3,a:a+4]); y.append(1 if g>=40 else 0 if w<=12*1.852 else np.nan)
        o.append(y)
    f=np.array(f);o=np.array(o);ok=np.isfinite(f)&np.isfinite(o);f,o=f[ok]>=40,o[ok]>0; row.append(f'hit {(f&o).sum()/o.sum():.2f} false {(f&~o).sum()/max(1,f.sum()):.2f} csi {(f&o).sum()/(f|o).sum():.2f} freq {f.sum()/o.sum():.1f}')
  print(c.ljust(16),sc,' | '.join(row))
