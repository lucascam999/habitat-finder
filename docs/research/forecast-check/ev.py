"""Shared by compare.py and temperature.py: loads what fetch.py and stations.py saved."""
import json,numpy as np,glob,sys,itertools,warnings
warnings.filterwarnings('ignore')
st=json.load(open('stations.json')); S=len(st)
om=np.load('obs_metar.npy'); od=np.load('obs_daily.npy')
hh=int(sys.argv[1]) if len(sys.argv)>1 else 12
MS=[f[4:-7] for f in sorted(glob.glob(f'run_*_{hh:02d}.npy'))]
F={m:np.load(f'run_{m}_{hh:02d}.npy') for m in MS}
off=np.array([ (9.5 if 129<=s['lng']<141 else 8 if s['lng']<129 else 10)+(1 if s['lat']<-28.8 and s['lng']>=129 else 0) for s in st])
A=[k for k in range(S) if len(st[k]['id'])==4]; B=[k for k in range(S) if len(st[k]['id'])==11]
R=87
def night(arr_h,kind,start,n=3):  # arr at hours; kind mean/max/sum; labels: inst hours start..start+n-1, after: start+1..start+n
    a=int(np.floor(start)); idx=range(a,a+n) if kind in('mean','imax') else range(a+1,a+n+1)
    if a+n>=arr_h.shape[-1] or a<0: return np.full(arr_h.shape[:-1],np.nan)
    x=arr_h[...,list(idx)]
    return x.mean(-1) if kind=='mean' else x.max(-1) if kind in('imax','max') else x.sum(-1)
def build(L):
    """obs & fc arrays [run,station] by quantity"""
    out={q:{'obs':np.full((R,S),np.nan),**{m:np.full((R,S),np.nan) for m in MS}} for q in('nt','nw','ng','nr','tmax','tmin','r24','nh')}
    for k in range(S):
        lead=(1+L)*24+20-off[k]-hh if hh==12 else L*24+20-off[k]-hh
        for q,v,kd in(('nt',0,'mean'),('nw',3,'imax'),('ng',2,'max'),('nr',1,'sum'),('nh',4,'mean')):
            for m in MS: out[q][m][:,k]=night(F[m][:,k,v],kd,lead)
            if k in A:
                for r in range(R): out[q]['obs'][r,k]=night(om[k,v][None],kd if q!='nr' else 'max',r*24+hh+lead)[0]
        if k in B:
            # local 9am day d (d=r+1+L): 
            s9=lead-11; a=int(np.floor(s9)); d0=1+L if hh==12 else L
            for m in MS:
                f=F[m][:,k]
                if a+24<151:
                    out['tmax'][m][:,k]=f[:,0,max(a,0):a+25].max(-1)
                    out['r24'][m][:,k]=f[:,1,a+1:a+25].sum(-1) if a>=0 else np.nan
                    out['tmin'][m][:,k]=f[:,0,max(a,0):a+25].min(-1)
            for r in range(R):
                d=r+d0
                if d+1<od.shape[2]:
                    out['tmax']['obs'][r,k]=od[k,0,d]; out['tmin']['obs'][r,k]=od[k,1,d+1]; out['r24']['obs'][r,k]=od[k,2,d+1]
    return out
