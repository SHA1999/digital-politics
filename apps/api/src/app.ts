import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import type pg from 'pg';
import * as C from '@kshetra/core';
import { asTenant, type Tx } from './db.ts';
import { seatGeo } from './geo.ts';
import { checkPassword } from './password.ts';
import { readAudit, sync, toAssignment, toTrack, toVisit, visibleMembers, type Who } from './sync.ts';

export interface Config { pool: pg.Pool; secret: string; origins?: string[]; logger?: boolean; loginsPerMinute?: number }
class Fail extends Error { constructor(public statusCode: number, m: string) { super(m); } }
const LAYERS: Record<string, { from: string; where: string; min: number }> = {
  assembly: { from: 'geo.electoral_unit', where: "level = 'assembly'", min: 4 }, ward: { from: 'geo.electoral_unit', where: "level = 'ward'", min: 11 }, booth: { from: 'geo.electoral_unit', where: "level = 'booth'", min: 9 },
  mandal: { from: 'geo.admin_unit', where: "level = 'mandal'", min: 6 }, village: { from: 'geo.admin_unit', where: "level = 'village'", min: 8 }, street: { from: 'geo.street', where: 'true', min: 11 }, building: { from: 'geo.building', where: 'true', min: 14 },
};
const LEVELS = ['constituency', 'mandal', 'village', 'ward', 'booth'] as const;
const DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } as const;

export async function buildApp({ pool, secret, origins = [], logger = false, loginsPerMinute = 10 }: Config) {
  if (secret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
  const app = Fastify({ logger: logger && { redact: ['req.headers.authorization'] }, bodyLimit: 8 * 1024 * 1024, trustProxy: process.env.TRUST_PROXY === '1', ajv: { customOptions: { removeAdditional: false, coerceTypes: 'array' } } });
  await app.register(cors, { origin: origins, methods: ['GET', 'POST'] }); await app.register(jwt, { secret, sign: { expiresIn: '12h', algorithm: 'HS256' }, verify: { algorithms: ['HS256'] } }); await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  app.addHook('onSend', async (_q, r) => { r.header('x-content-type-options', 'nosniff'); if (!r.hasHeader('cache-control')) r.header('cache-control', 'no-store'); });
  app.setErrorHandler((e: Error & { statusCode?: number; validation?: unknown }, q, r) => { const s = e.statusCode ?? 500; if (s >= 500) q.log.error(e); r.code(s).send({ error: s >= 500 ? 'The server could not complete this' : s === 401 ? 'Sign in again' : s === 429 ? 'Too many requests, wait a minute' : e.message }); });
  app.setNotFoundHandler((_q, r) => r.code(404).send({ error: 'Not found' }));

  const paths: string[] = []; app.addHook('onRoute', r => { if (r.method !== 'HEAD' && r.method !== 'OPTIONS') paths.push(`${r.method} ${r.url}`); }); app.decorate('paths', paths);

  /** Verifies the token, then loads the member again, so a removed account stops working at once. */
  const run = <T>(q: FastifyRequest, need: C.Action | null, f: (c: Tx, w: Who) => Promise<T>) => {
    return q.jwtVerify<{ t: string; m: string }>().catch(() => { throw new Fail(401, ''); }).then(tok => asTenant(pool, tok.t, async c => {
      const r = (await c.query('select * from app.member where id = $1 and active', [tok.m])).rows[0]; if (!r) throw new Fail(401, '');
      const m: C.Member = { id: r.id, name: r.name, te: r.name_te, role: r.role, mandal: r.mandal, booths: r.booths };
      if (need && !C.can(m.role, need)) throw new Fail(403, `Your role cannot do this (${need})`);
      return f(c, { tenant: tok.t, seat: r.seat, m });
    }));
  };
  const tasks = async (c: Tx, w: Who) => { const ok = C.boothScope(w.m, seatGeo(w.seat).B); return (await c.query('select * from app.assignment where seat = $1', [w.seat])).rows.map(toAssignment).filter(a => ok(a.booth) && (w.m.role !== 'worker' || a.member === w.m.id)); };
  const tracks = async (c: Tx, w: Who, from: string, to: string) => { const who = await visibleMembers(c, w); return (await c.query('select id, day, member_id, mode, started_at, fixes from app.track where seat = $1 and day between $2 and $3 and ($4::text[] is null or member_id = any($4)) order by started_at', [w.seat, from, to, who && [...who]])).rows.map(toTrack); };
  const visits = async (c: Tx, w: Who) => { const ok = C.boothScope(w.m, seatGeo(w.seat).B); return (await c.query('select * from app.visit where seat = $1', [w.seat])).rows.map(toVisit).filter(v => ok(v.booth)); };
  /** Withholds small booths before anything leaves the server, so totals cannot be subtracted to recover them. */
  const polls = async (c: Tx, w: Who): Promise<C.Poll[]> => { const n = seatGeo(w.seat).B.booths.length, ps = (await c.query('select * from app.poll where seat = $1 order by cycle', [w.seat])).rows, rs = (await c.query('select r.* from app.booth_result r join app.poll p on p.tenant_id = r.tenant_id and p.id = r.poll_id where p.seat = $1', [w.seat])).rows;
    return ps.map(p => { const booths: C.BoothPoll[] = Array.from({ length: n }, () => ({ electors: 0, votes: [] })); for (const r of rs) if (r.poll_id === p.id) booths[r.booth] = { electors: r.electors, votes: C.aggregate([r]).suppressed ? [] : r.votes }; return { id: p.id, label: p.label, cycle: p.cycle, booths }; }); };
  const today = () => C.istDate(Date.now()), group = (w: Who, level: string): { name: string; booths: number[] }[] => { const { B } = seatGeo(w.seat), ok = C.boothScope(w.m, B), all = B.booths.map((_, i) => i).filter(ok), by = (f: (i: number) => number, n: { name: string }[]) => n.map((x, k) => ({ name: x.name, booths: all.filter(i => f(i) === k) })).filter(g => g.booths.length);
    return level === 'constituency' ? [{ name: B.ac.name, booths: all }] : level === 'mandal' ? by(i => B.villages[B.booths[i].v].m, B.mandals) : level === 'village' ? by(i => B.booths[i].v, B.villages) : level === 'ward' ? by(i => B.booths[i].w, B.wards.map(x => ({ name: `Ward ${x.no}` }))) : all.map(i => ({ name: `Booth ${i + 1}`, booths: [i] })); };

  app.get('/healthz', async () => ({ ok: true }));
  app.get('/readyz', async () => { await pool.query('select postgis_version()'); return { ok: true }; });

  app.post<{ Body: { email: string; password: string } }>('/v1/login', { config: { rateLimit: { max: loginsPerMinute, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['email', 'password'], additionalProperties: false, properties: { email: { type: 'string', maxLength: 200 }, password: { type: 'string', maxLength: 200 } } } } }, async q => {
    const r = await asTenant(pool, null, async c => (await c.query('select * from app.find_login($1)', [q.body.email.trim()])).rows[0]);
    if (!(await checkPassword(q.body.password, r?.password_hash))) throw new Fail(400, 'Email or password is wrong');
    return { token: app.jwt.sign({ t: r.tenant_id, m: r.member_id }) };
  });

  app.get('/v1/bootstrap', q => run(q, null, async (c, w) => {
    const t = today(), see = (a: C.Action) => C.can(w.m.role, a), who = await visibleMembers(c, w);
    const members = (await c.query('select id, name, name_te as te, role, mandal, booths from app.member where seat = $1 order by role = $2 desc, id', [w.seat, 'state_admin'])).rows as C.Member[];
    const boundaries = see('boundary.edit') ? (await c.query("select body from app.op where seat = $1 and type like 'boundary.%' order by seq", [w.seat])).rows.map(r => r.body) : [];
    const seats = see('state.view') ? (await c.query('select data from app.seat_summary order by ord')).rows.map(r => r.data) : [];
    const cursor = (await c.query('select coalesce(max(seq), 0) as s from app.op')).rows[0].s, synthetic = (await c.query('select synthetic from app.tenant')).rows[0].synthetic;
    return { me: w.m.id, today: t, synthetic, members: who && w.m.role === 'worker' ? members.map(m => (who.has(m.id) ? m : { ...m, booths: [] })) : members, assignments: await tasks(c, w), visits: await visits(c, w), tracks: await tracks(c, w, C.addDays(t, 1 - C.DAYS), t), boundaries, polls: see('election.view') ? await polls(c, w) : [], audit: see('audit.view') ? await readAudit(c, 500) : [], seats, cursor };
  }));

  app.post<{ Body: { ops: C.Op[]; since: number } }>('/v1/sync', { schema: { body: { type: 'object', required: ['ops', 'since'], additionalProperties: false, properties: { ops: { type: 'array', maxItems: 500, items: { type: 'object' } }, since: { type: 'integer', minimum: 0 } } } } }, q => run(q, null, (c, w) => sync(c, w, q.body.ops, q.body.since, seatGeo(w.seat))));

  app.get<{ Querystring: { from?: string; to?: string; level?: string } }>('/v1/coverage', { schema: { querystring: { type: 'object', properties: { from: DATE, to: DATE, level: { type: 'string', enum: LEVELS } } } } }, q => run(q, null, async (c, w) => {
    const { net, houses } = seatGeo(w.seat), to = q.query.to ?? today(), from = q.query.from ?? C.addDays(to, 1 - C.DAYS), cov = C.computeCoverage(net, await tracks(c, w, from, to)), vs = (await visits(c, w)).filter(v => { const d = C.istDate(v.at); return d >= from && d <= to; });
    return { from, to, travelledKm: cov.travelled / 1000, areas: group(w, q.query.level ?? 'mandal').map(g => { const s = new Set(g.booths), r = C.summarise(net, cov, e => s.has(net.booth[e])), mine = vs.filter(v => s.has(v.booth)); let buildings = 0; net.booth.forEach((b, e) => { if (s.has(b)) buildings += houses[e]; });
      return { name: g.name, streets: r.streets, coveredStreets: r.covered, missedStreets: r.missed.length, totalKm: r.totalKm, coveredKm: r.coveredKm, repeatedKm: r.repeatedKm, coverage: r.pct, recordedVisits: mine.length, homesVisited: new Set(mine.map(v => v.house)).size, buildings }; }) };
  }));

  app.get<{ Querystring: { date?: string } }>('/v1/plan', { schema: { querystring: { type: 'object', properties: { date: DATE } } } }, q => run(q, 'team.view', async (c, w) => {
    const { B, net, houses } = seatGeo(w.seat), t = today(), day = q.query.date ?? C.addDays(t, 1), ok = C.boothScope(w.m, B), gaps = C.boothGaps(net, C.computeCoverage(net, await tracks(c, w, C.addDays(t, 1 - C.DAYS), t)), houses, await visits(c, w), B.booths.length);
    const members = (await c.query('select id, name, name_te as te, role, mandal, booths from app.member where seat = $1 and active', [w.seat])).rows as C.Member[], mine = members.filter(m => w.m.role !== 'coordinator' || m.mandal === w.m.mandal);
    return { date: day, suggestions: C.suggestPlan(B, net, gaps, mine, houses, await tasks(c, w), day, w.m.id, Date.now()), gaps: gaps.filter(g => ok(g.booth)).map(({ missed, ...g }) => ({ ...g, missed: missed.length })).sort((a, b) => b.score - a.score) };
  }));

  app.get<{ Querystring: { poll: string; level?: string } }>('/v1/results', { schema: { querystring: { type: 'object', required: ['poll'], properties: { poll: { type: 'string' }, level: { type: 'string', enum: LEVELS } } } } }, q => run(q, 'election.view', async (c, w) => {
    const p = (await polls(c, w)).find(x => x.id === q.query.poll); if (!p) throw new Fail(404, 'No such poll');
    return { poll: p.id, label: p.label, parties: C.PARTIES, areas: group(w, q.query.level ?? 'mandal').map(g => ({ name: g.name, withheldBooths: g.booths.filter(b => !p.booths[b].votes.length).length, ...C.aggregate(g.booths.map(b => p.booths[b])) })) };
  }));

  const pts = { type: 'number', minimum: -60, maximum: 60 } as const;
  app.post<{ Body: { poll: string; swing: [number, number, number]; turnout?: { all?: number; mandal?: Record<string, number> }; level?: string } }>('/v1/scenario', { schema: { body: { type: 'object', required: ['poll', 'swing'], additionalProperties: false, properties: { poll: { type: 'string' }, level: { type: 'string', enum: LEVELS }, swing: { type: 'array', items: pts, minItems: 3, maxItems: 3 }, turnout: { type: 'object', additionalProperties: false, properties: { all: pts, mandal: { type: 'object', propertyNames: { pattern: '^\\d{1,3}$' }, additionalProperties: pts } } } } } } }, q => run(q, 'scenario.run', async (c, w) => {
    const { B } = seatGeo(w.seat), p = (await polls(c, w)).find(x => x.id === q.body.poll); if (!p) throw new Fail(404, 'No such poll');
    const booths = C.applyScenario(p, b => B.villages[B.booths[b].v].m, { swing: q.body.swing, turnout: { all: q.body.turnout?.all ?? 0, mandal: (q.body.turnout?.mandal ?? {}) as Record<number, number> } });
    return { note: 'Arithmetic on past booth totals. Not a forecast.', areas: group(w, q.body.level ?? 'constituency').map(g => ({ name: g.name, before: C.aggregate(g.booths.map(b => p.booths[b])), after: C.aggregate(g.booths.map(b => booths[b])) })) };
  }));

  app.get('/v1/state', q => run(q, 'state.view', async c => ({ seats: (await c.query('select seat, data, synthetic, updated_at from app.seat_summary order by ord')).rows })));
  app.get('/v1/quality', q => run(q, 'team.view', async (_c, w) => { const { B, net, houses } = seatGeo(w.seat); return { checks: C.dataQuality(B, net, houses) }; }));

  app.get('/v1/audit', q => run(q, 'audit.view', async c => ({ entries: await readAudit(c, 500) })));
  app.get('/v1/audit/verify', q => run(q, 'audit.view', async c => { const log = await readAudit(c, null), i = C.verifyAudit(log); return { entries: log.length, intact: i < 0, brokenAt: i < 0 ? null : log[i].n }; }));

  app.post<{ Body: { text: string; parent?: { layer: string; unit: number } } }>('/v1/boundaries/validate', { schema: { body: { type: 'object', required: ['text'], additionalProperties: false, properties: { text: { type: 'string', maxLength: 6e6 }, parent: { type: 'object', required: ['layer', 'unit'], additionalProperties: false, properties: { layer: { type: 'string', enum: ['ac', 'mandal', 'village', 'ward', 'booth'] }, unit: { type: 'integer', minimum: 0 } } } } } } }, q => run(q, 'boundary.edit', async (c, w) => {
    let shapes: C.Imported[]; try { shapes = C.parseBoundaryFile(q.body.text); } catch (e) { throw new Fail(400, (e as Error).message); }
    const par = q.body.parent, parent = par && seatGeo(w.seat).poly[par.layer as 'ac'][par.unit];
    const out = [];
    for (const s of shapes.slice(0, 50)) {
      const issues = C.validateBoundary(s.g, { parent, toleranceM2: 400 }), bad = issues.some(i => i.level === 'error');
      const postgis = bad ? null : (await c.query('select st_isvalid(g) as valid, st_area(g::geography) / 1e6 as km2, array(select number from geo.electoral_unit u where level = $2 and st_intersects(u.geom, g)) as seats from (select st_setsrid(st_geomfromgeojson($1), 4326) as g) x', [JSON.stringify({ type: 'MultiPolygon', coordinates: s.g }), 'assembly'])).rows[0];
      out.push({ name: s.name, issues, postgis });
    }
    return { shapes: out };
  }));

  const point = (k: number) => ({ type: 'number', minimum: -k, maximum: k });
  app.get<{ Querystring: { lng: number; lat: number } }>('/v1/at', { schema: { querystring: { type: 'object', required: ['lng', 'lat'], properties: { lng: point(180), lat: point(85) } } } }, q => run(q, null, async c => {
    const p = [q.query.lng, q.query.lat], at = 'st_covers(geom, st_setsrid(st_makepoint($1, $2), 4326))';
    return { administrative: (await c.query(`select level, idx, lgd_code as lgd, name, name_te as te from geo.admin_unit where ${at} order by st_area(geom) desc`, p)).rows, electoral: (await c.query(`select level, seat, idx, number, name, synthetic from geo.electoral_unit where ${at} order by st_area(geom) desc`, p)).rows };
  }));

  // Vector tiles, for when a state's geography no longer fits in a bundle.
  app.get<{ Params: { layer: string; z: number; x: number; y: number } }>('/v1/tiles/:layer/:z/:x/:y.mvt', { config: { rateLimit: { max: 3000, timeWindow: '1 minute' } }, schema: { params: { type: 'object', properties: { layer: { type: 'string', enum: Object.keys(LAYERS) }, z: { type: 'integer', minimum: 0, maximum: 20 }, x: { type: 'integer', minimum: 0 }, y: { type: 'integer', minimum: 0 } } } } }, (q, r: FastifyReply) => run(q, null, async c => {
    const { layer, z, x, y } = q.params, L = LAYERS[layer]; r.header('cache-control', 'private, max-age=3600').type('application/vnd.mapbox-vector-tile'); if (z < L.min || x >= 2 ** z || y >= 2 ** z) return Buffer.alloc(0);
    const cols = layer === 'street' ? 'idx, booth_idx, class, name' : layer === 'building' ? 'house, street_idx, area_m2' : 'idx, seat, name, name_te, synthetic';
    return (await c.query(`with b as (select st_tileenvelope($1, $2, $3) as e), m as (select ${cols}, st_asmvtgeom(st_transform(t.geom, 3857), b.e, 4096, 64) as geom from ${L.from} t, b where ${L.where} and t.geom && st_transform(b.e, 4326)) select st_asmvt(m, $4) as t from m where geom is not null`, [z, x, y, layer])).rows[0].t;
  }));
  return app;
}
