import type { BBox, LL } from './geo.ts';

export interface Mandal { lgd: number; name: string; te: string; km2: number; bbox: BBox; at: LL; g: string[][] }
export interface Village { lgd: number; name: string; te: string; soi: string; gp: string; m: number; km2: number; nb: number; bbox: BBox; at: LL; g: string[][] }
export interface Ward { no: number; v: number; syn: 1; bbox: BBox; at: LL; g: string[][] }
export interface Booth { v: number; w: number; syn: 1; nb: number; at: LL; bbox: BBox; g: string[][] }
export interface Boundaries {
  ac: { no: number; old: number; name: string; te: string; km2: number; bbox: BBox; g: string[][] };
  datameet: string[][]; mandals: Mandal[]; villages: Village[]; wards: Ward[]; booths: Booth[];
}
export interface StreetFile { names: string[]; b: number[]; c: number[]; n: number[]; g: string[] }
export interface StateSeat { s: 'AP' | 'TS'; no: number; old: number; name: string; d: string; pc: string; bbox: BBox; at: LL; g: string[][] }

export type Mode = 'walk' | 'auto' | 'car';
export const MODES: Mode[] = ['walk', 'auto', 'car'];
/** [lng, lat, seconds since track start, accuracy in metres] */
export type Fix = [number, number, number, number];
export interface Track { id: string; date: string; member: string; mode: Mode; start: number; fixes: Fix[] }

export type VisitOutcome = 'met' | 'locked' | 'revisit';
/**
 * A visit records that a team member called at a building. There is deliberately
 * no field for party preference, caste, religion or voter identity.
 */
export interface Visit { id: string; house: string; street: number; booth: number; member: string; at: number; outcome: VisitOutcome }

export type Status = 'pending' | 'active' | 'done';
export interface Assignment {
  id: string; date: string; member: string; booth: number; streets: number[]; mode: Mode;
  status: Status; note: string; by: string; at: number; statusAt: number; statusOp?: string;
}
export type Role = 'state_admin' | 'manager' | 'coordinator' | 'worker' | 'analyst';
export interface Member { id: string; name: string; te: string; role: Role; mandal: number; booths: number[] }

/** What a field worker is given: one village, or a whole mandal when `village` is -1. */
export interface Area { mandal: number; village: number }

export interface BoothPoll { electors: number; votes: number[] }
export interface Poll { id: string; label: string; cycle: number; booths: BoothPoll[] }
/** Fictional parties. Index 3 is every other candidate, index 4 is NOTA. */
export const PARTIES = ['Party A', 'Party B', 'Party C', 'Others', 'NOTA'] as const;
