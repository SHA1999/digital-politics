/** Small planar/geodesic helpers shared by browser, server and tests. Coordinates are [lng, lat]. */
export type LL = [number, number];
export type Ring = LL[];
export type MultiPoly = Ring[][];
export type BBox = [number, number, number, number];

const R = 6371008.8, RAD = Math.PI / 180;

export function haversine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const dy = (b[1] - a[1]) * RAD, dx = (b[0] - a[0]) * RAD;
  const s = Math.sin(dy / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dx / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Local equirectangular projection. Error is under 0.1% across one constituency. */
export function projector(origin: LL) {
  const kx = R * RAD * Math.cos(origin[1] * RAD), ky = R * RAD;
  return {
    to: (p: ArrayLike<number>): [number, number] => [(p[0] - origin[0]) * kx, (p[1] - origin[1]) * ky],
    from: (x: number, y: number): LL => [x / kx + origin[0], y / ky + origin[1]],
  };
}

export function decodeLine(s: string, precision = 5): LL[] {
  const f = 10 ** precision, out: LL[] = [];
  let i = 0, x = 0, y = 0;
  while (i < s.length) {
    for (let k = 0; k < 2; k++) {
      let shift = 0, r = 0, c;
      do { c = s.charCodeAt(i++) - 63; r |= (c & 31) << shift; shift += 5; } while (c >= 32);
      const d = r & 1 ? ~(r >> 1) : r >> 1;
      if (k === 0) y += d; else x += d;
    }
    out.push([x / f, y / f]);
  }
  return out;
}
export const decodePoly = (g: string[][], precision = 6): MultiPoly => g.map(p => p.map(r => decodeLine(r, precision)));

export function lineLength(l: ArrayLike<ArrayLike<number>>): number {
  let d = 0;
  for (let i = 1; i < l.length; i++) d += haversine(l[i - 1], l[i]);
  return d;
}

export function inRing(p: ArrayLike<number>, r: Ring): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
export const inPoly = (p: ArrayLike<number>, m: MultiPoly) => m.some(poly => inRing(p, poly[0]) && !poly.slice(1).some(h => inRing(p, h)));

export function ringArea(r: Ring): number {
  if (r.length < 3) return 0;
  const { to } = projector(r[0]);
  let a = 0;
  for (let i = 0; i < r.length; i++) { const p = to(r[i]), q = to(r[(i + 1) % r.length]); a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}
/** Area in square metres. */
export const polyArea = (m: MultiPoly) => m.reduce((s, p) => s + Math.abs(ringArea(p[0])) - p.slice(1).reduce((h, r) => h + Math.abs(ringArea(r)), 0), 0);

export function bboxOf(m: MultiPoly): BBox {
  const b: BBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of m) for (const c of p[0]) { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); }
  return b;
}
export const bboxHit = (a: BBox, b: BBox) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/**
 * Outline of several touching areas. Neighbours share exact corners, so an edge used twice lies inside and drops out.
 * `rings` run around the whole; `holes` are gaps enclosed by it.
 */
export function outline(areas: MultiPoly[]): { rings: Ring[]; holes: Ring[] } {
  const key = (p: LL) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`, once = new Map<string, [LL, LL]>();
  for (const g of areas) for (const poly of g) for (const r of poly) for (let i = 1; i < r.length; i++) { const a = key(r[i - 1]), b = key(r[i]); if (a === b) continue; const k = a < b ? `${a}|${b}` : `${b}|${a}`; if (!once.delete(k)) once.set(k, [r[i - 1], r[i]]); }
  const at = new Map<string, Set<string>>(); for (const [k, [a, b]] of once) for (const p of [a, b]) { const s = at.get(key(p)); if (s) s.add(k); else at.set(key(p), new Set([k])); }
  const all: Ring[] = [];
  for (const [k0, [s, e]] of once) {
    if (!at.get(key(s))!.has(k0)) continue; const ring: Ring = [s]; let k = k0, p = e;
    for (;;) { for (const q of once.get(k)!) at.get(key(q))!.delete(k); ring.push(p); const n = [...at.get(key(p))!][0]; if (n === undefined || key(p) === key(s)) break; const [a, b] = once.get(n)!; k = n; p = key(a) === key(p) ? b : a; }
    if (ring.length > 3 && key(ring[0]) === key(ring[ring.length - 1])) all.push(ring);
  }
  const inside = (r: Ring) => all.filter(o => o !== r && inRing([(r[0][0] + r[1][0]) / 2, (r[0][1] + r[1][1]) / 2], o)).length % 2 === 1;
  return { rings: all.filter(r => !inside(r)), holes: all.filter(inside) };
}
