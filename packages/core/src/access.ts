import type { Boundaries, Member, Role } from './types.ts';

export type Action = 'state.view' | 'boundary.edit' | 'boundary.publish' | 'assignment.create' | 'assignment.update' | 'track.create' | 'visit.create' | 'election.view' | 'audit.view' | 'team.view' | 'scenario.run';
const ALL: Action[] = ['state.view', 'boundary.edit', 'boundary.publish', 'assignment.create', 'assignment.update', 'track.create', 'visit.create', 'election.view', 'audit.view', 'team.view', 'scenario.run'];
export const PERMISSIONS: Record<Role, Action[]> = {
  state_admin: ALL,
  manager: ALL.filter(a => a !== 'state.view'),
  coordinator: ['boundary.edit', 'assignment.create', 'assignment.update', 'track.create', 'visit.create', 'election.view', 'team.view'],
  worker: ['assignment.update', 'track.create', 'visit.create'],
  analyst: ['state.view', 'election.view', 'scenario.run', 'team.view'],
};
export const can = (role: Role, a: Action) => PERMISSIONS[role].includes(a);

/** Booths a member may see or act on. */
export function boothScope(m: Pick<Member, 'role' | 'mandal' | 'booths'>, b: Boundaries): (booth: number) => boolean {
  if (m.role === 'worker') { const s = new Set(m.booths); return x => s.has(x); }
  if (m.role === 'coordinator') return x => b.villages[b.booths[x]?.v]?.m === m.mandal;
  return () => true;
}
