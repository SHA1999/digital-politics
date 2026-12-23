import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as C from '@kshetra/core';
import { boot, D, go, me, myArea, nameOf, resetDemo, rootSel, scope, select, setLang, setLight, setMember, setOnline, signOut, T, useApp, VIEWS, visitsList, type Sel, type View } from './store.ts';
import { DEFAULT_LAYERS, Engine, type Base, type Pick } from './map/engine.ts';
import { api, API_URL } from './api.ts';
import { Btn, Icon } from './ui.tsx';
import { MapView } from './views/MapView.tsx';
import { ReplayDock, ReplayView } from './views/Replay.tsx';
import { TeamView } from './views/Team.tsx';
import { PlanView } from './views/Plan.tsx';
import { ElectionsView } from './views/Elections.tsx';
import { CommandView, HOME_SEAT } from './views/Command.tsx';
import { FieldView } from './views/Field.tsx';

const LABEL: Record<View, () => string> = { map: () => T('Map', 'మ్యాప్'), replay: () => T('Field replay', 'ఫీల్డ్ రీప్లే'), team: () => T('Areas & teams', 'ప్రాంతాలు, బృందాలు'), plan: () => T('Planning', 'ప్రణాళిక'), elections: () => T('Elections', 'ఎన్నికలు'), command: () => T('State', 'రాష్ట్రం'), field: () => T('Field app', 'ఫీల్డ్ యాప్') };
const allowed = (v: View) => { const r = me().role; return v === 'command' ? C.can(r, 'state.view') : v === 'elections' ? C.can(r, 'election.view') : v === 'team' || v === 'plan' ? C.can(r, 'team.view') : v === 'field' ? r !== 'analyst' : true; };
/** Views may take over map clicks; otherwise a click drills down. */
export const picker: { current: ((p: Pick) => boolean) | null } = { current: null };

export function App() {
  const s = useApp(), box = useRef<HTMLDivElement>(null), [eng, setEng] = useState<Engine | null>(null), [deep, setDeep] = useState(false), live = useRef<Engine | null>(null);
  useEffect(() => {
    if (s.phase !== 'ready' || live.current || !box.current) return;
    let e: Engine; try { e = new Engine(box.current, D.geo, useApp.getState().light); } catch { useApp.setState({ phase: 'error', error: T('This device cannot draw the map (WebGL is off)', 'ఈ పరికరం మ్యాప్ చూపలేదు (WebGL ఆఫ్)') }); return; }
    live.current = e; (window as any).__map = e; e.onPick = p => { if (picker.current?.(p)) return; drill(p); }; let warned = false;
    e.onTileError = () => { if (warned) return; warned = true; setTimeout(() => (warned = false), 8000); useApp.setState({ toast: T('Online imagery is unreachable. The built-in map works offline.', 'ఆన్‌లైన్ చిత్రాలు అందడం లేదు. అంతర్గత మ్యాప్ ఆఫ్‌లైన్‌లో పనిచేస్తుంది.') }); };
    e.ready.then(() => { if (live.current === e) setEng(e); });
    // Signing in again or reloading data swaps the page out, so the map goes with it.
    return () => { live.current = null; setEng(null); setDeep(false); e.map.remove(); };
  }, [s.phase]);
  useEffect(() => { eng?.setLang(s.lang); }, [eng, s.lang]); useEffect(() => { if (eng && eng.light !== s.light) eng.setLight(s.light); }, [eng, s.light]); useEffect(() => { if (eng && eng.base !== s.base) eng.setBase(s.base); }, [eng, s.base]);
  useEffect(() => { if (!eng) return; const latest = new Map<string, string>(), ok = scope(); for (const v of visitsList().sort((a, b) => a.at - b.at)) if (ok(v.booth)) latest.set(v.house, v.outcome); eng.setVisits(latest); }, [eng, s.rev, s.me]);
  // The map itself stops at the edge of the signed-in person's area.
  const area = s.phase === 'ready' ? myArea() : null, edge = area && [...area].join();
  useLayoutEffect(() => { eng?.setScope(area, C.can(me().role, 'state.view')); }, [eng, s.me, edge]);
  // A typed address or a change of role can point at a module this person may not open.
  useLayoutEffect(() => { if (s.phase === 'ready' && !allowed(s.view)) go('map'); }, [s.phase, s.view, s.me]);
  useEffect(() => { document.querySelector('.rail [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [s.phase, s.view, s.lang]);
  // Restores the plain map between views. A layout effect, so it runs before the new view's own effects.
  useLayoutEffect(() => { if (!eng) return; eng.stateView(s.view === 'command'); eng.choropleth(null); eng.highlight([]); eng.setFlags({ ...DEFAULT_LAYERS }); eng.issues([]); eng.pins([]); eng.stopEdit(); picker.current = null; }, [eng, s.view, s.me]);
  useEffect(() => { if (eng && s.view !== 'command') { const t = setTimeout(() => eng.select(s.sel), 60); return () => clearTimeout(t); } }, [eng, s.sel, s.view, edge]);

  if (s.phase !== 'ready') return <Splash />;
  const view: View = allowed(s.view) ? s.view : 'map', nav = VIEWS.filter(allowed), V = eng && { map: MapView, replay: ReplayView, team: TeamView, plan: PlanView, elections: ElectionsView, command: CommandView, field: FieldView }[view], path = trail(), up = view === 'command' ? undefined : path.filter(c => c.to !== undefined).at(-2);
  const set3D = (on: boolean) => { setDeep(on); eng?.set3D(on).catch(() => { setDeep(false); useApp.setState({ toast: T('The 3D view could not be loaded', '3D దృశ్యం లోడ్ కాలేదు') }); }); };
  return <div className={`app v-${view} sheet-${s.sheet} ${s.riding ? 'riding' : ''}`}>
    <header className="top">
      <div className="brand"><span aria-hidden="true">క్షే</span>{T('Kshetra', 'క్షేత్ర')}</div>
      <nav className="rail" aria-label={T('Modules', 'విభాగాలు')}>{nav.map(v => <button key={v} type="button" aria-current={v === view ? 'page' : undefined} onClick={() => go(v)}><Icon n={v} s={20} /><span>{LABEL[v]()}</span></button>)}</nav>
      <div className="top-r">
        <button type="button" className={`net ${s.online ? '' : 'off'}`} onClick={() => setOnline(!s.online)} title={T('Switch between online and offline', 'ఆన్‌లైన్ / ఆఫ్‌లైన్ మార్చండి')}><i /><span>{s.online ? (s.queue.length ? T('Syncing', 'సింక్ అవుతోంది') : T('Synced', 'సింక్ అయింది')) : T(`Offline, ${s.queue.length} waiting`, `ఆఫ్‌లైన్, ${s.queue.length} వేచి ఉన్నాయి`)}</span></button>
        <Btn kind="quiet" icon={s.light === 'day' ? 'moon' : 'sun'} title={s.light === 'day' ? T('Night colours', 'రాత్రి రంగులు') : T('Day colours', 'పగటి రంగులు')} onClick={() => setLight(s.light === 'day' ? 'night' : 'day')} />
        <button type="button" className="lang" onClick={() => setLang(s.lang === 'te' ? 'en' : 'te')} lang={s.lang === 'te' ? 'en' : 'te'}>{s.lang === 'te' ? 'English' : 'తెలుగు'}</button>
        <select className="who" aria-label={T('Signed in as', 'లాగిన్ అయిన వ్యక్తి')} value={s.me} disabled={!!API_URL} onChange={e => setMember(e.target.value)}>{D.members.map(m => <option key={m.id} value={m.id}>{nameOf(m)}{m.role === 'worker' ? T(' (field)', ' (ఫీల్డ్)') : ''}</option>)}</select>
      </div>
    </header>
    <div className="path"><Crumbs path={path} /><div className="tools">{D.synthetic && <span className="demo">{T('Demo data', 'నమూనా డేటా')}</span>}{view !== 'command' && <button type="button" onClick={() => { select({}); eng?.home(); }}><Icon n="fit" s={17} /><span>{T('Overview', 'మొత్తం')}</span></button>}</div></div>
    <div className="layout"><div className="mapstack"><div className="geo">
      <div className="map" ref={box} role="application" aria-label={T('Map', 'మ్యాప్')} />
      {up && !s.riding && <button type="button" className="chip up" onClick={() => (up.to ? select(up.to) : go('command'))}><Icon n="back" s={16} /><span>{up.to ? up.t : T('State map', 'రాష్ట్ర పటం')}</span></button>}
      <button type="button" className="north" title={T('Face north', 'ఉత్తరం వైపు')} aria-label={T('Face north', 'ఉత్తరం వైపు')} onClick={() => eng?.north()}>N<svg viewBox="0 0 16 18" aria-hidden="true"><path d="M8 1 15 17 8 13 1 17Z" fill="currentColor" /><path d="M8 1V13L1 17Z" fill="var(--new)" /></svg></button>
      {view !== 'command' && <div className="style" role="group" aria-label={T('Map style', 'మ్యాప్ శైలి')}>{([['map', T('Map', 'మ్యాప్')], ['sat', T('Satellite', 'శాటిలైట్')]] as [Base, string][]).map(([k, t]) => <button key={k} type="button" aria-pressed={s.base === k || (k === 'sat' && s.base === 'hd') || (k === 'map' && s.base === 'osm')} onClick={() => useApp.setState({ base: k })}>{t}</button>)}<button type="button" aria-pressed={deep} onClick={() => set3D(!deep)}>3D</button></div>}
      <div className="zoom"><Btn icon="plus" title={T('Zoom in', 'దగ్గరగా')} onClick={() => eng?.zoom(1)} /><Btn icon="minus" title={T('Zoom out', 'దూరంగా')} onClick={() => eng?.zoom(-1)} /><Btn icon="fit" title={T('Fit the selection', 'ఎంపికను చూపు')} onClick={() => eng?.refit()} /></div>
      <Credits base={view === 'command' ? 'map' : s.base} />
    </div>{eng && view === 'replay' && <ReplayDock eng={eng} />}</div>
    <aside className="panel">
      <button type="button" className="grab" onClick={() => useApp.setState({ sheet: ((s.sheet + 1) % 3) as 0 | 1 | 2 })} aria-label={T('Resize panel', 'ప్యానెల్ పరిమాణం')} />
      <div className="body" key={view + s.me}>{V ? <V eng={eng!} /> : <p className="wait">{T('Drawing the map', 'మ్యాప్ సిద్ధమవుతోంది')}</p>}
        <footer>{D.synthetic && <p>{T('Boundaries, streets and buildings are real. People, tracks, visits, wards, booth areas and all election figures are synthetic.', 'సరిహద్దులు, వీధులు, భవనాలు నిజమైనవి. వ్యక్తులు, ట్రాక్‌లు, సందర్శనలు, వార్డులు, బూత్ ప్రాంతాలు, ఎన్నికల అంకెలు అన్నీ నమూనా డేటా.')}</p>}{API_URL ? <Btn kind="quiet" onClick={signOut}>{T('Sign out', 'లాగ్ అవుట్')}</Btn> : <Btn kind="quiet" onClick={resetDemo}>{T('Reset demo changes', 'డెమో మార్పులు తొలగించు')}</Btn>}</footer></div>
    </aside></div>
    <div className="toast" role="status" aria-live="polite">{s.toast && <span>{s.toast}</span>}</div>
  </div>;
}

const A = ({ h, children }: { h: string; children: string }) => <a href={h} target="_blank" rel="noreferrer">{children}</a>;
const Credits = ({ base }: { base: Base }) => <div className="sources">{base === 'hd' ? <span>Imagery: Esri, Maxar, Earthstar Geographics</span> : base === 'sat' ? <span>Contains modified Copernicus Sentinel data 2026</span> : null}<A h="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</A><A h="https://overturemaps.org">Overture Maps</A><A h="https://lgdirectory.gov.in">LGD</A><A h="https://projects.datameet.org/maps/assembly-constituencies/">DataMeet</A></div>;

/** Next level down from the current selection, at the clicked point. */
function drill(p: Pick) {
  const { B, poly, net } = D.geo, { sel, view } = useApp.getState(), ok = scope(), lim = myArea();
  if (p.house !== undefined) return ok(net.booth[+p.house.split(':')[0]]) ? select({ house: p.house }) : undefined;
  const v = poly.village.findIndex(g => C.inPoly(p.lngLat, g)); if (v < 0) { if (p.seat !== undefined && p.seat !== HOME_SEAT()) { useApp.setState({ seat: p.seat }); go('command'); } return; }
  const b = B.booths.findIndex((x, i) => x.v === v && C.inPoly(p.lngLat, poly.booth[i])), w = B.booths[b]?.w ?? -1, m = B.villages[v].m;
  if (!ok(b)) return; if (p.street !== undefined && (sel.booth !== undefined || view === 'field')) return select({ street: p.street });
  const n: Sel = !lim && sel.mandal !== m ? { mandal: m } : sel.village !== v ? { village: v } : w >= 0 && sel.ward !== w ? { ward: w } : { booth: b };
  select(view === 'field' ? { booth: b } : n);
}

/** The path from the top of this person's map to the selection. `to: null` leads to the state map. */
interface Crumb { t: string; to?: Sel | null }
function trail(): Crumb[] {
  const { sel, view } = useApp.getState(), { B, net } = D.geo, wide = allowed('command'), lim = myArea(), root = rootSel(), c: Crumb[] = wide ? [{ t: T('Andhra Pradesh and Telangana', 'ఆంధ్రప్రదేశ్, తెలంగాణ'), to: null }] : []; if (view === 'command') return c;
  if (!lim) c.push({ t: `160 ${nameOf(B.ac)}`, to: {} }); else if (root.mandal === undefined) c.push({ t: T(`My area, ${lim.size} villages`, `నా ప్రాంతం, ${lim.size} గ్రామాలు`), to: {} });
  if (sel.mandal !== undefined && (!lim || (root.mandal !== undefined && root.village === undefined))) c.push({ t: nameOf(B.mandals[sel.mandal]), to: { mandal: sel.mandal } });
  if (sel.village !== undefined) c.push({ t: nameOf(B.villages[sel.village]), to: { village: sel.village } }); if (sel.ward !== undefined) c.push({ t: T(`Ward ${B.wards[sel.ward].no}`, `వార్డు ${B.wards[sel.ward].no}`), to: { ward: sel.ward } }); if (sel.booth !== undefined) c.push({ t: T(`Booth ${sel.booth + 1}`, `బూత్ ${sel.booth + 1}`), to: { booth: sel.booth } });
  if (sel.street !== undefined) c.push({ t: net.name[sel.street] ?? T(`Street ${sel.street + 1}`, `వీధి ${sel.street + 1}`), to: { street: sel.street } }); if (sel.house) c.push({ t: T(`House ${+sel.house.split(':')[1] + 1}`, `ఇల్లు ${+sel.house.split(':')[1] + 1}`), to: { house: sel.house } }); return c;
}
function Crumbs({ path }: { path: Crumb[] }) {
  const { sel, view } = useApp(), next = view === 'command' ? [] : [[sel.mandal ?? (myArea() ? 0 : undefined), T('Mandal', 'మండలం')], [sel.village, T('Village', 'గ్రామం')], [sel.booth, T('Booth', 'బూత్')], [sel.street, T('Street', 'వీధి')], [sel.house, T('House', 'ఇల్లు')]].filter(x => x[0] === undefined).map(x => x[1] as string);
  const ref = useRef<HTMLOListElement>(null); useEffect(() => { ref.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [sel]);
  return <ol className="crumbs" ref={ref} aria-label={T('Location', 'ప్రాంతం')}>{path.map(({ t, to }, i) => <li key={i}>{i === 0 && <Icon n="pin" s={16} />}<button type="button" aria-current={i === path.length - 1 ? 'location' : undefined} onClick={() => (to ? select(to) : go('command'))}>{t}</button></li>)}{next.map(t => <li key={t} className="next" aria-hidden="true"><span>{t}</span></li>)}</ol>;
}

function Splash() {
  const s = useApp(), [e, setE] = useState('manager@dharmavaram.example'), [p, setP] = useState(''), [err, setErr] = useState('');
  return <main className="splash"><div className="brand"><span aria-hidden="true">క్షే</span>{T('Kshetra', 'క్షేత్ర')}</div>
    {s.phase === 'loading' && <><p>{T('Loading Dharmavaram, constituency 160', 'ధర్మవరం, నియోజకవర్గం 160 లోడ్ అవుతోంది')}</p><progress max={1} value={s.progress} aria-label={T('Loading', 'లోడ్ అవుతోంది')} /></>}
    {s.phase === 'error' && <><p role="alert">{T('The app could not start', 'యాప్ ప్రారంభం కాలేదు')}: {s.error}</p><Btn kind="main" onClick={() => boot()}>{T('Try again', 'మళ్లీ ప్రయత్నించండి')}</Btn></>}
    {s.phase === 'login' && <form onSubmit={async ev => { ev.preventDefault(); try { await api.login(e, p); setErr(''); boot(); } catch (x) { setErr(x instanceof Error ? x.message : String(x)); } }}><label>{T('Email', 'ఈమెయిల్')}<input type="email" autoComplete="username" value={e} onChange={x => setE(x.target.value)} /></label><label>{T('Password', 'పాస్‌వర్డ్')}<input type="password" autoComplete="current-password" value={p} onChange={x => setP(x.target.value)} /></label>{err && <p role="alert">{err}</p>}<button className="btn main" type="submit">{T('Sign in', 'లాగిన్')}</button></form>}
  </main>;
}
