import type { Assignment, AuditEntry, Member, Op, Poll, Track, Visit } from '@kshetra/core';
/** Set VITE_API_URL to run against the server; without it the app is a self-contained demo. */
export const API_URL: string = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
export interface Boot { me: string; today: string; members: Member[]; assignments: Assignment[]; visits: Visit[]; tracks: Track[]; boundaries: Op[]; polls: Poll[]; audit: AuditEntry[] }
export interface SyncReply { accepted: string[]; rejected: { id: string; reason: string }[]; ops: Op[]; cursor: number; audit: AuditEntry[] }
async function call<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(API_URL + path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(api.token ? { authorization: `Bearer ${api.token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) api.token = ''; if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `HTTP ${r.status}`);
  return r.json();
}
export const api = {
  get token() { try { return sessionStorage.getItem('token') ?? ''; } catch { return ''; } },
  set token(t: string) { try { sessionStorage.setItem('token', t); } catch { /* storage blocked */ } },
  cursor: 0,
  async login(email: string, password: string) { this.token = (await call<{ token: string }>('/v1/login', { email, password })).token; },
  bootstrap: () => call<Boot & { cursor: number }>('/v1/bootstrap').then(b => { api.cursor = b.cursor; return b; }),
  sync: (ops: Op[]) => call<SyncReply>('/v1/sync', { ops, since: api.cursor }).then(r => { api.cursor = r.cursor; return r; }),
};
