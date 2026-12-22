"""Extract the four mandals of AC 160 and their villages from LGD GeoParquet, and compare them with DataMeet.

usage: fetch_lgd.py <LGD_Villages.parquet> <LGD_Subdistricts.parquet> <India_AC.shp> <out_dir>
"""
import sys,duckdb,geopandas as g,shapely
from shapely import wkb
from shapely.ops import unary_union
V,S,AC,OUT=sys.argv[1:5]
c=duckdb.connect()
def load(t):
    d=c.sql(f"select * exclude(geometry), ST_AsWKB(geometry) w from '{t}' where stname ilike 'andhra%' and subdt_lgd in (5336,5337,5338,5339)").df() 
    return g.GeoDataFrame(d.drop(columns='w'),geometry=[wkb.loads(bytes(x)) for x in d.w],crs=4326)
v=load(V); s=load(S)
ac=g.read_file(AC); ac=ac[(ac.AC_NO==279)&(ac.ST_NAME=='ANDHRA PRADESH')&(ac.AC_NAME=='Dharmavaram')]
for n,d in (('villages',v),('mandals',s),('ac',ac)): d.to_file(f'{OUT}/{n}.geojson'); 
u=32643
a=lambda d:unary_union(d.to_crs(u).geometry.make_valid().values)
AV,AS,AA=a(v),a(s),a(ac)
km=1e6
print('areas villages/mandals/datameet',AV.area/km,AS.area/km,AA.area/km, sum(v.to_crs(u).area)/km)
iou=lambda x,y:x.intersection(y).area/x.union(y).area
print('IoU v-s',iou(AV,AS),' s-datameet',iou(AS,AA)); print(AS.geom_type, s.total_bounds)
print(s.assign(a=s.to_crs(u).area/km,npt=s.geometry.count_coordinates())[['sdtname','a','npt','ac_no']]); print(v.geometry.count_coordinates().sum())
for lbl,t in (('villages-only',AV.difference(AS)),('mandal-only',AS.difference(AV)),('AC excess',AA.difference(AS)),('mandal excess',AS.difference(AA))): print(lbl,t.area/km)
