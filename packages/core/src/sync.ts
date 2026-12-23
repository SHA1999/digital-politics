/**
 * Offline sync and audit. Every change is an operation with a client-made id, so replaying a
 * batch after a dropped connection is harmless and devices converge whatever order ops arrive in.
 */
import { sha256 } from './sha256.ts';
import { areaName, boothScope, can } from './access.ts';
import type { Area, Assignment, Boundaries, Member, Status, Track, Visit } from './types.ts';

export type Payload =
  | { type: 'assignment.create'; data: Assignment }
  | { type: 'assignment.status'; data: { id: string; status: Status } }
  | { type: 'track.add'; data: Track }
  | { type: 'visit.add'; data: Visit }
  | { type: 'boundary.save'; data: { layer: string; unit: number; name: string; g: number[][][][]; issues: number } }
  | { type: 'boundary.publish'; data: { layer: string; unit: number; name: string; draft: string } }
  | { type: 'member.area'; data: Area & { member: string; name: string } };
export type Op = Payload & { id: string; device: string; actor: string; at: number };

export interface Shared { assignments: Record<string, Assignment>; tracks: Record<string, Track>; visits: Record<string, Visit>; boundaries: Record<string, { op: string; at: number; name: string; g: number[][][][]; published?: number }>; areas: Record<string, Area & { at: number; op: string }>; pendingStatus: Record<string, { status: Status; at: number; op: string }>; seen: Set<string> }
export const emptyShared = (): Shared => ({ assignments: {}, tracks: {}, visits: {}, boundaries: {}, areas: {}, pendingStatus: {}, seen: new Set() });

const newer = (at: number, op: string, at2: number, op2 = '') => at > at2 || (at === at2 && op > op2);

/** Applies one op in place. Returns false when it was already applied. */
export function applyOp(s: Shared, op: Op): boolean {
  if (s.seen.has(op.id)) return false; s.seen.add(op.id);
  switch (op.type) {
    case 'assignment.create': {
      if (s.assignments[op.data.id]) break;
      const a = { ...op.data }, w = s.pendingStatus[a.id];
      if (w && newer(w.at, w.op, a.statusAt)) { a.status = w.status; a.statusAt = w.at; a.statusOp = w.op; }
      delete s.pendingStatus[a.id]; s.assignments[a.id] = a; break;
    }
    case 'assignment.status': {
      const a = s.assignments[op.data.id];
      if (!a) { const w = s.pendingStatus[op.data.id]; if (!w || newer(op.at, op.id, w.at, w.op)) s.pendingStatus[op.data.id] = { status: op.data.status, at: op.at, op: op.id }; }
      else if (newer(op.at, op.id, a.statusAt, a.statusOp)) s.assignments[a.id] = { ...a, status: op.data.status, statusAt: op.at, statusOp: op.id };
      break;
    }
    case 'track.add': s.tracks[op.data.id] ??= op.data; break;
    case 'visit.add': s.visits[op.data.id] ??= op.data; break;
    case 'boundary.save': { const k = `${op.data.layer}:${op.data.unit}`, b = s.boundaries[k]; if (!b || newer(op.at, op.id, b.at, b.op)) s.boundaries[k] = { op: op.id, at: op.at, name: op.data.name, g: op.data.g }; break; }
    // Names the exact draft that was reviewed, so a later edit is never published by accident.
    case 'boundary.publish': { const b = s.boundaries[`${op.data.layer}:${op.data.unit}`]; if (b?.op === op.data.draft) b.published = op.at; break; }
    case 'member.area': { const { member, mandal, village } = op.data, a = s.areas[member]; if (!a || newer(op.at, op.id, a.at, a.op)) s.areas[member] = { mandal, village, at: op.at, op: op.id }; }
  }
  return true;
}

/** Server-side authorisation, also used by the client to disable what will be refused. Returns a reason or null. */
export function refuse(op: Op, m: Member, b: Boundaries, s: Pick<Shared, 'assignments'>, team: Member[] = []): string | null {
  if (op.actor !== m.id) return 'actor does not match the signed-in member';
  const need = { 'assignment.create': 'assignment.create', 'assignment.status': 'assignment.update', 'track.add': 'track.create', 'visit.add': 'visit.create', 'boundary.save': 'boundary.edit', 'boundary.publish': 'boundary.publish', 'member.area': 'member.assign' } as const;
  if (!can(m.role, need[op.type])) return `role ${m.role} may not ${need[op.type]}`;
  const inScope = boothScope(m, b);
  if (op.type === 'visit.add') { if (op.data.member !== m.id) return 'visits can only be recorded by the visitor'; if (!inScope(op.data.booth)) return 'booth is outside your area'; }
  if (op.type === 'track.add' && op.data.member !== m.id) return 'tracks can only be uploaded by their owner';
  if (op.type === 'assignment.create') { if (!inScope(op.data.booth)) return 'booth is outside your area'; if (op.data.by !== m.id) return 'assignments must name their creator'; }
  if (op.type === 'assignment.status') { const a = s.assignments[op.data.id]; if (a && (m.role === 'worker' ? a.member !== m.id : !inScope(a.booth))) return m.role === 'worker' ? 'assignment belongs to someone else' : 'booth is outside your area'; }
  if (op.type === 'member.area') {
    const d = op.data, who = team.find(x => x.id === d.member); if (who?.role !== 'worker') return 'only a field worker can be given an area';
    if (!b.mandals[d.mandal] || (d.village >= 0 && b.villages[d.village]?.m !== d.mandal) || d.name !== areaName(d, b)) return 'no such area';
    if (m.role === 'coordinator' && (who.mandal !== m.mandal || d.mandal !== m.mandal)) return 'outside your mandal';
  }
  return null;
}

export interface AuditEntry { n: number; at: number; actor: string; action: string; target: string; prev: string; hash: string }
export const GENESIS = '0'.repeat(64);
const body = (e: Omit<AuditEntry, 'hash'>) => [e.n, e.at, e.actor, e.action, e.target, e.prev].join('|');
/** Appends to a hash chain: editing or deleting any earlier entry breaks every later hash. */
export function appendAudit(log: AuditEntry[], e: Pick<AuditEntry, 'at' | 'actor' | 'action' | 'target'>): AuditEntry {
  const last = log[log.length - 1], x = { n: (last?.n ?? 0) + 1, at: e.at, actor: e.actor, action: e.action, target: e.target, prev: last?.hash ?? GENESIS };
  const row = { ...x, hash: sha256(body(x)) }; log.push(row); return row;
}
/** Index of the first broken entry, or -1 when the chain is intact. Pass whole = false to check only the newest part of a longer log. */
export function verifyAudit(log: AuditEntry[], whole = true): number {
  if (!log.length) return -1; const first = whole ? 1 : log[0].n; let prev = whole ? GENESIS : log[0].prev;
  for (let i = 0; i < log.length; i++) { const { hash, ...x } = log[i]; if (x.n !== first + i || x.prev !== prev || sha256(body(x)) !== hash) return i; prev = hash; }
  return -1;
}
export function auditTarget(op: Op): string {
  switch (op.type) {
    case 'assignment.create': return `${op.data.id}: booth ${op.data.booth + 1}, ${op.data.streets.length} streets, for ${op.data.member}`;
    case 'assignment.status': return `${op.data.id}: ${op.data.status}`;
    case 'track.add': return `${op.data.id}: ${op.data.mode}, ${op.data.fixes.length} fixes`;
    case 'visit.add': return `${op.data.house}: ${op.data.outcome}`;
    case 'boundary.save': return `${op.data.layer} ${op.data.name}: ${op.data.issues} open issues`;
    case 'boundary.publish': return `${op.data.layer} ${op.data.name}: published`;
    case 'member.area': return `${op.data.member}: ${op.data.name}`;
  }
}
