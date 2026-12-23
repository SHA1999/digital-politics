import { buildNet, decodeLine, decodePoly, type Boundaries, type BBox, type MultiPoly, type Net, type StateSeat, type StreetFile } from '@kshetra/core';

import { packName } from './packs.ts';

export const BASE = import.meta.env.BASE_URL.replace(/\/$/, '') || '.';
const get = async <T,>(f: string): Promise<T> => { const r = await fetch(`${BASE}/data/${f}`); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.json(); };

export const PACKED = import.meta.env.VITE_PACKED === '1';
const packs = new Map<string, Promise<Record<string, any>>>();
const pack = (n: string) => { let p = packs.get(n); if (!p) { packs.set(n, (p = get<Record<string, any>>(`p/${n}.json`))); p.catch(() => packs.delete(n)); } return p; };
/** Tile bytes from a packed build. The URL looks like pack://sat/13/5861/3758. */
export async function packedTile(url: string): Promise<{ data: ArrayBuffer }> {
  const [kind, z, x, y] = url.slice(7).split('/'), t = (await pack(packName(kind as 'sat', +z, +x)))[`${z}/${x}/${y}`]; if (!t) throw new Error(`no tile ${url}`);
  return { data: Uint8Array.from(atob(t), c => c.charCodeAt(0)).buffer };
}

export interface Geo { B: Boundaries; net: Net; houses: number[]; seats: StateSeat[]; ctx: { water: { n: string | null; k: 'p' | 'l'; g: any }[]; rail: string[] }; tiles: Record<string, [number, number, number, number]>; poly: { mandal: MultiPoly[]; village: MultiPoly[]; ward: MultiPoly[]; booth: MultiPoly[]; ac: MultiPoly }; streetsOf: number[][] }
export async function loadGeo(step: (f: number) => void): Promise<Geo> {
  const files = ['boundaries.json', 'streets.json', 'houses_per_street.json', 'state.json', 'context.json', 'tiles.json']; let n = 0;
  const [B, SF, houses, seats, ctx, tiles] = (await Promise.all(files.map(f => get<any>(f).then(x => (step(++n / files.length), x))))) as [Boundaries, StreetFile, number[], StateSeat[], Geo['ctx'], Geo['tiles']];
  const net = buildNet(SF, [(B.ac.bbox[0] + B.ac.bbox[2]) / 2, (B.ac.bbox[1] + B.ac.bbox[3]) / 2]), streetsOf: number[][] = B.booths.map(() => []);
  net.booth.forEach((b, e) => streetsOf[b].push(e));
  return { B, net, houses, seats, ctx, tiles, streetsOf, poly: { mandal: B.mandals.map(x => decodePoly(x.g)), village: B.villages.map(x => decodePoly(x.g)), ward: B.wards.map(x => decodePoly(x.g)), booth: B.booths.map(x => decodePoly(x.g)), ac: decodePoly(B.ac.g) } };
}

export interface Buildings { s: number[]; q: number[]; b: number[]; a: number[]; g: string[] }
/** Mostly one or two storeys, as in small Andhra towns; larger plots go higher. */
const storeys = (m2: number, r: number) => (m2 < 28 ? 1 : m2 < 70 ? (r < 58 ? 1 : 2) : m2 < 160 ? (r < 34 ? 1 : r < 84 ? 2 : 3) : m2 < 420 ? (r < 30 ? 2 : r < 74 ? 3 : 4) : r < 50 ? 2 : 3);
const cache = new Map<number, Promise<GeoJSON.Feature[]>>();
/** Footprints for one village. Heights are estimated from footprint size, because no source gives them. */
export function loadBuildings(v: number): Promise<GeoJSON.Feature[]> {
  let p = cache.get(v);
  if (!p) {
    p = (PACKED ? pack(packName('b', 0, v)).then(x => x[v] as Buildings) : get<Buildings>(`b/${v}.json`)).then(d => d.g.map((g, i) => {
      const r = decodeLine(g, 6); r.push(r[0]);
      return { type: 'Feature', id: v * 100000 + i, properties: { h: `${d.s[i]}:${d.q[i]}`, s: d.s[i], a: d.a[i], z: storeys(d.a[i], (i * 7919) % 100) * 3.1 + 0.5 }, geometry: { type: 'Polygon', coordinates: [r] } } as GeoJSON.Feature;
    }));
    p.catch(() => cache.delete(v)); cache.set(v, p);
  }
  return p;
}
let trees: Promise<string[]> | undefined;
/** Illustrative trees for one village; see pipeline/build_scene.py. */
export const loadTrees = async (v: number) => { trees ??= get<string[]>('trees.json').catch(() => { trees = undefined; return []; }); const t = (await trees)[v]; return t ? decodeLine(t) : []; };
export const loadPlaces = () => get<{ n: string; k: string; at: [number, number] }[]>('places.json').catch(() => []);
export const padBox = (b: BBox, f = 0.08): BBox => { const x = (b[2] - b[0]) * f, y = (b[3] - b[1]) * f; return [b[0] - x, b[1] - y, b[2] + x, b[3] + y]; };

export interface StateBase { roads: { h: string[]; p: string[] }; water: string[][]; river: string[]; sea: string[][]; park: string[][]; towns: { n: string; te: string; p: number; at: [number, number] }[]; states: Record<'AP' | 'TS', string[][]> }
/** Highways, rivers, coast and towns of both states. Fetched only for people who may look beyond their constituency. */
export const loadStateBase = () => get<StateBase>('state_base.json');
