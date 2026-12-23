import * as C from '@kshetra/core';
import type { Tx } from './db.ts';
import type { SeatGeo } from './geo.ts';
import { checkOp } from './check.ts';

export interface Who { tenant: string; seat: string; m: C.Member }
const MULTI = (g: unknown) => JSON.stringify({ type: 'MultiPolygon', coordinates: g });

export const toAssignment = (r: any): C.Assignment => ({ id: r.id, date: r.day, member: r.member_id, booth: r.booth, streets: r.streets, mode: r.mode, status: r.status, note: r.note, by: r.created_by, at: r.created_at, statusAt: r.status_at, statusOp: r.status_op || undefined });
export const toTrack = (r: any): C.Track => ({ id: r.id, date: r.day, member: r.member_id, mode: r.mode, start: r.started_at, fixes: r.fixes });
export const toVisit = (r: any): C.Visit => ({ id: r.id, house: r.house, street: r.street, booth: r.booth, member: r.member_id, at: r.at, outcome: r.outcome });
const toAudit = (r: any): C.AuditEntry => ({ n: r.n, at: r.at, actor: r.actor, action: r.action, target: r.target, prev: r.prev, hash: r.hash });

/** Newest entries, oldest first. Null reads the whole log. */
export const readAudit = async (c: Tx, limit: number | null) => (await c.query('select * from (select * from app.audit order by n desc limit $1) x order by n', [limit])).rows.map(toAudit);

/** Members of the same mandal for a coordinator, only oneself for a worker, everyone otherwise. */
export async function visibleMembers(c: Tx, w: Who): Promise<Set<string> | null> {
  if (w.m.role === 'worker') return new Set([w.m.id]);
  if (w.m.role === 'coordinator') return new Set((await c.query("select id from app.member where seat = $1 and mandal = $2 and role in ('worker', 'coordinator')", [w.seat, w.m.mandal])).rows.map(r => r.id));
  return null;
}

async function store(c: Tx, w: Who, op: C.Op, geo: SeatGeo): Promise<boolean> {
  const t = w.tenant;
  switch (op.type) {
    case 'assignment.create': {
      const d = op.data, r = await c.query("insert into app.assignment (tenant_id, id, seat, day, member_id, booth, streets, mode, status, note, created_by, created_at, status_at) values ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10,$11,$12) on conflict do nothing", [t, d.id, w.seat, d.date, d.member, d.booth, d.streets, d.mode, d.note, d.by, d.at, d.statusAt]);
      // A status change may have reached the server first, from another device.
      if (r.rowCount) await c.query("update app.assignment a set status = o.body->'data'->>'status', status_at = o.at, status_op = o.id from (select * from app.op where type = 'assignment.status' and body->'data'->>'id' = $1 order by at desc, id collate \"C\" desc limit 1) o where a.id = $1 and o.at >= a.status_at", [d.id]);
      return !!r.rowCount;
    }
    case 'assignment.status': await c.query('update app.assignment set status = $2, status_at = $3, status_op = $4 where id = $1 and (status_at < $3 or (status_at = $3 and status_op collate "C" < $4))', [op.data.id, op.data.status, op.at, op.id]); return true;
    case 'track.add': { const d = op.data, wkt = `LINESTRING M (${d.fixes.map(f => `${f[0]} ${f[1]} ${f[2]}`).join(',')})`; return !!(await c.query('insert into app.track (tenant_id, id, seat, day, member_id, mode, started_at, fixes, path, length_m) values ($1,$2,$3,$4,$5,$6,$7,$8,st_geomfromtext($9, 4326),$10) on conflict do nothing', [t, d.id, w.seat, d.date, d.member, d.mode, d.start, JSON.stringify(d.fixes), wkt, C.travelled(d.fixes, d.mode)])).rowCount; }
    case 'visit.add': { const d = op.data; return !!(await c.query('insert into app.visit (tenant_id, id, seat, house, street, booth, member_id, at, outcome) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing', [t, d.id, w.seat, d.house, d.street, d.booth, d.member, d.at, d.outcome])).rowCount; }
    case 'boundary.save': { const d = op.data; return !!(await c.query('insert into app.boundary_version (tenant_id, id, seat, layer, unit, name, geom, open_issues, saved_by, saved_at) values ($1,$2,$3,$4,$5,$6,st_setsrid(st_geomfromgeojson($7), 4326),$8,$9,$10) on conflict do nothing', [t, op.id, w.seat, d.layer, d.unit, d.name, MULTI(d.g), d.issues, op.actor, op.at])).rowCount; }
    case 'boundary.publish': return !!(await c.query('update app.boundary_version set published_by = $2, published_at = $3 where id = $1 and layer = $4 and unit = $5 and published_at is null', [op.data.draft, op.actor, op.at, op.data.layer, op.data.unit])).rowCount;
    case 'member.area': { const d = op.data; await c.query('update app.member set mandal = $2, booths = $3, area_at = $4, area_op = $5 where id = $1 and seat = $6 and (area_at < $4 or (area_at = $4 and area_op collate "C" < $5))', [d.member, d.mandal, C.boothsOf(d, geo.B), op.at, op.id, w.seat]); return true; }
  }
}

export interface SyncResult { accepted: string[]; rejected: { id: string; reason: string }[]; ops: C.Op[]; cursor: number; audit: C.AuditEntry[] }
/**
 * Applies a batch. Replaying it is harmless, because each change is stored under the id its device gave it.
 * One lock per tenant keeps the cursor and the hash chain in a single order.
 */
export async function sync(c: Tx, w: Who, ops: C.Op[], since: number, geo: SeatGeo, now = Date.now()): Promise<SyncResult> {
  await c.query('select pg_advisory_xact_lock(hashtextextended($1, 160))', [w.tenant]);
  const accepted: string[] = [], rejected: SyncResult['rejected'] = [], sent = new Set<string>();
  const chain = (await c.query('select * from app.audit order by n desc limit 1')).rows.map(toAudit);
  for (const op of ops) {
    const id = String(op?.id).slice(0, 80), bad = checkOp(op, geo, now); if (bad) { rejected.push({ id, reason: bad }); continue; }
    sent.add(op.id);
    if ((await c.query('select 1 from app.op where id = $1', [op.id])).rowCount) { accepted.push(op.id); continue; }
    const assignments: Record<string, C.Assignment> = {}; if (op.type === 'assignment.status') for (const r of (await c.query('select * from app.assignment where id = $1', [op.data.id])).rows) assignments[r.id] = toAssignment(r);
    const team: C.Member[] = op.type === 'member.area' ? (await c.query('select id, name, name_te as te, role, mandal, booths from app.member where id = $1 and seat = $2 and active', [op.data.member, w.seat])).rows : [];
    const no = C.refuse(op, w.m, geo.B, { assignments }, team); if (no) { rejected.push({ id, reason: no }); continue; }
    await c.query('savepoint one'); const len = chain.length;
    try {
      if (await store(c, w, op, geo)) {
        await c.query('insert into app.op (tenant_id, id, seat, type, actor, device, at, body) values ($1,$2,$3,$4,$5,$6,$7,$8)', [w.tenant, op.id, w.seat, op.type, op.actor, op.device, op.at, JSON.stringify(op)]);
        const e = C.appendAudit(chain, { at: op.at, actor: op.actor, action: op.type, target: C.auditTarget(op) });
        await c.query('insert into app.audit (tenant_id, n, at, actor, action, target, prev, hash) values ($1,$2,$3,$4,$5,$6,$7,$8)', [w.tenant, e.n, e.at, e.actor, e.action, e.target, e.prev, e.hash]);
      }
      await c.query('release savepoint one'); accepted.push(op.id);
    } catch (e) {
      const code = String((e as { code?: string }).code ?? ''); if (!/^(22|23|XX000)/.test(code)) throw e;
      await c.query('rollback to savepoint one'); chain.length = len;
      rejected.push({ id, reason: 'the record could not be stored' });
    }
  }
  const rows = (await c.query('select seq, body from app.op where seq > $1 and seat = $2 order by seq limit 5000', [since, w.seat])).rows, cursor = rows.length ? rows[rows.length - 1].seq : since;
  const seen = await visibleFilter(c, w, geo, rows.map(r => r.body));
  return { accepted, rejected, ops: rows.map(r => r.body as C.Op).filter(o => !sent.has(o.id) && seen(o)), cursor, audit: C.can(w.m.role, 'audit.view') ? await readAudit(c, 500) : [] };
}

/** The same limits as the first download, so a later sync never shows more than it did. */
async function visibleFilter(c: Tx, w: Who, { B }: SeatGeo, ops: C.Op[]): Promise<(o: C.Op) => boolean> {
  const who = await visibleMembers(c, w); if (!who) return () => true;
  const inScope = C.boothScope(w.m, B), ids = ops.flatMap(o => (o.type === 'assignment.status' ? [o.data.id] : [])), a = new Map<string, { member_id: string; booth: number }>((await c.query('select id, member_id, booth from app.assignment where id = any($1)', [ids])).rows.map(r => [r.id, r]));
  const task = (member: string, booth: number) => inScope(booth) && (w.m.role !== 'worker' || member === w.m.id);
  return o => { switch (o.type) {
    case 'assignment.create': return task(o.data.member, o.data.booth);
    case 'assignment.status': { const x = a.get(o.data.id); return !!x && task(x.member_id, x.booth); }
    case 'track.add': return who.has(o.data.member); case 'visit.add': return inScope(o.data.booth); case 'member.area': return who.has(o.data.member); default: return C.can(w.m.role, 'boundary.edit');
  } };
}
