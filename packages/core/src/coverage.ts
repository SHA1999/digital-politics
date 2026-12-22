/**
 * Street coverage from raw GPS.
 *
 * Fixes are filtered (accuracy, impossible speed), snapped to the street network with a
 * heading and continuity preference, then turned into covered intervals on each street unit.
 * House visits never feed into this: walking past a door is not a visit.
 */
import { decodeLine, haversine, projector, type LL } from './geo.ts';
import type { Fix, Mode, StreetFile, Track } from './types.ts';

export interface Net {
  n: number; len: Float64Array; line: LL[][]; xy: Float64Array[]; cum: Float64Array[];
  ends: Int32Array; adj: number[][]; grid: Map<number, number[]>; booth: number[]; cls: number[]; name: (string | null)[]; project: (p: ArrayLike<number>) => [number, number];
}
const CELL = 60, KEY = (cx: number, cy: number) => (cx + 5000) * 100000 + (cy + 5000);

export function buildNet(f: StreetFile, origin: LL): Net {
  const n = f.g.length, P = projector(origin), node = new Map<string, number>(), adj: number[][] = [];
  const net: Net = { n, len: new Float64Array(n), line: [], xy: [], cum: [], ends: new Int32Array(n * 2), adj, grid: new Map(), booth: f.b, cls: f.c, name: f.n.map(i => (i < 0 ? null : f.names[i])), project: P.to };
  const nodeOf = (p: LL) => { const k = p[0].toFixed(4) + p[1].toFixed(4); let i = node.get(k); if (i === undefined) { i = adj.length; node.set(k, i); adj.push([]); } return i; };
  for (let e = 0; e < n; e++) {
    const l = decodeLine(f.g[e]), xy = new Float64Array(l.length * 2), cum = new Float64Array(l.length);
    l.forEach((p, i) => { const q = P.to(p); xy[2 * i] = q[0]; xy[2 * i + 1] = q[1]; if (i) cum[i] = cum[i - 1] + Math.hypot(q[0] - xy[2 * i - 2], q[1] - xy[2 * i - 1]); });
    net.line.push(l); net.xy.push(xy); net.cum.push(cum); net.len[e] = cum[l.length - 1];
    const a = nodeOf(l[0]), b = nodeOf(l[l.length - 1]);
    net.ends[2 * e] = a; net.ends[2 * e + 1] = b; adj[a].push(e); if (b !== a) adj[b].push(e);
    const seen = new Set<number>();
    for (let i = 1; i < l.length; i++) {
      const steps = Math.max(1, Math.ceil((cum[i] - cum[i - 1]) / (CELL / 2)));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, k = KEY(Math.floor((xy[2 * i - 2] + (xy[2 * i] - xy[2 * i - 2]) * t) / CELL), Math.floor((xy[2 * i - 1] + (xy[2 * i + 1] - xy[2 * i - 1]) * t) / CELL));
        if (seen.has(k)) continue; seen.add(k);
        const c = net.grid.get(k); if (c) c.push(e); else net.grid.set(k, [e]);
      }
    }
  }
  return net;
}

/** Nearest point on street e: distance, metres along, and direction of the street there. */
function snap(net: Net, e: number, x: number, y: number) {
  const xy = net.xy[e], cum = net.cum[e];
  let best = Infinity, at = 0, dir = 0;
  for (let i = 1; i < cum.length; i++) {
    const ax = xy[2 * i - 2], ay = xy[2 * i - 1], dx = xy[2 * i] - ax, dy = xy[2 * i + 1] - ay, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0, d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
    if (d < best) { best = d; at = cum[i - 1] + t * (cum[i] - cum[i - 1]); dir = Math.atan2(dy, dx); }
  }
  return { d: best, at, dir };
}

export const TOLERANCE: Record<Mode, number> = { walk: 22, auto: 26, car: 30 };
export const MAX_SPEED: Record<Mode, number> = { walk: 4, auto: 17, car: 34 };

export function cleanFixes(fixes: Fix[], mode: Mode): Fix[] {
  const out: Fix[] = [];
  let rejected = 0;
  for (const f of fixes) {
    if (f[3] > 60) continue;
    const p = out[out.length - 1];
    if (p) {
      const dt = f[2] - p[2];
      if (dt <= 0) continue;
      // After several consecutive "jumps" the earlier point was the outlier or there was a real gap.
      if (haversine(p, f) / dt > MAX_SPEED[mode] * 1.5 && rejected < 3) { rejected++; continue; }
    }
    rejected = 0; out.push(f);
  }
  return out;
}

/** Distance travelled. Jitter while standing still is ignored by requiring movement beyond the noise floor. */
export function travelled(fixes: Fix[], mode: Mode): number {
  const f = cleanFixes(fixes, mode); let d = 0, anchor = f[0];
  for (const p of f) { const s = haversine(anchor, p); if (s > Math.max(6, Math.min(p[3], 12))) { d += s; anchor = p; } }
  return d;
}

export interface Hit { street: number; from: number; to: number; t: number }
/** Match one track. Returns covered spans with the time (s) each was entered. */
export function matchTrack(net: Net, tr: Pick<Track, 'fixes' | 'mode'>): Hit[] {
  const tol = TOLERANCE[tr.mode], hits: Hit[] = [], fx = cleanFixes(tr.fixes, tr.mode);
  let prev = -1, prevAt = 0, px = 0, py = 0, pt = 0, cur: Hit | null = null;
  const endAt = (e: number, node: number) => (net.ends[2 * e] === node ? 0 : net.len[e]);
  const span = (e: number, a: number, b: number, t: number) => {
    if (cur && cur.street === e) { cur.from = Math.min(cur.from, a, b); cur.to = Math.max(cur.to, a, b); }
    else hits.push((cur = { street: e, from: Math.min(a, b), to: Math.max(a, b), t }));
  };
  for (const f of fx) {
    const [x, y] = net.project(f), cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    const mv = Math.hypot(x - px, y - py), head = Math.atan2(y - py, x - px);
    let best = -1, bs = Infinity, bat = 0; const seen = new Set<number>();
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const e of net.grid.get(KEY(cx + i, cy + j)) ?? []) {
      if (seen.has(e)) continue; seen.add(e);
      const s = snap(net, e, x, y); if (s.d > tol) continue;
      let score = s.d;
      if (prev >= 0 && mv > 8) score += 14 * Math.abs(Math.sin(s.dir - head));
      if (e === prev) score -= 6;
      else if (prev >= 0 && [0, 1].some(k => [0, 1].some(m => net.ends[2 * e + k] === net.ends[2 * prev + m]))) score -= 3;
      if (score < bs) { bs = score; best = e; bat = s.at; }
    }
    if (best < 0) { prev = -1; cur = null; px = x; py = y; pt = f[2]; continue; }
    if (prev === best) span(best, prevAt, bat, f[2]);
    else if (prev < 0 || f[2] - pt > 120) { cur = null; span(best, bat, bat, f[2]); }
    else {
      const path = connect(net, prev, best, Math.max(80, mv * 2.2 + 60));
      if (path) {
        span(prev, prevAt, endAt(prev, path.nodes[0]), pt);
        path.edges.forEach(e => { cur = null; span(e, 0, net.len[e], f[2]); });
        cur = null; span(best, endAt(best, path.nodes[path.nodes.length - 1]), bat, f[2]);
      } else { cur = null; span(best, bat, bat, f[2]); }
    }
    prev = best; prevAt = bat; px = x; py = y; pt = f[2];
  }
  return hits;
}

/** Shortest street path between two units, bounded, so fast vehicles do not skip short blocks. */
function connect(net: Net, a: number, b: number, max: number): { nodes: number[]; edges: number[] } | null {
  const q: { node: number; d: number; nodes: number[]; edges: number[] }[] = [0, 1].map(k => ({ node: net.ends[2 * a + k], d: 0, nodes: [net.ends[2 * a + k]], edges: [] }));
  const done = new Set<number>(), g0 = net.ends[2 * b], g1 = net.ends[2 * b + 1];
  while (q.length) {
    let i = 0; for (let j = 1; j < q.length; j++) if (q[j].d < q[i].d) i = j;
    const c = q.splice(i, 1)[0];
    if (c.node === g0 || c.node === g1) return c;
    if (done.has(c.node) || c.edges.length >= 5) continue; done.add(c.node);
    for (const e of net.adj[c.node]) {
      if (e === a || e === b) continue;
      const o = net.ends[2 * e] === c.node ? net.ends[2 * e + 1] : net.ends[2 * e], d = c.d + net.len[e];
      if (d <= max && !done.has(o)) q.push({ node: o, d, nodes: [...c.nodes, o], edges: [...c.edges, e] });
    }
  }
  return null;
}

export interface StreetCov { spans: [number, number][]; passes: number; last: string; modes: number }
export interface Coverage { street: Map<number, StreetCov>; travelled: number }
export const COVERED = 0.6;
const RETURN_GAP = 300;

export function addTrack(net: Net, cov: Coverage, tr: Track): Coverage {
  const perStreet = new Map<number, { a: number; spans: [number, number][] }[]>();
  for (const h of matchTrack(net, tr)) {
    if (h.to - h.from < 1) continue;
    const runs = perStreet.get(h.street) ?? []; if (!runs.length) perStreet.set(h.street, runs);
    const last = runs[runs.length - 1];
    if (last && h.t - last.a < RETURN_GAP) { last.spans.push([h.from, h.to]); last.a = h.t; } else runs.push({ a: h.t, spans: [[h.from, h.to]] });
  }
  const bit = tr.mode === 'walk' ? 1 : tr.mode === 'auto' ? 2 : 4;
  for (const [e, runs] of perStreet) {
    const c = cov.street.get(e) ?? { spans: [], passes: 0, last: '', modes: 0 }; cov.street.set(e, c);
    for (const r of runs) { if (spanLength(mergeSpans(r.spans)) >= 0.5 * net.len[e]) c.passes++; c.spans.push(...r.spans); }
    c.spans = mergeSpans(c.spans); c.modes |= bit; if (tr.date > c.last) c.last = tr.date;
  }
  cov.travelled += travelled(tr.fixes, tr.mode);
  return cov;
}
export const emptyCoverage = (): Coverage => ({ street: new Map(), travelled: 0 });
export const computeCoverage = (net: Net, tracks: Track[]) => tracks.reduce((c, t) => addTrack(net, c, t), emptyCoverage());

export function mergeSpans(s: [number, number][]): [number, number][] {
  const o = [...s].sort((a, b) => a[0] - b[0]), out: [number, number][] = [];
  for (const [a, b] of o) { const l = out[out.length - 1]; if (l && a <= l[1] + 5) l[1] = Math.max(l[1], b); else out.push([a, b]); }
  return out;
}
export const spanLength = (s: [number, number][]) => s.reduce((d, [a, b]) => d + b - a, 0);
export const fraction = (net: Net, cov: Coverage, e: number) => { const c = cov.street.get(e); return c ? Math.min(1, spanLength(c.spans) / net.len[e]) : 0; };

export interface CovSummary { streets: number; covered: number; totalKm: number; coveredKm: number; repeatedKm: number; missed: number[]; repeated: number[]; pct: number }
export function summarise(net: Net, cov: Coverage, include: (e: number) => boolean = () => true): CovSummary {
  const r: CovSummary = { streets: 0, covered: 0, totalKm: 0, coveredKm: 0, repeatedKm: 0, missed: [], repeated: [], pct: 0 };
  for (let e = 0; e < net.n; e++) {
    if (!include(e)) continue;
    const L = net.len[e] / 1000, f = fraction(net, cov, e), p = cov.street.get(e)?.passes ?? 0;
    r.streets++; r.totalKm += L; r.coveredKm += L * f;
    if (f >= COVERED) r.covered++; else r.missed.push(e);
    if (p > 1) { r.repeatedKm += L * (p - 1); r.repeated.push(e); }
  }
  r.pct = r.totalKm ? r.coveredKm / r.totalKm : 0;
  return r;
}

/** The recorded route drawn on the street centre lines it was matched to, for display only. Distances never use this. */
export function displayPath(net: Net, fixes: Fix[], mode: Mode): [number, number, number][] {
  const out: [number, number, number][] = [], tol = TOLERANCE[mode]; let prev = -1;
  const at = (e: number, m: number): LL => { const c = net.cum[e], l = net.line[e]; let i = 1; while (i < c.length - 1 && c[i] < m) i++; const k = c[i] > c[i - 1] ? (m - c[i - 1]) / (c[i] - c[i - 1]) : 0; return [l[i - 1][0] + (l[i][0] - l[i - 1][0]) * k, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * k]; };
  for (const f of cleanFixes(fixes, mode)) {
    const [x, y] = net.project(f), cx = Math.floor(x / CELL), cy = Math.floor(y / CELL); let best = -1, bs = Infinity, ba = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const e of net.grid.get(KEY(cx + i, cy + j)) ?? []) { const s = snap(net, e, x, y), score = s.d - (e === prev ? 6 : 0); if (s.d <= tol && score < bs) { bs = score; best = e; ba = s.at; } }
    const p = best < 0 ? ([f[0], f[1]] as LL) : at(best, ba), last = out[out.length - 1];
    if (best >= 0 && prev >= 0 && best !== prev && last) { // turn at the shared corner instead of cutting across it
      const node = [0, 1].map(k => net.ends[2 * best + k]).find(n => n === net.ends[2 * prev] || n === net.ends[2 * prev + 1]);
      if (node !== undefined) { const l = net.line[best], c = net.ends[2 * best] === node ? l[0] : l[l.length - 1], a = haversine(last as unknown as LL, c), b = haversine(c, p); if (a + b > 1 && a + b < 160) out.push([c[0], c[1], last[2] + ((f[2] - last[2]) * a) / (a + b)]); }
    }
    out.push([p[0], p[1], f[2]]); prev = best;
  }
  return out;
}
