"""Build the light base map of Andhra Pradesh and Telangana shown behind the state and constituency views.

Real data: roads, water, forests and towns from Overture (OpenStreetMap), state outlines from the bundled Assembly seats,
and the coast farther out from Natural Earth (the npm package world-atlas, file land-10m.json).
usage: build_state.py <overture_state_dir> <land-10m.json> <public/data>     writes state_base.json
"""
import json, sys
import numpy as np, pyarrow.parquet as pq, shapely
from shapely.ops import linemerge, unary_union
OV, LAND, OUT = sys.argv[1:4]
BOX = shapely.box(76.4, 12.4, 85.0, 20.1); WIDE = shapely.box(60, 0, 105, 30)

def enc(coords, p):
    f = 10 ** p; out = []; px = py = 0
    for x, y in coords:
        X, Y = round(x * f), round(y * f)
        for v in (Y - py, X - px):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 32: out.append(chr((32 | (v & 31)) + 63)); v >>= 5
            out.append(chr(v + 63))
        px, py = X, Y
    return "".join(out)
def dec(s, p):
    f = 10 ** p; i = x = y = 0; o = []
    while i < len(s):
        r = []
        for _ in range(2):
            v = sh = 0
            while True:
                b = ord(s[i]) - 63; i += 1; v |= (b & 31) << sh; sh += 5
                if b < 32: break
            r.append(~(v >> 1) if v & 1 else v >> 1)
        y += r[0]; x += r[1]; o.append((x / f, y / f))
    return o
def parts(g, t): return [q for q in (g.geoms if hasattr(g, "geoms") else [g]) if q.geom_type == t and not q.is_empty]
def land():
    """Natural Earth land from TopoJSON: shared arcs, stored as whole-number steps."""
    t = json.load(open(LAND)); k, o = t["transform"]["scale"], t["transform"]["translate"]
    arcs = [np.cumsum(np.array(a), 0) * k + o for a in t["arcs"]]
    ring = lambda ids: np.concatenate([(arcs[i] if i >= 0 else arcs[~i][::-1])[1 if n else 0:] for n, i in enumerate(ids)])
    return unary_union([q for g in t["objects"]["land"]["geometries"] for p in (g["arcs"] if g["type"] == "MultiPolygon" else [g["arcs"]]) if (q := shapely.Polygon(ring(p[0]), [ring(h) for h in p[1:]]).buffer(0)).intersects(WIDE)])
def polys(gs, tol, least, box=BOX):
    u = shapely.simplify(unary_union([g.buffer(0) for g in gs]).intersection(box), tol)
    return [[enc(r.coords, 4) for r in (q.exterior, *[h for h in q.interiors if shapely.Polygon(h).area > least])] for q in parts(u, "Polygon") if q.area > least]
def read(n): t = pq.read_table(f"{OV}/{n}.parquet"); return t, shapely.from_wkb(t["geometry"].to_pylist())

seats = json.load(open(f"{OUT}/state.json", encoding="utf8")); states = {}; near = []
for s in ("AP", "TS"):
    u = unary_union([shapely.Polygon(dec(q[0], 4)).buffer(4e-4) for x in seats if x["s"] == s for q in x["g"]]).buffer(-4e-4)
    near.append(u); states[s] = [[enc(q.exterior.coords, 4)] for q in parts(u, "Polygon") if q.area > 1e-4]
NEAR = unary_union(near).simplify(0.02).buffer(0.22) # neighbouring roads and rivers stop a little way past the border
t, g = read("road"); cls = np.array(t["class"].to_pylist()); roads = {}
for k, want, tol, least in (("h", ("motorway", "trunk"), 4e-4, 0.01), ("p", ("primary",), 6e-4, 0.03)):
    m = linemerge([q for x in g[np.isin(cls, want)] for q in parts(x.intersection(NEAR), "LineString")])
    roads[k] = [enc(q.simplify(tol).coords, 4) for q in parts(m, "LineString") if q.length > least]
t, g = read("water"); area = np.isin(shapely.get_type_id(g), (3, 6)); a = shapely.area(g); c = np.array(t["class"].to_pylist())
water = polys(g[area & (a > np.where(c == "river", 2e-5, 1.2e-4))], 5e-4, 5e-5, NEAR)
river = [enc(q.simplify(8e-4).coords, 4) for q in parts(linemerge([q for x in g[(c == "river") & (shapely.get_type_id(g) == 1)] for q in parts(x.intersection(NEAR), "LineString")]), "LineString") if q.length > 0.25]
sea = polys([q.intersection(BOX) for q in read("sea")[1] if q.geom_type.endswith("Polygon")] + [WIDE.difference(land()).difference(BOX).buffer(2e-4)], 1e-3, 1e-3, WIDE)
park = polys([q for q in read("park")[1] if q.geom_type in ("Polygon", "MultiPolygon") and q.area > 1e-3], 1.5e-3, 1e-3, NEAR)

t, g = read("div"); rows = t.select(["names", "population", "subtype"]).to_pylist(); at = shapely.get_coordinates(shapely.centroid(g)); towns = []
for r, p in zip(rows, at):
    n = r["population"] or 0
    if r["subtype"] != "locality" or n < 25000 or "Metropolitan" in r["names"]["primary"] or not BOX.contains(shapely.Point(p)): continue
    cm = dict(r["names"]["common"] or []); towns.append((n, cm.get("en") or r["names"]["primary"], cm.get("te") or "", [round(float(p[0]), 4), round(float(p[1]), 4)]))
towns.sort(key=lambda x: -x[0]); towns = [x for i, x in enumerate(towns) if x[1].isascii() and all(abs(x[3][0] - y[3][0]) + abs(x[3][1] - y[3][1]) > 0.05 for y in towns[:i])]

o = {"roads": roads, "water": water, "river": river, "sea": sea, "park": park, "towns": [{"n": n, "te": te, "p": p, "at": at} for p, n, te, at in towns], "states": states}
j = json.dumps(o, ensure_ascii=False, separators=(",", ":")); open(f"{OUT}/state_base.json", "w", encoding="utf8").write(j)
print({k: (len(v) if isinstance(v, list) else {q: len(w) for q, w in v.items()}, round(len(json.dumps(v)) / 1024)) for k, v in o.items()}, round(len(j.encode()) / 1024), "KB"); print([x["n"] for x in o["towns"]][:40])
