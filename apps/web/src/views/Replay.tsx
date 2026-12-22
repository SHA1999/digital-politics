import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import * as C from '@kshetra/core';
import { D, hitsOf, nameOf, scope, T, tracksOn, useApp } from '../store.ts';
import { HERO, MODE_COLOR, type Engine } from '../map/engine.ts';
import { Btn, Icon, nf, Stat, Tabs } from '../ui.tsx';

export const modeName = (m: C.Mode) => ({ walk: T('Walking', 'నడక'), auto: T('Auto', 'ఆటో'), car: T('Car', 'కారు') })[m];
export const dayLabel = (d: string, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => new Date(d + 'T12:00:00Z').toLocaleDateString(T('en-IN', 'te-IN'), { ...o, timeZone: 'UTC' });
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(Math.floor(min % 60)).padStart(2, '0')}`;
const useR = create<{ day: string; t: number; play: boolean; speed: number; modes: C.Mode[]; follow: string; free: boolean }>(() => ({ day: '', t: 0, play: false, speed: 3, modes: [...C.MODES], follow: '', free: false }));
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function useDay() {
  const { day, modes } = useR(), { rev, me } = useApp();
  return useMemo(() => { const ok = scope(), all = tracksOn(day).filter(t => { const w = D.members.find(m => m.id === t.member); return !w || w.booths.some(ok); }), tr = all.filter(t => modes.includes(t.mode)), z = C.ist(day || D.today, 0), span = tr.map(t => [(t.start - z) / 60000, (t.start - z) / 60000 + (t.fixes.at(-1)?.[2] ?? 0) / 60]); return { all, tr, z, from: Math.max(0, Math.min(...span.map(s => s[0]), 1439) - 5), to: Math.min(1439, Math.max(...span.map(s => s[1]), 1) + 5) }; }, [day, modes, rev, me]);
}

export function ReplayView({ eng }: { eng: Engine }) {
  const r = useR(), { tr, all } = useDay(), { net } = D.geo;
  useEffect(() => { if (!r.day) { const d = D.days.at(-2)!; useR.setState({ day: d, t: 0 }); } eng.setFlags({ village: false, mandal: false }); eng.setStreets('live'); eng.onFree = () => useR.setState({ free: true }); return () => { useR.setState({ play: false, follow: '' }); useApp.setState({ riding: false }); eng.unride(); eng.tracks([]); eng.setStreets('plain'); }; }, [eng]);
  const s = useMemo(() => { const cov = C.computeCoverage(net, tr), done = C.summarise(net, cov), vis = Object.values(D.shared.visits).filter(v => C.istDate(v.at) === r.day), who = new Set(tr.map(t => t.member)); return { ...done, km: cov.travelled / 1000, visits: vis.filter(v => who.has(v.member)).length, areas: new Set(tr.flatMap(t => D.members.find(m => m.id === t.member)?.booths ?? [])).size, touched: new Set([...cov.street.keys()].map(e => net.booth[e])).size }; }, [tr]);
  return <div className="stack">
    <section><h2>{r.day && dayLabel(r.day, { weekday: 'long', day: 'numeric', month: 'long' })}</h2><p className="sub">{T(`${tr.length} recorded campaigns`, `${tr.length} ప్రచార ట్రాక్‌లు`)}</p></section>
    <div className="chips" role="group" aria-label={T('Campaign type', 'ప్రచార రకం')}>{C.MODES.map(m => <button key={m} type="button" aria-pressed={r.modes.includes(m)} onClick={() => useR.setState({ modes: r.modes.includes(m) ? r.modes.filter(x => x !== m) : [...r.modes, m] })}><i style={{ background: MODE_COLOR[m] }} />{modeName(m)} {all.filter(t => t.mode === m).length}</button>)}</div>
    <section><h3>{T('Street coverage, from GPS', 'GPS ఆధారిత వీధి కవరేజ్')}</h3><div className="stats"><Stat v={nf(s.km, 1)} unit="km" k={T('Travelled', 'ప్రయాణం')} /><Stat v={nf(s.coveredKm, 1)} unit="km" k={T('Unique streets', 'ప్రత్యేక వీధులు')} /><Stat v={nf(s.repeatedKm, 1)} unit="km" k={T('Repeated', 'పునరావృతం')} /><Stat v={nf(s.areas - Math.min(s.areas, s.touched))} k={T('Booth areas not reached', 'చేరని బూత్ ప్రాంతాలు')} /></div></section>
    <section><h3>{T('House visits, recorded by hand', 'చేతితో నమోదు చేసిన ఇంటి సందర్శనలు')}</h3><div className="stats"><Stat v={nf(s.visits)} k={T('Visits', 'సందర్శనలు')} note={T('Passing a house never counts as a visit.', 'ఇంటి ముందు వెళ్లడం సందర్శనగా లెక్కించబడదు.')} /></div></section>
    <section><h3>{T('Campaigns', 'ప్రచారాలు')}</h3><ul className="list">{tr.map(t => { const m = D.members.find(x => x.id === t.member)!, on = r.follow === t.id; return <li key={t.id} className={on ? 'on' : ''}><button type="button" aria-pressed={on} onClick={() => ride(t, (t.start - C.ist(r.day, 0)) / 60000)}><i style={{ background: MODE_COLOR[t.mode] }} /><b>{nameOf(m)}</b><span>{modeName(t.mode)}, {nf(C.travelled(t.fixes, t.mode) / 1000, 1)} km</span><em><Icon n="play" s={14} /> {T('Ride along', 'వెంట వెళ్లు')}</em></button></li>; })}{!tr.length && <li className="empty">{T('No campaigns match. Turn on another campaign type or pick another day.', 'ప్రచారాలు లేవు. మరో రకం లేదా రోజు ఎంచుకోండి.')}</li>}</ul></section>
  </div>;
}

/** Puts the camera behind one campaign and starts it moving. */
function ride(t: C.Track, from: number) { useR.setState(r => ({ follow: t.id, free: false, play: true, t: r.t > from + 1 && r.t < from + (t.fixes.at(-1)?.[2] ?? 0) / 60 - 2 ? r.t : from + 1 })); useApp.setState({ riding: true }); }
const alight = () => { useR.setState({ follow: '', free: false }); useApp.setState({ riding: false }); };

export function ReplayDock({ eng }: { eng: Engine }) {
  const r = useR(), { tr, z, from, to } = useDay(), raf = useRef(0), t = Math.max(from, Math.min(to, r.t || from));
  const hits = useMemo(() => tr.flatMap(x => hitsOf(x).filter(h => h.to - h.from > 0.4 * D.geo.net.len[h.street]).map(h => ({ e: h.street, m: (x.start - z) / 60000 + h.t / 60, c: MODE_COLOR[x.mode] }))).sort((a, b) => a.m - b.m), [tr]);
  const bins = useMemo(() => { const b = new Array(96).fill(0); for (const x of tr) for (const f of x.fixes) b[Math.min(95, Math.floor((((x.start - z) / 60000 + f[2] / 60 - from) / (to - from)) * 96))]++; const m = Math.max(1, ...b); return b.map(v => v / m); }, [tr]);
  const lead = tr.find(x => x.id === r.follow), first = useRef(true), T0 = useRef(t); T0.current = t;
  // Riding along runs at about 25 metres a second on screen, whatever the vehicle, so streets can be read.
  const pace = useMemo(() => { if (!lead) return r.speed; const f = lead.fixes, sec = (f.at(-1)?.[2] ?? 1) || 1, v = (C.travelled(f, lead.mode) || 1) / sec; return ((lead.mode === 'walk' ? 16 : 26) / v / 60) * (r.speed / 3); }, [lead, r.speed]);
  const [hud, setHud] = useState<{ kmh: number; km: number; streets: number } | null>(null);
  useEffect(() => { if (tr.length && from < to) { let on = true; eng.tracks(tr.map(x => ({ id: x.id, c: MODE_COLOR[x.mode], mode: x.mode, start: x.start, fixes: x.fixes }))).then(() => { if (on) eng.playhead(z + T0.current * 60000, r.follow); }); return () => { on = false; }; } eng.tracks([]); }, [eng, tr]);
  // A day opens on a campaign near the town, a third of the way through it, with its trail in view.
  useEffect(() => {
    if (!r.day || r.t || !tr.length) return; const far = (x: C.Track) => C.haversine(HERO, x.fixes[Math.floor(x.fixes.length / 3)]) + (x.mode === 'walk' ? 900 : 0), x = tr.filter(x => x.fixes.length > 8).sort((a, b) => far(a) - far(b))[0]; if (!x) return; const f = x.fixes[Math.floor(x.fixes.length / 3)];
    useR.setState({ t: (x.start - z) / 60000 + f[2] / 60, play: !still() }); const k = setTimeout(() => eng.fly([f[0], f[1]], innerWidth < 860 ? 14.6 : 15.2, 64), 160); return () => clearTimeout(k);
  }, [r.day, tr]);
  useEffect(() => { first.current = true; if (!r.follow) eng.unride(); }, [r.follow, eng]);
  // Painting runs every frame. React only hears about it a few times a second.
  const paint = (m: number) => { eng.playhead(z + m * 60000, r.follow); if (r.follow && !useR.getState().free) { const p = eng.pose(r.follow); if (p) { eng.ride(p, first.current); first.current = false; } } };
  useEffect(() => { if (!r.play) paint(t); const on = new Map<number, string>(); for (const h of hits) { if (h.m > t) break; if (!on.has(h.e)) on.set(h.e, h.c); } eng.liveStreets(on); }, [t, hits, r.follow, r.play]);
  useEffect(() => {
    if (!lead) return setHud(null); const sec = z / 1000 + t * 60 - lead.start / 1000, p = eng.pose(lead.id), done = lead.fixes.filter(f => f[2] <= sec); setHud({ kmh: p?.on ? p.kmh : 0, km: C.travelled(done, lead.mode) / 1000, streets: new Set(hitsOf(lead).filter(h => h.t <= sec && h.to - h.from > 0.4 * D.geo.net.len[h.street]).map(h => h.street)).size });
  }, [lead, Math.floor(t * 4)]);
  useEffect(() => {
    eng.scene.playing = r.play && !still(); eng.scene.repaint(); if (!r.play) return; const end = lead ? Math.min(to, (lead.start - z) / 60000 + (lead.fixes.at(-1)?.[2] ?? 0) / 60) : to; let last = performance.now(), told = 0, cur = Math.max(from, useR.getState().t || from), mine = cur;
    // Halts pass quickly while riding.
    const step = (n: number) => { const g = useR.getState().t; if (Math.abs(g - mine) > 1e-6) cur = g; cur = Math.min(end, cur + (Math.min(100, n - last) / 1000) * pace * (lead && (eng.pose(lead.id)?.kmh ?? 9) < 0.8 ? 8 : 1)); last = n; paint(cur); if (cur >= end) { useR.setState({ t: end, play: false }); return; } if (n - told > 110) { told = n; mine = cur; useR.setState({ t: cur }); } raf.current = requestAnimationFrame(step); };
    raf.current = requestAnimationFrame(step); return () => { cancelAnimationFrame(raf.current); eng.scene.playing = false; };
  }, [r.play, pace, from, to, lead, eng]);
  const pick = (day: string) => { alight(); useR.setState({ day, t: 0 }); }, max = Math.max(...D.daily.map(d => d.travelled), 1);
  const who = lead && D.members.find(m => m.id === lead.member);
  return <>{lead && who && hud && <section className="hud" aria-label={T('Ride along', 'వెంట వెళ్లు')}><div className="spd"><b>{nf(hud.kmh)}</b><span>km/h</span></div><div className="who2"><b>{nameOf(who)}</b><span><i style={{ background: MODE_COLOR[lead.mode] }} />{modeName(lead.mode)}</span></div><div><b>{nf(hud.km, 1)}</b><span>{T('km travelled', 'కి.మీ ప్రయాణం')}</span></div><div><b>{nf(hud.streets)}</b><span>{T('streets covered', 'వీధులు కవర్')}</span></div>{r.free && <Btn icon="target" onClick={() => { useR.setState({ free: false }); first.current = true; if (!r.play) paint(t); }}>{T('Re-centre', 'మళ్లీ మధ్యకు')}</Btn>}<Btn icon="close" title={T('Leave ride', 'బయటకు రా')} onClick={alight} /></section>}
  <div className="dock"><div className="days" role="group" aria-label={T('Day', 'రోజు')}>{D.daily.map(d => <button key={d.date} type="button" aria-pressed={d.date === r.day} title={`${dayLabel(d.date)}: ${nf(d.travelled)} km`} onClick={() => pick(d.date)}><i style={{ height: `${8 + (d.travelled / max) * 26}px` }} /><span>{+d.date.slice(8)}</span></button>)}</div>
    <div className="time"><Btn kind="main" icon={r.play ? 'pause' : 'play'} title={r.play ? T('Pause', 'ఆపు') : T('Play', 'ప్లే')} onClick={() => useR.setState({ play: !r.play, t: t >= to ? from : t })} /><output>{clock(t)}</output>
      <div className="scrub"><svg viewBox="0 0 96 20" preserveAspectRatio="none" aria-hidden="true">{bins.map((b, i) => <rect key={i} x={i + 0.1} width={0.8} y={20 - b * 20} height={b * 20} className={i / 96 <= (t - from) / (to - from) ? 'past' : ''} />)}</svg><input type="range" min={from} max={to} step={0.25} value={t} onChange={e => useR.setState({ t: +e.target.value })} aria-label={T('Time of day', 'సమయం')} aria-valuetext={clock(t)} /></div>
      <Tabs label={T('Speed', 'వేగం')} value={String(r.speed)} set={k => useR.setState({ speed: +k })} items={[['3', '1×'], ['10', '3×'], ['30', '10×']]} /></div></div></>;
}
