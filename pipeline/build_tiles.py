"""Satellite (Sentinel-2 L2A, 23 Nov 2026) and terrain (AWS Terrain Tiles, terrarium) pyramids clipped to the constituency.

usage: build_tiles.py <boundaries.json bbox json> <out_dir>
Tiles are colour balanced by least-squares gain on the overlaps and feathered, so MGRS seams do not show.
"""
import sys, math, os, io, json, requests, numpy as np, rasterio, concurrent.futures as cf
from rasterio.transform import from_bounds
from rasterio.warp import reproject, Resampling, transform_bounds
from rasterio.windows import from_bounds as wfb, Window
from scipy.ndimage import distance_transform_edt as edt
from PIL import Image
OUT = sys.argv[1]
X0, Y0, X1, Y1 = 77.6225604, 14.2125772, 78.1738879, 14.6536768; PAD = .02
R = 6378137; C = 2 * math.pi * R
mx = lambda lo: math.radians(lo) * R
my = lambda la: math.log(math.tan(math.pi / 4 + math.radians(la) / 2)) * R
def trange(z, pad=PAD):
    n = 2 ** z; tx = lambda lo: int((mx(lo) + C / 2) / C * n); ty = lambda la: int((C / 2 - my(la)) / C * n)
    return tx(X0 - pad), tx(X1 + pad), ty(Y1 + pad), ty(Y0 - pad)
Z = 13; S = 512
a, b_, c, d = trange(Z); n = 2 ** Z
W, H = (b_ - a + 1) * S, (d - c + 1) * S
B = (a / n * C - C / 2, C / 2 - (d + 1) / n * C, (b_ + 1) / n * C - C / 2, C / 2 - c / n * C)
tf = from_bounds(*B, W, H)
def grab(t):
    u = f"https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/43/P/{t}/2026/11/S2C_43P{t}_20261123_0_L2A/TCI.tif"
    with rasterio.open(u) as s:
        w = wfb(*transform_bounds("EPSG:3857", s.crs, *B), s.transform).round_offsets().round_lengths().intersection(Window(0, 0, s.width, s.height))
        o = np.zeros((3, H, W), np.uint8)
        reproject(s.read(window=w), o, src_transform=s.window_transform(w), src_crs=s.crs, dst_transform=tf, dst_crs="EPSG:3857", resampling=Resampling.cubic, src_nodata=0, dst_nodata=0)
    return o
with cf.ThreadPoolExecutor(4) as ex: T = list(ex.map(grab, ("GS", "GR", "HS", "HR")))
M = [t.min(0) > 0 for t in T]
# per-channel log gain for each tile minimising disagreement on overlaps
G = np.ones((4, 3))
for ch in range(3):
    A, y = [], []
    for i in range(4):
        for j in range(i + 1, 4):
            m = (M[i] & M[j])[::7, ::7]
            if m.sum() < 500: continue
            p, q = T[i][ch][::7, ::7][m].astype(float), T[j][ch][::7, ::7][m].astype(float)
            r = np.zeros(4); r[i], r[j] = 1, -1; wt = 1; A.append(r * wt); y.append(np.log(np.median(q)) - np.log(np.median(p)))
    A.append(np.ones(4)); y.append(0); G[:, ch] = np.exp(np.linalg.lstsq(np.array(A), np.array(y), rcond=None)[0])
print("gains", G.round(3).tolist())
acc = np.zeros((3, H, W), np.float32); wsum = np.zeros((H, W), np.float32)
for t, m, g in zip(T, M, G):
    w = np.minimum(edt(np.pad(m[::4, ::4], 1))[1:-1, 1:-1] * 4, 700).astype(np.float32)
    w = np.asarray(Image.fromarray(w).resize((W, H), Image.BILINEAR)) * m + m * .01
    acc += t.astype(np.float32) * g[:, None, None].astype(np.float32) * w; wsum += w
img = acc / np.maximum(wsum, 1e-6)
# gentle tone curve: slightly less orange, a little more midtone separation
img = np.clip(img, 0, 255) / 255; lum = img.mean(0, keepdims=True); img = lum + (img - lum) * .88; img = np.clip(img ** .92, 0, 1)
im = Image.fromarray((img * 255).astype(np.uint8).transpose(1, 2, 0))
tot = cnt = 0
for z in range(7, Z + 1):
    f = 2 ** (Z - z); xa, xb, ya, yb = trange(z)
    base = Image.new("RGB", (S * (xb - xa + 1), S * (yb - ya + 1)), (96, 74, 58))
    sm = im.resize((W // f, H // f), Image.LANCZOS) if f > 1 else im
    base.paste(sm, (round((a / f - xa) * S), round((c / f - ya) * S)))
    for x in range(xa, xb + 1):
        for y in range(ya, yb + 1):
            os.makedirs(f"{OUT}/sat/{z}/{x}", exist_ok=True); p = f"{OUT}/sat/{z}/{x}/{y}.webp"
            base.crop(((x - xa) * S, (y - ya) * S, (x - xa + 1) * S, (y - ya + 1) * S)).save(p, quality=72, method=6); tot += os.path.getsize(p); cnt += 1
print("sat", cnt, "tiles", tot // 1024, "KB"); im.resize((1300, 1300 * H // W)).save(sys.argv[2])
def dem(t):
    z, x, y = t; r = requests.get(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png", timeout=40); r.raise_for_status()
    p = np.asarray(Image.open(io.BytesIO(r.content)).convert("RGB")).copy(); p[..., 2] &= 0xC0  # quarter-metre steps compress far better
    os.makedirs(f"{OUT}/dem/{z}/{x}", exist_ok=True); f = f"{OUT}/dem/{z}/{x}/{y}.png"; Image.fromarray(p).save(f, optimize=True); return os.path.getsize(f)
js = [(z, x, y) for z in range(8, 13) for q in [trange(z)] for x in range(q[0], q[1] + 1) for y in range(q[2], q[3] + 1)]
with cf.ThreadPoolExecutor(16) as ex: sz = list(ex.map(dem, js))
print("dem", len(sz), "tiles", sum(sz) // 1024, "KB"); json.dump({str(z): trange(z) for z in range(7, 14)}, open(f"{OUT}/tiles.json", "w"))
