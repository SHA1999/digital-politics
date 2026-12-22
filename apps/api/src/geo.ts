import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { buildNet, decodePoly, type Boundaries, type MultiPoly, type Net, type StateSeat, type StreetFile } from '@kshetra/core';

export interface SeatGeo { B: Boundaries; net: Net; houses: number[]; poly: Record<'ac' | 'mandal' | 'village' | 'ward' | 'booth', MultiPoly[]> }
export const GEO_DIR = process.env.GEO_DIR ?? fileURLToPath(new URL('../../web/public/data', import.meta.url));
export const readJson = <T,>(f: string, dir = GEO_DIR): T => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const cache = new Map<string, SeatGeo>();
/** Geography bundle for a seat: GEO_DIR/<seat>/ when it exists, else GEO_DIR itself. */
export function seatGeo(seat: string): SeatGeo {
  let g = cache.get(seat);
  if (!g) {
    if (!/^[A-Z]{2}-\d{1,3}$/.test(seat)) throw new Error(`bad seat key ${seat}`);
    const own = join(GEO_DIR, seat), dir = existsSync(own) ? own : GEO_DIR, B = readJson<Boundaries>('boundaries.json', dir), b = B.ac.bbox;
    if (dir === GEO_DIR && seat !== `AP-${B.ac.no}`) throw new Error(`no geography for ${seat}`);
    g = { B, net: buildNet(readJson<StreetFile>('streets.json', dir), [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]), houses: readJson<number[]>('houses_per_street.json', dir), poly: { ac: [decodePoly(B.ac.g)], mandal: B.mandals.map(x => decodePoly(x.g)), village: B.villages.map(x => decodePoly(x.g)), ward: B.wards.map(x => decodePoly(x.g)), booth: B.booths.map(x => decodePoly(x.g)) } };
    cache.set(seat, g);
  }
  return g;
}
export const stateSeats = () => readJson<StateSeat[]>('state.json');
