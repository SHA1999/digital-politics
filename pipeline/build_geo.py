"""Build the web app's bundled geography for AC 160 Dharmavaram from open data.

Real:      village / mandal / AC polygons (LGD), roads, water, buildings, places (Overture), state ACs (DataMeet).
Synthetic: ward polygons, polling booths and booth areas (no open official geometry exists). Flagged `syn: 1`.

usage: build_geo.py <villages.geojson> <mandals.geojson> <datameet_ac.shp> <overture_dir> <out_dir>
"""
import sys, json, re, math, os, collections
import numpy as np, geopandas as gpd, pandas as pd, shapely
from shapely import STRtree
from shapely.geometry import Point, MultiPoint, Polygon, LineString
from shapely.ops import unary_union, substring
from scipy.cluster.vq import kmeans2

VIL, MAN, ACF, OV, OUT = sys.argv[1:6]
HERE = os.path.dirname(os.path.abspath(__file__))
UTM = 32643
TE = json.load(open(f"{HERE}/names_te.json", encoding="utf8"))
TE_K = {k.lower(): v for k, v in TE.items()}
rng = np.random.default_rng(160)

def enc(coords, p=5):
    """Google encoded polyline (lat,lng order): compact ASCII, gzips well."""
    f = 10 ** p; out = []; px = py = 0
    for x, y in coords:
        X, Y = round(x * f), round(y * f)
        for v in (Y - py, X - px):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 32: out.append(chr((32 | (v & 31)) + 63)); v >>= 5
            out.append(chr(v + 63))
        px, py = X, Y
    return "".join(out)

def polys(g):
    if g.is_empty: return []
    gs = [g] if g.geom_type == "Polygon" else [q for q in getattr(g, "geoms", []) if q.geom_type == "Polygon"]
    return [q for q in gs if q.area > 0]
def encpoly(g, p=6):
    g = shapely.set_precision(g.make_valid() if hasattr(g, "make_valid") else shapely.make_valid(g), 10 ** -p)  # snap to the grid, staying valid
    return [[enc(r.coords, p) for r in (q.exterior, *q.interiors)] for q in polys(g)]
def dump(name, o):
    s = json.dumps(o, ensure_ascii=False, separators=(",", ":"))
    open(f"{OUT}/{name}", "w", encoding="utf8").write(s); print(f"{name:28s}{len(s.encode())/1024:9.0f} KB")

# ---------- boundaries (real) ----------
man = gpd.read_file(MAN).sort_values("subdt_lgd").reset_index(drop=True)
vil = gpd.read_file(VIL)
vil["name"] = [re.sub(r"\s+", " ", (a or "").strip()) or (b or "").title() for a, b in zip(vil.vilname11, vil.vilnam_soi)]
vil["nocode"] = [str(c) in ("0", "None", "nan", "") for c in vil.vilcode11]
vil = vil.sort_values(["subdt_lgd", "nocode", "vilcode11", "name"]).reset_index(drop=True)
vm = vil.to_crs(UTM); mm = man.to_crs(UTM)
ac_m = unary_union(mm.geometry.values); ac_ll = unary_union(man.geometry.values)
to_ll = lambda gs: list(gpd.GeoSeries(gs, crs=UTM).to_crs(4326))
dm = gpd.read_file(ACF); st_all = dm[dm.ST_NAME.str.upper().isin(["ANDHRA PRADESH", "TELANGANA"])].copy()
dm160 = st_all[(st_all.AC_NO == 279)].iloc[0].geometry
miss = sorted(n for n in vil.name if n.lower() not in TE_K); print("no Telugu name:", miss)
te = lambda n: TE_K.get(n.lower(), n)

# ---------- buildings (real footprints) ----------
b = gpd.read_parquet(f"{OV}/building.parquet", columns=["id", "geometry"]).to_crs(UTM)
b = b[b.geometry.geom_type.isin(["Polygon", "MultiPolygon"])]
b["area"] = b.area; b = b[b.area >= 15].copy()
cen = b.geometry.centroid
vt = STRtree(vm.geometry.values); q = vt.query(cen.values, predicate="within")
bv = np.full(len(b), -1); bv[q[0]] = q[1]
b["v"] = bv; b["px"] = cen.x.values; b["py"] = cen.y.values
b = b[b.v >= 0].sort_values(["v", "id"]).reset_index(drop=True); print("buildings in AC", len(b))

# ---------- synthetic wards + booths ----------
def voronoi_cells(seeds, region):
    if len(seeds) == 1: return [region]
    vd = shapely.voronoi_polygons(MultiPoint(seeds), extend_to=region.envelope.buffer(5000))
    cells = list(vd.geoms); t = STRtree(cells); out = []
    for s in seeds: out.append(cells[t.query(Point(s), predicate="intersects")[0]].intersection(region))
    return out
def centres(xy, k):
    if k <= 1 or len(xy) <= k: return np.array([np.median(xy, 0)])
    c, l = kmeans2(xy, k, minit="++", seed=160, iter=30)
    return np.array([c[i] for i in range(k) if (l == i).any()])
wards, booths = [], []
ELECTORS_TARGET = 242000
counts = b.groupby("v").size()
tot_booths = 270
def add_booths(region, xy, vi, wi):
    k = max(1, round(len(xy) / len(b) * tot_booths))
    c = centres(xy, k)
    c = np.array(sorted(c.tolist(), key=lambda p: (-p[1], p[0])))
    for s, cell in zip(c, voronoi_cells([tuple(x) for x in c], region)):
        d = np.hypot(xy[:, 0] - s[0], xy[:, 1] - s[1]); j = int(d.argmin())
        booths.append(dict(v=vi, w=wi, g=cell, pt=Point(xy[j])))
for vi, r in vm.iterrows():
    xy = b.loc[b.v == vi, ["px", "py"]].values
    if r["name"] == "Dharmavaram (M)":
        c = centres(xy, 40); c = np.array(sorted(c.tolist(), key=lambda p: (-round(p[1] / 700), p[0])))
        cells = voronoi_cells([tuple(x) for x in c], r.geometry)
        near = np.argmin(((xy[:, None, :] - c[None]) ** 2).sum(2), 1)
        for wi, cell in enumerate(cells):
            wards.append(dict(v=vi, no=wi + 1, g=cell)); add_booths(cell, xy[near == wi], vi, wi)
    else: add_booths(r.geometry, xy if len(xy) else np.array([[r.geometry.centroid.x, r.geometry.centroid.y]]), vi, -1)
bt = STRtree([x["g"] for x in booths])
q = bt.query(shapely.points(b.px.values, b.py.values), predicate="intersects"); bb = np.full(len(b), -1); bb[q[0]] = q[1]; b["booth"] = bb
b = b[b.booth >= 0].reset_index(drop=True)
print("booths", len(booths), "wards", len(wards), "buildings/booth", b.groupby("booth").size().describe()[["min", "50%", "max"]].tolist())

# ---------- streets (real), split at intersections ----------
KEEP = dict(trunk=0, primary=1, secondary=2, tertiary=3, unclassified=4, residential=5, living_street=5, unknown=6)
seg = pd.read_parquet(f"{OV}/segment.parquet", columns=["id", "subtype", "class", "names", "connectors", "geometry"])
seg["geometry"] = shapely.from_wkb(seg.geometry.values); seg = gpd.GeoDataFrame(seg, geometry="geometry", crs=4326)
rail = seg[seg.subtype == "rail"]
seg = seg.rename(columns={"class": "cls"})
road = seg[(seg.subtype == "road") & seg["cls"].isin(KEEP)].to_crs(UTM)
E = []
for r in road.itertuples():
    L = r.geometry.length
    cuts = sorted({0.0, 1.0, *[round(float(c["at"]), 9) for c in (r.connectors if r.connectors is not None else [])]})
    nm = (r.names or {}).get("primary") if isinstance(r.names, dict) else None
    for a, z in zip(cuts, cuts[1:]):
        if (z - a) * L < 4: continue
        g = substring(r.geometry, a, z, normalized=True)
        # long rural links become several assignable units of at most ~800 m
        n = max(1, math.ceil(g.length / 800))
        for i in range(n): E.append((KEEP[r.cls], nm, substring(g, i / n, (i + 1) / n, normalized=True) if n > 1 else g))
mid = np.array([e[2].interpolate(.5, normalized=True) for e in E])
q = bt.query(mid, predicate="intersects"); eb = np.full(len(E), -1); eb[q[0]] = q[1]
E = [(booths[k]["v"], int(k), *e) for e, k in zip(E, eb) if k >= 0]
E.sort(key=lambda e: (e[1], e[2], -e[4].length))
km = sum(e[4].length for e in E) / 1000; print("street units", len(E), "km", round(km))
lines = [e[4].simplify(1.0) for e in E]
ll = to_ll(lines)
names = sorted({e[3] for e in E if e[3]}); ni = {n: i for i, n in enumerate(names)}
dump("streets.json", dict(names=names, b=[e[1] for e in E], c=[e[2] for e in E], n=[ni.get(e[3], -1) for e in E], g=[enc(l.coords) for l in ll]))

# each building -> nearest street unit in the same booth area if possible
st = STRtree(lines); pts = shapely.points(b.px.values, b.py.values)
ix, _ = st.query_nearest(pts, return_distance=True, all_matches=False); near = np.zeros(len(b), int); near[ix[0]] = ix[1]; b["s"] = near
b["q"] = b.groupby("s").cumcount()  # house number on its street: house id is "street:q"
bl = b.copy(); bl["geometry"] = b.geometry.simplify(.4); bl = bl.to_crs(4326)
for vi, d in bl.groupby("v"):
    dump(f"b/{vi}.json", dict(s=d.s.tolist(), q=d.q.tolist(), b=d.booth.tolist(), a=[round(x) for x in d["area"]], g=[enc(polys(g)[0].exterior.coords[:-1], 6) for g in d.geometry]))
hps = b.groupby("s").size()
blc = b.groupby("booth").size()

def bbox(g): return [round(x, 5) for x in g.bounds]
def lbl(g):
    p = shapely.maximum_inscribed_circle(max(polys(g), key=lambda q: q.area)).coords[0]; return [round(c, 5) for c in p]
def village_label(vi):
    xy = b.loc[b.v == vi, ["px", "py"]].values
    c = centres(xy, max(1, min(6, len(xy) // 150)))
    best = c[np.argmax([(np.hypot(*(xy - s).T) < 400).sum() for s in c])]
    p = to_ll([Point(best)])[0]; return [round(p.x, 5), round(p.y, 5)]
bpt = to_ll([x["pt"] for x in booths]); bgl = to_ll([x["g"] for x in booths]); wgl = to_ll([w["g"] for w in wards])
dump("boundaries.json", dict(
    ac=dict(no=160, old=279, name="Dharmavaram", te=te("Dharmavaram"), bbox=bbox(ac_ll), g=encpoly(ac_ll), km2=round(ac_m.area / 1e6, 1)),
    datameet=encpoly(dm160),
    mandals=[dict(lgd=int(r.subdt_lgd), name=r.sdtname, te=te(r.sdtname), km2=round(mm.geometry[i].area / 1e6, 1), bbox=bbox(r.geometry), at=lbl(r.geometry), g=encpoly(r.geometry)) for i, r in man.iterrows()],
    villages=[dict(lgd=int(r.vil_lgd) if r.vil_lgd else 0, name=r["name"], te=te(r["name"]), soi=r.vilnam_soi, gp=(r.gp_name or "").title(), m=int(man.index[man.subdt_lgd == r.subdt_lgd][0]), km2=round(vm.geometry[i].area / 1e6, 2),
        nb=int(counts.get(i, 0)), bbox=bbox(r.geometry), at=village_label(i), g=encpoly(r.geometry)) for i, r in vil.iterrows()],
    wards=[dict(no=w["no"], v=w["v"], syn=1, bbox=bbox(g), at=lbl(g), g=encpoly(g)) for w, g in zip(wards, wgl)],
    booths=[dict(v=x["v"], w=x["w"], syn=1, nb=int(blc.get(i, 0)), at=[round(p.x, 6), round(p.y, 6)], bbox=bbox(g), g=encpoly(g)) for i, (x, p, g) in enumerate(zip(booths, bpt, bgl))]))
dump("houses_per_street.json", [int(hps.get(i, 0)) for i in range(len(E))])

# ---------- context: water, rail, landmarks ----------
w = pd.read_parquet(f"{OV}/water.parquet", columns=["subtype", "class", "names", "geometry"]); w["geometry"] = shapely.from_wkb(w.geometry.values)
w = gpd.GeoDataFrame(w, geometry="geometry", crs=4326); view = ac_ll.buffer(.03)
w = w[w.intersects(view)]
nm = lambda x: x.get("primary") if isinstance(x, dict) else None
rail_c = [enc(g.simplify(5e-5).coords) for g in rail.geometry if g.intersects(view)]
W = [dict(n=nm(r.names), k="p", g=encpoly(r.geometry.simplify(3e-5))) for r in w.itertuples() if "Polygon" in r.geometry.geom_type] + \
    [dict(n=nm(r.names), k="l", g=enc(r.geometry.simplify(3e-5).coords)) for r in w.itertuples() if r.geometry.geom_type == "LineString"]
dump("context.json", dict(water=W, rail=rail_c))

# ---------- state assembly constituencies (DataMeet, CC BY 2.5 IN) ----------
st_all = st_all[st_all.AC_NO.between(1, 294)].dissolve("AC_NO", as_index=False)
print("state ACs", len(st_all), "missing", sorted(set(range(1, 295)) - set(st_all.AC_NO.astype(int))))
topo = gpd.GeoSeries(shapely.coverage_simplify(st_all.geometry.make_valid().values, .004) if hasattr(shapely, "coverage_simplify") else st_all.geometry.simplify(.004))
S = []
for r, g in zip(st_all.itertuples(), topo):
    if r.AC_NO == 279: g = ac_ll.simplify(.002)
    old = int(r.AC_NO); ts = old <= 119
    S.append(dict(s="TS" if ts else "AP", no=old if ts else old - 119, old=old, name=r.AC_NAME, d=str(r.DIST_NAME).title(), pc=str(r.PC_NAME).title(), bbox=bbox(g), at=lbl(g), g=encpoly(g, 4)))
dump("state.json", S)
