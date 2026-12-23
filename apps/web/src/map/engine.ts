/** All MapLibre code. React views call methods here; nothing else touches the map. */
import maplibregl, { type GeoJSONSource, type LayerSpecification, type Map as GLMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as C from '@kshetra/core';
import { BASE, loadBuildings, loadPlaces, loadStateBase, packedTile, PACKED, padBox, type Geo, type StateBase } from '../data.ts';
import type { Quality, Scene3D } from './scene.ts';
import { FLAT, GROUND, type Light } from './light.ts';
import { poseAt, soFar, type Pose, type TrackLine } from './trail.ts';

export type Base = 'map' | 'sat' | 'hd' | 'osm';
export type Level = 'mandal' | 'village' | 'ward' | 'booth';
export type StreetMode = 'plain' | 'coverage' | 'gaps' | 'repeat' | 'live' | 'off';
export interface LayerFlags { mandal: boolean; village: boolean; ac: boolean; ward: boolean; booth: boolean; datameet: boolean; streets: boolean; buildings: boolean; labels: boolean }
export const DEFAULT_LAYERS: LayerFlags = { mandal: true, village: true, ac: true, ward: false, booth: false, datameet: false, streets: true, buildings: true, labels: true };
export interface Pick { lngLat: C.LL; street?: number; house?: string; seat?: number }
/** A button on the map: a numbered ring for an area, a tag for a street, a small number for a house. `label` hides the plain name it replaces. */
export interface Pin { key: string; kind: 'ring' | 'tag' | 'home'; at: C.LL; n: string; name?: string; done?: number; again?: number; state?: string; on?: boolean; label?: string }

export const MODE_COLOR: Record<C.Mode, string> = { walk: '#008362', auto: '#d8790a', car: '#235bdc' };
export const COV = { done: '#008362', part: '#e3a008', miss: '#d5521b', rep: '#9656d1' };
const NONE = 'rgba(0,0,0,0)';
const FC = (features: GeoJSON.Feature[] = []): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });
const F = (geometry: GeoJSON.Geometry, properties: Record<string, unknown> = {}, id?: number): GeoJSON.Feature => ({ type: 'Feature', id, properties, geometry });
const MP = (id: number, g: C.MultiPoly): GeoJSON.Feature => F({ type: 'MultiPolygon', coordinates: g }, {}, id);
const HD = import.meta.env.VITE_HD_TILES || 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const OSM = import.meta.env.VITE_OSM_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const LV: Level[] = ['mandal', 'village', 'ward', 'booth'], STATE = ['st-sea', 'st-park', 'st-water', 'st-river', 'st-road-p', 'st-road-hc', 'st-road-h', 'st-veil'];
const WORLD: C.Ring = [[60, 0], [100, 0], [100, 40], [60, 40], [60, 0]];
/** The middle of the town, where replays start. */
export const HERO: C.LL = [77.7212, 14.4128];
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches, phone = () => innerWidth < 860;
const grow = (b: C.BBox, k: number): C.BBox => { const d = Math.max(b[2] - b[0], b[3] - b[1]) * k; return [b[0] - d, b[1] - d, b[2] + d, b[3] + d]; };
const mid = (f: GeoJSON.Feature): C.LL => { const r = (f.geometry as GeoJSON.Polygon).coordinates[0].slice(1); return [r.reduce((a, p) => a + p[0], 0) / r.length, r.reduce((a, p) => a + p[1], 0) / r.length]; };
const esc = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

interface Mark { at: C.LL; min: number; max: number; rank: number; kind: string; key: string; w: number; h: number; el: HTMLElement; m: maplibregl.Marker; on: boolean; pin?: Pin }

export class Engine {
  map!: GLMap; ready: Promise<void>; base: Base = 'map'; light: Light; flags = { ...DEFAULT_LAYERS }; deep = false; scene: Scene3D | null = null; onPick: (p: Pick) => void = () => {}; onTileError: () => void = () => {}; onPin: (key: string) => void = () => {};
  private loaded = new Map<number, GeoJSON.Feature[]>(); private wanted = new Set<number>(); private houses = new Map<string, { v: number; f: GeoJSON.Feature }>(); private outcome = new Map<string, string>(); private sel: { mandal?: number; village?: number; ward?: number; booth?: number; street?: number; house?: string } = {};
  private places: { n: string; k: string; at: C.LL }[] = []; private streetMode: StreetMode = 'plain'; private choro: Level | null = null; private stateOn = false; private live = new Set<number>(); private assigned: number[] = [];
  /** Villages this person may see, or null for the whole constituency. */
  area: Set<number> | null = null; private wide = false; private box: C.BBox; private shape: C.MultiPoly; private state: StateBase | null = null;

  constructor(el: HTMLElement, private geo: Geo, light: Light) {
    this.light = light; this.box = geo.B.ac.bbox; this.shape = geo.poly.ac;
    if (PACKED) maplibregl.addProtocol('pack', r => packedTile(r.url));
    const t = geo.tiles, abs = new URL(`${BASE}/data/`, document.baseURI).href, box = (z: number): C.BBox => { const [a, b, c, d] = t[z], n = 2 ** z, lat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI; return [(a / n) * 360 - 180 + 1e-6, lat(d + 1) + 1e-6, ((b + 1) / n) * 360 - 180 - 1e-6, lat(c) - 1e-6]; };
    const dem = { type: 'raster-dem' as const, tiles: [PACKED ? 'pack://dem/{z}/{x}/{y}' : `${abs}dem/{z}/{x}/{y}.png`], tileSize: 256, minzoom: 8, maxzoom: 12, encoding: 'terrarium' as const, bounds: box(12) };
    const metres = (k: number, add = 0) => ['interpolate', ['exponential', 2], ['zoom'], 9, ['match', ['get', 'c'], 0, 1.7 * k, 1, 1.2 * k, 2, 0.7 * k, 0.1 * k], 13, ['match', ['get', 'c'], 0, 3.6 * k + add, 1, 2.8 * k + add, 2, 2.2 * k + add, 3, 1.4 * k + add * 0.6, 0.8 * k + add * 0.5], 16, ['match', ['get', 'c'], 0, 13 * k + add, 1, 11 * k + add, 2, 9 * k + add, 3, 7 * k + add, 5 * k + add], 19.5, ['match', ['get', 'c'], 0, 118 * k + add, 1, 100 * k + add, 2, 84 * k + add, 3, 62 * k + add, 46 * k + add]] as any;
    const z = (...a: number[]) => ['interpolate', ['linear'], ['zoom'], ...a] as any, covW = z(9, 1.2, 12, 2.2, 14, 3.4, 16, 6, 18, 11), round = { 'line-cap': 'round', 'line-join': 'round' } as const, off = { visibility: 'none' } as const, C1 = ['coalesce', ['feature-state', 'c'], NONE] as any;
    const layers: LayerSpecification[] = [
      { id: 'bg', type: 'background' },
      ...(['sea', 'park', 'water'] as const).map((k): LayerSpecification => ({ id: `st-${k}`, type: 'fill', source: 'state', filter: ['==', ['get', 'k'], k] })),
      { id: 'st-river', type: 'line', source: 'state', filter: ['==', ['get', 'k'], 'river'], paint: { 'line-width': z(5, 0.5, 10, 2.4) } },
      { id: 'st-road-p', type: 'line', source: 'state', minzoom: 6.4, filter: ['==', ['get', 'k'], 'p'], layout: round, paint: { 'line-width': z(6.4, 0.6, 9, 1.8, 13, 5) } },
      { id: 'st-road-hc', type: 'line', source: 'state', minzoom: 6.8, filter: ['==', ['get', 'k'], 'h'], layout: round, paint: { 'line-width': z(6.8, 2, 9, 4, 13, 9) } },
      { id: 'st-road-h', type: 'line', source: 'state', filter: ['==', ['get', 'k'], 'h'], layout: round, paint: { 'line-width': z(5, 0.8, 7, 1.4, 9, 2.6, 13, 7) } },
      { id: 'st-veil', type: 'fill', source: 'state', filter: ['==', ['get', 'k'], 'veil'] }, // quietens the neighbouring states
      { id: 'sat', type: 'raster', source: 'sat', layout: off, paint: { 'raster-fade-duration': 150 } }, { id: 'hd', type: 'raster', source: 'hd', layout: off }, { id: 'osm', type: 'raster', source: 'osm', layout: off },
      { id: 'hill', type: 'hillshade', source: 'hill', layout: off, paint: { 'hillshade-exaggeration': 0.42, 'hillshade-shadow-color': '#1a1420', 'hillshade-highlight-color': '#fff1de', 'hillshade-illumination-direction': 262, 'hillshade-illumination-anchor': 'map' } },
      { id: 'ground', type: 'fill', source: 'home', minzoom: 9 }, // plain ground where detailed streets take over from the state map
      { id: 'water', type: 'fill', source: 'water', filter: ['==', ['geometry-type'], 'Polygon'] },
      { id: 'stream', type: 'line', source: 'water', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-width': z(10, 0.7, 16, 5) } },
      { id: 'seat', type: 'fill', source: 'seat', paint: { 'fill-color': C1, 'fill-opacity': 0.78 } },
      { id: 'rail', type: 'line', source: 'rail', paint: { 'line-width': z(9, 0.8, 13, 2, 17, 4) } }, { id: 'rail-t', type: 'line', source: 'rail', minzoom: 12, paint: { 'line-width': z(12, 1, 17, 2.4), 'line-dasharray': [4, 4] } },
      { id: 'road-case', type: 'line', source: 'street', minzoom: 11, layout: { ...round, 'line-sort-key': ['-', 9, ['get', 'c']] }, paint: { 'line-width': metres(1, 2) } },
      { id: 'road', type: 'line', source: 'street', layout: { ...round, 'line-sort-key': ['-', 9, ['get', 'c']] }, paint: { 'line-width': metres(1) } },
      { id: 'top', type: 'background', layout: off }, // buildings of each village are inserted here as they load
      ...LV.map((l): LayerSpecification => ({ id: l, type: 'fill', source: l, layout: off, paint: { 'fill-color': C1, 'fill-opacity': 0.8 } })),
      { id: 'cov-case', type: 'line', source: 'street', layout: { 'line-cap': 'round', visibility: 'none' }, paint: { 'line-color': '#fff', 'line-opacity': ['case', ['==', ['coalesce', ['feature-state', 'c'], ''], ''], 0, ['==', ['feature-state', 'c'], NONE], 0, 0.9], 'line-width': z(9, 2.2, 12, 4, 14, 6, 16, 9.4, 18, 15) } },
      { id: 'cov', type: 'line', source: 'street', layout: { 'line-cap': 'round', visibility: 'none' }, paint: { 'line-color': C1, 'line-width': covW } },
      { id: 'assign', type: 'line', source: 'street', filter: ['in', ['id'], ['literal', []]], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': z(9, 4, 12, 6, 14, 9, 16, 13, 18, 20), 'line-opacity': 0.95 } },
      { id: 'assign-in', type: 'line', source: 'street', filter: ['in', ['id'], ['literal', []]], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#235bdc', 'line-width': z(9, 2.2, 12, 3.4, 14, 5, 16, 8, 18, 13) } },
      { id: 'trail-case', type: 'line', source: 'trail', layout: round, paint: { 'line-color': '#fff', 'line-width': z(9, 3.4, 14, 5, 18, 8), 'line-opacity': ['get', 'o'] } }, { id: 'trail', type: 'line', source: 'trail', layout: round, paint: { 'line-color': ['get', 'c'], 'line-width': z(9, 2, 14, 3, 18, 5), 'line-opacity': ['get', 'o'] } },
      { id: 'road-hit', type: 'line', source: 'street', minzoom: 12.5, paint: { 'line-color': '#000', 'line-opacity': 0.001, 'line-width': 18 } },
      { id: 'road-name', type: 'symbol', source: 'street', minzoom: 11.5, filter: ['has', 'n'], layout: { 'symbol-placement': 'line', 'text-field': ['get', 'n'], 'text-font': ['Inter Variable'], 'text-size': z(12, 10, 17, 13), 'text-letter-spacing': 0.02, 'symbol-spacing': 420, 'text-padding': 12 }, paint: { 'text-halo-width': 1.6 } },
      { id: 'mask', type: 'fill', source: 'mask' },
      { id: 'seat-line', type: 'line', source: 'seat', paint: { 'line-width': z(5, 0.5, 8, 1, 11, 1.6) } }, { id: 'state-line', type: 'line', source: 'state', filter: ['==', ['get', 'k'], 'line'], layout: { 'line-join': 'round' }, paint: { 'line-width': z(5, 1.6, 9, 3) } },
      { id: 'dm', type: 'line', source: 'dm', layout: off, paint: { 'line-color': '#9656d1', 'line-width': 2, 'line-dasharray': [2, 2] } },
      { id: 'booth-line', type: 'line', source: 'booth', paint: { 'line-width': z(10, 0.6, 15, 1.6), 'line-dasharray': [3, 2] } }, { id: 'ward-line', type: 'line', source: 'ward', paint: { 'line-width': 1.6 } },
      { id: 'village-line', type: 'line', source: 'village', paint: { 'line-width': z(9, 0.6, 14, 1.4) } }, { id: 'mandal-line', type: 'line', source: 'mandal', paint: { 'line-width': z(8, 1, 14, 2.4) } },
      { id: 'draft', type: 'line', source: 'draft', paint: { 'line-color': '#008362', 'line-width': 2.4, 'line-dasharray': [2, 1.5] } },
      { id: 'ac-glow', type: 'line', source: 'home', layout: { 'line-join': 'round' }, paint: { 'line-color': '#ffb020', 'line-width': z(6, 8, 10, 16, 14, 30), 'line-blur': z(6, 7, 10, 13, 14, 26) } }, { id: 'ac-line', type: 'line', source: 'home', layout: { 'line-join': 'round' }, paint: { 'line-width': z(6, 1.6, 10, 2.8, 14, 4) } },
      { id: 'sel-fill', type: 'fill', source: 'sel', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#235bdc', 'fill-opacity': ['match', ['get', 'k'], 'house', 0.35, 0] } },
      { id: 'sel-glow', type: 'line', source: 'sel', layout: round, paint: { 'line-color': ['match', ['get', 'k'], 'area', '#ffb020', '#ffffff'], 'line-width': ['match', ['get', 'k'], 'area', 18, 8], 'line-blur': ['match', ['get', 'k'], 'area', 14, 0], 'line-opacity': 0.9 } },
      { id: 'sel', type: 'line', source: 'sel', layout: round, paint: { 'line-width': 3.2 } },
      { id: 'edit-fill', type: 'fill', source: 'edit', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#235bdc', 'fill-opacity': 0.15 } }, { id: 'edit-line', type: 'line', source: 'edit', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': '#235bdc', 'line-width': 2.6 } },
      { id: 'edit-mid', type: 'circle', source: 'edit', filter: ['==', ['get', 'k'], 'm'], minzoom: 12, paint: { 'circle-radius': 4, 'circle-color': '#235bdc', 'circle-opacity': 0.55 } },
      { id: 'edit-v', type: 'circle', source: 'edit', filter: ['==', ['get', 'k'], 'v'], paint: { 'circle-radius': z(10, 2.5, 14, 6.5), 'circle-color': '#fff', 'circle-stroke-color': '#235bdc', 'circle-stroke-width': 2.4 } },
      { id: 'issue', type: 'circle', source: 'issue', paint: { 'circle-radius': 9, 'circle-color': '#ffdf3d', 'circle-stroke-color': '#a30f2d', 'circle-stroke-width': 3 } },
    ];
    const gj = (data: GeoJSON.FeatureCollection, extra = {}) => ({ type: 'geojson' as const, data, tolerance: 0.3, ...extra }), B = geo.B;
    this.map = new maplibregl.Map({
      container: el, attributionControl: false, maxPitch: 0, minZoom: 4.5, maxZoom: 20, canvasContextAttributes: { antialias: devicePixelRatio < 2 }, fadeDuration: 0, dragRotate: false, bounds: B.ac.bbox, fitBoundsOptions: { padding: 30 },
      style: { version: 8, sources: {
        sat: { type: 'raster', tiles: [PACKED ? 'pack://sat/{z}/{x}/{y}' : `${abs}sat/{z}/{x}/{y}.webp`], tileSize: 512, minzoom: 7, maxzoom: 13, bounds: box(13) }, dem, hill: { ...dem }, hd: { type: 'raster', tiles: [HD], tileSize: 256, maxzoom: 18 }, osm: { type: 'raster', tiles: [OSM], tileSize: 256, maxzoom: 19 },
        water: gj(FC(geo.ctx.water.map(w => F(w.k === 'p' ? { type: 'MultiPolygon', coordinates: C.decodePoly(w.g) } : { type: 'LineString', coordinates: C.decodeLine(w.g) })))), rail: gj(FC(geo.ctx.rail.map(g => F({ type: 'LineString', coordinates: C.decodeLine(g) })))),
        home: gj(FC([MP(0, geo.poly.ac)])), mask: gj(FC()), state: gj(FC()), dm: gj(FC([MP(0, C.decodePoly(B.datameet))])), ...Object.fromEntries(LV.map(l => [l, gj(FC(geo.poly[l].map((g, i) => MP(i, g))))])),
        street: gj(FC(geo.net.line.map((l, i) => F({ type: 'LineString', coordinates: l }, { c: geo.net.cls[i], ...(geo.net.name[i] && { n: geo.net.name[i] }) }, i)))), seat: gj(FC()), ...Object.fromEntries(['sel', 'edit', 'issue', 'draft', 'trail'].map(k => [k, gj(FC())])),
      }, layers, transition: { duration: 300, delay: 0 } },
    });
    this.map.touchZoomRotate.disableRotation(); this.map.keyboard.disableRotation(); this.map.addControl(new maplibregl.ScaleControl({ maxWidth: 84 }), 'bottom-left');
    // MapLibre keeps the ground height it knew when a move began. If terrain tiles arrive later, the camera ends up inside a hill.
    this.map.on('moveend', () => { if (this.map.getTerrain()) { (this.map as unknown as { _elevationFreeze: boolean })._elevationFreeze = false; this.map.triggerRepaint(); } });
    this.map.on('error', e => { const id = (e as any).sourceId; if (id === 'hd' || id === 'osm') this.onTileError(); else console.warn(e.error?.message ?? e); });
    this.ready = new Promise(res => this.map.once('load', () => { this.apply(); this.wire(); this.makeLabels(); res(); loadPlaces().then(p => { this.places = p as typeof this.places; this.makeLabels(); }); }));
  }

  private src = (id: string) => this.map.getSource(id) as GeoJSONSource;
  private vis(id: string, on: boolean) { if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); }
  private set = (id: string, f: GeoJSON.Feature[]) => this.src(id)?.setData(FC(f));

  private apply() {
    const f = this.flags, s = this.stateOn, a = !s, map = this.base === 'map', photo = this.base === 'sat' || this.base === 'hd', osm = this.base === 'osm', ch = this.choro, k = FLAT[this.light], g = GROUND[this.light], deep = this.deep, P = (id: string, q: string, v: unknown) => this.map.setPaintProperty(id, q, v as any), Z = (...x: unknown[]) => ['interpolate', ['linear'], ['zoom'], ...x];
    const picture = a && !map, plain = !picture; P('bg', 'background-color', plain ? k.land : g.mask);
    // Colours of the state map
    for (const l of STATE) this.vis(l, plain && this.wide); this.vis('state-line', this.wide); this.vis('seat-line', this.wide); this.vis('seat', s);
    P('st-sea', 'fill-color', k.water); P('st-park', 'fill-color', k.park); P('st-water', 'fill-color', k.water); P('st-river', 'line-color', k.water); P('st-road-p', 'line-color', k.road); P('st-road-h', 'line-color', k.main); P('st-road-hc', 'line-color', k.mainEdge); P('st-veil', 'fill-color', k.land); P('st-veil', 'fill-opacity', Z(8, 0.62, 9.5, 0)); P('state-line', 'line-color', photo && a ? '#fff' : k.quiet);
    P('seat-line', 'line-color', s ? k.halo : photo ? '#fff' : k.quiet); P('seat-line', 'line-opacity', s ? 0.9 : Z(8.6, 0.5, 9.4, 0.16)); P('state-line', 'line-opacity', s ? 1 : Z(8.6, 1, 9.4, 0.3));
    // Ground
    this.vis('sat', a && this.base === 'sat'); this.vis('hd', a && this.base === 'hd'); this.vis('osm', a && osm); this.vis('hill', deep && a && this.base === 'sat'); this.vis('ground', a && map); P('ground', 'fill-color', k.land);
    this.vis('water', a && (map || this.base === 'sat')); this.vis('stream', a && (map || this.base === 'sat')); P('water', 'fill-color', map ? k.water : g.water); P('water', 'fill-opacity', map ? 1 : Z(11, 0.35, 14, 0.9)); P('stream', 'line-color', map ? k.water : g.water);
    P('sat', 'raster-brightness-max', g.far[0]); P('sat', 'raster-saturation', g.far[1]); P('sat', 'raster-contrast', g.far[2]); P('sat', 'raster-opacity', Z(13, 1, 15.5, g.near)); P('hd', 'raster-brightness-max', this.light === 'day' ? 1 : 0.7);
    // Streets and buildings
    const roads = a && f.streets && !osm && !ch, tell = a && f.streets && !ch && !['off', 'plain'].includes(this.streetMode); this.vis('road', roads); this.vis('road-case', roads && this.base !== 'hd'); this.vis('road-name', roads && f.labels); this.vis('road-hit', a && f.streets); this.vis('rail', roads); this.vis('rail-t', roads); this.vis('cov', tell); this.vis('cov-case', tell && this.light === 'day');
    P('road', 'line-color', ['match', ['get', 'c'], [0, 1], map ? k.main : g.main, map ? k.road : g.road]); P('road-case', 'line-color', ['match', ['get', 'c'], [0, 1], map ? k.mainEdge : g.edge, map ? k.edge : g.edge]); P('road', 'line-opacity', map ? 1 : photo ? Z(10, 0.5, 15, 0.75) : 1); P('road-case', 'line-opacity', map ? 1 : 0.4); P('rail', 'line-color', map ? k.roofLine : '#9aa0ae'); P('rail-t', 'line-color', map ? k.road : '#e8e8e8');
    P('road-name', 'text-color', photo ? '#fff' : k.quiet); P('road-name', 'text-halo-color', photo ? '#0d1f26' : k.halo);
    const homes = a && f.buildings && !ch && !deep; for (const v of this.loaded.keys()) this.paintVillage(v, homes);
    // Everything outside a person's area stays blank. Those who run the whole seat see the surroundings, lightly faded.
    this.vis('mask', a); const cut = this.area || this.base === 'sat'; P('mask', 'fill-color', cut ? k.blank : photo ? g.mask : k.veil); P('mask', 'fill-opacity', cut ? 1 : photo ? Z(8.2, 0, 9.6, 0.55) : Z(8.2, 0, 9.6, this.light === 'day' ? 0.55 : 0.4));
    // Borders
    const ink = photo && !ch ? '#fff' : k.quiet; for (const l of LV) { const on = a && (f[l] || ch === l); this.vis(l, a && ch === l); this.vis(`${l}-line`, on); P(`${l}-line`, 'line-color', ch === l ? k.halo : l === 'ward' ? '#235bdc' : l === 'booth' ? k.quiet : ink); P(`${l}-line`, 'line-opacity', ch === l ? 1 : l === 'mandal' ? 0.9 : l === 'village' ? 0.45 : 0.8); }
    const line = photo && !ch ? '#ffd27a' : k.line, deepSel = this.sel.mandal !== undefined && a; this.vis('ac-line', f.ac); this.vis('ac-glow', f.ac); P('ac-line', 'line-color', line); P('ac-glow', 'line-opacity', deepSel ? 0.18 : this.light === 'day' && !photo ? 0.62 : 0.55); P('ac-line', 'line-opacity', deepSel ? 0.6 : 1);
    P('sel', 'line-color', ['match', ['get', 'k'], 'area', line, '#235bdc']); this.vis('dm', a && f.datameet); this.vis('draft', a);
    if (this.scene) { this.vis('scene', deep && a); this.scene.show.buildings = deep && a && f.buildings && !ch; this.scene.repaint(); }
    const terrain = deep && a && !ch; if (terrain !== !!this.map.getTerrain()) this.map.setTerrain(terrain ? { source: 'dem', exaggeration: 1.7 } : null); if (deep) this.map.setSky({ 'sky-color': g.sky, 'horizon-color': g.horizon, 'fog-color': g.fog, 'fog-ground-blend': 0.72, 'horizon-fog-blend': 0.7, 'sky-horizon-blend': 0.75, 'atmosphere-blend': 0 });
    this.map.getContainer().classList.toggle('photo', photo && a && !ch); this.arrange();
  }
  setLight(l: Light) { this.light = l; this.scene?.setLight(l, reduced()); this.apply(); }
  setBase(b: Base) { this.base = b; this.apply(); }
  setFlags(f: Partial<LayerFlags>) { Object.assign(this.flags, f); this.apply(); this.loadVisible(); }

  /** Limits the map to some villages. `wide` opens it to both states instead. */
  setScope(area: Set<number> | null, wide: boolean) {
    const { B, poly } = this.geo; this.area = area; this.wide = wide; let rings: C.Ring[], holes: C.Ring[] = [];
    if (area) { const o = C.outline([...area].map(v => poly.village[v])); rings = o.rings; holes = o.holes; this.shape = rings.map(r => [r, ...holes.filter(h => C.inRing(h[0], r))]); this.box = C.bboxOf(this.shape); } else { rings = poly.ac.map(p => p[0]); this.shape = poly.ac; this.box = B.ac.bbox; }
    this.set('home', [MP(0, this.shape)]); this.set('mask', [F({ type: 'Polygon', coordinates: [WORLD, ...rings] }), ...holes.map(h => F({ type: 'Polygon', coordinates: [h] }))]);
    const vs = area ? [...area] : null, whole = vs && B.villages.filter(v => v.m === B.villages[vs[0]].m).length === vs.length && vs.every(v => B.villages[v].m === B.villages[vs[0]].m) ? [B.villages[vs[0]].m] : [], mine: Record<Level, number[] | null> = { mandal: whole && vs ? whole : null, village: vs, ward: vs && B.wards.flatMap((w, i) => (area!.has(w.v) ? [i] : [])), booth: vs && B.booths.flatMap((b, i) => (area!.has(b.v) ? [i] : [])) };
    for (const l of LV) for (const id of [l, `${l}-line`]) this.map.setFilter(id, mine[l] ? ['in', ['id'], ['literal', mine[l]!]] : null);
    this.map.setMaxBounds(wide ? [70, 8, 91, 24] : grow(this.box, area ? 1.4 : 1.1)); this.map.setMinZoom(wide ? 4.5 : 7);
    if (wide && !this.state) loadStateBase().then(b => { this.state = b; const line = (k: string, l: string[]) => l.map(g => F({ type: 'LineString', coordinates: C.decodeLine(g, 4) }, { k })), fill = (k: string, l: string[][]) => l.map(g => F({ type: 'Polygon', coordinates: g.map(r => C.decodeLine(r, 4)) }, { k })), edge = (k: string, l: string[][]) => l.map(g => F({ type: 'LineString', coordinates: C.decodeLine(g[0], 4) }, { k }));
      const lands = [...b.states.AP, ...b.states.TS].map(g => C.decodeLine(g[0], 4)); this.set('state', [F({ type: 'Polygon', coordinates: [WORLD, ...lands] }, { k: 'veil' }), ...fill('sea', b.sea), ...fill('park', b.park), ...fill('water', b.water), ...line('river', b.river), ...line('p', b.roads.p), ...line('h', b.roads.h), ...edge('line', b.states.AP), ...edge('line', b.states.TS)]); this.set('seat', this.geo.seats.map((s, i) => MP(i, C.decodePoly(s.g, 4)))); this.makeLabels(); this.apply(); }).catch(e => { console.warn('state map', e); });
    this.makeLabels(); this.apply(); this.loadVisible();
  }

  // ---- camera ----
  private pad(): Required<maplibregl.PaddingOptions> { const el = this.map.getContainer(), h = el.clientHeight, y = Math.min(54, h * 0.14); return phone() ? { top: y * 0.7, bottom: Math.min(64, h * 0.2), left: 22, right: 56 } : { top: y, bottom: y, left: 64, right: 64 }; }
  private move<T extends object>(o: T, ms: number) { return { ...o, pitch: this.deep ? 56 : 0, bearing: this.deep ? -14 : 0, duration: reduced() ? 0 : ms }; }
  fit(b: C.BBox, maxZoom = 18) { this.last1 = [b, maxZoom]; this.map.resize(); this.map.fitBounds(padBox(b, 0.02), this.move({ padding: this.pad(), maxZoom }, 900)); }
  fly(p: C.LL, zoom = 17.6) { this.map.easeTo(this.move({ center: p, zoom }, 700)); }
  /** Pans only when the point is about to leave the map. */
  keepInView(p: C.LL) { if (this.map.isMoving()) return; const a = this.map.project(p), q = this.pad(), el = this.map.getContainer(); if (a.x < q.left || a.y < q.top || a.x > el.clientWidth - q.right || a.y > el.clientHeight - q.bottom) this.fly(p, Math.max(15.4, this.map.getZoom())); }
  home() { this.fit(this.box, 16); }
  north() { this.map.easeTo({ bearing: 0, duration: 400 }); }
  zoom(d: number) { this.map.easeTo({ zoom: this.map.getZoom() + d, duration: reduced() ? 0 : 260 }); }
  private last1: [C.BBox, number] | null = null;
  /** Returns to whatever was framed last. */
  refit() { if (this.last1) this.fit(...this.last1); else this.home(); }

  // ---- optional 3D view, downloaded the first time it is asked for ----
  async set3D(on: boolean) {
    const m = this.map; if (on && !this.scene) {
      const { Scene3D: S } = await import('./scene.ts'); const s = new S(this.geo.tiles); s.setLight(this.light, true); this.scene = s; this.watchSpeed(); m.addLayer(s, 'edit-mid'); s.setVisits(this.outcome); this.showWall(); s.selectHouse(this.sel.house); s.setTracks(this.lines).then(() => s.setTime(this.at, this.lead)); for (const [v, f] of this.loaded) s.addVillage(v, f).then(() => { if (this.sel.house) s.selectHouse(this.sel.house); });
    }
    this.deep = on; for (const h of [m.dragRotate, m.touchPitch]) if (on) h.enable(); else h.disable(); if (on) m.touchZoomRotate.enableRotation(); else m.touchZoomRotate.disableRotation();
    if (on) m.setMaxPitch(80); this.apply(); this.paintTrails(true); m.easeTo({ ...this.move({}, 800), ...(on && m.getZoom() < 14 && this.sel.mandal === undefined ? { center: this.area ? undefined : HERO, zoom: 15.6 } : {}) }); if (!on) m.once('moveend', () => { if (!this.deep) m.setMaxPitch(0); }); if (!on && reduced()) m.setMaxPitch(0);
  }
  /** Drops trees, shadows and sharpness when 3D frames arrive slowly, so older phones stay smooth. */
  private watchSpeed() {
    const want = new URLSearchParams(location.search).get('q') as Quality | null, set = (q: Quality) => { if (!this.scene) return; this.scene.quality = q; if (q !== 'high') this.map.setPixelRatio(Math.min(devicePixelRatio, (q === 'mid' ? 1.6 : 1) * (phone() ? 1.25 : 1))); this.scene.repaint(); };
    if (want) return set(want); if (phone()) set('mid'); let last = 0, sum = 0, n = 0;
    this.map.on('render', () => { const t = performance.now(), d = t - last; last = t; if (!this.deep || !this.scene || d > 400 || !this.map.isMoving()) return; sum += d; if (++n < 45) return; const avg = sum / n; sum = n = 0; if (avg > 42 && this.scene.quality !== 'low') set(this.scene.quality === 'high' ? 'mid' : 'low'); });
  }
  private wall: C.MultiPoly | null = null;
  private showWall() { const g = this.wall; if (!this.scene) return; if (!g) return void this.scene.curtain(null); const a = Math.sqrt(C.polyArea(g)); this.scene.curtain(g, '#ffb020', Math.max(16, Math.min(420, a * 0.11)), Math.max(12, a / 60)); }

  // ---- selection ----
  select(sel: { mandal?: number; village?: number; ward?: number; booth?: number; street?: number; house?: string }, move = true) {
    const { B, net, poly } = this.geo; let g: GeoJSON.Feature | null = null, b: C.BBox | null = null; this.sel = sel; this.wall = null;
    const mp = (m: C.MultiPoly, box: C.BBox) => { this.wall = m; b = box; g = F({ type: 'MultiPolygon', coordinates: m }, { k: 'area' }); };
    if (sel.house !== undefined) { const h = this.houses.get(sel.house), l = net.line[+sel.house.split(':')[0]]; if (h) g = F(h.f.geometry, { k: 'house' }); if (move) { const p = h ? mid(h.f) : l[l.length >> 1]; this.last1 = [[p[0], p[1], p[0], p[1]], 18.4]; this.fly(p, Math.max(18, this.map.getZoom())); } move = false; }
    else if (sel.street !== undefined) { const l = net.line[sel.street]; g = F({ type: 'LineString', coordinates: l }, { k: 'street' }); b = [Math.min(...l.map(p => p[0])), Math.min(...l.map(p => p[1])), Math.max(...l.map(p => p[0])), Math.max(...l.map(p => p[1]))]; }
    else if (sel.booth !== undefined) mp(poly.booth[sel.booth], B.booths[sel.booth].bbox); else if (sel.ward !== undefined) mp(poly.ward[sel.ward], B.wards[sel.ward].bbox);
    else if (sel.village !== undefined) mp(poly.village[sel.village], B.villages[sel.village].bbox); else if (sel.mandal !== undefined) mp(poly.mandal[sel.mandal], B.mandals[sel.mandal].bbox);
    this.showWall(); this.scene?.selectHouse(sel.house); this.set('sel', g ? [g] : []); this.apply(); if (move) { if (b) this.fit(b); else this.home(); }
  }

  // ---- buildings ----
  private loadVisible() {
    if (this.stateOn || !this.flags.buildings || this.map.getZoom() < 13.4) return;
    const v = this.map.getBounds(), bb: C.BBox = [v.getWest(), v.getSouth(), v.getEast(), v.getNorth()], c = this.map.getCenter(), B = this.geo.B;
    const need = B.villages.map((x, i) => ({ i, x })).filter(({ i, x }) => !this.wanted.has(i) && (!this.area || this.area.has(i)) && C.bboxHit(bb, x.bbox) && this.geo.poly.village[i].some(p => p[0].some(q => q[0] > bb[0] && q[0] < bb[2] && q[1] > bb[1] && q[1] < bb[3]) || C.inRing([c.lng, c.lat], p[0])))
      .sort((a, b) => Math.hypot(a.x.at[0] - c.lng, a.x.at[1] - c.lat) - Math.hypot(b.x.at[0] - c.lng, b.x.at[1] - c.lat)).slice(0, 4);
    for (const { i } of need) { this.wanted.add(i); loadBuildings(i).then(f => this.addVillage(i, f)).catch(e => { this.wanted.delete(i); console.warn('buildings', e); }); }
  }
  private addVillage(v: number, f: GeoJSON.Feature[]) {
    const m = this.map, id = `b${v}`; if (this.loaded.has(v)) return; this.loaded.set(v, f); for (const x of f) this.houses.set(x.properties!.h, { v, f: x });
    m.addSource(id, { type: 'geojson', data: FC(f), tolerance: 0.2 }); m.addLayer({ id, type: 'fill', source: id, minzoom: 13.4, paint: { 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13.4, 0, 14.4, 1] } }, 'top'); m.addLayer({ id: `${id}l`, type: 'line', source: id, minzoom: 15.5, paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 15.5, 0.4, 18, 1.2] } }, 'top');
    for (const x of f) { const r = this.outcome.get(x.properties!.h); if (r) m.setFeatureState({ source: id, id: x.id }, { o: r }); }
    this.paintVillage(v, !this.stateOn && this.flags.buildings && !this.choro && !this.deep); this.scene?.addVillage(v, f); if (this.sel.house && this.houses.get(this.sel.house)?.v === v) this.select(this.sel, false); this.numbers?.();
  }
  private paintVillage(v: number, on: boolean) {
    const k = FLAT[this.light], photo = this.base !== 'map', c = (none: string) => ['match', ['coalesce', ['feature-state', 'o'], ''], 'met', k.met, 'locked', k.locked, 'revisit', k.revisit, none] as any; for (const id of [`b${v}`, `b${v}l`]) this.vis(id, on);
    this.map.setPaintProperty(`b${v}`, 'fill-color', c(photo ? '#ffffff55' : k.roof)); this.map.setPaintProperty(`b${v}l`, 'line-color', photo ? '#ffffffcc' : k.roofLine);
  }
  /** House id to visit outcome. */
  setVisits(m: Map<string, string>) {
    const old = this.outcome; this.outcome = new Map(m); this.scene?.setVisits(m);
    for (const h of new Set([...old.keys(), ...m.keys()])) if (old.get(h) !== m.get(h)) { const x = this.houses.get(h); if (x) this.map.setFeatureState({ source: `b${x.v}`, id: x.f.id }, { o: m.get(h) ?? '' }); }
  }

  // ---- streets ----
  setStreets(mode: StreetMode, cov?: C.Coverage) {
    this.streetMode = mode; this.live.clear(); const { net } = this.geo;
    if (mode === 'coverage' || mode === 'gaps' || mode === 'repeat') for (let e = 0; e < net.n; e++) {
      const f = cov ? C.fraction(net, cov, e) : 0, p = cov?.street.get(e)?.passes ?? 0;
      this.map.setFeatureState({ source: 'street', id: e }, { c: mode === 'gaps' ? (f < C.COVERED ? COV.miss : NONE) : mode === 'repeat' ? (p > 1 ? COV.rep : NONE) : p > 1 ? COV.rep : f >= C.COVERED ? COV.done : f > 0.05 ? COV.part : NONE });
    } else if (mode === 'live') this.map.removeFeatureState({ source: 'street' });
    this.apply();
  }
  liveStreets(on: Map<number, string>) { for (const e of this.live) if (!on.has(e)) { this.map.setFeatureState({ source: 'street', id: e }, { c: NONE }); this.live.delete(e); this.liveC.delete(e); } for (const [e, c] of on) if (this.liveC.get(e) !== c || !this.live.has(e)) { this.map.setFeatureState({ source: 'street', id: e }, { c }); this.live.add(e); this.liveC.set(e, c); } }
  private liveC = new Map<number, string>();
  highlight(ids: number[]) { if (ids.length === this.assigned.length && ids.every((x, i) => x === this.assigned[i])) return; this.assigned = ids; for (const l of ['assign', 'assign-in']) this.map.setFilter(l, ['in', ['id'], ['literal', ids]]); }

  // ---- statistics ----
  /** Colours every area of one level. A null row stays clear. */
  choropleth(level: Level | null, rows: (string | null)[] = []) { this.choro = level; if (level) rows.forEach((c, i) => this.map.setFeatureState({ source: level, id: i }, { c: c ?? NONE })); this.apply(); }
  /** Colours every Assembly seat of both states. */
  stateView(on: boolean, rows: (string | null)[] = []) { const was = this.stateOn; this.stateOn = on; rows.forEach((c, i) => this.map.setFeatureState({ source: 'seat', id: i }, { c: c ?? NONE })); if (on && !was) this.set('sel', []); this.apply(); }
  outlineSeat(i: number) { this.set('sel', i < 0 ? [] : [F({ type: 'MultiPolygon', coordinates: C.decodePoly(this.geo.seats[i].g, 4) }, { k: 'seat' })]); }

  // ---- campaigns ----
  private lines: TrackLine[] = []; private at = 0; private lead = ''; private heads = new Map<string, { m: maplibregl.Marker; el: HTMLElement; on: boolean }>(); private drawn2 = 0;
  /** Draws campaigns as trails with a moving badge each. `playhead` moves everything to one moment. */
  async tracks(list: { id: string; c: string; mode: C.Mode; start: number; fixes: C.Fix[] }[]) {
    this.lines = list.map(({ fixes, ...t }) => ({ ...t, path: C.displayPath(this.geo.net, fixes, t.mode) })).filter(t => t.path.length > 1); const keep = new Set(this.lines.map(l => l.id));
    for (const [k, h] of this.heads) if (!keep.has(k)) { h.m.remove(); this.heads.delete(k); }
    for (const l of this.lines) if (!this.heads.has(l.id)) { const el = document.createElement('div'); el.className = 'head'; el.style.background = l.c; el.innerHTML = ICON[l.mode]; el.setAttribute('aria-hidden', 'true'); this.heads.set(l.id, { el, m: new maplibregl.Marker({ element: el }).setLngLat([l.path[0][0], l.path[0][1]]), on: false }); }
    if (!this.lines.length) this.set('trail', []); await this.scene?.setTracks(this.lines);
  }
  playhead(ms: number, lead = '') { this.at = ms; const same = this.lead === lead; this.lead = lead; if (this.deep) this.scene?.setTime(ms, lead); this.paintTrails(!same); }
  private paintTrails(now = false) {
    for (const l of this.lines) { const h = this.heads.get(l.id); if (!h) continue; const p = poseAt(l, this.at), on = !this.deep && p.on; if (on) { h.m.setLngLat(p.at); if (!h.on) h.m.addTo(this.map); h.el.classList.toggle('lead', l.id === this.lead); h.el.style.opacity = this.lead && l.id !== this.lead ? '.55' : '1'; } else if (h.on) h.m.remove(); h.on = on; }
    const t = performance.now(), wait = 160 - (t - this.drawn2); clearTimeout(this.trailJob); if (!now && wait > 0) { this.trailJob = setTimeout(() => this.paintTrails(true), wait) as unknown as number; return; }
    this.drawn2 = t; this.set('trail', this.deep ? [] : this.lines.flatMap(l => { const c = soFar(l, this.at); return c.length > 1 ? [F({ type: 'LineString', coordinates: c }, { c: l.c, o: this.lead ? (l.id === this.lead ? 1 : 0.2) : 0.75 })] : []; }));
  }
  private trailJob = 0;
  pose(id: string): Pose | null { if (this.deep && this.scene) return this.scene.pose(id); const l = this.lines.find(x => x.id === id); return l ? poseAt(l, this.at) : null; }
  /** Follow camera. Dragging the map lets go of it; `onFree` says so. */
  onFree: () => void = () => {}; private riding = false; private yaw = 0; private rode = 0;
  ride(p: Pose, first: boolean) {
    if (first) { this.riding = true; this.yaw = p.heading; this.rode = performance.now(); this.map.jumpTo(this.deep ? { center: p.at, zoom: phone() ? 18.9 : 19.2, pitch: 73, bearing: this.yaw } : { center: p.at, zoom: 17, bearing: 0, pitch: 0 }); return; } if (!this.riding) return;
    if (!this.deep) return void this.map.jumpTo({ center: p.at }); const d = ((p.heading - this.yaw + 540) % 360) - 180, n = performance.now(); this.yaw = (this.yaw + d * (1 - Math.exp(-(n - this.rode) / 420)) + 360) % 360; this.rode = n; this.map.jumpTo({ center: p.at, bearing: this.yaw });
  }
  unride() { this.riding = false; }
  /** Keeps 3D scenery moving while a replay plays. */
  set playing(on: boolean) { if (this.scene) { this.scene.playing = on && this.deep; this.scene.repaint(); } }

  // ---- boundary editing ----
  private editing: { g: C.MultiPoly; done: (g: C.MultiPoly) => void } | null = null; private drawing: { pts: C.LL[]; done: (g: C.MultiPoly) => void } | null = null;
  startEdit(g: C.MultiPoly, changed: (g: C.MultiPoly) => void) { this.editing = { g: g.map(p => p.map(r => r.map(c => [...c] as C.LL))), done: changed }; this.paintEdit(); }
  startDraw(done: (g: C.MultiPoly) => void) { this.drawing = { pts: [], done }; this.map.getCanvas().style.cursor = 'crosshair'; this.map.doubleClickZoom.disable(); }
  get drawn() { return this.drawing?.pts.length ?? 0; }
  undoDraw() { this.drawing?.pts.pop(); this.paintDraw(); }
  finishDraw() { const d = this.drawing; if (!d || d.pts.length < 3) return; const g: C.MultiPoly = [[[...d.pts, d.pts[0]]]]; this.stopEdit(); d.done(g); }
  stopEdit() { this.editing = this.drawing = null; this.set('edit', []); this.map.getCanvas().style.cursor = ''; this.map.doubleClickZoom.enable(); }
  private paintDraw() { const p = this.drawing?.pts ?? []; this.set('edit', [...(p.length > 1 ? [F({ type: 'Polygon', coordinates: [[...p, p[0]]] })] : []), ...p.map(c => F({ type: 'Point', coordinates: c }, { k: 'v' }))]); }
  private paintEdit() {
    const g = this.editing?.g; if (!g) return; const f = g.map(p => F({ type: 'Polygon', coordinates: p }));
    g.forEach((p, a) => p.forEach((r, b) => r.slice(0, -1).forEach((c, i) => { const n = r[i + 1]; f.push(F({ type: 'Point', coordinates: c }, { k: 'v', a, b, i }), F({ type: 'Point', coordinates: [(c[0] + n[0]) / 2, (c[1] + n[1]) / 2] }, { k: 'm', a, b, i })); }))); this.set('edit', f);
  }
  issues(at: C.LL[]) { this.set('issue', at.map(c => F({ type: 'Point', coordinates: c }))); }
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
      if (this.wide) { const f = this.geo.seats.findIndex(s => C.bboxHit([...p.lngLat, ...p.lngLat] as C.BBox, s.bbox) && C.inPoly(p.lngLat, C.decodePoly(s.g, 4))); if (f >= 0) p.seat = f; }
      if (!this.stateOn && !this.choro) { if (m.getZoom() > 14.5) p.house = this.houseAt(e.point, p.lngLat); if (!p.house) { const s = near(e.point, ['road-hit'], 2)[0]; if (s && m.getZoom() > 13.5) p.street = s.id as number; } }
      this.onPick(p);
    });
    const free = (e: any) => { if (e.originalEvent && this.riding) { this.riding = false; this.onFree(); } }; m.on('dragstart', free); m.on('rotatestart', free);
    let hv = 0; if (matchMedia('(hover:hover)').matches) m.on('mousemove', e => { const n = performance.now(); if (n - hv < 80 || this.drawing || this.editing || m.isMoving()) return; hv = n; m.getCanvas().style.cursor = this.stateOn || (m.getZoom() > 15 && !this.choro && this.houseAt(e.point, [e.lngLat.lng, e.lngLat.lat])) ? 'pointer' : ''; });
    m.on('moveend', () => { this.loadVisible(); this.arrange(); }); this.loadVisible(); m.on('move', () => this.arrange(true)); m.on('resize', () => this.arrange());
  }
  private houseAt(p: maplibregl.Point, g: C.LL): string | undefined {
    if (this.deep && this.scene) { const c = this.map.getContainer(), h = this.scene.pick((p.x / c.clientWidth) * 2 - 1, 1 - (p.y / c.clientHeight) * 2, g); this.scene.hover(h?.i ?? -1); return h?.h; }
    const layers = [...this.loaded.keys()].map(v => `b${v}`); return layers.length ? this.map.queryRenderedFeatures(p, { layers })[0]?.properties.h : undefined;
  }
  onDraw: () => void = () => {};

  // ---- names and pins are HTML, because map text cannot shape Telugu ----
  private lang: 'en' | 'te' = 'en'; private last = 0; private labels: Mark[] = []; private pinned: Mark[] = [];
  setLang(l: 'en' | 'te') { this.lang = l; this.ready.then(() => this.makeLabels()); }
  private mark(el: HTMLElement, o: Omit<Mark, 'el' | 'm' | 'on'>): Mark { return { ...o, el, on: false, m: new maplibregl.Marker({ element: el, opacityWhenCovered: '0.35' }).setLngLat(o.at) }; }
  private makeLabels() {
    this.labels.forEach(l => l.m.remove()); this.labels = []; const { B, poly } = this.geo, te = this.lang === 'te', see = (v: number) => !this.area || this.area.has(v);
    const add = (kind: string, text: string, at: C.LL, min: number, max: number, rank: number, key = '') => { const el = document.createElement('div'); el.className = `lbl lbl-${kind}`; el.textContent = text; el.setAttribute('aria-hidden', 'true'); this.labels.push(this.mark(el, { at, min, max, rank, kind, key, w: text.length * (kind === 'mandal' ? 9.5 : kind === 'town' ? 8 : 7) + 10, h: 20 })); };
    if (!this.area) B.mandals.forEach((x, i) => add('mandal', te ? x.te : x.name, x.at, 9, 11.2, 1000, `m${i}`)); B.villages.forEach((x, i) => { if (see(i)) add('village', te ? x.te : x.name, x.at, 10.4, 15.5, Math.min(900, x.nb / 10), `v${i}`); }); B.wards.forEach((x, i) => { if (see(x.v)) add('ward', te ? `వార్డు ${x.no}` : `Ward ${x.no}`, x.at, 12.8, 17, 5, `w${i}`); });
    this.places.forEach(p => { if (!this.area || [...this.area].some(v => C.inPoly(p.at, poly.village[v]))) add(`place k-${p.k}`, p.n, p.at, 14.6, 30, 3); });
    if (this.wide && this.state) { for (const t of this.state.towns) add('town', te && t.te ? t.te : t.n, t.at, t.p > 9e5 ? 4 : t.p > 3e5 ? 5.6 : t.p > 1.2e5 ? 6.8 : 7.8, C.inPoly(t.at, poly.ac) ? 9 : 12, 200 + t.p / 1e5); this.geo.seats.forEach((s, i) => s.no === B.ac.no && s.s === 'AP' ? 0 : add('seat', s.name, s.at, 8, 10.6, 20, `s${i}`)); }
    this.arrange();
  }
  /** Replaces the buttons on the map. */
  pins(list: Pin[], pick: (key: string) => void = () => {}) {
    this.pinned.forEach(p => p.m.remove()); this.onPin = pick; this.numbers = null;
    this.pinned = list.map((p, i) => {
      const el = document.createElement('button'); el.type = 'button'; el.className = `pin pin-${p.kind} ${p.state ?? ''} ${p.on ? 'on' : ''}`; const pc = p.done === undefined ? '' : `${Math.round(p.done * 100)}%`; el.setAttribute('aria-label', [p.kind === 'home' ? '' : p.n, p.name, pc].filter(Boolean).join(' ') || p.n); if (p.kind === 'home') el.tabIndex = -1;
      el.innerHTML = p.kind === 'ring' ? `<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17.7"/><circle class="d" cx="20" cy="20" r="17.7" pathLength="100" stroke-dasharray="${(p.done ?? 0) * 100} 100"/><circle class="a" cx="20" cy="20" r="17.7" pathLength="100" stroke-dasharray="${(p.again ?? 0) * 100} 100" stroke-dashoffset="${-(p.done ?? 0) * 100}"/></svg>${esc(p.n)}${p.name ? `<span>${esc(p.name)}</span>` : ''}` : p.kind === 'tag' ? `${esc(p.name ?? p.n)}${pc && `<b>${pc}</b>`}` : esc(p.n);
      el.addEventListener('click', e => { e.stopPropagation(); this.onPin(p.key); }); const w = p.kind === 'ring' ? Math.max(48, (p.name?.length ?? 0) * 7 + 14) : p.kind === 'tag' ? (p.name ?? p.n).length * 7 + 60 : 28;
      return this.mark(el, { at: p.at, min: 0, max: 99, rank: 5000 - i + (p.on ? 5000 : 0), kind: 'pin', key: p.label ?? '', w, h: p.kind === 'ring' ? 68 : p.kind === 'tag' ? 32 : 24, pin: p });
    }); this.arrange();
  }
  private numbers: (() => void) | null = null;
  /** Numbers the houses of one street, now and again whenever more buildings arrive. */
  homes(street: number, count: number, chosen: string | undefined, pick: (key: string) => void) {
    const draw = () => { const l: Pin[] = []; for (let i = 0; i < count; i++) { const k = `${street}:${i}`, h = this.houses.get(k); if (h) l.push({ key: k, kind: 'home', at: mid(h.f), n: String(i + 1), state: this.outcome.get(k), on: k === chosen }); } this.pins(l, pick); this.numbers = draw; }; draw();
  }
  /** Marks the pin that matches a row under the pointer. */
  lit(key: string | null) { for (const p of this.pinned) p.el.classList.toggle('lit', p.pin!.key === key); }
  private arrange(throttle = false) {
    const now = performance.now(); if (throttle && now - this.last < 120) return; this.last = now;
    const z = this.map.getZoom(), taken: C.BBox[] = [], c = this.map.getContainer(), W = c.clientWidth, H = c.clientHeight, pinned = new Set(this.pinned.map(p => p.key).filter(Boolean)), free = (b: C.BBox) => !taken.some(t => C.bboxHit(t, b));
    const show = (l: Mark, on: boolean) => { if (on !== l.on) { if (on) l.m.addTo(this.map); else l.m.remove(); l.on = on; } };
    for (const l of [...this.pinned, ...this.labels].sort((a, b) => b.rank - a.rank)) {
      const want = l.pin ? true : this.flags.labels && z >= l.min && z < l.max && !pinned.has(l.key) && (l.kind === 'town' || l.kind === 'seat' ? !this.choro : !this.stateOn && !this.choro && (l.kind !== 'ward' || this.flags.ward)); if (!want) { show(l, false); continue; }
      const p = this.map.project(l.at); if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) { show(l, false); continue; }
      const ring = l.pin?.kind === 'ring', box: C.BBox = [p.x - l.w / 2, p.y - (ring ? 22 : l.h / 2), p.x + l.w / 2, p.y + (ring ? l.h - 22 : l.h / 2)]; let ok = free(box);
      if (ring) { const small: C.BBox = [p.x - 21, p.y - 21, p.x + 21, p.y + 21]; l.el.classList.toggle('small', !ok); if (ok) taken.push(box); else if (free(small)) { ok = true; taken.push(small); } } else if (ok) taken.push(box);
      show(l, ok);
    }
  }
}
const svg = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON: Record<C.Mode, string> = {
  walk: svg('<circle cx="13" cy="4.5" r="1.8" fill="#fff"/><path d="m8 21 3-6-1-6-3 2-1 3m4-5 3 0 2 3 3 1M11 15l4 2 1 4"/>'),
  auto: svg('<path d="M4 16V9c0-3 2-4 5-4h5l5 6v5h-1.500M8.500 16h6M4 11h14M12 5v6"/><circle cx="6.500" cy="17" r="2"/><circle cx="16" cy="17" r="2"/>'),
  car: svg('<path d="M4 16v-4l2-5h12l2 5v4zM4 12h16M7 16v2m10-2v2"/>'),
};
