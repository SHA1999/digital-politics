/** Loads the real geography and a synthetic campaign. Safe to run again: it stops if the tenant exists. */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import * as C from '@kshetra/core';
import { GEO_DIR, readJson, seatGeo, stateSeats } from './geo.ts';
import { hashPassword } from './password.ts';

const MP = (g: C.MultiPoly) => JSON.stringify({ type: 'MultiPolygon', coordinates: g });
/** Inserts rows in batches through one JSON parameter each. */
async function put(c: pg.Client, table: string, cols: Record<string, string>, rows: Record<string, unknown>[], expr: Record<string, string> = {}, size = 2000) {
  const k = Object.keys(cols); for (let i = 0; i < rows.length; i += size) await c.query(`insert into ${table} (${k.join(',')}) select ${k.map(x => expr[x] ?? `r.${x}`).join(',')} from jsonb_to_recordset($1::jsonb) as r(${k.map(x => `${x} ${cols[x]}`).join(',')})`, [JSON.stringify(rows.slice(i, i + size))]);
}
const GEOM = { geom: 'st_setsrid(st_geomfromgeojson(r.geom), 4326)' };

export async function seedGeography(c: pg.Client, seat: string, buildings = true) {
  if ((await c.query('select 1 from geo.street where seat = $1 limit 1', [seat])).rowCount) return;
  const { B, net, houses, poly } = seatGeo(seat);
  await put(c, 'geo.source', { id: 'text', title: 'text', url: 'text', licence: 'text', note: 'text' }, [
    { id: 'lgd', title: 'Local Government Directory mandal and village polygons', url: 'https://lgdirectory.gov.in', licence: 'CC0 redistribution', note: 'Mandals are tagged with assembly constituency 160' },
    { id: 'datameet', title: 'DataMeet assembly constituencies', url: 'https://github.com/datameet/maps', licence: 'CC BY 2.5 IN', note: 'After the 2008 delimitation; undivided Andhra Pradesh numbering' },
    { id: 'overture', title: 'Overture Maps 2026-12-16.0', url: 'https://overturemaps.org', licence: 'ODbL', note: 'OpenStreetMap roads; OpenStreetMap, Google and Microsoft footprints' },
    { id: 'synthetic', title: 'Generated for the demo', url: null, licence: 'none', note: 'Wards and booth areas. Replace with official lists before real use' }]);
  const st = (await c.query("insert into geo.admin_unit (level, name, name_te, source_id) values ('state', 'Andhra Pradesh', 'ఆంధ్రప్రదేశ్', 'lgd'), ('state', 'Telangana', 'తెలంగాణ', 'lgd') returning id")).rows[0].id;
  const A = { level: 'text', parent_id: 'bigint', idx: 'int', seat: 'text', lgd_code: 'int', name: 'text', name_te: 'text', gram_panchayat: 'text', source_id: 'text', geom: 'text' };
  const dist = (await c.query("insert into geo.admin_unit (level, parent_id, name, name_te, source_id) values ('district', $1, 'Sri Sathya Sai', 'శ్రీ సత్యసాయి', 'lgd') returning id", [st])).rows[0].id;
  await put(c, 'geo.admin_unit', A, B.mandals.map((m, i) => ({ level: 'mandal', parent_id: dist, idx: i, seat, lgd_code: m.lgd, name: m.name, name_te: m.te, source_id: 'lgd', geom: MP(poly.mandal[i]) })), GEOM);
  const ids = async (t: string, level: string) => (await c.query(`select id from geo.${t} where seat = $1 and level = $2 order by idx`, [seat, level])).rows.map(r => +r.id), mid = await ids('admin_unit', 'mandal');
  await put(c, 'geo.admin_unit', A, B.villages.map((v, i) => ({ level: 'village', parent_id: mid[v.m], idx: i, seat, lgd_code: v.lgd || null, name: v.name, name_te: v.te, gram_panchayat: v.gp || null, source_id: 'lgd', geom: MP(poly.village[i]) })), GEOM);
  const E = { level: 'text', parent_id: 'bigint', idx: 'int', seat: 'text', number: 'text', name: 'text', name_te: 'text', source_id: 'text', synthetic: 'boolean', geom: 'text' }, fix = { geom: 'st_multi(st_collectionextract(st_makevalid(st_setsrid(st_geomfromgeojson(r.geom), 4326)), 3))' };
  // The seat itself comes from its LGD mandals; the other seats come from DataMeet.
  await put(c, 'geo.electoral_unit', E, stateSeats().map((s, i) => { const key = `${s.s}-${s.no}`, own = key === seat; return { level: 'assembly', idx: i, seat: key, number: String(s.no), name: own ? B.ac.name : s.name, name_te: own ? B.ac.te : null, source_id: own ? 'lgd' : 'datameet', synthetic: false, geom: MP(own ? poly.ac[0] : C.decodePoly(s.g, 4)) }; }), fix);
  const ac = (await ids('electoral_unit', 'assembly'))[0];
  await put(c, 'geo.electoral_unit', E, B.wards.map((w, i) => ({ level: 'ward', parent_id: ac, idx: i, seat, number: String(w.no), name: `Ward ${w.no}`, source_id: 'synthetic', synthetic: true, geom: MP(poly.ward[i]) })), fix); const wid = await ids('electoral_unit', 'ward');
  await put(c, 'geo.electoral_unit', E, B.booths.map((b, i) => ({ level: 'booth', parent_id: b.w >= 0 ? wid[b.w] : ac, idx: i, seat, number: String(i + 1), name: `Booth ${i + 1}`, source_id: 'synthetic', synthetic: true, geom: MP(poly.booth[i]) })), fix);
  await c.query("insert into geo.booth_village select b.id, v.id, s.share from geo.electoral_unit b join geo.admin_unit v on v.level = 'village' and v.seat = b.seat and v.geom && b.geom cross join lateral (select st_area(st_intersection(b.geom, v.geom)) / st_area(b.geom) as share) s where b.level = 'booth' and b.seat = $1 and s.share > 0.01", [seat]);
  await put(c, 'geo.street', { seat: 'text', idx: 'int', booth_idx: 'int', class: 'int', name: 'text', length_m: 'real', houses: 'int', geom: 'text' }, net.line.map((l, e) => ({ seat, idx: e, booth_idx: net.booth[e], class: net.cls[e], name: net.name[e], length_m: net.len[e], houses: houses[e], geom: JSON.stringify({ type: 'LineString', coordinates: l }) })), GEOM);
  if (buildings) for (let v = 0; v < B.villages.length; v++) { const f = `b/${v}.json`; if (!existsSync(join(GEO_DIR, f))) continue; const d = readJson<{ s: number[]; q: number[]; a: number[]; g: string[] }>(f); await put(c, 'geo.building', { seat: 'text', house: 'text', street_idx: 'int', area_m2: 'real', geom: 'text' }, d.g.map((g, i) => { const r = C.decodeLine(g, 6); r.push(r[0]); return { seat, house: `${d.s[i]}:${d.q[i]}`, street_idx: d.s[i], area_m2: d.a[i], geom: JSON.stringify({ type: 'Polygon', coordinates: [r] }) }; }), GEOM); }
  await c.query('analyze geo.admin_unit, geo.electoral_unit, geo.street, geo.building');
}

export interface TenantSeed { slug: string; name: string; seat: string; password: string; domain: string; today?: string; campaign?: boolean }
/** One synthetic tenant with members, 14 days of fieldwork, three polls and a verified activity log. */
export async function seedTenant(c: pg.Client, o: TenantSeed): Promise<string | null> {
  if ((await c.query('select 1 from app.tenant where slug = $1', [o.slug])).rowCount) return null;
  const { B, net, houses } = seatGeo(o.seat), t = (await c.query('insert into app.tenant (slug, name, synthetic) values ($1, $2, true) returning id', [o.slug, o.name])).rows[0].id, members = C.seedMembers(B), hash = await hashPassword(o.password), row = { tenant_id: t, seat: o.seat };
  await c.query('insert into app.tenant_seat values ($1, $2)', [t, o.seat]);
  const short = (m: C.Member) => ({ 'u-state': 'state', 'u-mgr': 'manager', 'u-analyst': 'analyst' })[m.id] ?? (m.role === 'worker' ? m.name.toLowerCase() : m.id.slice(2).replace('co', 'coordinator'));
  for (const m of members) { const l = (await c.query('insert into app.login (email, password_hash) values ($1, $2) returning id', [`${short(m)}@${o.domain}`, hash])).rows[0].id; await c.query('insert into app.member (tenant_id, id, login_id, name, name_te, role, seat, mandal, booths) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [t, m.id, l, m.name, m.te, m.role, o.seat, m.mandal, m.booths]); }
  if (o.campaign === false) return t;
  const days = [...C.seedDays(B, net, houses, members, o.today ?? C.istDate(Date.now()))], as = days.flatMap(d => d.assignments), log: C.AuditEntry[] = [];
  await put(c, 'app.assignment', { tenant_id: 'uuid', id: 'text', seat: 'text', day: 'date', member_id: 'text', booth: 'int', streets: 'jsonb', mode: 'text', status: 'text', note: 'text', created_by: 'text', created_at: 'bigint', status_at: 'bigint' }, as.map(a => ({ ...row, id: a.id, day: a.date, member_id: a.member, booth: a.booth, streets: a.streets, mode: a.mode, status: a.status, note: a.note, created_by: a.by, created_at: a.at, status_at: a.statusAt })), { streets: 'array(select x::int from jsonb_array_elements_text(r.streets) x)' });
  await put(c, 'app.track', { tenant_id: 'uuid', id: 'text', seat: 'text', day: 'date', member_id: 'text', mode: 'text', started_at: 'bigint', fixes: 'jsonb', path: 'text', length_m: 'real' }, days.flatMap(d => d.tracks).map(x => ({ ...row, id: x.id, day: x.date, member_id: x.member, mode: x.mode, started_at: x.start, fixes: x.fixes, path: `LINESTRING M (${x.fixes.map(f => `${f[0]} ${f[1]} ${f[2]}`).join(',')})`, length_m: C.travelled(x.fixes, x.mode) })), { path: 'st_geomfromtext(r.path, 4326)' }, 40);
  await put(c, 'app.visit', { tenant_id: 'uuid', id: 'text', seat: 'text', house: 'text', street: 'int', booth: 'int', member_id: 'text', at: 'bigint', outcome: 'text' }, days.flatMap(d => d.visits).map(v => ({ ...row, id: v.id, house: v.house, street: v.street, booth: v.booth, member_id: v.member, at: v.at, outcome: v.outcome })));
  for (const p of C.seedPolls(B)) { await c.query('insert into app.poll values ($1,$2,$3,$4,$5,true)', [t, p.id, o.seat, p.label, p.cycle]); await put(c, 'app.booth_result', { tenant_id: 'uuid', poll_id: 'text', booth: 'int', electors: 'int', votes: 'jsonb' }, p.booths.map((b, i) => ({ tenant_id: t, poll_id: p.id, booth: i, electors: b.electors, votes: b.votes })), { votes: 'array(select x::int from jsonb_array_elements_text(r.votes) x)' }); }
  const seats = stateSeats(); await put(c, 'app.seat_summary', { tenant_id: 'uuid', seat: 'text', ord: 'int', data: 'jsonb', synthetic: 'boolean' }, C.seedSeats(seats).map((data, i) => ({ tenant_id: t, seat: `${seats[i].s}-${seats[i].no}`, ord: i, data, synthetic: true })));
  for (const a of as.sort((x, y) => x.at - y.at)) { C.appendAudit(log, { at: a.at, actor: a.by, action: 'assignment.create', target: `${a.id}: booth ${a.booth + 1}, ${a.streets.length} streets, for ${a.member}` }); if (a.status !== 'pending') C.appendAudit(log, { at: a.statusAt, actor: a.member, action: 'assignment.status', target: `${a.id}: ${a.status}` }); }
  await put(c, 'app.audit', { tenant_id: 'uuid', n: 'int', at: 'bigint', actor: 'text', action: 'text', target: 'text', prev: 'text', hash: 'text' }, log.map(x => ({ tenant_id: t, ...x })));
  return t;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL');
  const c = new pg.Client(process.env.DATABASE_URL), password = process.env.SEED_PASSWORD || randomBytes(9).toString('base64url'); await c.connect(); await c.query('begin');
  await seedGeography(c, 'AP-160'); const t = await seedTenant(c, { slug: 'demo', name: 'Dharmavaram demo campaign', seat: 'AP-160', password, domain: 'dharmavaram.example' }); await c.query('commit'); await c.end();
  console.log(t ? `Seeded. Sign in as manager@dharmavaram.example, coordinator0@dharmavaram.example or anitha@dharmavaram.example${process.env.SEED_PASSWORD ? ' with SEED_PASSWORD' : `, password ${password}`}` : 'The demo tenant already exists, nothing changed');
}
