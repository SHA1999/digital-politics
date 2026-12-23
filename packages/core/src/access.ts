import type { Area, Boundaries, Member, Role } from './types.ts';

export type Action = 'state.view' | 'boundary.edit' | 'boundary.publish' | 'assignment.create' | 'assignment.update' | 'track.create' | 'visit.create' | 'election.view' | 'audit.view' | 'team.view' | 'scenario.run' | 'member.assign';
const ALL: Action[] = ['state.view', 'boundary.edit', 'boundary.publish', 'assignment.create', 'assignment.update', 'track.create', 'visit.create', 'election.view', 'audit.view', 'team.view', 'scenario.run', 'member.assign'];
export const PERMISSIONS: Record<Role, Action[]> = {
  state_admin: ALL,
  manager: ALL.filter(a => a !== 'state.view'),
  coordinator: ['boundary.edit', 'assignment.create', 'assignment.update', 'track.create', 'visit.create', 'election.view', 'team.view', 'member.assign'],
  worker: ['assignment.update', 'track.create', 'visit.create'],
  analyst: ['state.view', 'election.view', 'scenario.run', 'team.view'],
};
export const can = (role: Role, a: Action) => PERMISSIONS[role].includes(a);

/** Villages a member may see: whole ones, so a map never stops halfway down a street. Null means the whole constituency. */
export function areaVillages(m: Pick<Member, 'role' | 'mandal' | 'booths'>, b: Boundaries): Set<number> | null {
  if (m.role === 'worker') return new Set(m.booths.flatMap(x => (b.booths[x] ? [b.booths[x].v] : [])));
  if (m.role === 'coordinator') return new Set(b.villages.flatMap((v, i) => (v.m === m.mandal ? [i] : [])));
  return null;
}
/** Every booth of a mandal, or of one village in it. */
export const boothsOf = (a: Area, b: Boundaries): number[] => b.booths.flatMap((x, i) => (b.villages[x.v].m === a.mandal && (a.village < 0 || x.v === a.village) ? [i] : []));
export const areaName = (a: Area, b: Boundaries) => (a.village < 0 ? `${b.mandals[a.mandal].name} mandal` : b.villages[a.village].name);
/** Puts the newest area given to each member on top of the member list. */
export const withAreas = (list: Member[], areas: Record<string, Area>, b: Boundaries): Member[] => list.map(m => { const a = areas[m.id]; return a && m.role === 'worker' ? { ...m, mandal: a.mandal, booths: boothsOf(a, b) } : m; });

/** Booths a member may see or act on. */
export function boothScope(m: Pick<Member, 'role' | 'mandal' | 'booths'>, b: Boundaries): (booth: number) => boolean {
  const s = areaVillages(m, b); return s ? x => s.has(b.booths[x]?.v) : () => true;
}
