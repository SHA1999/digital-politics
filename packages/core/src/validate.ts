import pc from 'polygon-clipping';
import { bboxHit, bboxOf, polyArea, ringArea, type LL, type MultiPoly, type Ring } from './geo.ts';

export type IssueCode = 'too_few_points' | 'not_closed' | 'self_intersection' | 'zero_area' | 'out_of_range' | 'swapped_axes' | 'outside_parent' | 'overlap' | 'gap' | 'duplicate_point';
export interface Issue { code: IssueCode; level: 'error' | 'warning'; detail: string; at?: LL; m2?: number; with?: string }

const cross = (a: LL, b: LL, c: LL) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/** First proper crossing between non-adjacent edges, or null. */
export function selfIntersection(r: Ring): LL | null {
  const n = r.length - 1;
  const idx = [...Array(n).keys()].sort((a, b) => Math.min(r[a][0], r[a + 1][0]) - Math.min(r[b][0], r[b + 1][0]));
  for (let i = 0; i < n; i++) {
    const a = idx[i], p = r[a], q = r[a + 1], right = Math.max(p[0], q[0]);
    for (let j = i + 1; j < n; j++) {
      const b = idx[j], s = r[b], t = r[b + 1];
      if (Math.min(s[0], t[0]) > right) break;
      if (Math.abs(a - b) === 1 || Math.abs(a - b) === n - 1) continue;
      const d1 = cross(p, q, s), d2 = cross(p, q, t), d3 = cross(s, t, p), d4 = cross(s, t, q);
      if (d1 * d2 < 0 && d3 * d4 < 0) { const k = d1 / (d1 - d2); return [s[0] + (t[0] - s[0]) * k, s[1] + (t[1] - s[1]) * k]; }
    }
  }
  return null;
}

export interface ValidateContext { parent?: MultiPoly; siblings?: { name: string; g: MultiPoly }[]; toleranceM2?: number }
/** Checks one boundary: ring structure, coordinates, containment in its parent and overlap with neighbours. */
export function validateBoundary(m: MultiPoly, ctx: ValidateContext = {}): Issue[] {
  const out: Issue[] = [], tol = ctx.toleranceM2 ?? 500;
  if (!m.length) return [{ code: 'too_few_points', level: 'error', detail: 'The boundary has no polygon' }];
  for (const poly of m) for (const r of poly) {
    if (r.length < 4) { out.push({ code: 'too_few_points', level: 'error', detail: `Ring has ${r.length} points; a closed ring needs at least 4`, at: r[0] }); continue; }
    const a = r[0], z = r[r.length - 1];
    if (a[0] !== z[0] || a[1] !== z[1]) out.push({ code: 'not_closed', level: 'error', detail: 'First and last points differ', at: a });
    const bad = r.find(c => !(Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90));
    if (bad) { out.push({ code: 'out_of_range', level: 'error', detail: 'Coordinates are not longitude/latitude (WGS 84)', at: bad }); continue; }
    if (a[0] > 6 && a[0] < 38 && a[1] > 68 && a[1] < 98) out.push({ code: 'swapped_axes', level: 'error', detail: 'Latitude and longitude look swapped for India', at: a });
    const dup = r.findIndex((c, i) => i > 0 && c[0] === r[i - 1][0] && c[1] === r[i - 1][1]);
    if (dup > 0) out.push({ code: 'duplicate_point', level: 'warning', detail: 'Two consecutive points are identical', at: r[dup] });
    const x = selfIntersection(r); if (x) out.push({ code: 'self_intersection', level: 'error', detail: 'The boundary crosses itself', at: x });
    if (Math.abs(ringArea(r)) < 1) out.push({ code: 'zero_area', level: 'error', detail: 'The ring encloses no area', at: a });
  }
  if (out.some(i => i.level === 'error')) return out;
  if (ctx.parent) {
    const d = pc.difference(m as never, ctx.parent as never) as unknown as MultiPoly, a = polyArea(d);
    if (a > tol) out.push({ code: 'outside_parent', level: 'error', detail: `${fmt(a)} lies outside the parent boundary`, at: d[0]?.[0]?.[0], m2: a });
  }
  const bb = bboxOf(m);
  for (const s of ctx.siblings ?? []) {
    if (!bboxHit(bb, bboxOf(s.g))) continue;
    const d = pc.intersection(m as never, s.g as never) as unknown as MultiPoly, a = polyArea(d);
    if (a > tol) out.push({ code: 'overlap', level: 'warning', detail: `Overlaps ${s.name} by ${fmt(a)}`, at: d[0]?.[0]?.[0], m2: a, with: s.name });
  }
  return out;
}
/** Parts of the parent not covered by any child. */
export function findGaps(parent: MultiPoly, children: MultiPoly[], toleranceM2 = 2000): Issue[] {
  const d = pc.difference(parent as never, ...(children as never[])) as unknown as MultiPoly;
  return d.map(p => ({ p, a: polyArea([p]) })).filter(x => x.a > toleranceM2).sort((x, y) => y.a - x.a)
    .map(({ p, a }) => ({ code: 'gap' as const, level: 'warning' as const, detail: `${fmt(a)} belongs to no unit`, at: p[0][0], m2: a }));
}
const fmt = (m2: number) => (m2 >= 1e5 ? `${(m2 / 1e6).toFixed(2)} km²` : `${Math.round(m2).toLocaleString('en-IN')} m²`);

export interface Imported { name: string; g: MultiPoly }
/** Reads polygons from GeoJSON, KML or WKT text. Throws an Error with a readable message when it cannot. */
export function parseBoundaryFile(text: string): Imported[] {
  const t = text.trim();
  if (t.startsWith('{')) {
    let j; try { j = JSON.parse(t); } catch { throw new Error('The file is not valid JSON'); }
    const feats = j.type === 'FeatureCollection' ? j.features : j.type === 'Feature' ? [j] : [{ geometry: j, properties: {} }];
    const out = feats.flatMap((f: any, i: number) => {
      const g = f?.geometry; if (!g) return [];
      const name = String(f.properties?.name ?? f.properties?.NAME ?? f.properties?.AC_NAME ?? `Shape ${i + 1}`);
      const strip = (r: number[][]) => r.map(c => [Number(c[0]), Number(c[1])] as LL);
      if (g.type === 'Polygon') return [{ name, g: [g.coordinates.map(strip)] }];
      if (g.type === 'MultiPolygon') return [{ name, g: g.coordinates.map((p: number[][][]) => p.map(strip)) }];
      return [];
    });
    if (!out.length) throw new Error('No Polygon or MultiPolygon found in the GeoJSON');
    return out;
  }
  if (/<kml|<Placemark/i.test(t)) {
    const coords = (s: string) => s.trim().split(/\s+/).map(c => c.split(',').slice(0, 2).map(Number) as LL);
    const out = [...t.matchAll(/<Placemark[\s\S]*?<\/Placemark>/gi)].flatMap((p, i) => {
      const polys = [...p[0].matchAll(/<Polygon[\s\S]*?<\/Polygon>/gi)].map(q => [...q[0].matchAll(/<coordinates>([\s\S]*?)<\/coordinates>/gi)].map(c => coords(c[1])));
      return polys.length ? [{ name: p[0].match(/<name>\s*(?:<!\[CDATA\[)?([^<\]]*)/i)?.[1]?.trim() || `Shape ${i + 1}`, g: polys }] : [];
    });
    if (!out.length) throw new Error('No polygons found in the KML');
    return out;
  }
  const w = t.match(/^(?:SRID=4326;)?\s*(MULTI)?POLYGON\s*(\(.*\))\s*$/is);
  if (w) {
    const body = w[2].replace(/(-?[\d.]+(?:e-?\d+)?)\s+(-?[\d.]+(?:e-?\d+)?)(?:\s+-?[\d.]+)?/gi, '[$1,$2]').replace(/\(/g, '[').replace(/\)/g, ']');
    const g = JSON.parse(body); return [{ name: 'Shape 1', g: w[1] ? g : [g] }];
  }
  throw new Error('Use GeoJSON, KML or WKT. Shapefiles can be converted with the pipeline script');
}
export const toGeoJSON = (name: string, g: MultiPoly, props: Record<string, unknown> = {}) => ({ type: 'Feature' as const, properties: { name, ...props }, geometry: { type: 'MultiPolygon' as const, coordinates: g } });
