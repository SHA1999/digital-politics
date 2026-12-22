/** All MapLibre code. React views call methods here; nothing else touches the map. */
import maplibregl, { type GeoJSONSource, type LayerSpecification, type Map as GLMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as C from '@kshetra/core';
import { BASE, loadBuildings, loadPlaces, packedTile, PACKED, padBox, type Geo } from '../data.ts';
import { Scene3D, type Pose, type Quality } from './scene.ts';
import { GROUND, type Light } from './light.ts';

export type Base = 'sat' | 'street' | 'hd' | 'osm';
export type Level = 'mandal' | 'village' | 'ward' | 'booth';
export type StreetMode = 'plain' | 'coverage' | 'gaps' | 'live' | 'off';
export interface LayerFlags { mandal: boolean; village: boolean; ac: boolean; ward: boolean; booth: boolean; datameet: boolean; streets: boolean; buildings: boolean; terrain: boolean; labels: boolean }
export const DEFAULT_LAYERS: LayerFlags = { mandal: true, village: true, ac: true, ward: false, booth: false, datameet: false, streets: true, buildings: true, terrain: true, labels: true };
export interface Pick { lngLat: C.LL; street?: number; house?: string; seat?: number }

export const MODE_COLOR: Record<C.Mode, string> = { walk: '#1fe3cf', auto: '#ffb020', car: '#8fa8ff' };
export const COV = { done: '#1fe0d0', part: '#ffd447', miss: '#ff5d52', rep: '#ff7ad9' };
const FC = (features: GeoJSON.Feature[] = []): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });
const MP = (id: number, g: C.MultiPoly, p: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: 'Feature', id, properties: p, geometry: { type: 'MultiPolygon', coordinates: g } });
const HD = import.meta.env.VITE_HD_TILES || 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const OSM = import.meta.env.VITE_OSM_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const LV: Level[] = ['mandal', 'village', 'ward', 'booth'];
/** The heart of the town: the opening view and the point replays start near. */
export const HERO: C.LL = [77.7212, 14.4128];
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Engine {
  map!: GLMap; ready: Promise<void>; base: Base = 'sat'; light: Light = 'dusk'; scene: Scene3D; flags = { ...DEFAULT_LAYERS }; onPick: (p: Pick) => void = () => {}; onTileError: () => void = () => {};
  private labels: { m: maplibregl.Marker; el: HTMLElement; min: number; max: number; rank: number; kind: string }[] = [];
  private loaded = new Set<number>(); private booted = false; private house?: string; private places: { n: string; k: string; at: C.LL }[] = []; private streetMode: StreetMode = 'plain'; private choro: Level | null = null; private stateOn = false; 
  private live = new Set<number>(); private assigned: number[] = []; private inset = { top: 0, bottom: 0, left: 0, right: 0 };

  constructor(el: HTMLElement, private geo: Geo, light: Light) {
    this.light = light; this.scene = new Scene3D(geo.tiles); this.scene.setLight(light, true); const g = GROUND[light];
    if (PACKED) maplibregl.addProtocol('pack', r => packedTile(r.url));
    const t = geo.tiles, abs = new URL(`${BASE}/data/`, document.baseURI).href, box = (z: number): C.BBox => { const [a, b, c, d] = t[z], n = 2 ** z, lat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI; return [(a / n) * 360 - 180 + 1e-6, lat(d + 1) + 1e-6, ((b + 1) / n) * 360 - 180 - 1e-6, lat(c) - 1e-6]; };
    const dem = { type: 'raster-dem' as const, tiles: [PACKED ? 'pack://dem/{z}/{x}/{y}' : `${abs}dem/{z}/{x}/{y}.png`], tileSize: 256, minzoom: 8, maxzoom: 12, encoding: 'terrarium' as const, bounds: box(12) };
    const outer: C.Ring = [[60, 0], [100, 0], [100, 40], [60, 40], [60, 0]];
    const metres = (k: number, add = 0) => ['interpolate', ['exponential', 2], ['zoom'], 9, ['match', ['get', 'c'], 0, 1.3 * k, 1, 1.1 * k, 2, 0.8 * k, 0.12 * k], 13, ['match', ['get', 'c'], 0, 3 * k + add, 1, 2.4 * k + add, 2, 1.9 * k + add, 3, 1.2 * k, 0.8 * k], 19.5, ['match', ['get', 'c'], 0, 118 * k, 1, 100 * k, 2, 84 * k, 3, 62 * k, 46 * k]] as any;
    const covW = ['interpolate', ['linear'], ['zoom'], 9, 1.1, 12, 1.9, 14, 3, 16, 5.5, 18, 11] as any, asgW = (k: number) => ['interpolate', ['linear'], ['zoom'], 9, 2.6 * k, 12, 3.6 * k, 14, 5 * k, 16, 9 * k, 18, 15 * k] as any;
    const layers: LayerSpecification[] = [
      { id: 'bg', type: 'background', paint: { 'background-color': g.bg } },
      { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-fade-duration': 150 } },
      { id: 'hd', type: 'raster', source: 'hd', layout: { visibility: 'none' } }, { id: 'osm', type: 'raster', source: 'osm', layout: { visibility: 'none' } },
      { id: 'hill', type: 'hillshade', source: 'hill', paint: { 'hillshade-exaggeration': 0.42, 'hillshade-shadow-color': '#1a1420', 'hillshade-highlight-color': '#fff1de', 'hillshade-illumination-direction': 262, 'hillshade-illumination-anchor': 'map' } },
      { id: 'water', type: 'fill', source: 'water', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': g.water, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0.35, 14, 0.9] } },
      { id: 'stream', type: 'line', source: 'water', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': g.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 16, 5], 'line-opacity': 0.7 } },
      { id: 'mask', type: 'fill', source: 'mask', paint: { 'fill-color': g.mask, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10.8, 1, 12.6, 0.62, 15, 0.25] } },
      { id: 'frame', type: 'fill', source: 'frame', paint: { 'fill-color': g.mask } },
      { id: 'seat', type: 'fill', source: 'seat', layout: { visibility: 'none' }, paint: { 'fill-color': '#5b6375', 'fill-opacity': 0.12 } },
      { id: 'seat-line', type: 'line', source: 'seat', layout: { visibility: 'none' }, paint: { 'line-color': g.line, 'line-width': 0.5, 'line-opacity': 0.5 } },
      ...LV.map((l): LayerSpecification => ({ id: l, type: 'fill', source: l, paint: { 'fill-color': '#fff', 'fill-opacity': 0.001 } })),
      { id: 'rail', type: 'line', source: 'rail', paint: { 'line-color': '#9aa0ae', 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 9, 1, 13, 2, 19.5, 60], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 10.8, 0.15, 12.5, 0.8] } }, { id: 'rail-t', type: 'line', source: 'rail', minzoom: 14, paint: { 'line-color': '#3a3f4b', 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 13, 1.4, 19.5, 44], 'line-dasharray': [0.12, 0.2] } },
      { id: 'road-case', type: 'line', source: 'street', minzoom: 13, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': g.edge, 'line-width': metres(1.32, 1), 'line-opacity': 0.75 } },
      { id: 'road', type: 'line', source: 'street', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'c'], [0, 1, 2], g.main, g.road], 'line-opacity': 0.5, 'line-width': metres(1) } },
      { id: 'road-dash', type: 'line', source: 'street', minzoom: 15.4, filter: ['<=', ['get', 'c'], 1], paint: { 'line-color': g.dash, 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 15, 0.4, 19.5, 5], 'line-dasharray': [8, 9], 'line-opacity': 0.8 } },
      { id: 'cov-glow', type: 'line', source: 'street', layout: { 'line-cap': 'round', visibility: 'none' }, paint: { 'line-color': ['coalesce', ['feature-state', 'c'], 'rgba(0,0,0,0)'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 5, 14, 12, 18, 38], 'line-blur': ['interpolate', ['linear'], ['zoom'], 9, 5, 14, 10, 18, 26], 'line-opacity': 0.5 } },
      { id: 'cov', type: 'line', source: 'street', layout: { 'line-cap': 'round', visibility: 'none' }, paint: { 'line-color': ['coalesce', ['feature-state', 'c'], 'rgba(0,0,0,0)'], 'line-width': covW } },
      { id: 'assign', type: 'line', source: 'street', filter: ['in', ['id'], ['literal', []]], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#ffb020', 'line-width': asgW(2.6), 'line-blur': asgW(1.6), 'line-opacity': 0.7 } },
      { id: 'assign-in', type: 'line', source: 'street', filter: ['in', ['id'], ['literal', []]], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#fff3d6', 'line-width': asgW(0.8) } },
      { id: 'road-hit', type: 'line', source: 'street', minzoom: 12.5, paint: { 'line-color': '#000', 'line-opacity': 0.001, 'line-width': 18 } },
      { id: 'dm', type: 'line', source: 'dm', layout: { visibility: 'none' }, paint: { 'line-color': '#ffe14d', 'line-width': 2, 'line-dasharray': [2, 2] } },
      { id: 'booth-line', type: 'line', source: 'booth', paint: { 'line-color': '#ffcf7a', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 15, 1.6], 'line-dasharray': [3, 2] } },
      { id: 'ward-line', type: 'line', source: 'ward', paint: { 'line-color': '#9fd0ff', 'line-width': 1.6 } },
      { id: 'village-line', type: 'line', source: 'village', paint: { 'line-color': g.line, 'line-opacity': 0.42, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 14, 1.6] } },
      { id: 'mandal-line', type: 'line', source: 'mandal', paint: { 'line-color': g.line, 'line-opacity': 0.9, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.1, 14, 2.6] } },
      { id: 'ac-glow', type: 'line', source: 'ac', paint: { 'line-color': '#ffb020', 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 10, 14, 30], 'line-blur': ['interpolate', ['linear'], ['zoom'], 7, 9, 14, 26], 'line-opacity': 0.6 } },
      { id: 'ac-line', type: 'line', source: 'ac', paint: { 'line-color': '#ffd27a', 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 1.6, 14, 4] } },
      { id: 'draft', type: 'line', source: 'draft', paint: { 'line-color': '#7dffb0', 'line-width': 2.4, 'line-dasharray': [2, 1.5] } },
      { id: 'sel-glow', type: 'line', source: 'sel', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffb020', 'line-width': 16, 'line-blur': 12, 'line-opacity': 0.8 } },
      { id: 'sel', type: 'line', source: 'sel', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#fff0cf', 'line-width': 2.6 } },
      { id: 'edit-fill', type: 'fill', source: 'edit', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#7dffb0', 'fill-opacity': 0.18 } },
      { id: 'edit-line', type: 'line', source: 'edit', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': '#7dffb0', 'line-width': 3 } },
      { id: 'edit-mid', type: 'circle', source: 'edit', filter: ['==', ['get', 'k'], 'm'], minzoom: 12, paint: { 'circle-radius': 4, 'circle-color': '#7dffb0', 'circle-opacity': 0.8 } },
      { id: 'edit-v', type: 'circle', source: 'edit', filter: ['==', ['get', 'k'], 'v'], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 14, 6.5], 'circle-color': '#fff', 'circle-stroke-color': '#0b6b45', 'circle-stroke-width': 2 } },
      { id: 'issue', type: 'circle', source: 'issue', paint: { 'circle-radius': 9, 'circle-color': '#ffdf3d', 'circle-stroke-color': '#a30f2d', 'circle-stroke-width': 3 } },
    ];
    const gj = (data: GeoJSON.FeatureCollection, extra = {}) => ({ type: 'geojson' as const, data, tolerance: 0.3, ...extra }), B = geo.B;
    this.map = new maplibregl.Map({
      container: el, attributionControl: false, maxPitch: 80, minZoom: 5, maxZoom: 20, canvasContextAttributes: { antialias: devicePixelRatio < 2 }, fadeDuration: 0, pitchWithRotate: true,
      bounds: B.ac.bbox, fitBoundsOptions: { padding: 30 },
      style: { version: 8, sources: {
        sat: { type: 'raster', tiles: [PACKED ? 'pack://sat/{z}/{x}/{y}' : `${abs}sat/{z}/{x}/{y}.webp`], tileSize: 512, minzoom: 7, maxzoom: 13, bounds: box(13), attribution: 'Contains modified Copernicus Sentinel data 2026' }, dem, hill: { ...dem },
        hd: { type: 'raster', tiles: [HD], tileSize: 256, maxzoom: 18, attribution: 'Imagery: Esri, Maxar, Earthstar Geographics' }, osm: { type: 'raster', tiles: [OSM], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' },
        water: gj(FC(geo.ctx.water.map((w): GeoJSON.Feature => ({ type: 'Feature', properties: {}, geometry: w.k === 'p' ? { type: 'MultiPolygon', coordinates: C.decodePoly(w.g) } : { type: 'LineString', coordinates: C.decodeLine(w.g) } })))),
        rail: gj(FC(geo.ctx.rail.map(g => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: C.decodeLine(g) } })))),
        mask: gj(FC([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [outer, ...geo.poly.ac.map(p => p[0])] } }])), frame: gj(FC([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [outer, ((b: C.BBox): C.Ring => [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]])(box(13))] } }])), ac: gj(FC([MP(0, geo.poly.ac)])), dm: gj(FC([MP(0, C.decodePoly(B.datameet))])),
        ...Object.fromEntries(LV.map(l => [l, gj(FC(geo.poly[l].map((g, i) => MP(i, g))))])),
        street: gj(FC(geo.net.line.map((l, i): GeoJSON.Feature => ({ type: 'Feature', id: i, properties: { c: geo.net.cls[i] }, geometry: { type: 'LineString', coordinates: l } }))), { attribution: '© OpenStreetMap contributors, Overture Maps Foundation; LGD; DataMeet' }),
        seat: gj(FC(geo.seats.map((s, i) => MP(i, C.decodePoly(s.g, 4))))), ...Object.fromEntries(['sel', 'edit', 'issue', 'draft'].map(k => [k, gj(FC())])),
      }, layers, transition: { duration: 900, delay: 0 } },
    });
    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    // Show the credits, then fold them to the (i) button.
    setTimeout(() => el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'), 6000);
    this.map.touchZoomRotate.enableRotation();
    // MapLibre keeps the ground height it knew when a move began. If terrain tiles arrive later, the camera ends up inside a hill.
    this.map.on('moveend', () => { if (this.map.getTerrain()) { (this.map as unknown as { _elevationFreeze: boolean })._elevationFreeze = false; this.map.triggerRepaint(); } });
    this.map.on('error', e => { const id = (e as any).sourceId; if (id === 'hd' || id === 'osm') this.onTileError(); else console.warn(e.error?.message ?? e); });
    this.ready = new Promise(res => this.map.once('load', () => { this.map.addLayer(this.scene, 'edit-mid'); this.apply(); this.wire(); this.makeLabels(); this.watchSpeed(); res(); loadPlaces().then(p => { this.places = p as typeof this.places; this.makeLabels(); }); }));
  }

  private src = (id: string) => this.map.getSource(id) as GeoJSONSource;
  private vis(id: string, on: boolean) { if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); }
  private set = (id: string, f: GeoJSON.Feature[]) => this.src(id)?.setData(FC(f));

  private apply() {
    const f = this.flags, s = this.stateOn, clean = this.base === 'street', photo = this.base === 'hd' || this.base === 'osm', ch = this.choro, a = !s, g = GROUND[this.light], P = (id: string, k: string, v: unknown) => this.map.setPaintProperty(id, k, v as any);
    this.vis('sat', a && this.base === 'sat'); this.vis('hd', this.base === 'hd' && a); this.vis('osm', this.base === 'osm' && a); this.vis('hill', a && !photo);
    this.vis('water', a && !photo); this.vis('stream', a && !photo); this.vis('mask', a); this.vis('rail', a && f.streets); this.vis('rail-t', a && f.streets); this.vis('frame', a && !photo);
    P('bg', 'background-color', s ? g.mask : g.bg); P('frame', 'fill-color', g.mask); P('mask', 'fill-color', g.mask); P('water', 'fill-color', g.water); P('stream', 'line-color', g.water); P('road-case', 'line-color', g.edge); P('road', 'line-color', ['match', ['get', 'c'], [0, 1, 2], g.main, g.road]); P('road-dash', 'line-color', g.dash); P('seat-line', 'line-color', g.line);
    this.map.setSky({ 'sky-color': g.sky, 'horizon-color': g.horizon, 'fog-color': g.fog, 'fog-ground-blend': 0.72, 'horizon-fog-blend': 0.7, 'sky-horizon-blend': 0.75, 'atmosphere-blend': 0 });
    for (const l of ['seat', 'seat-line']) this.vis(l, s);
    const ink = this.light === 'day' && clean ? '#5c6478' : g.line; P('mandal-line', 'line-color', ink); P('village-line', 'line-color', ink);
    this.vis('ac-line', a && f.ac); this.vis('ac-glow', a && f.ac); this.vis('dm', a && f.datameet); this.vis('draft', a);
    for (const l of LV) { this.vis(l, a); this.vis(`${l}-line`, a && f[l]); }
    const roads = a && f.streets && this.base !== 'osm' && !ch, tell = roads && !['off', 'plain'].includes(this.streetMode); this.vis('road', roads); this.vis('road-case', roads && !photo); this.vis('road-dash', roads); this.vis('road-hit', a && f.streets);
    P('road', 'line-opacity', ['interpolate', ['linear'], ['zoom'], 9, tell ? 0.25 : 0.55, 13, tell ? 0.4 : 0.8, 15, photo ? 0.45 : 1]);
    // Imagery carries the wide view. Close up its 10 m pixels only blur, so it fades into clean ground.
    const [br, sa, co] = g.far, q = ch ? 0.42 : tell ? 0.62 : 1; P('sat', 'raster-brightness-max', br * q); P('sat', 'raster-saturation', ch || tell ? -0.6 : sa); P('sat', 'raster-contrast', co); P('sat', 'raster-opacity', ['interpolate', ['linear'], ['zoom'], 13, 1, 15, g.near]); P('hd', 'raster-brightness-max', tell ? 0.6 : this.light === 'day' ? 1 : 0.7);
    this.vis('cov', tell); this.vis('cov-glow', tell); this.scene.show.buildings = a && f.buildings && !ch; this.scene.showCurtains(a && f.ac && !ch, a && !ch); this.scene.repaint();
    // Tall columns read best on flat ground, so terrain rests while a 3D map is on.
    const terrain = a && f.terrain && !ch; if (terrain !== !!this.map.getTerrain()) this.map.setTerrain(terrain ? { source: 'dem', exaggeration: 1.7 } : null);
    this.arrangeLabels();
  }
  setLight(l: Light) { this.light = l; this.scene.setLight(l, reduced()); this.apply(); }
  setBase(b: Base) { this.base = b; this.apply(); }
  setFlags(f: Partial<LayerFlags>) { Object.assign(this.flags, f); this.apply(); this.loadVisible(); }
  setInset(i: Partial<typeof this.inset>) { this.inset = { ...this.inset, ...i }; }

  // ---- camera ----
  private pad(): maplibregl.PaddingOptions { const i = this.inset, h = this.map.getContainer().clientHeight, w = this.map.getContainer().clientWidth, m = Math.min(26, w * 0.05); return { top: i.top + m, bottom: Math.min(i.bottom + m, h * 0.68), left: i.left + m, right: Math.min(i.right + m, w * 0.6) }; }
  fit(b: C.BBox, pitch = 56, bearing = -14, maxZoom = 17.2) { this.map.resize(); this.map.fitBounds(padBox(b, 0.02), { padding: this.pad(), pitch, bearing, maxZoom, duration: reduced() ? 0 : 1500 }); }
  fly(p: C.LL, zoom = 17.4, pitch = 66) { const q = this.pad() as Required<maplibregl.PaddingOptions>; this.map.easeTo({ center: p, zoom, pitch, offset: [(q.left - q.right) / 2, (q.top - q.bottom) / 2], duration: reduced() ? 0 : 1200 }); }
  /** Pans only when the point has left the part of the map that panels do not cover. */
  keepInView(p: C.LL) { if (this.map.isMoving()) return; const a = this.map.project(p), q = this.pad() as Required<maplibregl.PaddingOptions>, el = this.map.getContainer(); if (a.x < q.left || a.y < q.top || a.x > el.clientWidth - q.right || a.y > el.clientHeight - q.bottom) this.fly(p, Math.max(15.4, this.map.getZoom()), this.map.getPitch()); }
  home() { const phone = innerWidth < 860; this.stopOrbit(); this.fit(this.geo.B.ac.bbox, phone ? 46 : 58, phone ? 0 : -14); }
  /** Opening shot: glide down over the town while its buildings rise, then turn slowly until someone touches the map. */
  opening() {
    if (this.booted) return this.home(); this.booted = true; const q = this.pad() as Required<maplibregl.PaddingOptions>, offset: [number, number] = [(q.left - q.right) / 2, (q.top - q.bottom) / 2 + 40], end = { center: HERO, zoom: innerWidth < 860 ? 15.6 : 16, pitch: 75, bearing: -58 };
    if (reduced()) { this.map.easeTo({ ...end, offset, duration: 0 }); return; }
    this.map.jumpTo({ center: HERO, zoom: 12.6, pitch: 30, bearing: -110 }); this.scene.wave(HERO); this.map.easeTo({ ...end, offset, duration: 5200, easing: t => 1 - (1 - t) ** 3 }); this.map.once('moveend', () => { if (!this.touched) this.orbit(24000); });
  }
  private touched = false; private spin = 0;
  orbit(ms: number) { const t0 = performance.now(), b0 = this.map.getBearing(), c = this.map.getCenter(); let id = 0; const step = (n: number) => { if (this.spin !== id) return; const t = n - t0; if (t > ms) return this.stopOrbit(); this.map.jumpTo({ center: c, bearing: b0 + (t / 1000) * 1.6 }); id = this.spin = requestAnimationFrame(step); }; id = this.spin = requestAnimationFrame(step); }
  stopOrbit() { cancelAnimationFrame(this.spin); this.spin = 0; }
  tilt() { this.map.easeTo({ pitch: this.map.getPitch() > 20 ? 0 : 60, duration: 600 }); }
  north() { this.map.easeTo({ bearing: 0, duration: 500 }); }

  // ---- selection ----
  /** A glowing wall around the chosen area, taller for larger areas. */
  private wall(g: C.MultiPoly | null) { if (!g) return void this.scene.curtain('sel', null); const a = Math.sqrt(C.polyArea(g)); this.scene.curtain('sel', g, '#ffb020', Math.max(16, Math.min(420, a * 0.11)), Math.max(12, a / 60)); }
  select(sel: { mandal?: number; village?: number; ward?: number; booth?: number; street?: number; house?: string }, move = true) {
    const { B, net, poly } = this.geo; let g: GeoJSON.Geometry | null = null, b: C.BBox | null = null, pitch = 58, area: C.MultiPoly | null = null; this.stopOrbit(); this.house = sel.house; const at = this.scene.selectHouse(sel.house);
    const mp = (m: C.MultiPoly) => (area = m, g = { type: 'MultiPolygon', coordinates: m });
    if (sel.house !== undefined) { const l = net.line[+sel.house.split(':')[0]]; if (move) this.fly(at ?? l[l.length >> 1], Math.max(18, this.map.getZoom()), 68); move = false; }
    else if (sel.street !== undefined) { const l = net.line[sel.street]; g = { type: 'LineString', coordinates: l }; b = [Math.min(...l.map(p => p[0])), Math.min(...l.map(p => p[1])), Math.max(...l.map(p => p[0])), Math.max(...l.map(p => p[1]))]; pitch = 66; }
    else if (sel.booth !== undefined) { mp(poly.booth[sel.booth]); b = B.booths[sel.booth].bbox; pitch = 64; }
    else if (sel.ward !== undefined) { mp(poly.ward[sel.ward]); b = B.wards[sel.ward].bbox; pitch = 64; }
    else if (sel.village !== undefined) { mp(poly.village[sel.village]); b = B.villages[sel.village].bbox; }
    else if (sel.mandal !== undefined) { mp(poly.mandal[sel.mandal]); b = B.mandals[sel.mandal].bbox; }
    this.wall(area); this.set('sel', g ? [{ type: 'Feature', properties: {}, geometry: g }] : []);
    if (move) { if (b) this.fit(b, pitch); else this.home(); }
  }

  // ---- buildings ----
  private async loadVisible() {
    if (this.stateOn || !this.flags.buildings || this.map.getZoom() < 12.9) return;
    const v = this.map.getBounds(), bb: C.BBox = [v.getWest(), v.getSouth(), v.getEast(), v.getNorth()], c = this.map.getCenter(), B = this.geo.B;
    // A tilted view can see many villages; only fetch the nearest few.
    const need = B.villages.map((x, i) => ({ i, x })).filter(({ i, x }) => !this.loaded.has(i) && C.bboxHit(bb, x.bbox) && this.geo.poly.village[i].some(p => p[0].some(q => q[0] > bb[0] && q[0] < bb[2] && q[1] > bb[1] && q[1] < bb[3]) || C.inRing([c.lng, c.lat], p[0])))
      .sort((a, b) => Math.hypot(a.x.at[0] - c.lng, a.x.at[1] - c.lat) - Math.hypot(b.x.at[0] - c.lng, b.x.at[1] - c.lat)).slice(0, 4);
    if (!need.length) return; need.forEach(n => this.loaded.add(n.i));
    for (const n of need) loadBuildings(n.i).then(async f => { await this.scene.addVillage(n.i, f); if (this.house) this.scene.selectHouse(this.house); }).catch(e => { this.loaded.delete(n.i); console.warn('buildings', e); });
  }
  /** House id to visit outcome. */
  setVisits(m: Map<string, string>) { this.scene.setVisits(m); }

  // ---- streets ----
  setStreets(mode: StreetMode, cov?: C.Coverage) {
    this.streetMode = mode; this.live.clear(); const { net } = this.geo;
    if (mode === 'coverage' || mode === 'gaps') for (let e = 0; e < net.n; e++) {
      const f = cov ? C.fraction(net, cov, e) : 0, p = cov?.street.get(e)?.passes ?? 0;
      const c = mode === 'gaps' ? (f < C.COVERED ? COV.miss : p > 1 ? COV.rep : 'rgba(0,0,0,0)') : p > 1 ? COV.rep : f >= C.COVERED ? COV.done : f > 0.05 ? COV.part : 'rgba(0,0,0,0)';
      this.map.setFeatureState({ source: 'street', id: e }, { c });
    } else if (mode === 'live') this.map.removeFeatureState({ source: 'street' });
    this.apply();
  }
  liveStreets(on: Map<number, string>) { for (const e of this.live) if (!on.has(e)) { this.map.setFeatureState({ source: 'street', id: e }, { c: 'rgba(0,0,0,0)' }); this.live.delete(e); } for (const [e, c] of on) if (!this.live.has(e)) { this.map.setFeatureState({ source: 'street', id: e }, { c }); this.live.add(e); } }
  highlight(ids: number[]) { if (ids.length === this.assigned.length && ids.every((x, i) => x === this.assigned[i])) return; this.assigned = ids; for (const l of ['assign', 'assign-in']) this.map.setFilter(l, ['in', ['id'], ['literal', ids]]); }

  // ---- 3D statistics ----
  choropleth(level: Level | null, rows: { c: string; h: number }[] = []) { this.choro = level; this.scene.columns(level ?? '', level && this.geo.poly[level], rows, reduced()); this.apply(); }
  private seats?: C.MultiPoly[];
  stateView(on: boolean, rows?: { c: string; h: number }[]) { const was = this.stateOn; this.stateOn = on; if (rows) this.scene.columns('seat', (this.seats ??= this.geo.seats.map(x => C.decodePoly(x.g, 4))), rows, reduced()); else if (!on && was) this.scene.columns('', null, [], true); this.apply(); if (on && !was) { this.set('sel', []); this.wall(null); } }

  // ---- campaigns ----
  /** Draws campaigns as glowing trails with vehicles. `playhead` moves everything to one moment. */
  tracks(list: { id: string; c: string; mode: C.Mode; start: number; fixes: C.Fix[] }[]) { return this.scene.setTracks(list.map(t => ({ ...t, path: C.displayPath(this.geo.net, t.fixes, t.mode) })).filter(t => t.path.length > 1)); }
  playhead(ms: number, lead = '') { this.scene.setTime(ms, lead); }
  pose(id: string): Pose | null { return this.scene.pose(id); }
  /** Follow camera. Dragging the map lets go of it; `onFree` says so. */
  onFree: () => void = () => {}; private riding = false; private yaw = 0; private rode = 0;
  ride(p: Pose, first: boolean) {
    this.stopOrbit(); if (first) { this.riding = true; this.yaw = p.heading; this.rode = performance.now(); this.map.jumpTo({ center: p.at, zoom: innerWidth < 860 ? 18.9 : 19.2, pitch: 73, bearing: this.yaw }); return; } if (!this.riding) return;
    const d = ((p.heading - this.yaw + 540) % 360) - 180; const n = performance.now(); this.yaw = (this.yaw + d * (1 - Math.exp(-(n - this.rode) / 420)) + 360) % 360; this.rode = n; this.map.jumpTo({ center: p.at, bearing: this.yaw });
  }
  unride() { this.riding = false; }

  /** Drops trees, shadows and sharpness when frames arrive slowly, so older phones stay smooth. */
  private watchSpeed() {
    const want = new URLSearchParams(location.search).get('q') as Quality | null; const small = innerWidth < 860, set = (q: Quality) => { this.scene.quality = q; if (q !== 'high') this.map.setPixelRatio(Math.min(devicePixelRatio, (q === 'mid' ? 1.6 : 1) * (small ? 1.25 : 1))); this.scene.repaint(); };
    if (want) return set(want); if (small) set('mid'); let last = 0, sum = 0, n = 0;
    this.map.on('render', () => { const t = performance.now(), d = t - last; last = t; if (d > 400 || !this.map.isMoving()) return; sum += d; if (++n < 45) return; const avg = sum / n; sum = n = 0; if (avg > 42 && this.scene.quality !== 'low') set(this.scene.quality === 'high' ? 'mid' : 'low'); });
  }

  // ---- boundary editing ----
  private editing: { g: C.MultiPoly; done: (g: C.MultiPoly) => void } | null = null; private drawing: { pts: C.LL[]; done: (g: C.MultiPoly) => void } | null = null;
  startEdit(g: C.MultiPoly, changed: (g: C.MultiPoly) => void) { this.editing = { g: g.map(p => p.map(r => r.map(c => [...c] as C.LL))), done: changed }; this.paintEdit(); }
  startDraw(done: (g: C.MultiPoly) => void) { this.drawing = { pts: [], done }; this.map.getCanvas().style.cursor = 'crosshair'; this.map.doubleClickZoom.disable(); }
  get drawn() { return this.drawing?.pts.length ?? 0; }
  undoDraw() { this.drawing?.pts.pop(); this.paintDraw(); }
  finishDraw() { const d = this.drawing; if (!d || d.pts.length < 3) return; const g: C.MultiPoly = [[[...d.pts, d.pts[0]]]]; this.stopEdit(); d.done(g); }
  stopEdit() { this.editing = this.drawing = null; this.set('edit', []); this.map.getCanvas().style.cursor = ''; this.map.doubleClickZoom.enable(); }
  private paintDraw() { const p = this.drawing?.pts ?? []; this.set('edit', [...(p.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...p, p[0]]] } } as GeoJSON.Feature] : []), ...p.map((c): GeoJSON.Feature => ({ type: 'Feature', properties: { k: 'v' }, geometry: { type: 'Point', coordinates: c } }))]); }
  private paintEdit() {
    const g = this.editing?.g; if (!g) return; const f: GeoJSON.Feature[] = [...g.map((p): GeoJSON.Feature => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: p } }))];
    g.forEach((p, a) => p.forEach((r, b) => r.slice(0, -1).forEach((c, i) => { const n = r[i + 1]; f.push({ type: 'Feature', properties: { k: 'v', a, b, i }, geometry: { type: 'Point', coordinates: c } }, { type: 'Feature', properties: { k: 'm', a, b, i }, geometry: { type: 'Point', coordinates: [(c[0] + n[0]) / 2, (c[1] + n[1]) / 2] } }); })));
    this.set('edit', f);
  }
  issues(at: C.LL[]) { this.set('issue', at.map(c => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } }))); }
  drafts(g: C.MultiPoly[]) { this.set('draft', g.map((m, i) => MP(i, m))); }

  private wire() {
    const m = this.map; let drag: { a: number; b: number; i: number } | null = null, raf = 0;
    const near = (p: maplibregl.Point, layers: string[], d = 7) => m.queryRenderedFeatures([[p.x - d, p.y - d], [p.x + d, p.y + d]], { layers });
    const down = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
      if (!this.editing) return; const f = near(e.point, ['edit-v', 'edit-mid'], 'touches' in e.originalEvent ? 16 : 7).sort((x, y) => (x.properties.k === 'v' ? -1 : 1) - (y.properties.k === 'v' ? -1 : 1))[0]; if (!f) return;
      e.preventDefault(); const { a, b, i, k } = f.properties as any, r = this.editing.g[a][b];
      if (k === 'm') { r.splice(i + 1, 0, [e.lngLat.lng, e.lngLat.lat]); drag = { a, b, i: i + 1 }; } else drag = { a, b, i };
    };
    const move = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
      if (!drag || !this.editing) return; const r = this.editing.g[drag.a][drag.b], c: C.LL = [+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)]; r[drag.i] = c; if (drag.i === 0) r[r.length - 1] = c; if (drag.i === r.length - 1) r[0] = c;
      cancelAnimationFrame(raf); raf = requestAnimationFrame(() => this.paintEdit());
    };
    const up = () => { if (drag && this.editing) { drag = null; this.paintEdit(); this.editing.done(this.editing.g); } };
    m.on('mousedown', down); m.on('touchstart', down); m.on('mousemove', move); m.on('touchmove', move); m.on('mouseup', up); m.on('touchend', up);
    m.on('contextmenu', e => { if (!this.editing) return; const f = near(e.point, ['edit-v'])[0]; if (!f) return; const { a, b, i } = f.properties as any, r = this.editing.g[a][b]; if (r.length < 5) return; r.splice(i, 1); if (i === 0) r[r.length - 1] = r[0]; this.paintEdit(); this.editing.done(this.editing.g); });
    m.on('click', e => {
      if (this.drawing) { this.drawing.pts.push([+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)]); this.paintDraw(); this.onDraw(); return; }
      if (this.editing) return; const p: Pick = { lngLat: [e.lngLat.lng, e.lngLat.lat] };
      if (this.stateOn) { const f = m.queryRenderedFeatures(e.point, { layers: ['seat'] })[0]; if (f) p.seat = f.id as number; }
      else if (!this.choro) { if (m.getZoom() > 14.5) { const h = this.houseAt(e.point, p.lngLat); if (h) p.house = h.h; } if (!p.house) { const s = near(e.point, ['road-hit'], 2)[0]; if (s && m.getZoom() > 13.5) p.street = s.id as number; } }
      this.onPick(p);
    });
    const free = (e: any) => { if (!e.originalEvent) return; this.touched = true; this.stopOrbit(); if (this.riding) { this.riding = false; this.onFree(); } };
    for (const k of ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart'] as const) m.on(k, k === 'zoomstart' ? (e: any) => { if (e.originalEvent) { this.touched = true; this.stopOrbit(); } } : free); m.getCanvasContainer().addEventListener('pointerdown', () => { this.touched = true; this.stopOrbit(); });
    let hv = 0; if (matchMedia('(hover:hover)').matches) m.on('mousemove', e => { const n = performance.now(); if (n - hv < 60 || this.drawing || this.editing || m.isMoving()) return; hv = n; const h = m.getZoom() > 15 && !this.stateOn && !this.choro ? this.houseAt(e.point, [e.lngLat.lng, e.lngLat.lat]) : null; this.scene.hover(h?.i ?? -1); m.getCanvas().style.cursor = h ? 'pointer' : ''; });
    m.on('moveend', () => { if (this.riding || this.spin) { const n = performance.now(); if (n - this.seen < 700) return; this.seen = n; } this.loadVisible(); this.arrangeLabels(); }); this.loadVisible();
    m.on('move', () => this.arrangeLabels(true));
  }
  private seen = 0;
  private houseAt(p: maplibregl.Point, g: C.LL) { const c = this.map.getContainer(); return this.scene.pick((p.x / c.clientWidth) * 2 - 1, 1 - (p.y / c.clientHeight) * 2, g); }
  onDraw: () => void = () => {};

  // ---- labels are HTML, because WebGL text cannot shape Telugu ----
  private lang: 'en' | 'te' = 'en'; private last = 0;
  setLang(l: 'en' | 'te') { this.lang = l; this.ready.then(() => this.makeLabels()); }
  private makeLabels() {
    this.labels.forEach(l => l.m.remove()); this.labels = []; const B = this.geo.B;
    const add = (kind: string, text: string, at: C.LL, min: number, max: number, rank: number) => { const el = document.createElement('div'); el.className = `lbl lbl-${kind}`; el.textContent = text; el.setAttribute('aria-hidden', 'true'); const m = new maplibregl.Marker({ element: el, opacityWhenCovered: '0.35' }).setLngLat(at).addTo(this.map); this.labels.push({ m, el, min, max, rank, kind }); };
    B.mandals.forEach(x => add('mandal', this.lang === 'te' ? x.te : x.name, x.at, 8, 11.2, 1000)); B.villages.forEach(x => add('village', this.lang === 'te' ? x.te : x.name, x.at, 10.4, 15.5, Math.min(900, x.nb / 10)));
    B.wards.forEach(x => add('ward', this.lang === 'te' ? `వార్డు ${x.no}` : `Ward ${x.no}`, x.at, 12.8, 17, 5)); this.places.forEach(p => add(`place k-${p.k}`, p.n, p.at, 14.6, 30, 3)); this.arrangeLabels();
  }
  private arrangeLabels(throttle = false) {
    const now = performance.now(); if (throttle && now - this.last < 120) return; this.last = now;
    const z = this.map.getZoom(), taken: [number, number, number, number][] = [], c = this.map.getContainer();
    for (const l of [...this.labels].sort((a, b) => b.rank - a.rank)) {
      const want = !this.stateOn && !this.choro && this.flags.labels && z >= l.min && z < l.max && (l.kind !== 'ward' || this.flags.ward); let ok = want;
      if (want) { const p = this.map.project(l.m.getLngLat()), w = (l.el.textContent!.length * (l.kind === 'mandal' ? 11 : 8)) / 2 + 6, b: [number, number, number, number] = [p.x - w, p.y - 12, p.x + w, p.y + 12]; ok = p.x > -50 && p.y > -50 && p.x < c.clientWidth + 50 && p.y < c.clientHeight + 50 && !taken.some(t => C.bboxHit(t, b)); if (ok) taken.push(b); }
      l.el.style.visibility = ok ? 'visible' : 'hidden';
    }
  }
}
