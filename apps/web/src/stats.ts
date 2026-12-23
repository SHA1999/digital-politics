/** Progress of streets and homes, added up per booth once per change and then summed for any area. */
import * as C from '@kshetra/core';
import { D, useApp, visitsList } from './store.ts';

export interface Sum { streets: number; covered: number; part: number; km: number; doneKm: number; homes: number; met: number; locked: number; revisit: number }
const zero = (): Sum => ({ streets: 0, covered: 0, part: 0, km: 0, doneKm: 0, homes: 0, met: 0, locked: 0, revisit: 0 }), KEYS = Object.keys(zero()) as (keyof Sum)[];
let rev = -1, cov: unknown, rows: Sum[] = [];
export function byBooth(): Sum[] {
  const r = useApp.getState().rev; if (r === rev && cov === D.cov) return rows; const { net, houses, B } = D.geo, o = B.booths.map(zero), last = new Map<string, C.Visit>();
  for (let e = 0; e < net.n; e++) { const x = o[net.booth[e]], f = C.fraction(net, D.cov, e), L = net.len[e] / 1000; x.streets++; x.km += L; x.doneKm += L * f; x.homes += houses[e]; if (f >= C.COVERED) x.covered++; else if (f > 0.05) x.part++; }
  for (const v of visitsList()) { const w = last.get(v.house); if (!w || v.at > w.at) last.set(v.house, v); } for (const v of last.values()) o[v.booth][v.outcome]++;
  rev = r; cov = D.cov; return (rows = o);
}
export const total = (booths: number[]): Sum => { const t = zero(), all = byBooth(); for (const b of booths) for (const k of KEYS) t[k] += all[b][k]; return t; };
export const seen = (s: Sum) => s.met + s.locked + s.revisit;

export type Measure = 'streets' | 'homes';
/** Green and orange shares of a ring: streets covered, or homes met and homes to return to. */
export const share = (s: Sum, m: Measure) => (m === 'streets' ? { done: s.km ? s.doneKm / s.km : 0, again: 0 } : { done: s.homes ? s.met / s.homes : 0, again: s.homes ? (s.locked + s.revisit) / s.homes : 0 });
