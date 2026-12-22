/** Aggregate election maths. Everything here works on booth totals, never on people. */
import type { BoothPoll, Poll } from './types.ts';

/** Results are withheld below this many votes, because a tiny unanimous booth reveals how people voted. */
export const MIN_CELL = 100;

export interface Agg { electors: number; votes: number[]; polled: number; turnout: number; share: number[]; lead: number; marginPct: number; suppressed: boolean }
export function aggregate(rows: BoothPoll[]): Agg {
  const votes = [0, 0, 0, 0, 0]; let electors = 0;
  for (const r of rows) { electors += r.electors; r.votes.forEach((v, i) => (votes[i] += v)); }
  const polled = votes.reduce((a, b) => a + b, 0), share = votes.map(v => (polled ? v / polled : 0));
  const rank = [0, 1, 2, 3].sort((a, b) => votes[b] - votes[a]);
  const unanimous = polled > 0 && Math.max(...votes) === polled;
  const suppressed = polled < MIN_CELL || unanimous;
  return { electors, votes: suppressed ? [] : votes, polled, turnout: electors ? polled / electors : 0, share: suppressed ? [] : share, lead: suppressed ? -1 : rank[0], marginPct: suppressed ? 0 : share[rank[0]] - share[rank[1]], suppressed };
}

export interface Scenario {
  /** percentage points added to each of Party A, B, C before renormalising */
  swing: [number, number, number];
  /** turnout change in points, by mandal index; `all` applies everywhere */
  turnout: { all: number; mandal: Record<number, number> };
}
export const NO_CHANGE: Scenario = { swing: [0, 0, 0], turnout: { all: 0, mandal: {} } };

/** Uniform swing on booth aggregates. A what-if calculator, not a forecast. */
export function applyScenario(poll: Poll, mandalOf: (b: number) => number, s: Scenario): BoothPoll[] {
  return poll.booths.map((r, i) => {
    const polled = r.votes.reduce((a, b) => a + b, 0); if (!r.electors || !polled) return { electors: r.electors, votes: [...r.votes] };
    const t = clamp(polled / r.electors + (s.turnout.all + (s.turnout.mandal[mandalOf(i)] ?? 0)) / 100, 0, 1);
    const raw = r.votes.map((v, p) => Math.max(0, v / polled + (p < 3 ? s.swing[p] / 100 : 0))), sum = raw.reduce((a, b) => a + b, 0) || 1;
    return { electors: r.electors, votes: largestRemainder(raw.map(x => (x / sum) * t * r.electors), Math.round(t * r.electors)) };
  });
}
/** Rounds so the parts always add up to the total. */
export function largestRemainder(x: number[], total: number): number[] {
  const f = x.map(Math.floor); let left = total - f.reduce((a, b) => a + b, 0);
  const order = x.map((v, i) => [v - f[i], i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0; k++, left--) f[order[k % order.length][1]]++;
  return f;
}
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
