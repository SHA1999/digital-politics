"""List recent Sentinel-2 scenes over the constituency with under 3% cloud, clearest first."""
import requests,re,concurrent.futures as cf
B='https://sentinel-cogs.s3.us-west-2.amazonaws.com/'
def ls(p): return re.findall(r'<Prefix>([^<]*/)</Prefix>',requests.get(B,params={'list-type':2,'prefix':p,'delimiter':'/'}).text)
jobs=[f'sentinel-s2-l2a-cogs/43/P/{t}/{m}/' for t in ('GR','GS','HR','HS') for m in ('2026/12','2026/11','2026/2','2026/1','2025/12')]
with cf.ThreadPoolExecutor(24) as ex:
    sc=[s for l in ex.map(ls,jobs) for s in l if 'L2A' in s]
    def meta(s):
        n=s.rstrip('/').split('/')[-1]
        try: p=requests.get(B+s+n+'.json').json()['properties']; return (n,p.get('eo:cloud_cover'),p.get('s2:nodata_pixel_percentage'))
        except Exception as e: return (n,None,None)
    r=[x for x in ex.map(meta,sc) if x[1] is not None]
r.sort(key=lambda x:x[1])
for x in r:
    if x[1]<3: print(*x)
