"""Overture extract over plain HTTPS: read parquet footers, prune row groups by bbox stats, fetch only matches.

usage: fetch_overture.py <theme> <type> <out.parquet> [state <keep>]   e.g. transportation segment roads.parquet
With "state" it covers Andhra Pradesh and Telangana and keeps only the listed classes, e.g. state motorway,trunk,primary
"""
import sys,io,re,requests,threading,concurrent.futures as cf,time
import pyarrow as pa,pyarrow.parquet as pq,pyarrow.compute as pc
t,ty,out=sys.argv[1:4]; REL='2026-12-16.0'
x0,y0,x1,y1=77.60,14.19,78.20,14.68
keep=sys.argv[5].split(',') if len(sys.argv)>5 else None
if keep: x0,y0,x1,y1=76.4,12.4,85.0,20.1
B='https://overturemaps-us-west-2.s3.amazonaws.com/'; loc=threading.local()
def S():
    if not hasattr(loc,'s'): loc.s=requests.Session()
    return loc.s
def rng(u,h):
    for i in range(6):
        try:
            r=S().get(u,headers={'Range':h},timeout=60); r.raise_for_status(); return r.content
        except Exception as e: time.sleep(1+i)
    raise RuntimeError(u)
class F(io.RawIOBase):
    def __init__(s,u,n): s.u,s.n,s.p=u,n,0; s.tail=rng(u,f'bytes={max(0,n-1500000)}-{n-1}'); s.t0=n-len(s.tail)
    def seekable(s): return True
    def readable(s): return True
    def tell(s): return s.p
    def seek(s,o,w=0): s.p=o if w==0 else s.p+o if w==1 else s.n+o; return s.p
    def read(s,k=-1):
        if k<0:k=s.n-s.p
        if k==0:return b''
        d=s.tail[s.p-s.t0:s.p-s.t0+k] if s.p>=s.t0 else rng(s.u,f'bytes={s.p}-{s.p+k-1}')
        s.p+=len(d); return d
r=requests.get(B,params={'list-type':2,'prefix':f'release/{REL}/theme={t}/type={ty}/','max-keys':1000}).text
fs=[(B+k,int(z)) for k,z in re.findall(r'<Key>([^<]+)</Key>.*?<Size>(\d+)</Size>',r)]
T=time.time()
def one(a):
    f=pq.ParquetFile(F(*a),pre_buffer=True); m=f.metadata; ix={m.schema.column(i).path:i for i in range(m.num_columns)}
    hit=[]
    for g in range(m.num_row_groups):
        st=lambda c:m.row_group(g).column(ix['bbox.'+c]).statistics
        if st('xmin').min<x1 and st('xmax').max>x0 and st('ymin').min<y1 and st('ymax').max>y0: hit.append(g)
    if not hit: return None
    if keep:
        c='class' if t!='divisions' else 'subtype'; want=[k for k in ('id','bbox','geometry',c,'subtype','names','population','road_routes') if k in f.schema_arrow.names]
        L=[]
        for g in hit: # most rows are small streets, so look at the class before fetching any shapes
            h=f.read_row_group(g,columns=[c])
            if pc.any(pc.is_in(h[c],pa.array(keep))).as_py():
                x=f.read_row_group(g,columns=list(dict.fromkeys(want))); L.append(x.filter(pc.is_in(x[c],pa.array(keep))))
        if not L: return None
        d=pa.concat_tables(L)
    else: d=f.read_row_groups(hit)
    b=d['bbox'].combine_chunks()
    mk=pc.and_(pc.and_(pc.less(b.field('xmin'),x1),pc.greater(b.field('xmax'),x0)),pc.and_(pc.less(b.field('ymin'),y1),pc.greater(b.field('ymax'),y0)))
    return d.filter(mk)
with cf.ThreadPoolExecutor(24) as ex: L=[x for x in ex.map(one,fs) if x is not None and x.num_rows]
d=pa.concat_tables(L,promote_options='default'); pq.write_table(d,out); print(ty,len(fs),d.num_rows,round(time.time()-T),flush=True)
