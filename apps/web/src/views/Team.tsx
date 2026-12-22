import { API_URL } from '../api.ts';
import { useEffect, useMemo, useState } from 'react';
import * as C from '@kshetra/core';
import { assignments, D, dispatch, me, nameOf, scope, select, T, toast, useApp } from '../store.ts';
import type { Engine } from '../map/engine.ts';
import { picker } from '../App.tsx';
import { Bar, Btn, Icon, nf, Paged, Tabs } from '../ui.tsx';
import { dayLabel, modeName } from './Replay.tsx';

export const statusName = (s: C.Status) => ({ pending: T('Pending', 'పెండింగ్'), active: T('In progress', 'జరుగుతోంది'), done: T('Done', 'పూర్తి') })[s];
const roleName = (r: C.Role) => ({ state_admin: T('State control room', 'రాష్ట్ర కంట్రోల్'), manager: T('Constituency manager', 'నియోజకవర్గ మేనేజర్'), coordinator: T('Mandal coordinator', 'మండల సమన్వయకర్త'), worker: T('Field worker', 'ఫీల్డ్ సిబ్బంది'), analyst: T('Analyst', 'విశ్లేషకులు') })[r];
export const inScope = (m: C.Member) => { const ok = scope(); return m.booths.some(ok); };
export const boothPlace = (b: number) => { const { B } = D.geo, x = B.booths[b]; return `${nameOf(B.villages[x.v])}${x.w >= 0 ? T(`, ward ${B.wards[x.w].no}`, `, వార్డు ${B.wards[x.w].no}`) : ''}`; };

export function TeamView({ eng }: { eng: Engine }) {
  const [tab, setTab] = useState<'people' | 'work' | 'log'>('people'), [who, setWho] = useState(''), { rev } = useApp(), canAssign = C.can(me().role, 'assignment.create');
  useEffect(() => { eng.setFlags({ booth: true }); eng.setStreets('coverage', D.cov); }, [eng, rev]);
  const team = D.members.filter(m => m.role === 'worker' && inScope(m)), asg = assignments();
  const show = (m: C.Member) => { setWho(m.id); eng.highlight([]); const b = m.booths.map(i => D.geo.B.booths[i].bbox); eng.fit([Math.min(...b.map(x => x[0])), Math.min(...b.map(x => x[1])), Math.max(...b.map(x => x[2])), Math.max(...b.map(x => x[3]))], 48); };
  const w = D.members.find(m => m.id === who);
  if (w) return <Person m={w} eng={eng} back={() => { setWho(''); eng.highlight([]); }} canAssign={canAssign} />;
  return <><Tabs label={T('Team', 'బృందం')} value={tab} set={setTab} items={[['people', T('People', 'సభ్యులు')], ['work', T('Assignments', 'పనులు')], ...(C.can(me().role, 'audit.view') ? [['log', T('Activity', 'కార్యకలాపాలు')] as ['log', string]] : [])]} />
    {tab === 'people' && <div className="stack"><p className="sub">{T(`${team.length} field workers. Choose one to see their area.`, `${team.length} మంది ఫీల్డ్ సిబ్బంది. ప్రాంతం చూడటానికి ఒకరిని ఎంచుకోండి.`)}</p><ul className="list">{team.map(m => { const a = asg.filter(x => x.member === m.id), d = a.filter(x => x.status === 'done').length; return <li key={m.id}><button type="button" onClick={() => show(m)}><b>{nameOf(m)}</b><span>{nameOf(D.geo.B.mandals[m.mandal])}, {T(`${m.booths.length} booths`, `${m.booths.length} బూత్‌లు`)}</span><em>{T(`${d} of ${a.length} done`, `${a.length}లో ${d} పూర్తి`)}</em><Bar f={a.length ? d / a.length : 0} c="var(--done)" /></button></li>; })}</ul>
      <section><h3>{T('Who can do what', 'ఎవరు ఏమి చేయగలరు')}</h3><div className="scroll"><table><thead><tr><th>{T('Role', 'పాత్ర')}</th><th>{T('Assign', 'కేటాయింపు')}</th><th>{T('Boundaries', 'సరిహద్దులు')}</th><th>{T('Results', 'ఫలితాలు')}</th><th>{T('Visits', 'సందర్శనలు')}</th></tr></thead><tbody>{(Object.keys(C.PERMISSIONS) as C.Role[]).map(r => <tr key={r}><th>{roleName(r)}</th>{(['assignment.create', 'boundary.edit', 'election.view', 'visit.create'] as C.Action[]).map(a => <td key={a}>{C.can(r, a) ? <Icon n="check" s={16} /> : <span className="sub">{T('No', 'లేదు')}</span>}</td>)}</tr>)}</tbody></table></div></section></div>}
    {tab === 'work' && <Work eng={eng} />}{tab === 'log' && <Log />}</>;
}

export function AssignmentRow({ a, eng }: { a: C.Assignment; eng: Engine }) {
  const m = D.members.find(x => x.id === a.member)!, prog = a.streets.filter(e => (D.cov.street.get(e)?.last ?? '') >= a.date).length;
  return <li><button type="button" onClick={() => { select({ booth: a.booth }); eng.highlight(a.streets); }}><b>{nameOf(m)}</b><span>{boothPlace(a.booth)}, {modeName(a.mode)}, {T(`${a.streets.length} streets`, `${a.streets.length} వీధులు`)}</span><em className={a.status}>{statusName(a.status)}</em>{a.date <= D.today && <Bar f={a.streets.length ? prog / a.streets.length : 0} c="var(--done)" />}</button></li>;
}
function Work({ eng }: { eng: Engine }) {
  const { rev } = useApp(), [f, setF] = useState<'open' | 'done'>('open'), [day, setDay] = useState('');
  const rows = useMemo(() => { const ok = scope(); return assignments().filter(a => ok(a.booth) && (f === 'done') === (a.status === 'done') && (!day || a.date === day)).sort((a, b) => b.date.localeCompare(a.date) || a.member.localeCompare(b.member)); }, [rev, f, day]), dates = [...new Set(rows.map(r => r.date))];
  return <div className="stack"><Tabs label={T('Status', 'స్థితి')} value={f} set={setF} items={[['open', T('Open', 'మిగిలినవి')], ['done', T('Completed', 'పూర్తయినవి')]]} /><label className="fld">{T('Day', 'రోజు')}<select value={day} onChange={e => setDay(e.target.value)}><option value="">{T('All days', 'అన్ని రోజులు')}</option>{[C.addDays(D.today, 1), ...D.days.slice().reverse()].map(d => <option key={d} value={d}>{dayLabel(d)}</option>)}</select></label>
    {dates.slice(0, 8).map(d => <section key={d}><h3>{d === D.today ? T('Today', 'ఈరోజు') : d > D.today ? T('Tomorrow', 'రేపు') : dayLabel(d, { weekday: 'short', day: 'numeric', month: 'short' })}</h3><ul className="list">{rows.filter(r => r.date === d).map(a => <AssignmentRow key={a.id} a={a} eng={eng} />)}</ul></section>)}{!rows.length && <p className="empty">{T('Nothing here. Choose another day or status.', 'ఇక్కడ ఏమీ లేదు. మరో రోజు లేదా స్థితి ఎంచుకోండి.')}</p>}</div>;
}

function Person({ m, eng, back, canAssign }: { m: C.Member; eng: Engine; back: () => void; canAssign: boolean }) {
  const { rev } = useApp(), [make, setMake] = useState(false), a = assignments().filter(x => x.member === m.id).sort((x, y) => y.date.localeCompare(x.date)); void rev;
  if (make) return <NewWork m={m} eng={eng} close={() => { setMake(false); eng.highlight([]); }} />;
  return <div className="stack"><Btn kind="quiet" icon="back" onClick={back}>{T('All people', 'అందరూ')}</Btn><section><h2>{nameOf(m)}</h2><p className="sub">{roleName(m.role)}, {nameOf(D.geo.B.mandals[m.mandal])}</p></section>
    <section><h3>{T('Territory', 'పరిధి')}</h3><div className="houses">{m.booths.map(b => <button key={b} type="button" title={boothPlace(b)} onClick={() => select({ booth: b })}>{b + 1}</button>)}</div></section>
    {canAssign && <Btn kind="main" onClick={() => setMake(true)}>{T('Assign work', 'పని కేటాయించు')}</Btn>}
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
  const verb = (a: string) => ({ 'assignment.create': T('assigned work', 'పని కేటాయించారు'), 'assignment.status': T('updated work', 'పని నవీకరించారు'), 'visit.add': T('recorded a visit', 'సందర్శన నమోదు చేశారు'), 'track.add': T('uploaded a track', 'ట్రాక్ అప్‌లోడ్ చేశారు'), 'boundary.save': T('saved a boundary', 'సరిహద్దు సేవ్ చేశారు') })[a] ?? a;
  return <div className="stack"><section><h3>{T(`${nf(rows.length)} entries`, `${nf(rows.length)} నమోదులు`)}</h3><p className="sub">{T('Each entry carries a fingerprint of the one before it, so a changed or deleted entry can be detected.', 'ప్రతి నమోదు ముందు దాని ముద్రను కలిగి ఉంటుంది, కాబట్టి మార్పు లేదా తొలగింపు గుర్తించవచ్చు.')}</p><div className="row"><Btn onClick={() => setOk(C.verifyAudit(D.audit, !API_URL))}>{T('Check history', 'చరిత్ర తనిఖీ')}</Btn>{ok !== null && <span role="status" className={ok < 0 ? 'good' : 'bad'}>{ok < 0 ? T('Intact', 'చెక్కుచెదరలేదు') : T(`Broken at entry ${ok + 1}`, `${ok + 1}వ నమోదు వద్ద తేడా`)}</span>}</div></section>
    <ul className="list flat"><Paged rows={rows} n={30} more={T('Show more', 'మరిన్ని')}>{r => <li key={r.n}><b>{name(r.actor)} {verb(r.action)}</b><span>{r.target.replace(/u-f\d+/, x => name(x))}</span><span className="sub">{new Date(r.at).toLocaleString(T('en-IN', 'te-IN'), { dateStyle: 'medium', timeStyle: 'short' })}, <code>{r.hash.slice(0, 10)}</code></span></li>}</Paged></ul></div>;
}
