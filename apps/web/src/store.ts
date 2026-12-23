import { create } from 'zustand';
import * as C from '@kshetra/core';
import { loadGeo, type Geo } from './data.ts';
import { allOps, clearOps, dropBoot, dropOp, keepBoot, lastBoot, putOp } from './offline.ts';
import type { Light } from './map/light.ts';
import type { Base } from './map/engine.ts';
import { api, API_URL, HttpError, type Boot } from './api.ts';

export type View = 'map' | 'replay' | 'team' | 'elections' | 'plan' | 'command' | 'field';
export const VIEWS: View[] = ['map', 'replay', 'team', 'plan', 'elections', 'command', 'field'];
export interface Sel { mandal?: number; village?: number; ward?: number; booth?: number; street?: number; house?: string }
export type Lang = 'en' | 'te';

/** Large, mutable domain data lives here; React re-renders on `rev`. */
export const D = {} as {
  synthetic: boolean; geo: Geo; members: C.Member[]; shared: C.Shared; cov: C.Coverage; polls: C.Poll[]; perf: C.SeatPerf[]; audit: C.AuditEntry[];
  today: string; days: string[]; daily: { date: string; travelled: number; newKm: number; coveredKm: number; repeatedKm: number; visits: number; done: number; total: number }[];
  /** village by day: street km first covered that day */ weave: number[][]; hits: Map<string, C.Hit[]>;
};

interface S {
  phase: 'loading' | 'login' | 'ready' | 'error'; error: string; progress: number; rev: number; lang: Lang; view: View; me: string; sel: Sel;
  online: boolean; queue: C.Op[]; syncing: boolean; toast: string; sheet: 0 | 1 | 2; light: Light; riding: boolean; seat: number; base: Base; planTab: 'now' | 'days' | 'next';
}
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };
const hash = () => { const h = location.hash.slice(1) as View; return VIEWS.includes(h) ? h : null; };
const look = (): Light => (read('light') === 'night' ? 'night' : 'day');
const dress = (l: Light) => { document.documentElement.dataset.light = l; document.querySelector('meta[name=theme-color]')?.setAttribute('content', { day: '#ffffff', night: '#17272f' }[l]); }; dress(look());
export const useApp = create<S>(() => ({ phase: 'loading', error: '', progress: 0, rev: 0, lang: read('lang') === 'te' ? 'te' : 'en', view: hash() ?? 'map', me: 'u-state', sel: {}, online: true, queue: [], syncing: false, toast: '', sheet: 1, light: look(), riding: false, seat: -1, base: 'map', planTab: 'now' }));
const set = useApp.setState, get = useApp.getState;

export const T = (en: string, te: string) => (get().lang === 'te' ? te : en);
export const nameOf = (x: { name: string; te: string }) => (get().lang === 'te' ? x.te : x.name);
export const me = () => D.members.find(m => m.id === get().me)!;
export const scope = () => C.boothScope(me(), D.geo.B);
/** Where the map starts: a master admin on the whole state, everyone else on their own ground. */
export const startView = (): View => { const r = me().role; return r === 'state_admin' ? 'command' : r === 'worker' ? 'field' : 'map'; };
export const setLang = (lang: Lang) => { write('lang', lang); document.documentElement.lang = lang; set({ lang }); };
export const setLight = (light: Light) => { write('light', light); dress(light); set({ light }); };
export const go = (view: View) => { if (location.hash.slice(1) !== view) location.hash = view; set({ view, sheet: 1 }); };
addEventListener('hashchange', () => set({ view: hash() ?? startView() }));
let tt = 0;
export const toast = (s: string) => { set({ toast: s }); clearTimeout(tt); tt = setTimeout(() => set({ toast: '' }), 4200) as unknown as number; };

/** The villages the signed-in person may see. Null means the whole constituency. */
export const myArea = () => C.areaVillages(me(), D.geo.B);
/** Top of the map for this person: the constituency, or the one mandal or village they were given. Several villages have no single unit, so that stays empty. */
export function rootSel(): Sel {
  const a = myArea(), { B } = D.geo; if (!a?.size) return {}; const [v] = a; if (a.size === 1) return { village: v, mandal: B.villages[v].m };
  const m = B.villages[v].m, all = B.villages.flatMap((x, i) => (x.m === m ? [i] : [])); return a.size === all.length && all.every(i => a.has(i)) ? { mandal: m } : {};
}
/** Selecting a unit fills in its parents, so the breadcrumb is always complete. Selecting nothing returns to the top. */
export function select(s: Sel) {
  const { B, net } = D.geo, o: Sel = Object.values(s).some(x => x !== undefined) ? { ...s } : rootSel();
  if (o.house !== undefined) o.street = +o.house.split(':')[0];
  if (o.street !== undefined) o.booth = net.booth[o.street];
  if (o.booth !== undefined) { const b = B.booths[o.booth]; o.village = b.v; if (b.w >= 0) o.ward = b.w; else delete o.ward; }
  if (o.ward !== undefined && o.village === undefined) o.village = B.wards[o.ward].v;
  if (o.village !== undefined) o.mandal = B.villages[o.village].m;
  set({ sel: o });
}

export function setMember(id: string) { write('me', id); set({ me: id, seat: -1 }); select({}); go(startView()); }
/** Someone's area changed: refresh the member list, and the map if it is the reader's own. */
const areas = () => { D.members = C.withAreas(D.members, D.shared.areas, D.geo.B); };

const base0 = (): C.Assignment[] => Object.values(D.shared.assignments);
export const assignments = base0;
export const visitsList = () => Object.values(D.shared.visits);
export const tracksOn = (d: string) => Object.values(D.shared.tracks).filter(t => t.date === d).sort((a, b) => a.start - b.start);
export const hitsOf = (t: C.Track) => { let h = D.hits.get(t.id); if (!h) D.hits.set(t.id, (h = C.matchTrack(D.geo.net, t))); return h; };

const pause = () => new Promise(r => setTimeout(r));
function addDay(date: string, tracks: C.Track[], visits: number, tasks: C.Assignment[]) {
  const { net, B } = D.geo, before = new Map([...D.cov.street].map(([e]) => [e, C.fraction(net, D.cov, e)])), t0 = D.cov.travelled, r0 = C.summarise(net, D.cov).repeatedKm, w = B.villages.map(() => 0); let nk = 0;
  const touched = new Set<number>();
  for (const t of tracks) { C.addTrack(net, D.cov, t); hitsOf(t).forEach(h => touched.add(h.street)); }
  for (const e of touched) { const g = ((C.fraction(net, D.cov, e) - (before.get(e) ?? 0)) * net.len[e]) / 1000; if (g > 0) { nk += g; w[B.booths[net.booth[e]].v] += g; } }
  const s = C.summarise(net, D.cov);
  D.daily.push({ date, travelled: (D.cov.travelled - t0) / 1000, newKm: nk, coveredKm: s.coveredKm, repeatedKm: s.repeatedKm - r0, visits, done: tasks.filter(a => a.status === 'done').length, total: tasks.length }); D.weave.push(w);
}

export async function boot() {
  try {
    document.documentElement.lang = get().lang; set({ phase: 'loading', error: '' });
    D.geo ??= await loadGeo(f => set({ progress: f * 0.6 }));
    if (API_URL && !api.token) return set({ phase: 'login' });
    Object.assign(D, { today: C.istDate(Date.now()), shared: C.emptyShared(), cov: C.emptyCoverage(), daily: [], weave: [], hits: new Map(), audit: [], days: [] });
    let done = 0; const { B, net, houses, seats } = D.geo;
    if (API_URL) {
      let b: Boot;
      try { b = await api.bootstrap(); await keepBoot(b); } catch (e) { if (e instanceof HttpError && e.status === 401) return set({ phase: 'login' }); const old = e instanceof HttpError ? undefined : await lastBoot<Boot>(); if (!old) throw e; b = old; }
      api.cursor = b.cursor; D.members = b.members; D.polls = b.polls; D.audit = b.audit; D.today = b.today;
      for (const a of b.assignments) D.shared.assignments[a.id] = a; for (const v of b.visits) D.shared.visits[v.id] = v; for (const t of b.tracks) D.shared.tracks[t.id] = t; for (const o of b.boundaries) C.applyOp(D.shared, o);
      D.perf = b.seats; D.synthetic = b.synthetic; set({ me: b.me });
    } else {
      D.synthetic = true; D.perf = C.seedSeats(seats); D.members = C.seedMembers(B); D.polls = C.seedPolls(B);
      for (const d of C.seedDays(B, net, houses, D.members, D.today)) {
        d.tracks.forEach(t => (D.shared.tracks[t.id] = t)); d.visits.forEach(v => (D.shared.visits[v.id] = v)); d.assignments.forEach(a => (D.shared.assignments[a.id] = a));
        if (++done % 3 === 0) { set({ progress: 0.6 + (0.2 * done) / C.DAYS }); await pause(); }
      }
      seedAudit(); const m = read('me'); if (m && D.members.some(x => x.id === m)) set({ me: m });
    }
    // On a shared phone, another person's unsent work stays stored until they sign in.
    const rows = (await allOps()).filter(r => !API_URL || r.op.actor === get().me), queue: C.Op[] = [];
    for (const r of rows.sort((a, b) => a.op.at - b.op.at)) { if (r.sent) { if (!API_URL && C.applyOp(D.shared, r.op)) audit(r.op); } else { C.applyOp(D.shared, r.op); queue.push(r.op); } }
    areas();
    for (let i = -C.DAYS + 1; i <= 0; i++) {
      const date = C.addDays(D.today, i); D.days.push(date);
      addDay(date, tracksOn(date), visitsList().filter(v => C.istDate(v.at) === date).length, base0().filter(a => a.date === date));
      if (i % 3 === 0) { set({ progress: 0.8 + (0.2 * (i + C.DAYS)) / C.DAYS }); await pause(); }
    }
    set({ phase: 'ready', progress: 1, view: hash() ?? startView(), sel: rootSel(), queue, online: navigator.onLine !== false, rev: get().rev + 1 }); flush();
  } catch (e) { set({ phase: 'error', error: e instanceof Error ? e.message : String(e) }); }
}
function seedAudit() {
  for (const a of base0().sort((x, y) => x.at - y.at)) { C.appendAudit(D.audit, { at: a.at, actor: a.by, action: 'assignment.create', target: `${a.id}: booth ${a.booth + 1}, ${a.streets.length} streets, for ${a.member}` }); if (a.status !== 'pending') C.appendAudit(D.audit, { at: a.statusAt, actor: a.member, action: 'assignment.status', target: `${a.id}: ${a.status}` }); }
}
const audit = (op: C.Op) => C.appendAudit(D.audit, { at: op.at, actor: op.actor, action: op.type, target: C.auditTarget(op) });

const device = read('device') ?? crypto.randomUUID?.() ?? String(Math.random()); write('device', device);
const uid = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const countTrack = (t: C.Track) => { const i = D.days.indexOf(t.date); C.addTrack(D.geo.net, D.cov, t); if (i >= 0) { const s = C.summarise(D.geo.net, D.cov); D.daily[i] = { ...D.daily[i], travelled: D.daily[i].travelled + C.travelled(t.fixes, t.mode) / 1000, coveredKm: s.coveredKm }; } };
/** Every change goes through here: permission check, apply locally, queue, then sync when possible. */
export function dispatch(...ps: C.Payload[]): boolean {
  const ops: C.Op[] = [];
  for (const p of ps) {
    const op = { ...p, id: uid(), device, actor: get().me, at: Date.now() } as C.Op, no = C.refuse(op, me(), D.geo.B, D.shared, D.members);
    if (no) { toast(T(`Not allowed: ${no}`, `అనుమతి లేదు: ${no}`)); return false; }
    ops.push(op);
  }
  for (const op of ops) {
    C.applyOp(D.shared, op); putOp(op, 0); if (op.type === 'member.area') areas();
    if (op.type === 'track.add') countTrack(op.data);
    if (op.type === 'visit.add' && D.daily.length) D.daily[D.daily.length - 1].visits++;
  }
  set({ rev: get().rev + 1, queue: [...get().queue, ...ops] }); setTimeout(flush, 500); return true;
}

/** Sends waiting changes. With `pull` it also asks the server for other people's changes when there is nothing to send. */
export async function flush(pull = false) {
  const { online, queue, syncing, phase } = get(); if (!online || syncing || phase !== 'ready' || !(queue.length || (pull && API_URL))) return; set({ syncing: true });
  try {
    if (API_URL) {
      const r = await api.sync(queue); D.audit = r.audit;
      for (const o of r.ops) if (C.applyOp(D.shared, o) && o.type === 'track.add') countTrack(o.data); const moved = r.ops.some(o => o.type === 'member.area' && o.data.member === get().me); areas();
      for (const id of r.accepted) await dropOp(id);
      for (const x of r.rejected) { await dropOp(x.id); toast(T(`The server refused a change: ${x.reason}`, `సర్వర్ మార్పును తిరస్కరించింది: ${x.reason}`)); }
      // A new area also means different visits and work, so everything is fetched again.
      if (r.rejected.length || moved) { set({ syncing: false }); return void boot(); }
    } else for (const op of queue) { audit(op); await putOp(op, 1); }
    const sent = new Set(queue.map(o => o.id)); set({ queue: get().queue.filter(o => !sent.has(o.id)), syncing: false, rev: get().rev + 1 });
  } catch (e) { set({ syncing: false }); if (e instanceof HttpError && e.status === 401) set({ phase: 'login' }); else setTimeout(flush, 15000); }
}
export const setOnline = (online: boolean) => { set({ online }); if (online) flush(true); };
if (API_URL) { setInterval(() => { if (!document.hidden) flush(true); }, 45_000); addEventListener('visibilitychange', () => { if (!document.hidden) flush(true); }); }
addEventListener('online', () => setOnline(true)); addEventListener('offline', () => setOnline(false));
/** Unsent work stays on the device and goes out when the same person signs in again. */
export async function signOut() { api.token = ''; await dropBoot(); location.reload(); }
export async function resetDemo() { await clearOps(); location.reload(); }
