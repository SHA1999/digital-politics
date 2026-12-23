import * as C from '@kshetra/core';

export interface Pose { at: C.LL; heading: number; kmh: number; done: boolean; on: boolean }
export interface TrackLine { id: string; c: string; mode: C.Mode; start: number; path: [number, number, number][] }

/** Position on a path at `t` seconds after its start. */
function at(p: TrackLine['path'], t: number): C.LL {
  let lo = 0, hi = p.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (p[m][2] <= t) lo = m; else hi = m - 1; }
  const a = p[lo], b = p[Math.min(lo + 1, p.length - 1)], k = b[2] > a[2] ? Math.max(0, Math.min(1, (t - a[2]) / (b[2] - a[2]))) : 0; return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}
/** Where a campaign was at one moment, with speed and heading measured over a few seconds either side. */
export function poseAt(l: TrackLine, ms: number): Pose {
  const t = (ms - l.start) / 1000, end = l.path[l.path.length - 1][2], w = l.mode === 'walk' ? 14 : 5, t0 = Math.max(0, t - w), t1 = Math.min(end, t + w), a = at(l.path, t0), b = at(l.path, t1), d = C.haversine(a, b);
  return { at: at(l.path, t), heading: ((Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI + 360) % 360, kmh: (d / Math.max(1, t1 - t0)) * 3.6, done: t >= end, on: t >= 0 && t <= end };
}
/** The part of a path already travelled. */
export function soFar(l: TrackLine, ms: number): C.LL[] {
  const t = (ms - l.start) / 1000; if (t <= 0) return []; const o: C.LL[] = []; for (const q of l.path) { if (q[2] > t) break; o.push([q[0], q[1]]); } o.push(at(l.path, t)); return o;
}
