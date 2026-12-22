import type { Assignment, AuditEntry, Member, Op, Poll, SeatPerf, Track, Visit } from '@kshetra/core';
/** Set VITE_API_URL to run against the server; without it the app is a self-contained demo. */
export const API_URL: string = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
export interface Boot { me: string; today: string; members: Member[]; assignments: Assignment[]; visits: Visit[]; tracks: Track[]; boundaries: Op[]; polls: Poll[]; audit: AuditEntry[]; seats: SeatPerf[]; synthetic: boolean; cursor: number }
export interface SyncReply { accepted: string[]; rejected: { id: string; reason: string }[]; ops: Op[]; cursor: number; audit: AuditEntry[] }
export class HttpError extends Error { constructor(public status: number, m: string) { super(m); } }
async function call<T>(path: string, body?: unknown): Promise<T> {
  // A field phone keeps its session, so the app opens without a signal; the token itself expires after 12 hours.
  const r = await fetch(API_URL + path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(api.token ? { authorization: `Bearer ${api.token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) api.token = ''; if (!r.ok) throw new HttpError(r.status, (await r.json().catch(() => null))?.error ?? `HTTP ${r.status}`);
  return r.json();
}
export const api = {
  get token() { try { return localStorage.getItem('token') ?? ''; } catch { return ''; } },
  set token(t: string) { try { if (t) localStorage.setItem('token', t); else localStorage.removeItem('token'); } catch { /* storage blocked */ } },
  cursor: 0,
  async login(email: string, password: string) { this.token = (await call<{ token: string }>('/v1/login', { email, password })).token; },
  bootstrap: () => call<Boot>('/v1/bootstrap'),
  sync: (ops: Op[]) => call<SyncReply>('/v1/sync', { ops, since: api.cursor }).then(r => { api.cursor = r.cursor; return r; }),
};
