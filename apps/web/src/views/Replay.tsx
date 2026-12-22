import { useEffect, useMemo, useRef } from 'react';
import { create } from 'zustand';
import * as C from '@kshetra/core';
import { D, hitsOf, nameOf, scope, T, tracksOn, useApp } from '../store.ts';
import { MODE_COLOR, type Engine } from '../map/engine.ts';
import { Btn, nf, Stat, Tabs } from '../ui.tsx';

export const modeName = (m: C.Mode) => ({ walk: T('Walking', 'నడక'), auto: T('Auto', 'ఆటో'), car: T('Car', 'కారు') })[m];
export const dayLabel = (d: string, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => new Date(d + 'T12:00:00Z').toLocaleDateString(T('en-IN', 'te-IN'), { ...o, timeZone: 'UTC' });
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.floor(min % 60)).padStart(2, '0')}`;
const useR = create<{ day: string; t: number; play: boolean; speed: number; modes: C.Mode[]; follow: string }>(() => ({ day: '', t: 0, play: false, speed: 10, modes: [...C.MODES], follow: '' }));

function useDay() {
  const { day, modes } = useR(), { rev, me } = useApp();
  return useMemo(() => { const ok = scope(), all = tracksOn(day).filter(t => { const w = D.members.find(m => m.id === t.member); return !w || w.booths.some(ok); }), tr = all.filter(t => modes.includes(t.mode)), z = C.ist(day || D.today, 0), span = tr.map(t => [(t.start - z) / 60000, (t.start - z) / 60000 + (t.fixes.at(-1)?.[2] ?? 0) / 60]); return { all, tr, z, from: Math.max(0, Math.min(...span.map(s => s[0]), 1439) - 5), to: Math.min(1439, Math.max(...span.map(s => s[1]), 1) + 5) }; }, [day, modes, rev, me]);
}

export function ReplayView({ eng }: { eng: Engine }) {
  const r = useR(), { tr, all, to } = useDay(), { net } = D.geo;
  useEffect(() => { if (!r.day) { const d = D.days.at(-2)!; useR.setState({ day: d, t: 0 }); } eng.setFlags({ buildings: false, village: true, booth: false }); eng.setStreets('live'); return () => { useR.setState({ play: false }); eng.frame([], []); eng.setStreets('plain'); }; }, [eng]);
  const s = useMemo(() => { const cov = C.computeCoverage(net, tr), done = C.summarise(net, cov), vis = Object.values(D.shared.visits).filter(v => C.istDate(v.at) === r.day), who = new Set(tr.map(t => t.member)); return { ...done, km: cov.travelled / 1000, visits: vis.filter(v => who.has(v.member)).length, areas: new Set(tr.flatMap(t => D.members.find(m => m.id === t.member)?.booths ?? [])).size, touched: new Set([...cov.street.keys()].map(e => net.booth[e])).size }; }, [tr]);
  return <div className="stack">
    <section><h2>{r.day && dayLabel(r.day, { weekday: 'long', day: 'numeric', month: 'long' })}</h2><p className="sub">{T(`${tr.length} recorded campaigns`, `${tr.length} ప్రచార ట్రాక్‌లు`)}</p></section>
    <div className="chips" role="group" aria-label={T('Campaign type', 'ప్రచార రకం')}>{C.MODES.map(m => <button key={m} type="button" aria-pressed={r.modes.includes(m)} onClick={() => useR.setState({ modes: r.modes.includes(m) ? r.modes.filter(x => x !== m) : [...r.modes, m] })}><i style={{ background: MODE_COLOR[m] }} />{modeName(m)} {all.filter(t => t.mode === m).length}</button>)}</div>
    <section><h3>{T('Street coverage, from GPS', 'GPS ఆధారిత వీధి కవరేజ్')}</h3><div className="stats"><Stat v={nf(s.km, 1)} unit="km" k={T('Travelled', 'ప్రయాణం')} /><Stat v={nf(s.coveredKm, 1)} unit="km" k={T('Unique streets', 'ప్రత్యేక వీధులు')} /><Stat v={nf(s.repeatedKm, 1)} unit="km" k={T('Repeated', 'పునరావృతం')} /><Stat v={nf(s.areas - Math.min(s.areas, s.touched))} k={T('Booth areas not reached', 'చేరని బూత్ ప్రాంతాలు')} /></div></section>
    <section><h3>{T('House visits, recorded by hand', 'చేతితో నమోదు చేసిన ఇంటి సందర్శనలు')}</h3><div className="stats"><Stat v={nf(s.visits)} k={T('Visits', 'సందర్శనలు')} note={T('Passing a house never counts as a visit.', 'ఇంటి ముందు వెళ్లడం సందర్శనగా లెక్కించబడదు.')} /></div></section>
    <section><h3>{T('Campaigns', 'ప్రచారాలు')}</h3><ul className="list">{tr.map(t => { const m = D.members.find(x => x.id === t.member)!, on = r.follow === t.id; return <li key={t.id} className={on ? 'on' : ''}><button type="button" aria-pressed={on} onClick={() => { useR.setState({ follow: on ? '' : t.id, t: on ? r.t : Math.max(r.t >= to ? 0 : r.t, (t.start - C.ist(r.day, 0)) / 60000 + 1), play: !on || r.play }); const f = t.fixes[0]; if (!on && f) eng.fly([f[0], f[1]], t.mode === 'walk' ? 15.5 : 13.2, 60); }}><i style={{ background: MODE_COLOR[t.mode] }} /><b>{nameOf(m)}</b><span>{modeName(t.mode)}, {nf(C.travelled(t.fixes, t.mode) / 1000, 1)} km</span><em>{on ? T('Following', 'అనుసరిస్తోంది') : T('Follow', 'అనుసరించు')}</em></button></li>; })}{!tr.length && <li className="empty">{T('No campaigns match. Turn on another campaign type or pick another day.', 'ప్రచారాలు లేవు. మరో రకం లేదా రోజు ఎంచుకోండి.')}</li>}</ul></section>
  </div>;
}

export function ReplayDock({ eng }: { eng: Engine }) {
  const r = useR(), { tr, z, from, to } = useDay(), raf = useRef(0), t = Math.max(from, Math.min(to, r.t || from));
  const hits = useMemo(() => tr.flatMap(x => hitsOf(x).filter(h => h.to - h.from > 0.4 * D.geo.net.len[h.street]).map(h => ({ e: h.street, m: (x.start - z) / 60000 + h.t / 60, c: MODE_COLOR[x.mode] }))).sort((a, b) => a.m - b.m), [tr]);
  const bins = useMemo(() => { const b = new Array(96).fill(0); for (const x of tr) for (const f of x.fixes) b[Math.min(95, Math.floor((((x.start - z) / 60000 + f[2] / 60 - from) / (to - from)) * 96))]++; const m = Math.max(1, ...b); return b.map(v => v / m); }, [tr]);
  useEffect(() => { // draw the moment t
    const sec = z + t * 60000, trails: Parameters<Engine['frame']>[0] = [], heads: Parameters<Engine['frame']>[1] = [];
    for (const x of tr) {
      const now = (sec - x.start) / 1000, fx = x.fixes; if (now < 0 || !fx.length) continue; let lo = 0, hi = fx.length - 1; while (lo < hi) { const k = (lo + hi + 1) >> 1; if (fx[k][2] <= now) lo = k; else hi = k - 1; }
      const a = fx[lo], b = fx[lo + 1], k = b ? Math.min(1, (now - a[2]) / (b[2] - a[2])) : 0, at: C.LL = b ? [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k] : [a[0], a[1]], line = C.cleanFixes(fx.slice(0, lo + 1), x.mode).map((p): C.LL => [p[0], p[1]]); line.push(at);
      trails.push({ c: MODE_COLOR[x.mode], f: x.id === r.follow, line }); if (b) { heads.push({ c: MODE_COLOR[x.mode], at, name: '' }); if (x.id === r.follow && r.play) eng.follow(at); }
    }
    eng.frame(trails, heads); const on = new Map<number, string>(); for (const h of hits) { if (h.m > t) break; if (!on.has(h.e)) on.set(h.e, h.c); } eng.liveStreets(on);
  }, [t, tr, r.follow]);
  useEffect(() => { if (!r.play) return; let last = performance.now(), acc = 0; const step = (n: number) => { acc += n - last; last = n; if (acc > 45) { const c = Math.max(from, useR.getState().t || from) + (acc / 1000) * r.speed; acc = 0; if (c >= to) { useR.setState({ t: to, play: false }); return; } useR.setState({ t: c }); } raf.current = requestAnimationFrame(step); }; raf.current = requestAnimationFrame(step); return () => cancelAnimationFrame(raf.current); }, [r.play, r.speed, from, to]);
  const pick = (day: string) => useR.setState({ day, t: 0, follow: '' }), max = Math.max(...D.daily.map(d => d.travelled), 1);
  return <div className="dock"><div className="days" role="group" aria-label={T('Day', 'రోజు')}>{D.daily.map(d => <button key={d.date} type="button" aria-pressed={d.date === r.day} title={`${dayLabel(d.date)}: ${nf(d.travelled)} km`} onClick={() => pick(d.date)}><i style={{ height: `${8 + (d.travelled / max) * 26}px` }} /><span>{+d.date.slice(8)}</span></button>)}</div>
    <div className="time"><Btn kind="main" icon={r.play ? 'pause' : 'play'} title={r.play ? T('Pause', 'ఆపు') : T('Play', 'ప్లే')} onClick={() => useR.setState({ play: !r.play, t: t >= to ? from : t })} /><output>{clock(t)}</output>
      <div className="scrub"><svg viewBox="0 0 96 20" preserveAspectRatio="none" aria-hidden="true">{bins.map((b, i) => <rect key={i} x={i + 0.1} width={0.8} y={20 - b * 20} height={b * 20} className={i / 96 <= (t - from) / (to - from) ? 'past' : ''} />)}</svg><input type="range" min={from} max={to} step={0.25} value={t} onChange={e => useR.setState({ t: +e.target.value })} aria-label={T('Time of day', 'సమయం')} aria-valuetext={clock(t)} /></div>
      <Tabs label={T('Speed', 'వేగం')} value={String(r.speed)} set={k => useR.setState({ speed: +k })} items={[['3', '1×'], ['10', '3×'], ['30', '10×']]} /></div></div>;
}
