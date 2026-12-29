"""Temperature for each mix, and its error by hour of the day: python3 temperature.py 12"""
import numpy as np,itertools,warnings
warnings.filterwarnings('ignore')
from ev import *
sh={'ecmwf_ifs':'EC','dwd_icon':'ICON','ukmo_global_deterministic_10km':'UK','ncep_gfs013':'GFS','meteofrance_arpege_world025':'MF','cmc_gem_gdps_15km':'GEM','ecmwf_aifs025_single':'AIFS','ncep_aigfs025':'AIGFS'}
nm={v:k for k,v in sh.items()}
R0=59 # runs with every model
# bias per model, local hour (3h bins smooth), from airports, by lead group
T={k:F[m][:R0,:,0,:] for k,m in nm.items()}
N=145
obs=np.full((R0,S,151),np.nan)
for r in range(R0): 
    a=r*24+12; obs[r]=om[:,0,a:a+151]
lh=np.array([[(12+h+off[k])%24 for h in range(151)] for k in range(S)]).astype(int)
def bias(k,rows,stn,a=1,b=100):
    out=np.zeros(24); e=(T[k]-obs)[rows][:,stn][:,:,a:b]; l=lh[stn][:,a:b]
    for h in range(24):
        m=np.broadcast_to(l==h,e.shape); out[h]=np.nanmean(e[m])
    return out
allr=np.arange(R0); A=np.array(A); B=np.array(B)
if __name__=='__main__':
    print('bias by local hour (airports)');
    for k in T: print(k.rjust(6),' '.join(f'{x:+.1f}' for x in bias(k,allr,A)))
    # test: night 8-11pm at held out airports and half; and bush tmax/tmin with airport bias
    folds=[(tr,te,sa,sb) for tr,te in((allr[:30],allr[30:]),(allr[30:],allr[:30])) for sa,sb in((A[::2],A[1::2]),(A[1::2],A[::2]))]
    def score(c,corr):
        n=[];x=[];mn=[]; bx=[];hr=[]
        for tr,te,sa,sb in folds:
            P={k:T[k]-(bias(k,tr,sa)[lh] if corr else 0) for k in c}
            p=np.mean([P[k] for k in c],0)
            e=(p-obs)[te][:,sb][:,:,1:97]; l=lh[sb][:,1:97]; m=np.broadcast_to((l>=20)&(l<=22),e.shape); n.append(np.nanmean(abs(e[m]))); hr.append(np.nanmean(abs(e)))
            for r in te:
                for k in B[::1]:
                    s9=int(np.floor(24+9-off[k]-12)); 
                    for L in(0,1,2):
                        q=p[r,k,s9+24*L:s9+24*L+25]; d=r+1+L
                        x.append(q.max()-od[k,0,d]); mn.append(q.min()-od[k,1,d+1])
        x=np.array(x);mn=np.array(mn); return [np.mean(n),np.mean(hr),np.nanmean(abs(x)),np.nanmean(x),np.nanmean(abs(mn)),np.nanmean(mn)]
    print('set | night MAE, all-hours MAE (airports) | bush max MAE bias | bush min MAE bias; raw then corrected')
    for c in ['EC','AIFS','EC ICON','EC ICON UK','EC ICON UK GFS','EC ICON UK GEM','EC ICON UK MF','EC ICON UK AIFS','EC ICON UK GFS GEM','EC ICON UK GFS MF','EC ICON UK GFS AIFS','EC ICON UK GFS GEM MF','EC ICON UK GFS GEM MF AIFS AIGFS','EC UK GFS','EC UK GFS GEM','EC UK AIFS GFS GEM']:
        print(c.ljust(34),' '.join(f'{x:5.2f}' for x in score(c.split(),0)),' | ',' '.join(f'{x:5.2f}' for x in score(c.split(),1)))
