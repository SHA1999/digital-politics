import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import * as C from '../src/index.ts';

const D = new URL('../../../apps/web/public/data/', import.meta.url);
const load = (f: string) => JSON.parse(readFileSync(new URL(f, D), 'utf8'));
const B: C.Boundaries = load('boundaries.json'), SF: C.StreetFile = load('streets.json'), H: number[] = load('houses_per_street.json');
const net = C.buildNet(SF, B.booths[0].at);
const sq = (x: number, y: number, s: number): C.MultiPoly => [[[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]]];

describe('Dharmavaram geography', () => {
  it('is AC 160 with its four mandals and 54 village polygons', () => {
    expect(B.ac.no).toBe(160); expect(B.mandals.map(m => m.name).sort()).toEqual(['Bathalapalle', 'Dharmavaram', 'Mudigubba', 'Tadimarri']); expect(B.villages).toHaveLength(54);
  });
  it('villages add up to the constituency area', () => {
    const v = B.villages.reduce((s, x) => s + C.polyArea(C.decodePoly(x.g)), 0) / 1e6, a = C.polyArea(C.decodePoly(B.ac.g)) / 1e6;
    expect(Math.abs(v - a) / a).toBeLessThan(0.002); expect(Math.abs(a - B.ac.km2) / a).toBeLessThan(0.01);
  });
  it('draws one outline around touching villages', () => {
    const vs = B.villages.map(v => C.decodePoly(v.g)), all = C.outline(vs), area = (r: C.Ring) => C.polyArea([[r]]), sum = (o: { rings: C.Ring[]; holes: C.Ring[] }) => (o.rings.reduce((a, r) => a + area(r), 0) - o.holes.reduce((a, r) => a + area(r), 0)) / 1e6;
    expect(sum(all) / B.ac.km2).toBeCloseTo(1, 2); expect(all.rings.length).toBeLessThan(5);
    B.mandals.forEach((m, i) => expect(sum(C.outline(vs.filter((_, k) => B.villages[k].m === i))) / m.km2).toBeCloseTo(1, 2)); expect(C.outline([vs[3]]).rings).toHaveLength(vs[3].length);
  });
  it('every booth lies inside its own village', () => { for (const b of B.booths) expect(C.inPoly(b.at, C.decodePoly(B.villages[b.v].g))).toBe(true); });
  it('marks every ward and booth as synthetic', () => { expect([...B.wards, ...B.booths].every(x => x.syn === 1)).toBe(true); });
});

describe('coverage engine', () => {
  const r = C.rng(7), start = SF.b.findIndex(b => B.booths[b].w >= 0);
  const route = C.planRoute(net, start, 4000, new Uint16Array(net.n), () => true, r);
  const truth = new Set(route.map(s => s.e)), fixes = C.simulateGps(net, route, 'walk', r);
  const track: C.Track = { id: 't', date: '2026-01-01', member: 'm', mode: 'walk', start: 0, fixes };
  const cov = C.computeCoverage(net, [track]), found = new Set([...cov.street.keys()].filter(e => C.fraction(net, cov, e) >= C.COVERED));
  const km = (s: Iterable<number>) => [...s].reduce((a, e) => a + net.len[e], 0);
  it('recovers walked streets from noisy GPS', () => {
    const hit = [...found].filter(e => truth.has(e));
    expect(km(hit) / km(truth)).toBeGreaterThan(0.9); expect(km(hit) / km(found)).toBeGreaterThan(0.9);
  });
  it('draws the route on street centre lines, in time order', () => {
    const p = C.displayPath(net, fixes, 'walk'); expect(p.length).toBeGreaterThan(fixes.length * 0.9); expect(p.every((q, i) => !i || q[2] >= p[i - 1][2])).toBe(true);
    const near = p.filter(q => route.some(s => net.line[s.e].some((c, i, l) => i > 0 && C.haversine(l[i - 1], q) + C.haversine(q, c) - C.haversine(l[i - 1], c) < 1.5))); expect(near.length / p.length).toBeGreaterThan(0.9);
  });
  it('measures distance within 10% despite jitter and wild jumps', () => { const d = route.reduce((a, s) => a + net.len[s.e], 0); expect(Math.abs(C.travelled(fixes, 'walk') - d) / d).toBeLessThan(0.1); });
  it('walking the route again adds passes, not coverage', () => {
    const c2 = C.computeCoverage(net, [track, { ...track, id: 't2', date: '2026-01-02' }]), a = C.summarise(net, cov), b = C.summarise(net, c2);
    expect(b.coveredKm).toBeCloseTo(a.coveredKm, 5); expect(b.repeatedKm).toBeGreaterThan(a.repeatedKm + a.coveredKm * 0.8); expect(c2.travelled).toBeCloseTo(2 * cov.travelled, 3);
  });
  it('standing still covers no distance', () => { const p = net.line[start][0]; expect(C.travelled(Array.from({ length: 100 }, (_, i): C.Fix => [p[0] + (i % 2) * 2e-5, p[1], i * 5, 8]), 'walk')).toBe(0); });
  it('ignores fixes with poor accuracy and handles empty tracks', () => { expect(C.cleanFixes([[78, 14, 0, 500]], 'walk')).toEqual([]); expect(C.computeCoverage(net, [{ ...track, fixes: [] }]).travelled).toBe(0); });
  it('merges overlapping spans', () => expect(C.mergeSpans([[50, 80], [0, 30], [20, 40]])).toEqual([[0, 40], [50, 80]]));
});

describe('boundary validation and import', () => {
  it('accepts every bundled village', () => { const p = C.decodePoly(B.ac.g); for (const v of B.villages) expect(C.validateBoundary(C.decodePoly(v.g), { parent: p, toleranceM2: 5000 }).filter(i => i.level === 'error')).toEqual([]); });
  it('finds a bow-tie, an open ring and swapped axes', () => {
    const codes = (m: C.MultiPoly) => C.validateBoundary(m).map(i => i.code);
    expect(codes([[[[77, 14], [78, 15], [78, 14], [77, 15], [77, 14]]]])).toContain('self_intersection');
    expect(codes([[[[77, 14], [78, 14], [78, 15], [77, 15]]]])).toContain('not_closed'); expect(codes(sq(14, 77, 0.1))).toContain('swapped_axes');
  });
  it('reports overlap, overflow and gaps with sizes', () => {
    const i = C.validateBoundary(sq(77, 14, 0.02), { parent: sq(77, 14, 0.01), siblings: [{ name: 'N', g: sq(77.015, 14, 0.01) }] });
    expect(i.map(x => x.code)).toEqual(['outside_parent', 'overlap']); expect(i[1].m2).toBeGreaterThan(5e5);
    expect(C.findGaps(sq(77, 14, 0.02), [sq(77, 14, 0.01)])).toHaveLength(1);
  });
  it('reads GeoJSON, KML and WKT to the same shape', () => {
    const g = sq(77, 14, 1), ring = g[0][0];
    const k = `<kml><Placemark><name>A</name><Polygon><outerBoundaryIs><LinearRing><coordinates>${ring.map(c => c.join(',') + ',0').join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></kml>`;
    expect(C.parseBoundaryFile(JSON.stringify(C.toGeoJSON('A', g)))).toEqual([{ name: 'A', g }]); expect(C.parseBoundaryFile(k)).toEqual([{ name: 'A', g }]);
    expect(C.parseBoundaryFile(`POLYGON((${ring.map(c => c.join(' ')).join(', ')}))`)[0].g).toEqual(g); expect(() => C.parseBoundaryFile('hello')).toThrow(/GeoJSON, KML or WKT/);
  });
});

describe('elections', () => {
  const polls = C.seedPolls(B), m = (i: number) => B.villages[B.booths[i].v].m;
  it('never records more votes than electors', () => { for (const p of polls) for (const b of p.booths) { const n = b.votes.reduce((a, x) => a + x, 0); expect(n).toBeLessThanOrEqual(b.electors); expect(Math.min(...b.votes)).toBeGreaterThanOrEqual(0); } });
  it('withholds tiny or unanimous booths', () => { expect(C.aggregate([{ electors: 90, votes: [40, 20, 0, 0, 0] }])).toMatchObject({ suppressed: true, votes: [], share: [] }); expect(C.aggregate([{ electors: 900, votes: [500, 0, 0, 0, 0] }]).suppressed).toBe(true); });
  it('a zero scenario changes nothing; a swing moves share', () => {
    expect(C.applyScenario(polls[2], m, C.NO_CHANGE)).toEqual(polls[2].booths);
    const a = C.aggregate(polls[2].booths), b = C.aggregate(C.applyScenario(polls[2], m, { swing: [3, -3, 0], turnout: { all: 0, mandal: {} } })); expect(b.share[0] - a.share[0]).toBeCloseTo(0.03, 2); expect(b.polled).toBe(a.polled);
  });
  it('turnout is capped at the electorate and applies per mandal', () => {
    const x = C.applyScenario(polls[2], m, { swing: [0, 0, 0], turnout: { all: 0, mandal: { 1: 60 } } }); x.forEach((b, i) => { const n = b.votes.reduce((p, c) => p + c, 0); expect(n).toBeLessThanOrEqual(b.electors); if (m(i) !== 1) expect(b).toEqual(polls[2].booths[i]); else expect(n).toBe(b.electors); });
  });
});

describe('sync, access and audit', () => {
  const members = C.seedMembers(B), w = members.find(x => x.role === 'worker')!, base = { device: 'd', actor: w.id };
  const a: C.Assignment = { id: 'a1', date: '2026-01-01', member: w.id, booth: w.booths[0], streets: [1], mode: 'walk', status: 'pending', note: '', by: 'u-mgr', at: 1, statusAt: 1 };
  const ops: C.Op[] = [{ ...base, id: '1', at: 1, type: 'assignment.create', data: a }, { ...base, id: '2', at: 5, type: 'assignment.status', data: { id: 'a1', status: 'active' } }, { ...base, id: '3', at: 9, type: 'assignment.status', data: { id: 'a1', status: 'done' } }, { ...base, id: '4', at: 9, type: 'assignment.status', data: { id: 'a1', status: 'pending' } }];
  it('converges in any order, and replays are harmless', () => {
    const perms = (x: C.Op[]): C.Op[][] => (x.length < 2 ? [x] : x.flatMap((o, i) => perms([...x.slice(0, i), ...x.slice(i + 1)]).map(p => [o, ...p])));
    const res = perms(ops).map(p => { const s = C.emptyShared(); [...p, ...p].forEach(o => C.applyOp(s, o)); return JSON.stringify(s.assignments); }); expect(new Set(res).size).toBe(1); expect(JSON.parse(res[0]).a1.status).toBe('pending');
  });
  it('keeps workers inside their own area and identity', () => {
    const v = (booth: number, member = w.id): C.Op => ({ ...base, id: 'v', at: 1, type: 'visit.add', data: { id: 'v', house: '1:1', street: 1, booth, member, at: 1, outcome: 'met' } }), other = B.booths.findIndex(x => !w.booths.some(k => B.booths[k].v === x.v)), s = C.emptyShared();
    expect(C.refuse(v(w.booths[0]), w, B, s)).toBeNull(); expect(C.refuse(v(other), w, B, s)).toMatch(/outside/); expect(C.refuse(v(w.booths[0], 'x'), w, B, s)).toMatch(/visitor/); expect(C.refuse(ops[0], w, B, s)).toMatch(/may not/); expect(C.refuse({ ...ops[1], actor: 'x' }, w, B, s)).toMatch(/actor/);
  });
  it('gives a field worker a village or a mandal, and nothing outside it', () => {
    const boss = members.find(x => x.role === 'state_admin')!, village = B.villages.findIndex(v => v.m === 1), area = (d: C.Area, actor = boss.id, name = C.areaName(d, B), member = w.id, at = 1): C.Op => ({ device: 'd', actor, id: `${actor}${at}`, at, type: 'member.area', data: { ...d, member, name } }), s = C.emptyShared(), co = (i: number) => members.find(x => x.id === `u-co${i}`)!;
    const one = { mandal: 1, village }, all = { mandal: 1, village: -1 };
    expect(C.refuse(area(one), boss, B, s, members)).toBeNull(); expect(C.refuse(area(one, w.id), w, B, s, members)).toMatch(/may not/); expect(C.refuse(area({ mandal: 0, village }, boss.id, 'x'), boss, B, s, members)).toMatch(/no such/); expect(C.refuse(area(one, boss.id, 'x'), boss, B, s, members)).toMatch(/no such/);
    expect(C.refuse(area(one, 'u-co1'), co(1), B, s, members)).toMatch(/outside your mandal/); expect(C.refuse(area(all, boss.id, undefined, 'u-mgr'), boss, B, s, members)).toMatch(/only a field worker/);
    const get = () => C.withAreas(members, s.areas, B).find(x => x.id === w.id)!; C.applyOp(s, area(all, boss.id, undefined, w.id, 5)); C.applyOp(s, area(one, boss.id, undefined, w.id, 3)); expect(C.areaVillages(get(), B)).toEqual(C.areaVillages(co(1), B));
    C.applyOp(s, area(one, boss.id, undefined, w.id, 9)); expect([...C.areaVillages(get(), B)!]).toEqual([village]); const ok = C.boothScope(get(), B); B.booths.forEach((x, i) => expect(ok(i)).toBe(x.v === village));
  });
  it('every booth has exactly one worker', () => { const all = members.flatMap(x => x.booths).sort((x, y) => x - y); expect(all).toEqual(B.booths.map((_, i) => i)); });
  it('detects tampering with the activity history', () => { const log: C.AuditEntry[] = []; for (let i = 0; i < 5; i++) C.appendAudit(log, { at: i, actor: 'u', action: 'x', target: `${i}` }); expect(C.verifyAudit(log)).toBe(-1); log[2] = { ...log[2], target: 'changed' }; expect(C.verifyAudit(log)).toBe(2); });
  it('sha256 matches node', () => { for (const s of ['', 'abc', 'ధర్మవరం'.repeat(40)]) expect(C.sha256(s)).toBe(createHash('sha256').update(s).digest('hex')); });
});

describe('synthetic campaign and planning', () => {
  const members = C.seedMembers(B), t0 = performance.now(), days = [...C.seedDays(B, net, H, members, '2026-12-22')], t1 = performance.now(), tracks = days.flatMap(d => d.tracks), cov = C.computeCoverage(net, tracks), t2 = performance.now(), s = C.summarise(net, cov), visits = days.flatMap(d => d.visits);
  it('is deterministic and leaves real gaps and repeats', () => {
    console.log({ genMs: t1 - t0, covMs: t2 - t1, tracks: tracks.length, fixes: tracks.reduce((a, t) => a + t.fixes.length, 0), km: cov.travelled / 1000, pct: s.pct, missed: s.missed.length, repKm: s.repeatedKm, visits: visits.length });
    expect([...C.seedDays(B, net, H, members, '2026-12-22')][3].tracks[0]).toEqual(days[3].tracks[0]); expect(s.pct).toBeGreaterThan(0.2); expect(s.pct).toBeLessThan(0.85); expect(s.repeatedKm).toBeGreaterThan(10);
  });
  it('visits point at real buildings and are not implied by coverage', () => { for (const v of visits) { const [e, q] = v.house.split(':').map(Number); expect(q).toBeLessThan(H[e]); } expect(new Set(visits.map(v => v.house)).size).toBe(visits.length); expect([...cov.street.keys()].some(e => H[e] > 0 && !visits.some(v => v.street === e))).toBe(true); });
  it("suggests tomorrow's work only from missed streets, one task each, inside own booths", () => {
    const gaps = C.boothGaps(net, cov, H, visits, B.booths.length), plan = C.suggestPlan(B, net, gaps, members, H, [], '2026-12-23', 'u-mgr', 0), miss = new Set(s.missed); expect(plan.length).toBeGreaterThan(10); expect(new Set(plan.map(p => p.member)).size).toBe(plan.length);
    for (const p of plan) { expect(members.find(m => m.id === p.member)!.booths).toContain(p.booth); expect(p.streets.every(e => miss.has(e) && net.booth[e] === p.booth)).toBe(true); }
  });
});

describe('boundary publishing', () => {
  it('publishes only the draft that was named', () => {
    const s = C.emptyShared(), g = [[[[77, 14], [77.1, 14], [77.1, 14.1], [77, 14]]]], base = { device: 'd', actor: 'u-mgr' };
    C.applyOp(s, { ...base, id: 'a', at: 1, type: 'boundary.save', data: { layer: 'custom', unit: 1, name: 'Z', g, issues: 0 } });
    C.applyOp(s, { ...base, id: 'b', at: 2, type: 'boundary.save', data: { layer: 'custom', unit: 1, name: 'Z', g, issues: 0 } });
    C.applyOp(s, { ...base, id: 'c', at: 3, type: 'boundary.publish', data: { layer: 'custom', unit: 1, name: 'Z', draft: 'a' } }); expect(s.boundaries['custom:1'].published).toBeUndefined();
    C.applyOp(s, { ...base, id: 'd', at: 4, type: 'boundary.publish', data: { layer: 'custom', unit: 1, name: 'Z', draft: 'b' } }); expect(s.boundaries['custom:1'].published).toBe(4);
  });
  it('checks part of a log without its beginning, but not when the whole log is expected', () => {
    const log: C.AuditEntry[] = []; for (let i = 0; i < 6; i++) C.appendAudit(log, { at: i, actor: 'x', action: 'y', target: String(i) });
    expect(C.verifyAudit(log.slice(2), false)).toBe(-1); expect(C.verifyAudit(log.slice(2))).toBe(0);
  });
});
