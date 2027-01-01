"""Step 1 of 3: how much natural land is around every walk, 500 m to 10 km. (1 Jan 2027)

Usage: LAND_USE=<clum_50m_2023.tiff> python3 scripts/fit-bush-cover/around.py   (writes /tmp/nat3.json)

Lucas asked whether 1 km is too small, and said real bush means any potential
habitat. For each walk's main option and each distance: percent of dry land that
is natural (cover.py's rule), that is bush by the older rule, that is farmland,
and that is natural and joined up with the walk. around_sydney.py and
around_country.py test the distances. Results: docs/research/scoring-model.md,
"Big bush first". Nothing here is loaded by the app.
"""
import json,math,os,sys,importlib.util,numpy as np,rasterio
from rasterio.merge import merge
from rasterio.vrt import WarpedVRT
from rasterio.transform import from_origin
from rasterio.features import geometry_mask,rasterize
from rasterio.enums import Resampling
from scipy.ndimage import uniform_filter,distance_transform_edt,label
from concurrent.futures import ProcessPoolExecutor
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',GDAL_HTTP_MAX_RETRY='5',GDAL_HTTP_RETRY_DELAY='1')
from pathlib import Path
R=str(Path(__file__).resolve().parents[2])+'/'
sp=importlib.util.spec_from_file_location('c',R+'scripts/spot-habitat/cover.py');C=importlib.util.module_from_spec(sp);sp.loader.exec_module(C)
RAD=(500,1000,2000,3000,5000,10000);PX=40.
def one(i):
    try:
        r=json.load(open(R+'records/routes/%s.json'%i));o=next((o for o in r['options'] if o.get('pick')=='main'),r['options'][0]);p=o['path']
        la=sum(x[0] for x in p)/len(p);kx,ky=111320*math.cos(math.radians(la)),110574
        res=PX/ky;resx=res
        pad=10300
        box=(min(x[1] for x in p)-pad/kx,min(x[0] for x in p)-pad/ky,max(x[1] for x in p)+pad/kx,max(x[0] for x in p)+pad/ky)
        s=[]
        for n in C.tiles(box):
            try:s.append(rasterio.open(C.COVER%n))
            except rasterio.errors.RasterioIOError:pass   # all sea
        a,t=merge(s,bounds=box,res=(res,res));a=a[0];H,W=a.shape
        with rasterio.open(os.environ.get('LAND_USE') or C.LAND_USE) as d, WarpedVRT(d,crs='EPSG:4326',transform=t,width=W,height=H,resampling=Resampling.nearest) as v: u=v.read(1)
        built=uniform_filter((a==50).astype('f4'),size=5)<.1
        tree=np.isin(a,C.BUSH);plan=((u>=310)&(u<=314))|((u>=410)&(u<=414))|((u>=340)&(u<=349))|((u>=440)&(u<=449))
        wild=((u>=110)&(u<=222))|((u>=610)&(u<=614))|((u>=630)&(u<=633))|((u>=650)&(u<=663))
        old=tree&built;nat=built&((tree&~plan)|(np.isin(a,(30,60,100))&wild)|((a==40)&(u>=110)&(u<=134)))
        farm=built&~nat&(a!=80)
        dry=(a!=80)&(a>0)
        line=rasterize([({'type':'LineString','coordinates':[(x[1],x[0]) for x in p]} if len(p)>1 else {'type':'Point','coordinates':(p[0][1],p[0][0])},1)],out_shape=a.shape,transform=t,all_touched=True)
        dist=distance_transform_edt(line==0,sampling=(res*ky,res*kx))
        lab,_=label(nat,np.ones((3,3)));own=np.unique(lab[(dist<=60)&nat]);con=np.isin(lab,own[own>0])
        out={}
        for m in RAD:
            k=dry&(dist<=m);n=k.sum()
            out[m]=[round(100*float(x[k].sum()/n),1) if n else None for x in(nat,old,farm,con)]
        return i,out
    except Exception as e: return i,repr(e)[:200]
if __name__=='__main__':
    ids=sys.argv[1:] or [f[:-5] for f in sorted(os.listdir(R+'records/spot-habitat')) if not f.startswith('_')]
    with ProcessPoolExecutor(20) as ex: res=dict(ex.map(one,ids,chunksize=4))
    bad=[(k,v) for k,v in res.items() if isinstance(v,str)];print(len(res),'bad',len(bad),bad[:3])
    if not sys.argv[1:]: json.dump({k:v for k,v in res.items() if not isinstance(v,str)},open('/tmp/nat3.json','w'))
    else:
        for k,v in res.items():print(k,v)
