/** IndexedDB queue. Falls back to memory when storage is blocked, for example in private windows. */
import type { Op } from '@kshetra/core';
type Row = { id: string; op: Op; sent: 0 | 1 };
let mem: Row[] = []; let db: IDBDatabase | null = null;
const open = () => new Promise<IDBDatabase | null>(res => {
  if (db) return res(db);
  try { const r = indexedDB.open('kshetra', 1); r.onupgradeneeded = () => r.result.createObjectStore('ops', { keyPath: 'id' }); r.onsuccess = () => res((db = r.result)); r.onerror = () => res(null); r.onblocked = () => res(null); } catch { res(null); }
});
const tx = async <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> => { const d = await open(); if (!d) return; return new Promise(res => { const r = f(d.transaction('ops', mode).objectStore('ops')); r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); }); };

export async function allOps(): Promise<Row[]> { return ((await tx('readonly', s => s.getAll())) as Row[] | undefined) ?? mem; }
export async function putOp(op: Op, sent: 0 | 1) { mem = [...mem.filter(r => r.id !== op.id), { id: op.id, op, sent }]; await tx('readwrite', s => s.put({ id: op.id, op, sent })); }
export async function dropOp(id: string) { mem = mem.filter(r => r.id !== id); await tx('readwrite', s => s.delete(id)); }
export async function clearOps() { mem = []; await tx('readwrite', s => s.clear()); }
