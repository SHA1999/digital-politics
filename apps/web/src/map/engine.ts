/** All MapLibre code. React views call methods here; nothing else touches the map. */
import maplibregl, { type GeoJSONSource, type LayerSpecification, type Map as GLMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as C from '@kshetra/core';
import { BASE, loadBuildings, packedTile, PACKED, padBox, type Geo } from '../data.ts';

export type Base = 'sat' | 'street' | 'hd' | 'osm';
export type Level = 'mandal' | 'village' | 'ward' | 'booth';
export type StreetMode = 'plain' | 'coverage' | 'gaps' | 'live' | 'off';
export interface LayerFlags { mandal: boolean; village: boolean; ac: boolean; ward: boolean; booth: boolean; datameet: boolean; streets: boolean; buildings: boolean; terrain: boolean; labels: boolean }
export const DEFAULT_LAYERS: LayerFlags = { mandal: true, village: true, ac: true, ward: false, booth: false, datameet: false, streets: true, buildings: true, terrain: true, labels: true };
export interface Pick { lngLat: C.LL; street?: number; house?: string; seat?: number }

export const MODE_COLOR: Record<C.Mode, string> = { walk: '#00d5c8', auto: '#ff8a4c', car: '#b69cff' };
export const COV = { done: '#1fe0d0', part: '#ffd447', miss: '#ff5a4f', rep: '#ff6fd0' };
const FC = (features: GeoJSON.Feature[] = []): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });
const MP = (id: number, g: C.MultiPoly, p: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: 'Feature', id, properties: p, geometry: { type: 'MultiPolygon', coordinates: g } });
const HD = import.meta.env.VITE_HD_TILES || 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const OSM = import.meta.env.VITE_OSM_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const LV: Level[] = ['mandal', 'village', 'ward', 'booth'];
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Engine {
  map!: GLMap; ready: Promise<void>; base: Base = 'sat'; flags = { ...DEFAULT_LAYERS }; onPick: (p: Pick) => void = () => {}; onTileError: () => void = () => {};
  private labels: { m: maplibregl.Marker; el: HTMLElement; min: number; max: number; rank: number; kind: string }[] = [];
  private loaded = new Set<number>(); private feats: GeoJSON.Feature[] = []; private streetMode: StreetMode = 'plain'; private choro: Level | null = null; private stateOn = false; private houseState = new Map<string, string>();
  private live = new Set<number>(); private assigned: number[] = []; private inset = { top: 0, bottom: 0, left: 0, right: 0 };

  constructor(el: HTMLElement, private geo: Geo) {
    if (PACKED) maplibregl.addProtocol('pack', r => packedTile(r.url));
    const t = geo.tiles, abs = new URL(`${BASE}/data/`, document.baseURI).href, box = (z: number): C.BBox => { const [a, b, c, d] = t[z], n = 2 ** z, lat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI; return [(a / n) * 360 - 180 + 1e-6, lat(d + 1) + 1e-6, ((b + 1) / n) * 360 - 180 - 1e-6, lat(c) - 1e-6]; };
    const dem = { type: 'raster-dem' as const, tiles: [PACKED ? 'pack://dem/{z}/{x}/{y}' : `${abs}dem/{z}/{x}/{y}.png`], tileSize: 256, minzoom: 8, maxzoom: 12, encoding: 'terrarium' as const, bounds: box(12) };
    const outer: C.Ring = [[60, 0], [100, 0], [100, 40], [60, 40], [60, 0]];
    const roadW = (k: number) => ['interpolate', ['exponential', 1.6], ['zoom'], 9, ['match', ['get', 'c'], 0, 1.1 * k, 1, 0.9 * k, 2, 0.7 * k, 0.2 * k], 14, ['match', ['get', 'c'], 0, 5 * k, 1, 4.4 * k, 2, 3.6 * k, 3, 2.8 * k, 1.7 * k], 18, ['match', ['get', 'c'], 0, 26 * k, 1, 22 * k, 2, 18 * k, 3, 15 * k, 9 * k]] as any;
    const covW = ['interpolate', ['linear'], ['zoom'], 9, 1.3, 12, 2.4, 14, 4, 16, 8, 18, 14] as any, asgW = (k: number) => ['interpolate', ['linear'], ['zoom'], 9, 2.6 * k, 12, 3.6 * k, 14, 5 * k, 16, 9 * k, 18, 15 * k] as any;
    const layers: LayerSpecification[] = [
      { id: 'bg', type: 'background', paint: { 'background-color': '#241a1e' } },
      { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-fade-duration': 150 } },
      { id: 'hd', type: 'raster', source: 'hd', layout: { visibility: 'none' } }, { id: 'osm', type: 'raster', source: 'osm', layout: { visibility: 'none' } },
      { id: 'hill', type: 'hillshade', source: 'hill', paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#2c1410', 'hillshade-highlight-color': '#ffe9d2' } },
      { id: 'water', type: 'fill', source: 'water', filter: ['==', ['geometry-type'], 'Polygon'], layout: { visibility: 'none' }, paint: { 'fill-color': '#8fc3d8' } },
      { id: 'stream', type: 'line', source: 'water', filter: ['==', ['geometry-type'], 'LineString'], layout: { visibility: 'none' }, paint: { 'line-color': '#8fc3d8', 'line-width': 1.2 } },
      { id: 'mask', type: 'fill', source: 'mask', paint: { 'fill-color': '#1d1016', 'fill-opacity': 0.58 } },
      { id: 'frame', type: 'fill', source: 'frame', paint: { 'fill-color': '#241a1e' } },
      { id: 'seat', type: 'fill', source: 'seat', layout: { visibility: 'none' }, paint: { 'fill-color': ['coalesce', ['feature-state', 'c'], '#d9cfd4'] } },
      { id: 'seat-3d', type: 'fill-extrusion', source: 'seat', layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': ['coalesce', ['feature-state', 'c'], '#d9cfd4'], 'fill-extrusion-height': ['coalesce', ['feature-state', 'h'], 0], 'fill-extrusion-opacity': 0.94 } },
      { id: 'seat-line', type: 'line', source: 'seat', layout: { visibility: 'none' }, paint: { 'line-color': '#fff', 'line-width': 0.6 } },
      ...LV.map((l): LayerSpecification => ({ id: l, type: 'fill', source: l, paint: { 'fill-color': ['coalesce', ['feature-state', 'c'], '#fff'], 'fill-opacity': ['case', ['boolean', ['feature-state', 'sel'], false], 0.13, 0.001] } })),
      { id: 'rail', type: 'line', source: 'rail', paint: { 'line-color': '#d8d0d4', 'line-width': 1.4, 'line-dasharray': [4, 2] } },
      { id: 'road-case', type: 'line', source: 'street', layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': '#cdbfc6', 'line-width': roadW(1.35) } },
      { id: 'road', type: 'line', source: 'street', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-opacity': 0.5, 'line-width': roadW(1) } },
      { id: 'cov', type: 'line', source: 'street', layout: { 'line-cap': 'round', visibility: 'none' }, paint: { 'line-color': ['coalesce', ['feature-state', 'c'], 'rgba(0,0,0,0)'], 'line-width': covW } },
      { id: 'assign', type: 'line', source: 'street', filter: ['in', ['id'], ['literal', []]], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': asgW(1.6), 'line-opacity': 0.95 } },
      { id: 'assign-in', type: 'line', source: 'street', filter: ['in', ['id'], ['literal', []]], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#c4157c', 'line-width': asgW(1) } },
      { id: 'road-hit', type: 'line', source: 'street', minzoom: 12.5, paint: { 'line-color': '#000', 'line-opacity': 0.001, 'line-width': 18 } },
      { id: 'dm', type: 'line', source: 'dm', layout: { visibility: 'none' }, paint: { 'line-color': '#ffe14d', 'line-width': 2, 'line-dasharray': [2, 2] } },
      { id: 'booth-line', type: 'line', source: 'booth', paint: { 'line-color': '#ffd98a', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 15, 1.6], 'line-dasharray': [3, 2] } },
      { id: 'ward-line', type: 'line', source: 'ward', paint: { 'line-color': '#ffc4e4', 'line-width': 1.5 } },
      { id: 'village-line', type: 'line', source: 'village', paint: { 'line-color': '#fff', 'line-opacity': 0.75, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.6, 14, 1.8] } },
      { id: 'mandal-line', type: 'line', source: 'mandal', paint: { 'line-color': '#fff', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.4, 14, 3.4] } },
      { id: 'ac-line', type: 'line', source: 'ac', paint: { 'line-color': '#f2b84b', 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 2, 14, 6] } },
      { id: 'draft', type: 'line', source: 'draft', paint: { 'line-color': '#7dffb0', 'line-width': 2.4, 'line-dasharray': [2, 1.5] } },
      { id: 'sel', type: 'line', source: 'sel', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ff3fae', 'line-width': 4 } },
      { id: 'trail-case', type: 'line', source: 'trail', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1a0c13', 'line-width': 7, 'line-opacity': 0.55 } },
      { id: 'trail', type: 'line', source: 'trail', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': ['case', ['get', 'f'], 6, 3.5] } },
      ...LV.map((l): LayerSpecification => ({ id: `${l}-3d`, type: 'fill-extrusion', source: l, layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': ['coalesce', ['feature-state', 'c'], '#cfc5ca'], 'fill-extrusion-height': ['coalesce', ['feature-state', 'h'], 0], 'fill-extrusion-opacity': 0.9 } })),
      { id: 'bld', type: 'fill-extrusion', source: 'bld', minzoom: 13, paint: { 'fill-extrusion-color': ['match', ['coalesce', ['feature-state', 'v'], ''], 'met', '#25c9b8', 'locked', '#ffb52e', 'revisit', '#ff7f50', 'sel', '#ff3fae', '#f3e7dc'], 'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13, 0, 14.2, ['get', 'z']], 'fill-extrusion-opacity': 0.95, 'fill-extrusion-vertical-gradient': true } },
      { id: 'beacon', type: 'fill-extrusion', source: 'beacon', paint: { 'fill-extrusion-color': ['get', 'c'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0.75 } },
      { id: 'head-h', type: 'circle', source: 'head', paint: { 'circle-radius': 15, 'circle-color': ['get', 'c'], 'circle-opacity': 0.28 } },
      { id: 'head', type: 'circle', source: 'head', paint: { 'circle-radius': 7, 'circle-color': ['get', 'c'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } },
      { id: 'edit-fill', type: 'fill', source: 'edit', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#7dffb0', 'fill-opacity': 0.18 } },
      { id: 'edit-line', type: 'line', source: 'edit', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': '#7dffb0', 'line-width': 3 } },
      { id: 'edit-mid', type: 'circle', source: 'edit', filter: ['==', ['get', 'k'], 'm'], minzoom: 12, paint: { 'circle-radius': 4, 'circle-color': '#7dffb0', 'circle-opacity': 0.8 } },
      { id: 'edit-v', type: 'circle', source: 'edit', filter: ['==', ['get', 'k'], 'v'], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 14, 6.5], 'circle-color': '#fff', 'circle-stroke-color': '#0b6b45', 'circle-stroke-width': 2 } },
      { id: 'issue', type: 'circle', source: 'issue', paint: { 'circle-radius': 9, 'circle-color': '#ffdf3d', 'circle-stroke-color': '#a30f2d', 'circle-stroke-width': 3 } },
    ];
    const gj = (data: GeoJSON.FeatureCollection, extra = {}) => ({ type: 'geojson' as const, data, tolerance: 0.3, ...extra }), B = geo.B;
    this.map = new maplibregl.Map({
      container: el, attributionControl: false, maxPitch: 78, minZoom: 5, maxZoom: 19.4, canvasContextAttributes: { antialias: devicePixelRatio < 2 }, fadeDuration: 0, pitchWithRotate: true,
      bounds: B.ac.bbox, fitBoundsOptions: { padding: 30 },
      style: { version: 8, sources: {
        sat: { type: 'raster', tiles: [PACKED ? 'pack://sat/{z}/{x}/{y}' : `${abs}sat/{z}/{x}/{y}.webp`], tileSize: 512, minzoom: 7, maxzoom: 13, bounds: box(13), attribution: 'Contains modified Copernicus Sentinel data 2026' }, dem, hill: { ...dem },
        hd: { type: 'raster', tiles: [HD], tileSize: 256, maxzoom: 18, attribution: 'Imagery: Esri, Maxar, Earthstar Geographics' }, osm: { type: 'raster', tiles: [OSM], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' },
        water: gj(FC(geo.ctx.water.map((w): GeoJSON.Feature => ({ type: 'Feature', properties: {}, geometry: w.k === 'p' ? { type: 'MultiPolygon', coordinates: C.decodePoly(w.g) } : { type: 'LineString', coordinates: C.decodeLine(w.g) } })))),
        rail: gj(FC(geo.ctx.rail.map(g => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: C.decodeLine(g) } })))),
        mask: gj(FC([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [outer, ...geo.poly.ac.map(p => p[0])] } }])), frame: gj(FC([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [outer, ((b: C.BBox): C.Ring => [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]])(box(13))] } }])), ac: gj(FC([MP(0, geo.poly.ac)])), dm: gj(FC([MP(0, C.decodePoly(B.datameet))])),
        ...Object.fromEntries(LV.map(l => [l, gj(FC(geo.poly[l].map((g, i) => MP(i, g))))])),
        street: gj(FC(geo.net.line.map((l, i): GeoJSON.Feature => ({ type: 'Feature', id: i, properties: { c: geo.net.cls[i] }, geometry: { type: 'LineString', coordinates: l } }))), { attribution: '© OpenStreetMap contributors, Overture Maps Foundation; LGD; DataMeet' }),
        seat: gj(FC(geo.seats.map((s, i) => MP(i, C.decodePoly(s.g, 4))))), ...Object.fromEntries(['bld', 'sel', 'trail', 'head', 'beacon', 'edit', 'issue', 'draft'].map(k => [k, gj(FC())])),
      }, layers, sky: { 'sky-color': '#7fb2d6', 'horizon-color': '#f3dcc6', 'fog-color': '#e8d2c0', 'fog-ground-blend': 0.85, 'horizon-fog-blend': 0.6, 'sky-horizon-blend': 0.6, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 5, 0, 9, 0.4] as any } },
    });
    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
    // Small screens: show the credits, then fold them to the (i) button.
    if (innerWidth < 860) setTimeout(() => el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'), 6000);
    this.map.touchZoomRotate.enableRotation();
    // MapLibre keeps the ground height it knew when a move began. If terrain tiles arrive later, the camera ends up inside a hill.
    this.map.on('moveend', () => { if (this.map.getTerrain()) { (this.map as unknown as { _elevationFreeze: boolean })._elevationFreeze = false; this.map.triggerRepaint(); } });
    this.map.on('error', e => { const id = (e as any).sourceId; if (id === 'hd' || id === 'osm') this.onTileError(); else console.warn(e.error?.message ?? e); });
    this.ready = new Promise(res => this.map.once('load', () => { this.apply(); this.wire(); this.makeLabels(); res(); }));
  }

  private src = (id: string) => this.map.getSource(id) as GeoJSONSource;
  private vis(id: string, on: boolean) { if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); }
  private set = (id: string, f: GeoJSON.Feature[]) => this.src(id)?.setData(FC(f));

  private apply() {
    const f = this.flags, s = this.stateOn, street = this.base === 'street', ch = this.choro, a = !s;
    this.vis('sat', a && this.base === 'sat'); this.vis('hd', this.base === 'hd' && a); this.vis('osm', this.base === 'osm' && a); this.vis('hill', a && this.base !== 'osm' && this.base !== 'hd');
    this.vis('water', a && street); this.vis('stream', a && street); this.vis('mask', a); this.vis('rail', a && f.streets);
    this.map.setPaintProperty('bg', 'background-color', s ? '#efe7eb' : street ? '#f1ece6' : '#241a1e');
    this.vis('frame', a && (this.base === 'sat' || street)); this.map.setPaintProperty('frame', 'fill-color', street ? '#f1ece6' : '#241a1e');
    this.map.setPaintProperty('mask', 'fill-color', street || this.base === 'osm' ? '#fff' : '#1d1016');
    for (const l of ['seat', 'seat-3d', 'seat-line']) this.vis(l, s);
    const dark = !street && this.base !== 'osm', ln = (id: string, d: string, l: string) => this.map.setPaintProperty(id, 'line-color', dark ? d : l);
    ln('mandal-line', '#ffffff', '#6d1145'); ln('village-line', '#ffffff', '#93627c'); ln('ward-line', '#ffc4e4', '#b0357a'); ln('booth-line', '#ffd98a', '#9a6a10'); ln('rail', '#d8d0d4', '#6b5d64');
    this.vis('ac-line', a && f.ac); this.vis('dm', a && f.datameet); this.vis('draft', a);
    for (const l of LV) { this.vis(l, a); this.vis(`${l}-line`, a && f[l]); this.vis(`${l}-3d`, a && ch === l); }
    this.vis('road', a && f.streets && this.base !== 'osm' && !ch); this.vis('road-case', a && f.streets && street && !ch); this.vis('road-hit', a && f.streets);
    this.map.setPaintProperty('road', 'line-opacity', street ? 1 : this.streetMode === 'plain' ? 0.55 : 0.28);
    // Quieter imagery whenever streets carry the message.
    const quiet = f.streets && !ch && !['off', 'plain'].includes(this.streetMode); this.map.setPaintProperty('sat', 'raster-brightness-max', quiet ? 0.5 : 1); this.map.setPaintProperty('sat', 'raster-saturation', quiet ? -0.55 : 0); this.map.setPaintProperty('hd', 'raster-brightness-max', quiet ? 0.6 : 1);
    this.vis('cov', a && f.streets && !ch && !['off', 'plain'].includes(this.streetMode)); this.vis('bld', a && f.buildings && !ch);
    // Tall columns read best on flat ground, so terrain rests while a 3D map is on.
    const terrain = a && f.terrain && !ch; if (terrain !== !!this.map.getTerrain()) this.map.setTerrain(terrain ? { source: 'dem', exaggeration: 1.7 } : null);
    this.arrangeLabels();
  }
  setBase(b: Base) { this.base = b; this.apply(); }
  setFlags(f: Partial<LayerFlags>) { Object.assign(this.flags, f); this.apply(); this.loadVisible(); }
  setInset(i: Partial<typeof this.inset>) { this.inset = { ...this.inset, ...i }; }

  // ---- camera ----
  private pad(): maplibregl.PaddingOptions { const i = this.inset, h = this.map.getContainer().clientHeight, w = this.map.getContainer().clientWidth, m = Math.min(26, w * 0.05); return { top: i.top + m, bottom: Math.min(i.bottom + m, h * 0.68), left: i.left + m, right: Math.min(i.right + m, w * 0.6) }; }
  fit(b: C.BBox, pitch = 50, bearing = -14, maxZoom = 17.2) { this.map.resize(); this.map.fitBounds(padBox(b, 0.02), { padding: this.pad(), pitch, bearing, maxZoom, duration: reduced() ? 0 : 1500 }); }
  fly(p: C.LL, zoom = 17.4, pitch = 62) { const q = this.pad() as Required<maplibregl.PaddingOptions>; this.map.easeTo({ center: p, zoom, pitch, offset: [(q.left - q.right) / 2, (q.top - q.bottom) / 2], duration: reduced() ? 0 : 1200 }); }
  /** Pans only when the point has left the part of the map that panels do not cover. */
  keepInView(p: C.LL) { if (this.map.isMoving()) return; const a = this.map.project(p), q = this.pad() as Required<maplibregl.PaddingOptions>, el = this.map.getContainer(); if (a.x < q.left || a.y < q.top || a.x > el.clientWidth - q.right || a.y > el.clientHeight - q.bottom) this.fly(p, Math.max(15.4, this.map.getZoom()), this.map.getPitch()); }
  home() { const phone = innerWidth < 860; this.fit(this.geo.B.ac.bbox, phone ? 40 : 52, phone ? 0 : -14); }
  tilt() { this.map.easeTo({ pitch: this.map.getPitch() > 20 ? 0 : 60, duration: 600 }); }
  north() { this.map.easeTo({ bearing: 0, duration: 500 }); }

  // ---- selection ----
  select(sel: { mandal?: number; village?: number; ward?: number; booth?: number; street?: number; house?: string }, move = true) {
    const { B, net, poly } = this.geo; let g: GeoJSON.Geometry | null = null, b: C.BBox | null = null, pitch = 52;
    const mp = (m: C.MultiPoly) => (g = { type: 'MultiPolygon', coordinates: m });
    if (sel.house !== undefined) { const f = this.feats.find(x => x.properties!.h === sel.house); if (f) { const r = (f.geometry as GeoJSON.Polygon).coordinates[0] as C.Ring; g = f.geometry; if (move) this.fly(r[0], Math.max(17.6, this.map.getZoom())); move = false; } }
    else if (sel.street !== undefined) { const l = net.line[sel.street]; g = { type: 'LineString', coordinates: l }; b = [Math.min(...l.map(p => p[0])), Math.min(...l.map(p => p[1])), Math.max(...l.map(p => p[0])), Math.max(...l.map(p => p[1]))]; pitch = 60; }
    else if (sel.booth !== undefined) { mp(poly.booth[sel.booth]); b = B.booths[sel.booth].bbox; pitch = 58; }
    else if (sel.ward !== undefined) { mp(poly.ward[sel.ward]); b = B.wards[sel.ward].bbox; pitch = 58; }
    else if (sel.village !== undefined) { mp(poly.village[sel.village]); b = B.villages[sel.village].bbox; }
    else if (sel.mandal !== undefined) { mp(poly.mandal[sel.mandal]); b = B.mandals[sel.mandal].bbox; }
    this.set('sel', g ? [{ type: 'Feature', properties: {}, geometry: g }] : []);
    if (move) { if (b) this.fit(b, pitch); else this.home(); }
  }

  // ---- buildings ----
  private async loadVisible() {
    if (this.stateOn || !this.flags.buildings || this.map.getZoom() < 13.2) return;
    const v = this.map.getBounds(), bb: C.BBox = [v.getWest(), v.getSouth(), v.getEast(), v.getNorth()], c = this.map.getCenter(), B = this.geo.B;
    // A tilted view can see many villages; only fetch the nearest few.
    const need = B.villages.map((x, i) => ({ i, x })).filter(({ i, x }) => !this.loaded.has(i) && C.bboxHit(bb, x.bbox) && this.geo.poly.village[i].some(p => p[0].some(q => q[0] > bb[0] && q[0] < bb[2] && q[1] > bb[1] && q[1] < bb[3]) || C.inRing([c.lng, c.lat], p[0])))
      .sort((a, b) => Math.hypot(a.x.at[0] - c.lng, a.x.at[1] - c.lat) - Math.hypot(b.x.at[0] - c.lng, b.x.at[1] - c.lat)).slice(0, 4);
    if (!need.length) return; need.forEach(n => this.loaded.add(n.i));
    const got = await Promise.all(need.map(n => loadBuildings(n.i).catch(() => { this.loaded.delete(n.i); return [] as GeoJSON.Feature[]; })));
    this.feats = this.feats.concat(...got); this.set('bld', this.feats); got.flat().forEach(f => { const s = this.houseState.get(f.properties!.h); if (s) this.map.setFeatureState({ source: 'bld', id: f.id! }, { v: s }); });
  }
  /** House id to visit outcome. */
  setVisits(m: Map<string, string>) { for (const f of this.feats) { const h = f.properties!.h, s = m.get(h); if (s !== this.houseState.get(h)) this.map.setFeatureState({ source: 'bld', id: f.id! }, { v: s ?? '' }); } this.houseState = new Map(m); }
  housesOn(street: number) { return this.feats.filter(f => f.properties!.s === street).map(f => f.properties!.h as string); }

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
  choropleth(level: Level | null, rows: { c: string; h: number }[] = []) { this.choro = level; if (level) rows.forEach((r, i) => this.map.setFeatureState({ source: level, id: i }, r)); this.apply(); }
  stateView(on: boolean, rows?: { c: string; h: number }[]) { const was = this.stateOn; this.stateOn = on; rows?.forEach((r, i) => this.map.setFeatureState({ source: 'seat', id: i }, r)); this.apply(); if (on && !was) this.set('sel', []); }

  // ---- replay ----
  frame(trails: { c: string; f: boolean; line: C.LL[] }[], heads: { c: string; at: C.LL; name: string }[]) {
    this.set('trail', trails.filter(t => t.line.length > 1).map(t => ({ type: 'Feature', properties: { c: t.c, f: t.f }, geometry: { type: 'LineString', coordinates: t.line } })));
    this.set('head', heads.map(h => ({ type: 'Feature', properties: { c: h.c }, geometry: { type: 'Point', coordinates: h.at } })));
    const r = 0.00045 * 2 ** (13 - Math.min(16, Math.max(9.5, this.map.getZoom()))), height = r * 111000 * 7;
    this.set('beacon', heads.map(h => ({ type: 'Feature', properties: { c: h.c, h: height }, geometry: { type: 'Polygon', coordinates: [Array.from({ length: 9 }, (_, i) => [h.at[0] + (r / 2.4) * Math.cos((i * Math.PI) / 4), h.at[1] + (r / 2.4) * Math.sin((i * Math.PI) / 4)])] } })));
  }
  follow(p: C.LL) { this.map.jumpTo({ center: p }); }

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
      if (this.stateOn) { const f = m.queryRenderedFeatures(e.point, { layers: ['seat-3d', 'seat'] })[0]; if (f) p.seat = f.id as number; }
      else if (!this.choro) { if (m.getZoom() > 14.5) { const h = m.queryRenderedFeatures(e.point, { layers: ['bld'] })[0]; if (h) p.house = h.properties.h; } if (!p.house) { const s = near(e.point, ['road-hit'], 2)[0]; if (s && m.getZoom() > 13.5) p.street = s.id as number; } }
      this.onPick(p);
    });
    m.on('moveend', () => { this.loadVisible(); this.arrangeLabels(); }); this.loadVisible();
    m.on('move', () => this.arrangeLabels(true));
  }
  onDraw: () => void = () => {};

  // ---- labels are HTML, because WebGL text cannot shape Telugu ----
  private lang: 'en' | 'te' = 'en'; private last = 0;
  setLang(l: 'en' | 'te') { this.lang = l; this.ready.then(() => this.makeLabels()); }
  private makeLabels() {
    this.labels.forEach(l => l.m.remove()); this.labels = []; const B = this.geo.B;
    const add = (kind: string, text: string, at: C.LL, min: number, max: number, rank: number) => { const el = document.createElement('div'); el.className = `lbl lbl-${kind}`; el.textContent = text; el.setAttribute('aria-hidden', 'true'); const m = new maplibregl.Marker({ element: el, opacityWhenCovered: '0.35' }).setLngLat(at).addTo(this.map); this.labels.push({ m, el, min, max, rank, kind }); };
    B.mandals.forEach(x => add('mandal', this.lang === 'te' ? x.te : x.name, x.at, 8, 11.2, 1000)); B.villages.forEach(x => add('village', this.lang === 'te' ? x.te : x.name, x.at, 10.4, 15.5, Math.min(900, x.nb / 10)));
    B.wards.forEach(x => add('ward', this.lang === 'te' ? `వార్డు ${x.no}` : `Ward ${x.no}`, x.at, 12.8, 17, 5)); this.arrangeLabels();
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
