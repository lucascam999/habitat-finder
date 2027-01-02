"""One model, one run a day, at every station: python3 fetch.py <model> <00 or 12> <repo>/scripts/forecast. Run in a work folder holding stations.json. See ../forecast-check.md."""
import sys,json,time,math,urllib.request,numpy as np,fsspec,omfiles
from concurrent.futures import ThreadPoolExecutor
from datetime import date,timedelta,datetime
sys.path.insert(0,sys.argv[3]) # the repo's scripts/forecast
m,hh=sys.argv[1],sys.argv[2]; days=[date(2026,10,2)+timedelta(i) for i in range(87)]
st=json.load(open('stations.json'))
fs=fsspec.filesystem('s3',anon=True,config_kwargs={'max_pool_connections':96})
R=f'openmeteo/data_run/{m}'; D=f'openmeteo/data/{m}/static'
op=lambda p: omfiles.OmFileReader.from_fsspec(fs,p)
G={'dwd_icon':(-90,-180,.125,.125),'ukmo_global_deterministic_10km':(-90,-180,.09375,.140625),'ncep_gfs013':(-89.912125,-180,2*89.912125/1535,.1171875),
'meteofrance_arpege_world025':(-90,-180,.25,.25),'cmc_gem_gdps_15km':(-90,-180,.15,.15),'ecmwf_aifs025_single':(-90,-180,.25,.25),'ncep_aigfs025':(-90,-180,.25,.25),'jma_gsm':(-90,-180,.5,.5),'cma_grapes_global':(-89.9375,-180,.125,.125)}
def pick(cands,hs,e):   # cands list of (idx,km)
    n=min(cands,key=lambda q:q[1])[0]
    if hs(n)>-999 and abs(hs(n)-e)<=100: return n
    land=[q for q in cands if hs(q[0])>-999]
    return min(land,key=lambda q:abs(hs(q[0])-e)+30*q[1])[0] if land else n
if 'native' in m:
    import open_data as od
    src='openmeteo/data/dwd_icon_global_native/static'
    def grab(p):
        import tempfile
        with tempfile.NamedTemporaryFile(suffix='.om') as f:
            f.write(fs.cat(p)); f.flush(); r=omfiles.OmFileReader.from_path(f.name)
            if r.is_array: return np.asarray(r[:]).ravel()
            q=[r.get_child_by_index(i) for i in range(r.num_children)]; return {c.name:np.asarray(c[:]).ravel() for c in q if c.is_array}
    P=grab(src+'/coordinates.om'); H=grab(src+'/HSURF.om'); print(len(H))
    sq=[(0,pick(od.nearest(P['lat'],P['lon'],s['lat'],s['lng']),lambda i:float(H[i]),s['e'])) for s in st]; gh=[float(H[i]) for _,i in sq]
elif m=='ecmwf_ifs':
    import open_data as od
    H=np.asarray(op(D+'/HSURF.om')[:]).ravel(); sq=[(0,pick(od.squares_around(s['lat'],s['lng']),lambda i:float(H[i]),s['e'])) for s in st]; gh=[float(H[i]) for _,i in sq]
else:
    la0,lo0,dy,dx=G[m]; src=D if m!='ncep_aigfs025' else 'openmeteo/data/ecmwf_aifs025_single/static'
    H=np.asarray(op(src+'/HSURF.om')[:]); sq=[]
    for s in st:
        y=round((s['lat']-la0)/dy); x=round((s['lng']-lo0)/dx)
        c=[((a,b),math.hypot(la0+a*dy-s['lat'],(lo0+b*dx-s['lng'])*math.cos(math.radians(s['lat'])))*111.2) for a in(y-1,y,y+1) for b in(x-1,x,x+1)]
        sq.append(pick(c,lambda i:float(H[i]),s['e']))
    gh=[float(H[i]) for i in sq]
N=151; V=['t']; out=np.full((len(days),len(st),5,N),np.nan,'f4')
MC={}
def meta(p):
    if p in MC: return MC[p]
    for a in range(6):
        try: MC[p]=json.load(urllib.request.urlopen(f'https://openmeteo.s3.amazonaws.com/{p}/meta.json',timeout=60)); return MC[p]
        except Exception: time.sleep(1+a)
    raise SystemExit('meta '+p)
def one(job):
    di,v=job; d=days[di]; p=f'{R}/{d:%Y/%m/%d}/{hh}00Z'
    t0=datetime(d.year,d.month,d.day,int(hh))
    def file(n):
        for a in range(3):
            try: r=op(f'{p}/{n}.om'); break
            except FileNotFoundError: return None
            except Exception: time.sleep(1)
        else: return None
        md=meta(p[10:])
        hrs=np.array([(datetime.strptime(x,'%Y-%m-%dT%H:%MZ')-t0).total_seconds()/3600 for x in md['valid_times']])
        hrs=hrs[len(hrs)-r.shape[-1]:]; res=[]
        for i in sq:
            for a in range(4):
                try: res.append(np.asarray(r[i[0]:i[0]+1,i[1]:i[1]+1,:]).ravel().astype(float)); break
                except Exception:
                    if a==3: res.append(np.full(len(hrs),np.nan))
                    time.sleep(1)
        return hrs,np.array(res)
    def interp(h,a):
        g=np.arange(N); o=np.full((len(a),N),np.nan)
        for k,x in enumerate(a):
            ok=np.isfinite(x)
            if ok.sum()>5: o[k]=np.interp(g,h[ok],x[ok],left=np.nan,right=np.nan)
        return o
    def rain(h,a):
        o=np.full((len(a),N),np.nan); prev=0
        for j,t in enumerate(h):
            t=int(t)
            if t>0:
                for q in range(prev+1,min(t,N-1)+1): o[:,q]=a[:,j]/(t-prev)
            prev=t
        return o
    if v=='t':
        f=file('temperature_2m'); 
        if f: out[di,:,0]=interp(*f)+np.array([(gh[k]-st[k]['e'])*.0065 if gh[k]>-999 else 0 for k in range(len(st))])[:,None]
    if v=='p':
        f=file('precipitation'); 
        if f: out[di,:,1]=rain(*f)
    if v=='g':
        f=file('wind_gusts_10m')
        if f: out[di,:,2]=interp(*f)*3.6
    if v=='w':
        f=file('wind_speed_10m')
        if f: out[di,:,3]=interp(*f)*3.6
        else:
            a,b=file('wind_u_component_10m'),file('wind_v_component_10m')
            if a and b: out[di,:,3]=interp(a[0],np.hypot(a[1],b[1]))*3.6
    if v=='h':
        f=file('relative_humidity_2m')
        if f: out[di,:,4]=interp(*f)
        else:
            a=file('dew_point_2m')
            if a: out[di,:,4]=interp(*a)
t=time.time()
with ThreadPoolExecutor(64) as pool: list(pool.map(one,[(d,v) for d in range(len(days)) for v in V]))
np.save(f'run_{m}_{hh}.npy',out)
print(m,hh,round(time.time()-t),'s, have',{v:round(float(np.isfinite(out[:,:,i,24]).mean()),2) for i,v in enumerate(V)},'gust max',np.nanmax(out[:,:,2]) if np.isfinite(out[:,:,2]).any() else None,'rain/day',round(float(np.nanmean(out[:,:,1,1:25]))*24,2),flush=True)
