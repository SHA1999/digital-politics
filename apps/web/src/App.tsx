import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as C from '@kshetra/core';
import { boot, D, flush, go, me, nameOf, resetDemo, scope, select, setLang, setLight, setMember, setOnline, signOut, T, useApp, VIEWS, visitsList, type Sel, type View } from './store.ts';
import { DEFAULT_LAYERS, Engine, type Base, type Pick } from './map/engine.ts';
import { api, API_URL } from './api.ts';
import type { Light } from './map/light.ts';
import { Btn, Icon } from './ui.tsx';
import { MapView } from './views/MapView.tsx';
import { ReplayDock, ReplayView } from './views/Replay.tsx';
import { TeamView } from './views/Team.tsx';
import { PlanView } from './views/Plan.tsx';
import { ElectionsView } from './views/Elections.tsx';
import { CommandView } from './views/Command.tsx';
import { FieldView } from './views/Field.tsx';

const LABEL: Record<View, () => string> = { map: () => T('Map', 'మ్యాప్'), replay: () => T('Replay', 'రీప్లే'), team: () => T('Team', 'బృందం'), plan: () => T('Plan', 'ప్రణాళిక'), elections: () => T('Elections', 'ఎన్నికలు'), command: () => T('State', 'రాష్ట్రం'), field: () => T('Field app', 'ఫీల్డ్ యాప్') };
const allowed = (v: View) => { const r = me().role; return v === 'command' ? C.can(r, 'state.view') : v === 'elections' ? C.can(r, 'election.view') : v === 'team' || v === 'plan' ? C.can(r, 'team.view') : v === 'field' ? r !== 'analyst' : true; };
/** Views may take over map clicks; otherwise a click drills down. */
export const picker: { current: ((p: Pick) => boolean) | null } = { current: null };

export function App() {
  const s = useApp(), box = useRef<HTMLDivElement>(null), [eng, setEng] = useState<Engine | null>(null), [base, setBaseS] = useState<Base>('sat'), [more, setMore] = useState<'' | 'style' | 'light'>(''), panel = useRef<HTMLElement>(null), live = useRef<Engine | null>(null);
  useEffect(() => {
    if (s.phase !== 'ready' || live.current || !box.current) return;
    let e: Engine; try { e = new Engine(box.current, D.geo, useApp.getState().light); } catch { useApp.setState({ phase: 'error', error: T('This device cannot draw the 3D map (WebGL is off)', 'ఈ పరికరం 3D మ్యాప్ చూపలేదు (WebGL ఆఫ్)') }); return; }
    live.current = e; (window as any).__map = e; e.onPick = p => { if (picker.current?.(p)) return; drill(p); }; let warned = false;
    e.onTileError = () => { if (warned) return; warned = true; setTimeout(() => (warned = false), 8000); useApp.setState({ toast: T('Online imagery is unreachable. The built-in satellite map works offline.', 'ఆన్‌లైన్ చిత్రాలు అందడం లేదు. అంతర్గత శాటిలైట్ మ్యాప్ ఆఫ్‌లైన్‌లో పనిచేస్తుంది.') }); };
    e.ready.then(() => { if (live.current !== e) return; inset(e); setEng(e); });
    // Signing in again or reloading data swaps the page out, so the map goes with it.
    return () => { live.current = null; setEng(null); e.map.remove(); };
  }, [s.phase]);
  useEffect(() => { eng?.setLang(s.lang); }, [eng, s.lang]); useEffect(() => { if (eng && eng.light !== s.light) eng.setLight(s.light); }, [eng, s.light]);
  useEffect(() => { if (!eng) return; const latest = new Map<string, string>(); for (const v of visitsList().sort((a, b) => a.at - b.at)) latest.set(v.house, v.outcome); eng.setVisits(latest); }, [eng, s.rev]);
  const inset = (e: Engine) => { const m = innerWidth < 860, r = panel.current?.getBoundingClientRect(), st = useApp.getState(); e.setInset({ top: m ? 100 : 70, right: m ? 0 : 64, left: !m && st.panel && !st.riding ? 392 : 0, bottom: m && r ? Math.max(0, innerHeight - Math.min(r.top, document.querySelector('.dock')?.getBoundingClientRect().top ?? 9999) - 62) : useApp.getState().view === 'replay' ? 240 : 80 }); };
  useEffect(() => { if (eng) { const t = setTimeout(() => inset(eng), 60); return () => clearTimeout(t); } }, [eng, s.view, s.sheet, s.panel, s.riding]);
  // A typed address or a change of role can point at a module this person may not open.
  useLayoutEffect(() => { if (s.phase === 'ready' && !allowed(s.view)) go('map'); }, [s.phase, s.view, s.me]);
  // Restores the plain map between views. A layout effect, so it runs before the new view's own effects.
  useLayoutEffect(() => { if (!eng) return; eng.stateView(s.view === 'command'); eng.choropleth(null); eng.highlight([]); eng.setFlags({ ...DEFAULT_LAYERS }); eng.issues([]); eng.stopEdit(); picker.current = null; }, [eng, s.view, s.me]);
  // The first look is the town; after that each view frames whatever is selected.
  useEffect(() => { if (eng && s.view !== 'command') { const none = !Object.keys(s.sel).length, t = setTimeout(() => { inset(eng); eng.select(s.sel, !none); if (none) { if (s.view === 'map') eng.opening(); else if (s.view !== 'replay') eng.home(); } }, 90); return () => clearTimeout(t); } }, [eng, s.sel, s.view]);

  if (s.phase !== 'ready') return <Splash />;
  const view: View = allowed(s.view) ? s.view : 'map', nav = VIEWS.filter(allowed), V = eng && { map: MapView, replay: ReplayView, team: TeamView, plan: PlanView, elections: ElectionsView, command: CommandView, field: FieldView }[view];
  return <div className={`app v-${view} sheet-${s.sheet} ${s.panel ? '' : 'nopanel'} ${s.riding ? 'riding' : ''}`}>
    <div className="map" ref={box} role="application" aria-label={T('Constituency map', 'నియోజకవర్గ మ్యాప్')} />
    <header className="top">
      <div className="where"><div className="mark" aria-hidden="true">క్షే</div><Crumbs /></div>
      <div className="top-r">
        <button type="button" className={`net ${s.online ? '' : 'off'}`} onClick={() => setOnline(!s.online)} title={T('Switch between online and offline', 'ఆన్‌లైన్ / ఆఫ్‌లైన్ మార్చండి')}><Icon n={s.online ? 'wifi' : 'off'} s={18} /><span>{s.online ? (s.queue.length ? T('Syncing', 'సింక్ అవుతోంది') : T('Synced', 'సింక్ అయింది')) : T(`Offline, ${s.queue.length} waiting`, `ఆఫ్‌లైన్, ${s.queue.length} వేచి ఉన్నాయి`)}</span></button>
        <button type="button" className="lang" onClick={() => setLang(s.lang === 'te' ? 'en' : 'te')} lang={s.lang === 'te' ? 'en' : 'te'}>{s.lang === 'te' ? 'English' : 'తెలుగు'}</button>
        <select className="who" aria-label={T('Signed in as', 'లాగిన్ అయిన వ్యక్తి')} value={s.me} disabled={!!API_URL} onChange={e => setMember(e.target.value)}>{D.members.map(m => <option key={m.id} value={m.id}>{nameOf(m)}{m.role === 'worker' ? T(' (field)', ' (ఫీల్డ్)') : ''}</option>)}</select>
      </div>
    </header>
    <nav className="rail" aria-label={T('Modules', 'విభాగాలు')}>
      {nav.map(v => <button key={v} type="button" aria-current={v === view ? 'page' : undefined} onClick={() => go(v)}><Icon n={v} s={22} /><span>{LABEL[v]()}</span></button>)}
    </nav>
    <div className="ctl">
      <Btn icon={{ day: 'sun', dusk: 'dusk', night: 'moon' }[s.light]} title={T('Time of day', 'పగలు / రాత్రి')} onClick={() => setMore(more === 'light' ? '' : 'light')} pressed={more === 'light'} />
      {more === 'light' && <div className="basepick">{([['day', 'sun', T('Day', 'పగలు')], ['dusk', 'dusk', T('Sunset', 'సూర్యాస్తమయం')], ['night', 'moon', T('Night', 'రాత్రి')]] as [Light, string, string][]).map(([k, i, t]) => <button key={k} type="button" aria-pressed={k === s.light} onClick={() => { setLight(k); setMore(''); }}><Icon n={i} s={18} />{t}</button>)}</div>}
      {view !== 'command' && <><Btn icon="layers" title={T('Map style', 'మ్యాప్ శైలి')} onClick={() => setMore(more === 'style' ? '' : 'style')} pressed={more === 'style'} />
      {more === 'style' && <div className="basepick low">{([['sat', T('Satellite', 'శాటిలైట్')], ['street', T('Clean streets', 'వీధులు మాత్రమే')], ['hd', T('Close-up satellite (online)', 'దగ్గరి శాటిలైట్ (ఆన్‌లైన్)')], ['osm', T('OpenStreetMap (online)', 'ఓపెన్‌స్ట్రీట్‌మ్యాప్ (ఆన్‌లైన్)')]] as [Base, string][]).map(([k, t]) => <button key={k} type="button" aria-pressed={k === base} onClick={() => { setBaseS(k); eng?.setBase(k); setMore(''); }}>{t}</button>)}</div>}
      <Btn icon="cube" title={T('Tilt between 2D and 3D', '2D / 3D మార్చండి')} onClick={() => eng?.tilt()} /><Btn icon="compass" title={T('Face north', 'ఉత్తరం వైపు')} onClick={() => eng?.north()} /><Btn icon="home" title={T('Whole constituency', 'మొత్తం నియోజకవర్గం')} onClick={() => { select({}); setTimeout(() => eng?.home(), 120); }} /></>}
      <Btn icon="side" title={s.panel ? T('Hide panel', 'ప్యానెల్ దాచు') : T('Show panel', 'ప్యానెల్ చూపు')} onClick={() => useApp.setState({ panel: !s.panel })} pressed={!s.panel} />
    </div>
    {eng && view === 'replay' && <ReplayDock eng={eng} />}
    <aside className="panel" ref={panel}>
      <button type="button" className="grab" onClick={() => useApp.setState({ sheet: ((s.sheet + 1) % 3) as 0 | 1 | 2 })} aria-label={T('Resize panel', 'ప్యానెల్ పరిమాణం')} />
      <div className="body" key={view + s.me}>{V ? <V eng={eng!} /> : <p className="wait">{T('Drawing the map', 'మ్యాప్ సిద్ధమవుతోంది')}</p>}
        <footer>{D.synthetic && <p>{T('Boundaries, streets and buildings are real. People, tracks, visits, wards, booth areas and all election figures are synthetic.', 'సరిహద్దులు, వీధులు, భవనాలు నిజమైనవి. వ్యక్తులు, ట్రాక్‌లు, సందర్శనలు, వార్డులు, బూత్ ప్రాంతాలు, ఎన్నికల అంకెలు అన్నీ నమూనా డేటా.')}</p>}{API_URL ? <Btn kind="quiet" onClick={signOut}>{T('Sign out', 'లాగ్ అవుట్')}</Btn> : <Btn kind="quiet" onClick={resetDemo}>{T('Reset demo changes', 'డెమో మార్పులు తొలగించు')}</Btn>}</footer></div>
    </aside>
    <div className="toast" role="status" aria-live="polite">{s.toast && <span>{s.toast}</span>}</div>
  </div>;
}

/** Next level down from the current selection, at the clicked point. */
function drill(p: Pick) {
  const { B, poly } = D.geo, { sel, view } = useApp.getState(), ok = scope();
  if (p.house !== undefined) return ok(D.geo.net.booth[+p.house.split(':')[0]]) ? select({ house: p.house }) : undefined;
  const v = poly.village.findIndex(g => C.inPoly(p.lngLat, g)); if (v < 0) return;
  const b = B.booths.findIndex((x, i) => x.v === v && C.inPoly(p.lngLat, poly.booth[i])), w = B.booths[b]?.w ?? -1, m = B.villages[v].m;
  if (!ok(b)) return; if (p.street !== undefined && sel.booth !== undefined) return select({ street: p.street });
  const n: Sel = sel.mandal === undefined ? { mandal: m } : sel.mandal !== m ? { mandal: m } : sel.village !== v ? { village: v } : w >= 0 && sel.ward !== w ? { ward: w } : { booth: b };
  select(view === 'field' ? { booth: b } : n);
}

function Crumbs() {
  const { sel, view, me: id } = useApp(), { B, net } = D.geo, c: [string, Sel | null][] = [[T('Andhra Pradesh', 'ఆంధ్రప్రదేశ్'), null]]; void id;
  if (view === 'command') c[0] = [T('Andhra Pradesh and Telangana', 'ఆంధ్రప్రదేశ్, తెలంగాణ'), null];
  else {
    c.push([T('Sri Sathya Sai', 'శ్రీ సత్యసాయి'), null], [`160 ${nameOf(B.ac)}`, {}]);
    if (sel.mandal !== undefined) c.push([nameOf(B.mandals[sel.mandal]), { mandal: sel.mandal }]); if (sel.village !== undefined) c.push([nameOf(B.villages[sel.village]), { village: sel.village }]);
    if (sel.ward !== undefined) c.push([T(`Ward ${B.wards[sel.ward].no}`, `వార్డు ${B.wards[sel.ward].no}`), { ward: sel.ward }]); if (sel.booth !== undefined) c.push([T(`Booth ${sel.booth + 1}`, `బూత్ ${sel.booth + 1}`), { booth: sel.booth }]);
    if (sel.street !== undefined) c.push([net.name[sel.street] ?? T(`Street ${sel.street + 1}`, `వీధి ${sel.street + 1}`), { street: sel.street }]); if (sel.house) c.push([T(`House ${+sel.house.split(':')[1] + 1}`, `ఇల్లు ${+sel.house.split(':')[1] + 1}`), { house: sel.house }]);
  }
  const ref = useRef<HTMLOListElement>(null); useEffect(() => { ref.current?.scrollTo({ left: 9999, behavior: 'smooth' }); }, [sel]);
  return <ol className="crumbs" ref={ref} aria-label={T('Location', 'ప్రాంతం')}>{c.map(([t, to], i) => <li key={i}>{to || (i === 0 && allowed('command')) ? <button type="button" aria-current={i === c.length - 1 ? 'location' : undefined} onClick={() => (to ? select(to) : go('command'))}>{t}</button> : <span>{t}</span>}</li>)}</ol>;
}

function Splash() {
  const s = useApp(), [e, setE] = useState('manager@dharmavaram.example'), [p, setP] = useState(''), [err, setErr] = useState('');
  return <main className="splash"><h1>{T('Kshetra', 'క్షేత్ర')}</h1>
    {s.phase === 'loading' && <><p>{T('Loading Dharmavaram, constituency 160', 'ధర్మవరం, నియోజకవర్గం 160 లోడ్ అవుతోంది')}</p><progress max={1} value={s.progress} aria-label={T('Loading', 'లోడ్ అవుతోంది')} /></>}
    {s.phase === 'error' && <><p role="alert">{T('The app could not start', 'యాప్ ప్రారంభం కాలేదు')}: {s.error}</p><Btn kind="main" onClick={() => boot()}>{T('Try again', 'మళ్లీ ప్రయత్నించండి')}</Btn></>}
    {s.phase === 'login' && <form onSubmit={async ev => { ev.preventDefault(); try { await api.login(e, p); setErr(''); boot(); } catch (x) { setErr(x instanceof Error ? x.message : String(x)); } }}><label>{T('Email', 'ఈమెయిల్')}<input type="email" autoComplete="username" value={e} onChange={x => setE(x.target.value)} /></label><label>{T('Password', 'పాస్‌వర్డ్')}<input type="password" autoComplete="current-password" value={p} onChange={x => setP(x.target.value)} /></label>{err && <p role="alert">{err}</p>}<button className="btn main" type="submit">{T('Sign in', 'లాగిన్')}</button></form>}
  </main>;
}
export { flush };
