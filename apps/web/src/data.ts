import { buildNet, decodeLine, decodePoly, type Boundaries, type BBox, type MultiPoly, type Net, type StateSeat, type StreetFile } from '@kshetra/core';

export const BASE = import.meta.env.BASE_URL.replace(/\/$/, '') || '.';
const get = async <T,>(f: string): Promise<T> => { const r = await fetch(`${BASE}/data/${f}`); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.json(); };

export interface Geo { B: Boundaries; net: Net; houses: number[]; seats: StateSeat[]; ctx: { water: { n: string | null; k: 'p' | 'l'; g: any }[]; rail: string[] }; tiles: Record<string, [number, number, number, number]>; poly: { mandal: MultiPoly[]; village: MultiPoly[]; ward: MultiPoly[]; booth: MultiPoly[]; ac: MultiPoly }; streetsOf: number[][] }
export async function loadGeo(step: (f: number) => void): Promise<Geo> {
  const files = ['boundaries.json', 'streets.json', 'houses_per_street.json', 'state.json', 'context.json', 'tiles.json']; let n = 0;
  const [B, SF, houses, seats, ctx, tiles] = (await Promise.all(files.map(f => get<any>(f).then(x => (step(++n / files.length), x))))) as [Boundaries, StreetFile, number[], StateSeat[], Geo['ctx'], Geo['tiles']];
  const net = buildNet(SF, [(B.ac.bbox[0] + B.ac.bbox[2]) / 2, (B.ac.bbox[1] + B.ac.bbox[3]) / 2]), streetsOf: number[][] = B.booths.map(() => []);
  net.booth.forEach((b, e) => streetsOf[b].push(e));
  return { B, net, houses, seats, ctx, tiles, streetsOf, poly: { mandal: B.mandals.map(x => decodePoly(x.g)), village: B.villages.map(x => decodePoly(x.g)), ward: B.wards.map(x => decodePoly(x.g)), booth: B.booths.map(x => decodePoly(x.g)), ac: decodePoly(B.ac.g) } };
}

export interface Buildings { s: number[]; q: number[]; b: number[]; a: number[]; g: string[] }
const cache = new Map<number, Promise<GeoJSON.Feature[]>>();
/** Footprints for one village. Heights are estimated from footprint size, because no source gives them. */
export function loadBuildings(v: number): Promise<GeoJSON.Feature[]> {
  let p = cache.get(v);
  if (!p) {
    p = get<Buildings>(`b/${v}.json`).then(d => d.g.map((g, i) => {
      const r = decodeLine(g, 6); r.push(r[0]);
      return { type: 'Feature', id: v * 100000 + i, properties: { h: `${d.s[i]}:${d.q[i]}`, s: d.s[i], a: d.a[i], z: Math.round((3 + Math.min(7, Math.sqrt(d.a[i]) / 4) + ((i * 7919) % 10) / 8) * 10) / 10 }, geometry: { type: 'Polygon', coordinates: [r] } } as GeoJSON.Feature;
    }));
    p.catch(() => cache.delete(v)); cache.set(v, p);
  }
  return p;
}
export const padBox = (b: BBox, f = 0.08): BBox => { const x = (b[2] - b[0]) * f, y = (b[3] - b[1]) * f; return [b[0] - x, b[1] - y, b[2] + x, b[3] + y]; };
