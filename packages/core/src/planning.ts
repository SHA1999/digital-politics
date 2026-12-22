import { COVERED, fraction, type Coverage, type Net } from './coverage.ts';
import { haversine } from './geo.ts';
import type { Assignment, Boundaries, Member, Mode, Visit } from './types.ts';

export interface BoothGap { booth: number; missed: number[]; missedKm: number; homes: number; visited: number; pct: number; score: number }
/** Ranks booths by what is left to do: uncovered streets weighted by the homes on them. */
export function boothGaps(net: Net, cov: Coverage, houses: number[], visits: Iterable<Visit>, nBooths: number): BoothGap[] {
  const g: BoothGap[] = Array.from({ length: nBooths }, (_, booth) => ({ booth, missed: [], missedKm: 0, homes: 0, visited: 0, pct: 0, score: 0 })), tot = new Float64Array(nBooths), seen = new Set<string>();
  for (let e = 0; e < net.n; e++) {
    const b = g[net.booth[e]], f = fraction(net, cov, e); tot[b.booth] += net.len[e]; b.pct += net.len[e] * f; b.homes += houses[e];
    if (f < COVERED) { b.missed.push(e); b.missedKm += net.len[e] / 1000; b.score += houses[e] + net.len[e] / 200; }
  }
  for (const v of visits) if (!seen.has(v.house)) { seen.add(v.house); g[v.booth].visited++; }
  for (const b of g) b.pct = tot[b.booth] ? b.pct / tot[b.booth] : 1;
  return g;
}

/** Proposes one task per available worker, inside their own booths, largest gap first. */
export function suggestPlan(b: Boundaries, net: Net, gaps: BoothGap[], members: Member[], houses: number[], taken: Assignment[], date: string, by: string, now: number): Assignment[] {
  const busy = new Set(taken.filter(a => a.date === date).map(a => a.member)), used = new Set(taken.filter(a => a.date === date).map(a => a.booth)), out: Assignment[] = [];
  for (const w of members) {
    if (w.role !== 'worker' || busy.has(w.id)) continue;
    const best = w.booths.filter(k => !used.has(k) && gaps[k].missed.length).sort((x, y) => gaps[y].score - gaps[x].score)[0]; if (best === undefined) continue; used.add(best);
    // Start with the street that has most homes, then take the nearest gaps until the day is full.
    const left = [...gaps[best].missed].sort((x, y) => houses[y] - houses[x]), pick = [left.shift()!], mode: Mode = gaps[best].missedKm > 12 ? 'auto' : 'walk', cap = mode === 'walk' ? 4500 : 18000; let km = net.len[pick[0]];
    while (left.length && km < cap && pick.length < 60) {
      const at = net.line[pick[pick.length - 1]][0]; let i = 0, d = Infinity; left.forEach((e, k) => { const x = haversine(at, net.line[e][0]); if (x < d) { d = x; i = k; } });
      const e = left.splice(i, 1)[0]; pick.push(e); km += net.len[e];
    }
    out.push({ id: `a-${date.slice(5).replace('-', '')}-${w.id.slice(2)}-p`, date, member: w.id, booth: best, streets: pick, mode, status: 'pending', note: `${b.villages[b.booths[best].v].name}: ${pick.length} missed streets`, by, at: now, statusAt: now });
  }
  return out;
}

export interface Check { id: string; ok: number; total: number }
/** Share of records that pass each data-quality rule. */
export function dataQuality(b: Boundaries, net: Net, houses: number[]): Check[] {
  const boothHasStreet = new Set(net.booth);
  return [
    { id: 'lgd', ok: b.villages.filter(v => v.lgd > 0).length, total: b.villages.length },
    { id: 'gp', ok: b.villages.filter(v => v.gp || v.name.includes('(M)')).length, total: b.villages.length },
    { id: 'boothStreets', ok: b.booths.filter((_, i) => boothHasStreet.has(i)).length, total: b.booths.length },
    { id: 'streetName', ok: net.name.filter(Boolean).length, total: net.n },
    { id: 'official', ok: b.mandals.length + b.villages.length, total: b.mandals.length + b.villages.length + b.wards.length + b.booths.length },
    { id: 'homesOnStreet', ok: houses.filter(h => h > 0).length, total: net.n },
  ];
}
