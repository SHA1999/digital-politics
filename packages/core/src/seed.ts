/**
 * Deterministic synthetic campaign and election data on top of the real street network.
 * People, tracks, visits, electors and votes here are invented; every export carries `synthetic: true`.
 */
import { haversine, type LL } from './geo.ts';
import type { Net } from './coverage.ts';
import type { Assignment, BoothPoll, Boundaries, Fix, Member, Mode, Poll, StateSeat, Track, Visit } from './types.ts';

export function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; }; }
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
export const addDays = (d: string, n: number) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
/** Epoch ms for a clock time in India (UTC+5:30, no daylight saving). */
export const ist = (d: string, h: number, m = 0) => Date.parse(d + 'T00:00:00Z') + (h * 60 + m - 330) * 60000;
export const istDate = (ms: number) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);

export const DAYS = 14;
const PEOPLE: [string, string][] = [['Anitha', 'అనిత'], ['Bhaskar', 'భాస్కర్'], ['Chandrika', 'చంద్రిక'], ['Damodar', 'దామోదర్'], ['Eswari', 'ఈశ్వరి'], ['Fayaz', 'ఫయాజ్'], ['Govardhan', 'గోవర్ధన్'], ['Haritha', 'హరిత'], ['Imran', 'ఇమ్రాన్'], ['Jyothi', 'జ్యోతి'], ['Kiran', 'కిరణ్'], ['Lalitha', 'లలిత'], ['Mallesh', 'మల్లేష్'], ['Nagamani', 'నాగమణి'], ['Obulesu', 'ఓబులేసు'], ['Padma', 'పద్మ'], ['Ramana', 'రమణ'], ['Swarna', 'స్వర్ణ'], ['Tirupal', 'తిరుపాల్'], ['Vasantha', 'వసంత']];

export function seedMembers(b: Boundaries): Member[] {
  const m: Member[] = [
    { id: 'u-state', name: 'State control room', te: 'రాష్ట్ర కంట్రోల్ రూమ్', role: 'state_admin', mandal: -1, booths: [] },
    { id: 'u-mgr', name: 'Constituency manager', te: 'నియోజకవర్గ మేనేజర్', role: 'manager', mandal: 0, booths: [] },
    { id: 'u-analyst', name: 'Analyst', te: 'విశ్లేషకులు', role: 'analyst', mandal: -1, booths: [] },
  ];
  b.mandals.forEach((x, i) => m.push({ id: `u-co${i}`, name: `${x.name} coordinator`, te: `${x.te} సమన్వయకర్త`, role: 'coordinator', mandal: i, booths: [] }));
  // Field workers per mandal follow booth count; each gets a contiguous run of booths.
  const per = b.mandals.map((_, i) => b.booths.map((t, k) => (b.villages[t.v].m === i ? k : -1)).filter(k => k >= 0));
  const quota = [9, 4, 3, 4]; let p = 0;
  per.forEach((list, i) => { for (let k = 0; k < quota[i]; k++, p++) m.push({ id: `u-f${String(p + 1).padStart(2, '0')}`, name: PEOPLE[p][0], te: PEOPLE[p][1], role: 'worker', mandal: i, booths: list.slice(Math.round((k * list.length) / quota[i]), Math.round(((k + 1) * list.length) / quota[i])) }); });
  return m;
}

const SPEED: Record<Mode, number> = { walk: 1.15, auto: 4.6, car: 8 }, EVERY: Record<Mode, number> = { walk: 12, auto: 6, car: 5 }, TARGET: Record<Mode, number> = { walk: 4200, auto: 17000, car: 34000 };

/** A plausible route: keep taking the least-visited connected street, preferring the given area. */
export function planRoute(net: Net, start: number, target: number, visited: Uint16Array, prefer: (e: number) => boolean, r: () => number, back = 0.12): { e: number; rev: boolean }[] {
  const out: { e: number; rev: boolean }[] = [], here = new Map<number, number>(); let node = net.ends[2 * start], d = 0, prev = -1, guard = 0;
  while (d < target && guard++ < 4000) {
    let best = -1, bs = Infinity;
    for (const e of net.adj[node]) {
      const s = visited[e] * 2 + (here.get(e) ?? 0) * 5 + (prefer(e) ? 0 : 3) + (e === prev ? 6 : 0) + r() * (1 + back * 10);
      if (s < bs) { bs = s; best = e; }
    }
    if (best < 0) break;
    const rev = net.ends[2 * best] !== node; out.push({ e: best, rev });
    node = net.ends[2 * best + (rev ? 0 : 1)]; d += net.len[best]; visited[best]++; here.set(best, (here.get(best) ?? 0) + 1); prev = best;
  }
  return out;
}

/** Turns a route into noisy GPS: correlated drift, a few wild jumps, pauses, and dropped signal. */
export function simulateGps(net: Net, route: { e: number; rev: boolean }[], mode: Mode, r: () => number): Fix[] {
  const path: LL[] = []; for (const s of route) { const l = net.line[s.e]; path.push(...(s.rev ? [...l].reverse() : l)); }
  const fx: Fix[] = []; if (path.length < 2) return fx;
  const step = SPEED[mode] * EVERY[mode], sigma = mode === 'walk' ? 3.5 : 5; let nx = 0, ny = 0, t = 0, carry = 0;
  const kx = 111320 * Math.cos(path[0][1] * Math.PI / 180), ky = 110574;
  const emit = (p: LL) => {
    nx = nx * 0.85 + gauss(r) * sigma * 0.5; ny = ny * 0.85 + gauss(r) * sigma * 0.5;
    const wild = r() < 0.004 ? 180 : 0, acc = wild ? 25 : Math.round(5 + Math.abs(gauss(r)) * 6);
    fx.push([+(p[0] + (nx + wild) / kx).toFixed(6), +(p[1] + ny / ky).toFixed(6), t, acc]);
    t += EVERY[mode]; if (r() < (mode === 'walk' ? 0.03 : 0.008)) t += 30 + Math.round(r() * 60);
  };
  emit(path[0]);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], z = path[i], L = haversine(a, z); if (!L) continue;
    let at = step - carry; while (at <= L) { const k = at / L; emit([a[0] + (z[0] - a[0]) * k, a[1] + (z[1] - a[1]) * k]); at += step; }
    carry = L - (at - step);
  }
  return fx;
}

export interface SeedDay { date: string; tracks: Track[]; visits: Visit[]; assignments: Assignment[] }
/** One generator step per campaign day, so a slow phone can paint between days. */
export function* seedDays(b: Boundaries, net: Net, houses: number[], members: Member[], today: string): Generator<SeedDay> {
  const r = rng(160), visited = new Uint16Array(net.n), byBooth: number[][] = b.booths.map(() => []);
  for (let e = 0; e < net.n; e++) byBooth[net.booth[e]].push(e);
  const workers = members.filter(m => m.role === 'worker'), visitedHouses = houses.map(() => 0), done = new Set<number>();
  for (let d = -DAYS + 1; d <= 0; d++) {
    const date = addDays(today, d), out: SeedDay = { date, tracks: [], visits: [], assignments: [] };
    const sunday = new Date(date + 'T00:00:00Z').getUTCDay() === 0, active = workers.filter((_, i) => (i + d + 40) % 3 !== 0 && !(sunday && i % 2));
    active.forEach((w, i) => {
      const mode: Mode = i % 7 === 3 ? 'car' : i % 4 === 1 ? 'auto' : 'walk';
      const pool = w.booths.filter(k => byBooth[k].length > 3), todo = pool.filter(k => !done.has(k)); if (!pool.length) return;
      const booth = (todo.length ? todo : pool)[Math.floor(r() * (todo.length || pool.length))], mine = new Set(w.booths);
      const cand = byBooth[booth], start = cand[Math.floor(r() * cand.length)];
      const h = d === 0 ? 7 + (i % 3) : 7 + Math.floor(r() * 9), startMs = ist(date, h, Math.floor(r() * 60));
      const route = planRoute(net, start, TARGET[mode] * (0.7 + r() * 0.6), visited, e => (mode === 'walk' ? net.booth[e] === booth : mine.has(net.booth[e])), r);
      const id = `${date.slice(5).replace('-', '')}-${w.id.slice(2)}`;
      out.tracks.push({ id: `t-${id}`, date, member: w.id, mode, start: startMs, fixes: simulateGps(net, route, mode, r) });
      const status = d < 0 ? (r() < 0.82 ? 'done' : 'pending') : r() < 0.35 ? 'done' : r() < 0.6 ? 'active' : 'pending';
      out.assignments.push({ id: `a-${id}`, date, member: w.id, booth, streets: byBooth[booth].slice(0, 40), mode, status, note: '', by: `u-co${w.mandal}`, at: ist(addDays(date, -1), 18, i), statusAt: status === 'pending' ? ist(addDays(date, -1), 18, i) : startMs + 5400000 });
      if (mode === 'walk') {
        if (status === 'done') done.add(booth);
        let k = 0; const seen = new Set<number>();
        for (const s of route) {
          if (seen.has(s.e)) continue; seen.add(s.e);
          // Only some of the houses on a walked street are actually called at.
          for (let q = visitedHouses[s.e]; q < houses[s.e] && k < 70; q++) { if (r() > 0.45) continue; const x = r(); visitedHouses[s.e] = q + 1; out.visits.push({ id: `v-${id}-${k}`, house: `${s.e}:${q}`, street: s.e, booth: net.booth[s.e], member: w.id, at: startMs + 60000 * (3 + k * 1.6), outcome: x < 0.68 ? 'met' : x < 0.88 ? 'locked' : 'revisit' }); k++; }
        }
      }
    });
    yield out;
  }
}

/** Electors and three past polls per booth. Fictional parties; not derived from any real result. */
export function seedPolls(b: Boundaries): Poll[] {
  const r = rng(279), nb = b.booths.map(x => Math.max(20, x.nb)), sum = nb.reduce((a, c) => a + c, 0);
  const base = b.booths.map(x => { const m = b.villages[x.v].m; return { e: 0, lean: [0.02, -0.05, 0.03, 0.05][m] + gauss(r) * 0.07, c: 0.09 + r() * 0.08, t: (b.villages[x.v].name.includes('(M)') ? 0.68 : 0.81) + gauss(r) * 0.035 }; });
  return [0, 1, 2].map(k => ({
    id: `poll-${k + 1}`, label: `Sample poll ${k + 1}`, cycle: k + 1,
    booths: nb.map((n, i): BoothPoll => {
      const q = base[i], electors = Math.round(Math.max(180, Math.min(1450, 320 + (n / sum) * nb.length * 560)) * (0.93 + k * 0.035));
      const t = Math.min(0.94, Math.max(0.45, q.t + [-0.03, 0.005, 0.02][k] + gauss(r) * 0.015)), polled = Math.round(electors * t);
      const nota = 0.006 + r() * 0.01, oth = 0.02 + r() * 0.025, c = Math.max(0.02, q.c + [0.05, -0.01, -0.03][k]), rest = 1 - nota - oth - c;
      const a = Math.min(0.85, Math.max(0.15, 0.5 + q.lean + [-0.045, 0.035, 0.004][k] + gauss(r) * 0.02));
      const v = [rest * a, rest * (1 - a), c, oth].map(x => Math.round(x * polled)); return { electors, votes: [...v, Math.max(0, polled - v.reduce((x, y) => x + y, 0))] };
    }),
  }));
}

export interface SeatPerf { onboarded: boolean; coverage: number; visits: number; pending: number; workers: number; quality: number; trend: number[]; turnout: number }
/** Synthetic roll-up for the other seats in the state view. */
export function seedSeats(s: StateSeat[]): SeatPerf[] {
  return s.map(x => { const r = rng(x.old * 977), on = r() < 0.72, c = 0.12 + r() * 0.6, trend = Array.from({ length: DAYS }, (_, i) => c * (0.35 + (0.65 * (i + 1)) / DAYS) * (0.94 + r() * 0.1)); trend[DAYS - 1] = c;
    return { onboarded: on, coverage: on ? c : 0, visits: on ? Math.round(1500 + r() * 14000) : 0, pending: on ? Math.round(5 + r() * 90) : 0, workers: on ? Math.round(8 + r() * 45) : 0, quality: on ? 0.5 + r() * 0.48 : 0, trend: on ? trend : trend.map(() => 0), turnout: 0.6 + r() * 0.26 }; });
}
