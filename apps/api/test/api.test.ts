import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { parse } from 'yaml';
import * as C from '@kshetra/core';
import { buildApp } from '../src/app.ts';
import { asTenant, makePool } from '../src/db.ts';
import { seatGeo } from '../src/geo.ts';
import { migrate } from '../src/migrate.ts';
import { seedGeography, seedTenant } from '../src/seed.ts';

// Needs a PostGIS server and a role that may create databases. The suite makes its own database and drops it.
const ADMIN = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5432/postgres', NAME = `kshetra_test_${process.pid}_${Date.now().toString(36)}`, url = (() => { const u = new URL(ADMIN); u.pathname = `/${NAME}`; return u.href; })();
const LOGIN = `kshetra_login_${process.pid}`; let pool: pg.Pool, limited: pg.Pool, app: Awaited<ReturnType<typeof buildApp>>, A = '', B = ''; const SEAT = 'AP-160', PW = 'a-test-password', geo = seatGeo(SEAT), tok: Record<string, string> = {};
const admin = async (q: string) => { const c = new pg.Client(ADMIN); await c.connect(); await c.query(q); await c.end(); };

beforeAll(async () => {
  await admin(`create database ${NAME}`); await migrate(url, () => {}); await migrate(url, () => { throw new Error('migrations ran twice'); });
  const c = new pg.Client(url); await c.connect(); await seedGeography(c, SEAT, false);
  A = (await seedTenant(c, { slug: 'a', name: 'A', seat: SEAT, password: PW, domain: 'a.example' }))!; B = (await seedTenant(c, { slug: 'b', name: 'B', seat: SEAT, password: PW, domain: 'b.example', campaign: false }))!; await c.end();
  // The API connects the way production should: a login that owns nothing and only belongs to kshetra_app.
  await admin(`create role ${LOGIN} login password 'x' in role kshetra_app`); const as = new URL(url); as.username = LOGIN; as.password = 'x'; pool = makePool(url); limited = makePool(as.href); app = await buildApp({ pool: limited, secret: 'x'.repeat(40), loginsPerMinute: 100 });
  for (const e of ['manager@a.example', 'state@a.example', 'analyst@a.example', 'coordinator0@a.example', 'coordinator1@a.example', 'anitha@a.example', 'bhaskar@a.example', 'chandrika@a.example', 'manager@b.example']) { const r = await app.inject({ method: 'POST', url: '/v1/login', payload: { email: e, password: PW } }); expect(r.statusCode, `${e}: ${r.body}`).toBe(200); tok[e.replace('.example', '')] = r.json().token; }
});
afterAll(async () => { await app?.close(); await pool?.end(); await limited?.end(); await admin(`drop database if exists ${NAME} with (force)`); await admin(`drop role if exists ${LOGIN}`); });

const call = async (who: string, method: 'GET' | 'POST', path: string, payload?: object) => { const r = await app.inject({ method, url: path, payload, headers: { authorization: `Bearer ${tok[who]}` } }); return { status: r.statusCode, body: r.headers['content-type']?.toString().includes('json') ? r.json() : r.rawPayload } as { status: number; body: any }; };
const op = (actor: string, p: C.Payload, at = Date.now()): C.Op => ({ ...p, id: randomUUID(), device: 'test', actor, at }) as C.Op;
const send = (who: string, ops: unknown[], since = 0) => call(who, 'POST', '/v1/sync', { ops, since }).then(r => { expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200); return r.body; });
const F1 = C.seedMembers(geo.B).find(m => m.id === 'u-f01')!, street = geo.net.booth.findIndex((b, e) => b === F1.booths[0] && geo.houses[e] > 5), booth = F1.booths[0];
const visit = (q = 0, extra = {}) => ({ type: 'visit.add' as const, data: { id: randomUUID(), house: `${street}:${q}`, street, booth, member: 'u-f01', at: Date.now(), outcome: 'met' as const, ...extra } });
const task = (id: string, by: string, b = booth, member = 'u-f01') => ({ type: 'assignment.create' as const, data: { id, date: C.addDays(C.istDate(Date.now()), 1), member, booth: b, streets: [geo.net.booth.indexOf(b)], mode: 'walk' as const, status: 'pending' as const, note: '', by, at: Date.now(), statusAt: Date.now() } });

describe('sign-in', () => {
  it('gives the same answer for a wrong password and an unknown email', async () => {
    const x = await app.inject({ method: 'POST', url: '/v1/login', payload: { email: 'manager@a.example', password: 'no' } }), y = await app.inject({ method: 'POST', url: '/v1/login', payload: { email: 'nobody@a.example', password: 'no' } });
    expect([x.statusCode, x.body]).toEqual([y.statusCode, y.body]); expect(x.statusCode).toBe(400);
  });
  it('refuses missing and forged tokens', async () => { expect((await app.inject('/v1/bootstrap')).statusCode).toBe(401); expect((await app.inject({ url: '/v1/bootstrap', headers: { authorization: 'Bearer eyJhbGciOiJub25lIn0.eyJ0IjoiYSIsIm0iOiJ1LW1nciJ9.' } })).statusCode).toBe(401); });
  it('stops a removed member at once', async () => { await pool.query("update app.member set active = false where tenant_id = $1 and id = 'u-f02'", [A]); expect((await call('bhaskar@a', 'GET', '/v1/bootstrap')).status).toBe(401); await pool.query("update app.member set active = true where tenant_id = $1 and id = 'u-f02'", [A]); });
});

describe('tenant isolation', () => {
  it('shows one tenant nothing of another', async () => { const b = (await call('manager@b', 'GET', '/v1/bootstrap')).body; expect(b.tracks).toEqual([]); expect(b.visits).toEqual([]); expect(b.assignments).toEqual([]); expect(b.polls).toEqual([]); });
  it('holds in the database even when a query has no filter', async () => {
    const n = await asTenant(pool, B, async c => (await c.query('select count(*)::int as n from app.track')).rows[0].n); expect(n).toBe(0);
    expect(await asTenant(pool, null, async c => (await c.query('select count(*)::int as n from app.track')).rows[0].n)).toBe(0);
    await expect(asTenant(pool, B, c => c.query("insert into app.visit values ($1, 'x', 'AP-160', '0:0', 0, 0, 'u-f01', 1, 'met')", [A]))).rejects.toThrow(/row-level security/);
    await expect(asTenant(pool, B, c => c.query('select * from app.login'))).rejects.toThrow(/permission denied/);
  });
  it('cannot change another tenant\'s assignment', async () => {
    const a = (await call('manager@a', 'GET', '/v1/bootstrap')).body.assignments[0]; await send('manager@b', [op('u-mgr', { type: 'assignment.status', data: { id: a.id, status: a.status === 'done' ? 'pending' : 'done' } })]);
    expect((await call('manager@a', 'GET', '/v1/bootstrap')).body.assignments.find((x: C.Assignment) => x.id === a.id).status).toBe(a.status);
  });
});

describe('roles', () => {
  it('limits what each role downloads', async () => {
    const f = (await call('anitha@a', 'GET', '/v1/bootstrap')).body, m = (await call('manager@a', 'GET', '/v1/bootstrap')).body, co = (await call('coordinator1@a', 'GET', '/v1/bootstrap')).body;
    expect(f.tracks.length).toBeGreaterThan(0); expect(f.tracks.every((t: C.Track) => t.member === 'u-f01')).toBe(true); expect(f.visits.every((v: C.Visit) => C.boothScope(F1, geo.B)(v.booth))).toBe(true); expect(f.polls).toEqual([]); expect(f.audit).toEqual([]);
    expect(m.tracks.length).toBeGreaterThan(co.tracks.length); expect(co.visits.every((v: C.Visit) => geo.B.villages[geo.B.booths[v.booth].v].m === 1)).toBe(true); expect(m.seats).toEqual([]); expect((await call('state@a', 'GET', '/v1/bootstrap')).body.seats).toHaveLength(294);
  });
  it.each([['anitha@a', '/v1/results?poll=poll-1'], ['anitha@a', '/v1/audit'], ['manager@a', '/v1/state'], ['analyst@a', '/v1/audit'], ['anitha@a', '/v1/plan']])('%s may not open %s', async (w, p) => { expect((await call(w, 'GET', p)).status).toBe(403); });
  it('moves a field worker to another village, and their data follows', async () => {
    const village = geo.B.villages.findIndex((v, i) => v.m === 2 && geo.B.booths.some(b => b.v === i)), d = { mandal: 2, village }, area = (by: string, member = 'u-f03', x: C.Area = d, at = Date.now()) => op(by, { type: 'member.area', data: { ...x, member, name: C.areaName(x, geo.B) } }, at), first = (await call('chandrika@a', 'GET', '/v1/bootstrap')).body;
    expect((await send('chandrika@a', [area('u-f03')])).rejected[0].reason).toMatch(/may not/); expect((await send('coordinator1@a', [area('u-co1')])).rejected[0].reason).toMatch(/outside your mandal/); expect((await send('manager@a', [area('u-mgr', 'u-co1')])).rejected[0].reason).toMatch(/only a field worker/);
    expect((await send('state@a', [area('u-state')])).rejected).toEqual([]); expect((await send('manager@a', [area('u-mgr', 'u-f03', { mandal: 1, village: -1 }, Date.now() - 60000)])).rejected).toEqual([]); // an older change, sent late
    const now = (await call('chandrika@a', 'GET', '/v1/bootstrap')).body, self = now.members.find((m: C.Member) => m.id === 'u-f03'), ok = C.boothScope(self, geo.B); expect(self.mandal).toBe(2); expect(self.booths).toEqual(C.boothsOf(d, geo.B));
    expect(now.visits.every((v: C.Visit) => ok(v.booth))).toBe(true); expect(now.assignments.every((a: C.Assignment) => ok(a.booth) && a.member === 'u-f03')).toBe(true); expect(now.assignments.length).toBeLessThan(first.assignments.length);
    expect((await send('chandrika@a', [])).ops.some((o: C.Op) => o.type === 'member.area')).toBe(true); expect((await send('anitha@a', [])).ops.some((o: C.Op) => o.type === 'member.area')).toBe(false);
  });
  it('refuses work outside a person\'s area or in another name', async () => {
    const other = geo.B.booths.findIndex((b, i) => geo.B.villages[b.v].m === 1 && geo.net.booth.includes(i)), r = await send('anitha@a', [op('u-f02', visit()), op('u-f01', visit(1, { member: 'u-f02' })), op('u-f01', task('t1', 'u-f01'))]);
    expect(r.accepted).toEqual([]); expect(r.rejected).toHaveLength(3); expect((await send('coordinator0@a', [op('u-co0', task('t2', 'u-co0', other))])).rejected[0].reason).toMatch(/outside your area/);
  });
});

describe('sync', () => {
  it('stores a change once however often it is sent, and shares it', async () => {
    const start = (await call('manager@a', 'GET', '/v1/bootstrap')).body.cursor, o = op('u-f01', visit(2)); expect((await send('anitha@a', [o])).accepted).toEqual([o.id]); expect((await send('anitha@a', [o, o])).accepted).toEqual([o.id, o.id]);
    const m = await send('manager@a', [], start); expect(m.ops.filter((x: C.Op) => x.id === o.id)).toHaveLength(1); expect((await send('manager@a', [], m.cursor)).ops).toEqual([]);
    expect((await send('bhaskar@a', [], start)).ops.filter((x: C.Op) => x.id === o.id)).toEqual([]);
    expect((await pool.query('select count(*)::int as n from app.visit where tenant_id = $1 and id = $2', [A, (o.data as C.Visit).id])).rows[0].n).toBe(1);
  });
  it('keeps the newest status when devices report out of order, even before the assignment itself', async () => {
    const t = Date.now(), id = `late-${t}`, done = op('u-f01', { type: 'assignment.status', data: { id, status: 'done' } }, t + 2000), active = op('u-f01', { type: 'assignment.status', data: { id, status: 'active' } }, t + 1000);
    await send('anitha@a', [done]); await send('manager@a', [op('u-mgr', task(id, 'u-mgr'), t)]); await send('anitha@a', [active]);
    expect((await call('manager@a', 'GET', '/v1/bootstrap')).body.assignments.find((a: C.Assignment) => a.id === id).status).toBe('done');
  });
  it('handles many phones at once without breaking the activity chain', async () => {
    const ops = Array.from({ length: 24 }, (_, i) => op('u-f01', visit(i % 5))), rs = await Promise.all(ops.map(o => send('anitha@a', [o]))); expect(rs.every(r => r.accepted.length === 1)).toBe(true);
    expect((await call('manager@a', 'GET', '/v1/audit/verify')).body).toMatchObject({ intact: true, brokenAt: null }); expect(C.verifyAudit((await send('manager@a', [])).audit, false)).toBe(-1);
  });
  it('refuses bad data and keeps the good part of the batch', async () => {
    const now = Date.now(), track = (fixes: number[][], date = C.istDate(now)) => op('u-f01', { type: 'track.add', data: { id: randomUUID(), date, member: 'u-f01', mode: 'walk', start: now, fixes: fixes as C.Fix[] } }), [x, y] = geo.net.line[street][0], ok = track([[x, y, 0, 5], [x + 0.0003, y, 20, 5], [x + 0.0006, y, 40, 5]]);
    const r = await send('anitha@a', [op('u-f01', visit(0, { party: 'Party A' })), op('u-f01', visit(99999)), track([[0, 0, 0, 5], [0, 0, 1, 5]]), track([[x, y, 9, 5], [x, y, 1, 5]]), track([[x, y, 0, 5], [x, y, 9, 5]], '2020-01-01'), op('u-f01', visit(0), now + 864e5), { id: 'junk' }, { ...op('u-f01', visit(0)), type: 'constructor' }, ok]);
    expect(r.accepted).toEqual([ok.id]); expect(r.rejected[0].reason).toBe('field party is not accepted'); expect(r.rejected).toHaveLength(8);
    expect((await pool.query("select st_ndims(path) as d, st_m(st_endpoint(path)) as m from app.track where id = $1", [(ok.data as C.Track).id])).rows[0]).toEqual({ d: 3, m: 40 });
  });
});

describe('activity history', () => {
  it('cannot be edited or deleted, even by the database owner', async () => { for (const q of ['update app.audit set actor = \'x\' where n = 1', 'delete from app.audit where n = 1', 'truncate app.audit']) await expect(pool.query(q)).rejects.toThrow(/append-only/); });
  it('exposes tampering when the trigger is bypassed', async () => {
    const c = await pool.connect(); try { await c.query('begin'); await c.query("set local session_replication_role = 'replica'"); await c.query("update app.audit set target = 'changed' where tenant_id = $1 and n = 7", [A]); const rows = (await c.query('select n, at, actor, action, target, prev, hash from app.audit where tenant_id = $1 order by n', [A])).rows; expect(C.verifyAudit(rows)).toBe(6); } finally { await c.query('rollback'); c.release(); }
  });
});

describe('boundaries', () => {
  const [lng, lat] = geo.B.villages[3].at, sq = (d: number): number[][][][] => [[[[lng - d, lat - d], [lng + d, lat - d], [lng + d, lat + d], [lng - d, lat + d], [lng - d, lat - d]]]], unit = 4242;
  it('saves versions and publishes only the one that was reviewed', async () => {
    const one = op('u-co0', { type: 'boundary.save', data: { layer: 'custom', unit, name: 'Zone', g: sq(0.002), issues: 0 } }), two = op('u-co0', { type: 'boundary.save', data: { layer: 'custom', unit, name: 'Zone', g: sq(0.003), issues: 0 } }, Date.now() + 5), pub = (actor: string) => op(actor, { type: 'boundary.publish', data: { layer: 'custom', unit, name: 'Zone', draft: one.id } });
    expect((await send('coordinator0@a', [one, two])).accepted).toHaveLength(2); expect((await send('coordinator0@a', [pub('u-co0')])).rejected[0].reason).toMatch(/may not boundary.publish/); expect((await send('manager@a', [pub('u-mgr')])).accepted).toHaveLength(1);
    expect((await pool.query('select id, published_by from app.boundary_version where unit = $1 order by saved_at', [unit])).rows).toEqual([{ id: one.id, published_by: 'u-mgr' }, { id: two.id, published_by: null }]);
  });
  it('refuses a shape that crosses itself', async () => { const bow = [[[[lng, lat], [lng + 0.01, lat + 0.01], [lng + 0.01, lat], [lng, lat + 0.01], [lng, lat]]]]; expect((await send('manager@a', [op('u-mgr', { type: 'boundary.save', data: { layer: 'custom', unit: 9, name: 'Bow', g: bow, issues: 0 } })])).rejected).toHaveLength(1); });
  it('checks an uploaded file against PostGIS', async () => { const r = await call('manager@a', 'POST', '/v1/boundaries/validate', { text: JSON.stringify(C.toGeoJSON('Z', sq(0.002) as C.MultiPoly)) }); expect(r.status).toBe(200); expect(r.body.shapes[0].postgis).toMatchObject({ valid: true, seats: ['160'] }); expect((await call('manager@a', 'POST', '/v1/boundaries/validate', { text: 'hello' })).status).toBe(400); });
});

describe('geography', () => {
  it('stores valid shapes whose villages fill the constituency', async () => {
    const r = (await pool.query("select (select bool_and(st_isvalid(geom)) from geo.admin_unit where geom is not null) as ok, (select sum(st_area(geom::geography)) / 1e6 from geo.admin_unit where level = 'village') as v, (select st_area(geom::geography) / 1e6 from geo.electoral_unit where level = 'assembly' and seat = 'AP-160') as a, (select count(*)::int from geo.electoral_unit where level = 'booth') as b, (select count(distinct booth_id)::int from geo.booth_village) as bv")).rows[0];
    expect(r.ok).toBe(true); expect(Math.abs(r.v - r.a) / r.a).toBeLessThan(0.002); expect(r.a).toBeGreaterThan(1300); expect(r.b).toBe(276); expect(r.bv).toBe(276);
  });
  it('finds the unit at a point in both trees', async () => { const [lng, lat] = geo.B.villages[0].at, r = (await call('anitha@a', 'GET', `/v1/at?lng=${lng}&lat=${lat}`)).body; expect(r.administrative.map((x: any) => x.level)).toEqual(['mandal', 'village']); expect(r.electoral[0]).toMatchObject({ level: 'assembly', seat: 'AP-160' }); });
  it('serves vector tiles', async () => { const z = 11, n = 2 ** z, [lng, lat] = geo.B.villages[0].at, x = Math.floor(((lng + 180) / 360) * n), y = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n), r = await call('manager@a', 'GET', `/v1/tiles/village/${z}/${x}/${y}.mvt`); expect(r.status).toBe(200); expect((r.body as Buffer).length).toBeGreaterThan(500); expect((await call('manager@a', 'GET', '/v1/tiles/login/1/0/0.mvt')).status).toBe(400); });
});

describe('analysis', () => {
  it('measures streets and recorded visits separately', async () => { const r = (await call('manager@a', 'GET', '/v1/coverage?level=mandal')).body; expect(r.areas).toHaveLength(4); for (const a of r.areas) { expect(a.coveredKm).toBeLessThanOrEqual(a.totalKm); expect(a.coveredStreets + a.missedStreets).toBe(a.streets); expect(a.homesVisited).toBeLessThanOrEqual(a.recordedVisits); } });
  it('withholds small booths at the source', async () => {
    const poll = 'poll-1'; await pool.query('update app.booth_result set electors = 60, votes = \'{20,15,5,0,1}\' where tenant_id = $1 and poll_id = $2 and booth = 5', [A, poll]); const p = (await call('manager@a', 'GET', '/v1/bootstrap')).body.polls[0], r = (await call('manager@a', 'GET', `/v1/results?poll=${poll}&level=booth`)).body.areas[5], all = (await call('manager@a', 'GET', `/v1/results?poll=${poll}&level=constituency`)).body.areas[0];
    expect(p.booths[5]).toEqual({ electors: 60, votes: [] }); expect(r).toMatchObject({ suppressed: true, votes: [] }); expect(all.withheldBooths).toBe(1); expect(all.polled).toBe(p.booths.reduce((a: number, b: C.BoothPoll) => a + b.votes.reduce((x, y) => x + y, 0), 0));
  });
  it('rejects impossible counts in the database', async () => { await expect(pool.query('update app.booth_result set votes = \'{9999,0,0,0,0}\' where booth = 6')).rejects.toThrow(/check constraint/); });
  it('runs a scenario', async () => { const r = (await call('analyst@a', 'POST', '/v1/scenario', { poll: 'poll-3', swing: [5, -5, 0], turnout: { all: 2 } })).body.areas[0]; expect(r.after.share[0]).toBeGreaterThan(r.before.share[0]); expect(r.after.turnout).toBeGreaterThan(r.before.turnout); expect((await call('analyst@a', 'POST', '/v1/scenario', { poll: 'poll-3', swing: [500, 0, 0] })).status).toBe(400); });
  it('suggests tomorrow\'s work that the server then accepts', async () => { const s = (await call('coordinator0@a', 'GET', '/v1/plan')).body.suggestions; expect(s.length).toBeGreaterThan(0); expect((await send('coordinator0@a', s.map((data: C.Assignment) => op('u-co0', { type: 'assignment.create', data })))).rejected).toEqual([]); });
});

it('survives the loss of its database connections', async () => {
  await admin(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${NAME}'`); await expect.poll(async () => (await app.inject('/readyz')).statusCode, { timeout: 5000 }).toBe(200);
});

it('documents every route and no others', () => {
  const doc = parse(readFileSync(new URL('../../../docs/openapi.yaml', import.meta.url), 'utf8')), want = Object.entries<object>(doc.paths).flatMap(([p, ms]) => Object.keys(ms).map(m => `${m.toUpperCase()} ${p.replace(/\{(\w+)\}/g, ':$1')}`));
  expect((app as unknown as { paths: string[] }).paths.sort()).toEqual(want.sort());
});
