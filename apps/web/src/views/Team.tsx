import { API_URL } from '../api.ts';
import { useEffect, useMemo, useState } from 'react';
import * as C from '@kshetra/core';
import { assignments, D, dispatch, me, nameOf, scope, select, T, toast, useApp } from '../store.ts';
import type { Engine } from '../map/engine.ts';
import { picker } from '../App.tsx';
import { Bar, Btn, Entry, Facts, Head, Icon, nf, Note, Paged, pct, Ring, Tabs } from '../ui.tsx';
import { share, total } from '../stats.ts';
import { kidPins } from './MapView.tsx';
import { dayLabel, modeName } from './Replay.tsx';

export const statusName = (s: C.Status) => ({ pending: T('Pending', 'పెండింగ్'), active: T('In progress', 'జరుగుతోంది'), done: T('Done', 'పూర్తి') })[s];
const roleName = (r: C.Role) => ({ state_admin: T('Master admin', 'మాస్టర్ అడ్మిన్'), manager: T('Constituency manager', 'నియోజకవర్గ మేనేజర్'), coordinator: T('Mandal coordinator', 'మండల సమన్వయకర్త'), worker: T('Field worker', 'ఫీల్డ్ సిబ్బంది'), analyst: T('Analyst', 'విశ్లేషకులు') })[r];
export const inScope = (m: C.Member) => { const ok = scope(); return m.booths.some(ok); };
export const boothPlace = (b: number) => { const { B } = D.geo, x = B.booths[b]; return `${nameOf(B.villages[x.v])}${x.w >= 0 ? T(`, ward ${B.wards[x.w].no}`, `, వార్డు ${B.wards[x.w].no}`) : ''}`; };

/** The mandal or village someone covers, in words. */
export function areaText(m: C.Member): string {
  const { B } = D.geo, a = C.areaVillages(m, B); if (!a) return nameOf(B.ac); const v = [...a]; if (!v.length) return T('No area yet', 'ఇంకా ప్రాంతం లేదు'); if (v.length === 1) return nameOf(B.villages[v[0]]);
  const md = B.villages[v[0]].m, all = B.villages.filter(x => x.m === md).length; return v.length === all && v.every(i => B.villages[i].m === md) ? T(`${nameOf(B.mandals[md])} mandal`, `${nameOf(B.mandals[md])} మండలం`) : T(`${v.length} villages in ${nameOf(B.mandals[md])}`, `${nameOf(B.mandals[md])}లో ${v.length} గ్రామాలు`);
}

export function TeamView({ eng }: { eng: Engine }) {
  const areas = C.can(me().role, 'member.assign'), [tab, setTab] = useState<'areas' | 'people' | 'work' | 'log'>(areas ? 'areas' : 'people'), [who, setWho] = useState(''), [give, setGive] = useState(''), { rev } = useApp(), canAssign = C.can(me().role, 'assignment.create');
  useEffect(() => { eng.setFlags({ booth: tab !== 'areas' }); eng.setStreets(tab === 'areas' ? 'plain' : 'coverage', D.cov); if (tab !== 'areas') eng.pins([]); }, [eng, rev, tab]);
  const team = D.members.filter(m => m.role === 'worker' && inScope(m)), asg = assignments();
  const show = (m: C.Member) => { setWho(m.id); eng.highlight([]); const b = m.booths.map(i => D.geo.B.booths[i].bbox); eng.fit([Math.min(...b.map(x => x[0])), Math.min(...b.map(x => x[1])), Math.max(...b.map(x => x[2])), Math.max(...b.map(x => x[3]))]); };
  const w = D.members.find(m => m.id === who);
  if (w) return <Person m={w} eng={eng} back={() => { setWho(''); eng.highlight([]); }} canAssign={canAssign} move={areas ? () => { setWho(''); setGive(w.id); setTab('areas'); } : undefined} />;
  return <><Tabs label={T('Team', 'బృందం')} value={tab} set={setTab} items={[...(areas ? [['areas', T('Areas', 'ప్రాంతాలు')] as ['areas', string]] : []), ['people', T('People', 'సభ్యులు')], ['work', T('Assignments', 'పనులు')], ...(C.can(me().role, 'audit.view') ? [['log', T('Activity', 'కార్యకలాపాలు')] as ['log', string]] : [])]} />
    {tab === 'areas' && <Areas eng={eng} to={give} setTo={setGive} />}
    {tab === 'people' && <div className="stack"><p className="sub">{T(`${team.length} field workers. Choose one to see their area.`, `${team.length} మంది ఫీల్డ్ సిబ్బంది. ప్రాంతం చూడటానికి ఒకరిని ఎంచుకోండి.`)}</p><ul className="list">{team.map(m => { const a = asg.filter(x => x.member === m.id), d = a.filter(x => x.status === 'done').length; return <li key={m.id}><button type="button" onClick={() => show(m)}><b>{nameOf(m)}</b><span>{areaText(m)}, {T(`${m.booths.length} booths`, `${m.booths.length} బూత్‌లు`)}</span><em>{T(`${d} of ${a.length} done`, `${a.length}లో ${d} పూర్తి`)}</em><Bar f={a.length ? d / a.length : 0} c="var(--ok)" /></button></li>; })}</ul>
      <section><h3>{T('Who can do what', 'ఎవరు ఏమి చేయగలరు')}</h3><div className="scroll"><table><thead><tr><th>{T('Role', 'పాత్ర')}</th><th>{T('Sees', 'చూడగలిగేది')}</th><th>{T('Assign', 'కేటాయింపు')}</th><th>{T('Boundaries', 'సరిహద్దులు')}</th><th>{T('Results', 'ఫలితాలు')}</th><th>{T('Visits', 'సందర్శనలు')}</th></tr></thead><tbody>{(Object.keys(C.PERMISSIONS) as C.Role[]).map(r => <tr key={r}><th>{roleName(r)}</th><td>{sees(r)}</td>{(['assignment.create', 'boundary.edit', 'election.view', 'visit.create'] as C.Action[]).map(a => <td key={a}>{C.can(r, a) ? <Icon n="check" s={16} /> : <span className="sub">{T('No', 'లేదు')}</span>}</td>)}</tr>)}</tbody></table></div></section></div>}
    {tab === 'work' && <Work eng={eng} />}{tab === 'log' && <Log />}</>;
}

export function AssignmentRow({ a, eng }: { a: C.Assignment; eng: Engine }) {
  const m = D.members.find(x => x.id === a.member)!, prog = a.streets.filter(e => (D.cov.street.get(e)?.last ?? '') >= a.date).length;
  return <li><button type="button" onClick={() => { select({ booth: a.booth }); eng.highlight(a.streets); }}><b>{nameOf(m)}</b><span>{boothPlace(a.booth)}, {modeName(a.mode)}, {T(`${a.streets.length} streets`, `${a.streets.length} వీధులు`)}</span><em className={a.status}>{statusName(a.status)}</em>{a.date <= D.today && <Bar f={a.streets.length ? prog / a.streets.length : 0} c="var(--ok)" />}</button></li>;
}
const sees = (r: C.Role) => ({ state_admin: T('Both states', 'రెండు రాష్ట్రాలు'), manager: T('Constituency', 'నియోజకవర్గం'), coordinator: T('Own mandal', 'తన మండలం'), worker: T('Given area only', 'కేటాయించిన ప్రాంతం'), analyst: T('Both states', 'రెండు రాష్ట్రాలు') })[r];

/** Gives a field worker one mandal or one village. Their map then shows nothing else. */
function Areas({ eng, to, setTo }: { eng: Engine; to: string; setTo: (id: string) => void }) {
  const { sel, rev, lang, light } = useApp(), { B, poly } = D.geo, own = me().role === 'coordinator' ? me().mandal : undefined, [lv, setLv] = useState<'mandal' | 'village'>(own === undefined ? 'mandal' : 'village'), [md, setMd] = useState(own ?? 0);
  const units = lv === 'mandal' ? B.mandals.flatMap((m, i) => (own === undefined || own === i ? [{ i, name: nameOf(m), at: m.at, a: { mandal: i, village: -1 } }] : [])) : B.villages.flatMap((v, i) => (v.m === md ? [{ i, name: nameOf(v), at: v.at, a: { mandal: md, village: i } }] : []));
  const cur = units.find(u => (lv === 'mandal' ? sel.mandal === u.i && sel.village === undefined : sel.village === u.i)), open = (i: number) => select(lv === 'mandal' ? { mandal: i } : { village: i }), kids = units.map((u, k) => ({ k: `${lv[0]}${u.i}`, n: `${k + 1}`.padStart(2, '0'), name: u.name, to: {}, bs: C.boothsOf(u.a, B), at: u.at }));
  useEffect(() => { eng.pins(kidPins(kids, 'streets').map(p => ({ ...p, on: !!cur && p.key === `${lv[0]}${cur.i}` })), k => open(+k.slice(1))); picker.current = p => { const i = poly[lv].findIndex(g => C.inPoly(p.lngLat, g)); if (i >= 0) { const m = lv === 'mandal' ? i : B.villages[i].m; if (own === undefined || m === own) { if (lv === 'village') setMd(m); open(i); } } return true; }; return () => { picker.current = null; }; }, [eng, lv, md, rev, lang, light, cur?.i]);
  const holders = (a: C.Area) => { const s = new Set(C.boothsOf(a, B)); return D.members.filter(m => m.role === 'worker' && m.booths.some(b => s.has(b))); }, team = D.members.filter(m => m.role === 'worker' && inScope(m)), w = team.find(m => m.id === to) ?? team[0], name = cur && C.areaName(cur.a, B);
  const give = () => { if (cur && w && dispatch({ type: 'member.area', data: { ...cur.a, member: w.id, name: name! } })) toast(T(`${nameOf(w)} now sees only ${cur.name}`, `${nameOf(w)} ఇప్పుడు ${cur.name} మాత్రమే చూస్తారు`)); };
  const s = cur && total(C.boothsOf(cur.a, B)), has = cur && w && C.areaVillages(w, B)!.size === (cur.a.village < 0 ? B.villages.filter((v, i) => v.m === cur.i && B.booths.some(b => b.v === i)).length : 1) && w.booths.length === C.boothsOf(cur.a, B).length && w.booths.every(b => C.boothsOf(cur.a, B).includes(b));
  return <div className="stack">
    <Tabs label={T('Area size', 'ప్రాంతం పరిమాణం')} value={lv} set={k => { setLv(k); if (k === 'village' && sel.mandal !== undefined) setMd(sel.mandal); select(own === undefined ? {} : { mandal: own }); }} items={[['mandal', T('Whole mandal', 'మొత్తం మండలం')], ['village', T('One village', 'ఒక గ్రామం')]]} />
    {lv === 'village' && own === undefined && <label className="fld">{T('Mandal', 'మండలం')}<select value={md} onChange={e => { setMd(+e.target.value); select({ mandal: +e.target.value }); }}>{B.mandals.map((m, i) => <option key={i} value={i}>{nameOf(m)}</option>)}</select></label>}
    {cur && s ? <section className="focus"><Head over={lv === 'mandal' ? T('Mandal', 'మండలం') : T(`Village in ${nameOf(B.mandals[md])}`, `${nameOf(B.mandals[md])}లో గ్రామం`)} title={cur.name}><Ring f={share(s, 'streets').done} label={T('Streets covered', 'కవర్ అయిన వీధులు')} /></Head>
      <Facts rows={[[T('Homes', 'ఇళ్లు'), nf(s.homes)], [T('Booth areas', 'బూత్ ప్రాంతాలు'), nf(C.boothsOf(cur.a, B).length)], [T('Working here now', 'ఇప్పుడు ఇక్కడ'), holders(cur.a).map(nameOf).join(', ') || T('Nobody', 'ఎవరూ లేరు')]]} />
      <label className="fld">{T('Give this area to', 'ఈ ప్రాంతం ఎవరికి')}<select value={w?.id ?? ''} onChange={e => setTo(e.target.value)}>{team.map(m => <option key={m.id} value={m.id}>{nameOf(m)} ({areaText(m)})</option>)}</select></label>
      <Btn kind="main" disabled={!w || has} onClick={give}>{has ? T('Already their area', 'ఇప్పటికే వారి ప్రాంతం') : T(`Assign ${cur.name}`, `${cur.name} కేటాయించు`)}</Btn></section>
      : <Note>{T('Choose an area on the map or in the list, then choose who works there. They will see only that area.', 'మ్యాప్ లేదా జాబితాలో ప్రాంతం ఎంచుకుని, అక్కడ పని చేసేవారిని ఎంచుకోండి. వారికి ఆ ప్రాంతం మాత్రమే కనిపిస్తుంది.')}</Note>}
    <section><h3>{lv === 'mandal' ? T('Mandals', 'మండలాలు') : T('Villages', 'గ్రామాలు')}</h3><ul className="entries">{units.map((u, k) => { const h = holders(u.a).length, f = share(total(kids[k].bs), 'streets').done; return <Entry key={u.i} on={u === cur} n={kids[k].n} name={u.name} sub={h ? T(`${h} working here`, `${h} మంది పనిచేస్తున్నారు`) : T('Nobody yet', 'ఇంకా ఎవరూ లేరు')} f={f} value={pct(f)} onClick={() => open(u.i)} hot={b => eng.lit(b ? kids[k].k : null)} />; })}</ul></section></div>;
}
function Work({ eng }: { eng: Engine }) {
  const { rev } = useApp(), [f, setF] = useState<'open' | 'done'>('open'), [day, setDay] = useState('');
  const rows = useMemo(() => { const ok = scope(); return assignments().filter(a => ok(a.booth) && (f === 'done') === (a.status === 'done') && (!day || a.date === day)).sort((a, b) => b.date.localeCompare(a.date) || a.member.localeCompare(b.member)); }, [rev, f, day]), dates = [...new Set(rows.map(r => r.date))];
  return <div className="stack"><Tabs label={T('Status', 'స్థితి')} value={f} set={setF} items={[['open', T('Open', 'మిగిలినవి')], ['done', T('Completed', 'పూర్తయినవి')]]} /><label className="fld">{T('Day', 'రోజు')}<select value={day} onChange={e => setDay(e.target.value)}><option value="">{T('All days', 'అన్ని రోజులు')}</option>{[C.addDays(D.today, 1), ...D.days.slice().reverse()].map(d => <option key={d} value={d}>{dayLabel(d)}</option>)}</select></label>
    {dates.slice(0, 8).map(d => <section key={d}><h3>{d === D.today ? T('Today', 'ఈరోజు') : d > D.today ? T('Tomorrow', 'రేపు') : dayLabel(d, { weekday: 'short', day: 'numeric', month: 'short' })}</h3><ul className="list">{rows.filter(r => r.date === d).map(a => <AssignmentRow key={a.id} a={a} eng={eng} />)}</ul></section>)}{!rows.length && <p className="empty">{T('Nothing here. Choose another day or status.', 'ఇక్కడ ఏమీ లేదు. మరో రోజు లేదా స్థితి ఎంచుకోండి.')}</p>}</div>;
}

function Person({ m, eng, back, canAssign, move }: { m: C.Member; eng: Engine; back: () => void; canAssign: boolean; move?: () => void }) {
  const { rev } = useApp(), [make, setMake] = useState(false), a = assignments().filter(x => x.member === m.id).sort((x, y) => y.date.localeCompare(x.date)); void rev;
  if (make) return <NewWork m={m} eng={eng} close={() => { setMake(false); eng.highlight([]); }} />;
  return <div className="stack"><Btn kind="quiet" icon="back" onClick={back}>{T('All people', 'అందరూ')}</Btn><Head over={roleName(m.role)} title={nameOf(m)} sub={areaText(m)} />
    <section><h3>{T('Booths in their area', 'వారి ప్రాంతంలోని బూత్‌లు')}</h3><div className="houses">{m.booths.map(b => <button key={b} type="button" title={boothPlace(b)} onClick={() => select({ booth: b })}>{b + 1}</button>)}</div></section>
    <div className="row">{canAssign && <Btn kind="main" onClick={() => setMake(true)}>{T('Assign work', 'పని కేటాయించు')}</Btn>}{move && <Btn icon="area" onClick={move}>{T('Change area', 'ప్రాంతం మార్చు')}</Btn>}</div>
    <section><h3>{T('Assignments', 'పనులు')}</h3><ul className="list"><Paged rows={a} n={8} more={T('Show more', 'మరిన్ని')}>{x => <AssignmentRow key={x.id} a={x} eng={eng} />}</Paged></ul></section></div>;
}

function NewWork({ m, eng, close }: { m: C.Member; eng: Engine; close: () => void }) {
  const { net, houses, streetsOf } = D.geo, [booth, setBooth] = useState(m.booths[0]), [mode, setMode] = useState<C.Mode>('walk'), [date, setDate] = useState(C.addDays(D.today, 1)), [note, setNote] = useState(''), missed = (b: number) => streetsOf[b].filter(e => C.fraction(net, D.cov, e) < C.COVERED), [pick, setPick] = useState<number[]>(() => missed(m.booths[0]));
  useEffect(() => { eng.highlight(pick); }, [pick]);
  useEffect(() => { eng.setStreets('gaps', D.cov); select({ booth }); picker.current = p => { if (p.street === undefined) return true; const e = p.street; if (net.booth[e] !== booth) { toast(T('That street is in another booth area', 'ఆ వీధి మరో బూత్ ప్రాంతంలో ఉంది')); return true; } setPick(x => (x.includes(e) ? x.filter(y => y !== e) : [...x, e])); return true; }; return () => { picker.current = null; }; }, [booth]);
  const km = pick.reduce((s, e) => s + net.len[e], 0) / 1000;
  const save = () => { const now = Date.now(); if (dispatch({ type: 'assignment.create', data: { id: `a-${now.toString(36)}`, date, member: m.id, booth, streets: pick, mode, status: 'pending', note, by: useApp.getState().me, at: now, statusAt: now } })) { toast(T('Work assigned', 'పని కేటాయించబడింది')); close(); } };
  return <div className="stack"><h2>{T('Assign work to', 'పని కేటాయింపు')} {nameOf(m)}</h2>
    <label className="fld">{T('Booth area', 'బూత్ ప్రాంతం')}<select value={booth} onChange={e => { const b = +e.target.value; setBooth(b); setPick(missed(b)); }}>{m.booths.map(b => <option key={b} value={b}>{b + 1}: {boothPlace(b)}</option>)}</select></label>
    <label className="fld">{T('Day', 'రోజు')}<input type="date" min={D.today} value={date} onChange={e => setDate(e.target.value || date)} /></label>
    <div className="fld">{T('How', 'విధానం')}<Tabs label={T('How', 'విధానం')} value={mode} set={setMode} items={C.MODES.map(x => [x, modeName(x)])} /></div>
    <section><h3>{T('Streets', 'వీధులు')}</h3><p>{T('Tap streets on the map to add or remove them.', 'చేర్చడానికి లేదా తొలగించడానికి మ్యాప్‌లో వీధులను తాకండి.')}</p><p><b>{T(`${pick.length} streets, ${nf(km, 1)} km, ${nf(pick.reduce((s, e) => s + houses[e], 0))} buildings`, `${pick.length} వీధులు, ${nf(km, 1)} కి.మీ, ${nf(pick.reduce((s, e) => s + houses[e], 0))} భవనాలు`)}</b></p><div className="row"><Btn onClick={() => setPick(missed(booth))}>{T('Missed only', 'మిగిలినవి మాత్రమే')}</Btn><Btn onClick={() => setPick([...streetsOf[booth]])}>{T('All', 'అన్నీ')}</Btn><Btn onClick={() => setPick([])}>{T('Clear', 'ఖాళీ')}</Btn></div></section>
    <label className="fld">{T('Note', 'గమనిక')}<input value={note} maxLength={140} onChange={e => setNote(e.target.value)} /></label>
    <div className="row"><Btn kind="main" disabled={!pick.length} onClick={save}>{T('Assign work', 'పని కేటాయించు')}</Btn><Btn kind="quiet" onClick={close}>{T('Cancel', 'రద్దు')}</Btn></div></div>;
}

function Log() {
  const { rev } = useApp(), rows = useMemo(() => [...D.audit].reverse(), [rev, D.audit.length]), [ok, setOk] = useState<number | null>(null), name = (id: string) => { const m = D.members.find(x => x.id === id); return m ? nameOf(m) : id; };
  const verb = (a: string) => ({ 'assignment.create': T('assigned work', 'పని కేటాయించారు'), 'assignment.status': T('updated work', 'పని నవీకరించారు'), 'visit.add': T('recorded a visit', 'సందర్శన నమోదు చేశారు'), 'track.add': T('uploaded a track', 'ట్రాక్ అప్‌లోడ్ చేశారు'), 'member.area': T('gave an area', 'ప్రాంతం కేటాయించారు'), 'boundary.save': T('saved a boundary', 'సరిహద్దు సేవ్ చేశారు') })[a] ?? a;
  return <div className="stack"><section><h3>{T(`${nf(rows.length)} entries`, `${nf(rows.length)} నమోదులు`)}</h3><p className="sub">{T('Each entry carries a fingerprint of the one before it, so a changed or deleted entry can be detected.', 'ప్రతి నమోదు ముందు దాని ముద్రను కలిగి ఉంటుంది, కాబట్టి మార్పు లేదా తొలగింపు గుర్తించవచ్చు.')}</p><div className="row"><Btn onClick={() => setOk(C.verifyAudit(D.audit, !API_URL))}>{T('Check history', 'చరిత్ర తనిఖీ')}</Btn>{ok !== null && <span role="status" className={ok < 0 ? 'good' : 'bad'}>{ok < 0 ? T('Intact', 'చెక్కుచెదరలేదు') : T(`Broken at entry ${ok + 1}`, `${ok + 1}వ నమోదు వద్ద తేడా`)}</span>}</div></section>
    <ul className="list flat"><Paged rows={rows} n={30} more={T('Show more', 'మరిన్ని')}>{r => <li key={r.n}><b>{name(r.actor)} {verb(r.action)}</b><span>{r.target.replace(/u-f\d+/, x => name(x))}</span><span className="sub">{new Date(r.at).toLocaleString(T('en-IN', 'te-IN'), { dateStyle: 'medium', timeStyle: 'short' })}, <code>{r.hash.slice(0, 10)}</code></span></li>}</Paged></ul></div>;
}
