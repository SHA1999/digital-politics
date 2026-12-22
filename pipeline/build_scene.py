"""Dressing for the 3D scene: tree positions and landmark names. Run after build_geo.py and build_tiles.py.

Real:         landmark names and positions (Overture places).
Illustrative: trees. They are scattered where the satellite picture is green or beside mapped roads, clear of roads,
              buildings and water. They are not a survey of real trees.

usage: build_scene.py <overture_dir> <web_public_data_dir>
"""
import sys, json, math
import numpy as np, shapely, pyarrow.parquet as pq
from shapely import STRtree
from shapely.geometry import Point, LineString, Polygon
from PIL import Image

OV, D = sys.argv[1:3]
rng = np.random.default_rng(7)
KX, KY = 111320 * math.cos(math.radians(14.4)), 110574

def dec(s, p=5):
    out, v, sh, cur, i = [], 0, 0, [0, 0], 0
    for ch in s:
        c = ord(ch) - 63; v |= (c & 31) << sh; sh += 5
        if c < 32: cur[i] += ~(v >> 1) if v & 1 else v >> 1; i ^= 1; v = sh = 0; (i == 0) and out.append((cur[1] / 10 ** p, cur[0] / 10 ** p))
    return np.array(out)
def enc(pts, p=5):
    out, px, py = [], 0, 0
    for x, y in pts:
        X, Y = round(x * 10 ** p), round(y * 10 ** p)
        for v in (Y - py, X - px):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 32: out.append(chr((32 | (v & 31)) + 63)); v >>= 5
            out.append(chr(v + 63))
        px, py = X, Y
    return "".join(out)
load = lambda f: json.load(open(f"{D}/{f}", encoding="utf8"))
B, S, W = load("boundaries.json"), load("streets.json"), load("context.json")["water"]
m = lambda a: np.asarray(a) * [KX, KY]
key = next(k for k in ("g", "line", "l") if k in S)
roads = [LineString(m(dec(g))) for g in S[key]]
cls = S.get("c") or S.get("cls")
water = [Polygon(m(dec(r[0]))).buffer(4) for w in W if w["k"] == "p" for r in w["g"]]
RT, WT = STRtree(roads), STRtree(water)

Z, tiles = 13, {}
def green(lon, lat):
    """0 for bare or built ground, 1 for the darkest green, read from the bundled satellite tiles."""
    n = 2 ** Z; fx = (lon + 180) / 360 * n; fy = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n; x, y = int(fx), int(fy)
    if (x, y) not in tiles:
        try: tiles[x, y] = np.asarray(Image.open(f"{D}/sat/{Z}/{x}/{y}.webp").convert("RGB")).astype(float)
        except FileNotFoundError: tiles[x, y] = None
    t = tiles[x, y]
    if t is None: return 0
    r, g, b = t[int((fy - y) * t.shape[0]), int((fx - x) * t.shape[1])]
    return max(0., min(1., (g - r) / 26 + 0.15)) * max(0., min(1., (150 - g) / 70))

out, total = [], 0
for v, vil in enumerate(B["villages"]):
    f = load(f"b/{v}.json"); fp = [Polygon(m(dec(g, 6))) for g in f["g"]]; BT = STRtree(fp) if fp else None
    cand = []
    if fp:  # near homes: yards, lanes and edges of the built area
        c = np.array([p.centroid.coords[0] for p in fp]); k = min(26000, len(c) * 3)
        cand += [(q, 0.5) for q in c[rng.integers(0, len(c), k)] + rng.normal(0, 26, (k, 2))]
        k2 = min(9000, len(c) * 2); cand += [(q, 1.15) for q in c[rng.integers(0, len(c), k2)] + rng.normal(0, 150, (k2, 2))]
    b = vil["bbox"]
    for i in RT.query(shapely.box(b[0] * KX, b[1] * KY, b[2] * KX, b[3] * KY)):  # avenues on main roads
        if cls[i] <= 2:
            L = roads[i]
            for d in np.arange(0, L.length, 34): 
                p, q = L.interpolate(d), L.interpolate(min(L.length, d + 1)); dx, dy = q.x - p.x, q.y - p.y; n = math.hypot(dx, dy) or 1; s = rng.choice([-1, 1]) * rng.uniform(8, 13)
                if rng.random() < .5: cand.append((np.array([p.x - dy / n * s, p.y + dx / n * s]), 9))
    keep = []
    if cand:
        P = np.array([c[0] for c in cand]); g = np.array([green(x / KX, y / KY) for x, y in P]); ok = rng.random(len(P)) < np.array([c[1] for c in cand]) * (0.2 + g * 1.5)
        P = P[ok]; pts = shapely.points(P)
        bad = np.zeros(len(P), bool)
        for T, d in ((BT, 2.6), (RT, 4.6), (WT, 0.1)):
            if T is not None and len(P): bad[T.query(pts, predicate="dwithin", distance=d)[0]] = True
        P = P[~bad]; order = np.lexsort((P[:, 0], np.floor(P[:, 1] / 60))); keep = [(x / KX, y / KY) for x, y in P[order]]
    out.append(enc(keep)); total += len(keep)
json.dump(out, open(f"{D}/trees.json", "w"), separators=(",", ":")); print("trees", total, sum(map(len, out)) // 1024, "KB")

KIND = {"hindu_place_of_worship": "worship", "hindu_temple": "worship", "mosque": "worship", "muslim_place_of_worship": "worship", "christian_place_of_worship": "worship", "church_cathedral": "worship", "place_of_worship": "worship", "hospital": "health", "public_health_clinic": "health", "train_station": "travel", "bus_station": "travel", "college_university": "school", "high_school": "school", "school": "school", "elementary_school": "school", "government_office": "office", "police_station": "office", "post_office": "office", "park": "park", "library": "office", "courthouse": "office", "stadium_arena": "park"}
ac = shapely.union_all([Polygon(dec(r[0], 6)) for r in B["ac"]["g"]]); seen, pl = [], []
from collections import Counter; cnt = Counter()
for r in sorted(pq.read_table(f"{OV}/place.parquet").to_pylist(), key=lambda r: -r["confidence"]):
    p = Point((r["bbox"]["xmin"] + r["bbox"]["xmax"]) / 2, (r["bbox"]["ymin"] + r["bbox"]["ymax"]) / 2)
    if not ac.contains(p): continue
    cnt[r["basic_category"]] += 1; k = KIND.get(r["basic_category"]); n = r["names"]["primary"]
    if not k or r["confidence"] < 0.6 or len(n) > 42 or not n.isascii() or 'district' in n or (k == "travel" and any(q["k"] == k and math.hypot((p.x - q["at"][0]) * KX, (p.y - q["at"][1]) * KY) < 900 for q in pl)) or any(math.hypot((p.x - x) * KX, (p.y - y) * KY) < 45 for x, y in seen): continue
    seen.append((p.x, p.y)); pl.append({"n": n, "k": k, "at": [round(p.x, 5), round(p.y, 5)]})
print(cnt.most_common(40)); json.dump(pl, open(f"{D}/places.json", "w"), ensure_ascii=False, separators=(",", ":")); print("places", len(pl))
