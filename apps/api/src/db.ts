import pg from 'pg';
pg.types.setTypeParser(20, Number);        // bigint: epoch milliseconds and counters, all below 2^53
pg.types.setTypeParser(1082, s => s);      // date: keep YYYY-MM-DD, never shift it through a time zone

export type Tx = pg.PoolClient;
export function makePool(url: string) {
  const p = new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL ?? 10), statement_timeout: 20000, idle_in_transaction_session_timeout: 30000 });
  // Without a listener, a database restart would end the process. The pool replaces the lost connection by itself.
  p.on('error', e => console.error('idle database connection lost:', e.message)); return p;
}

/** Runs `f` as the restricted role with one tenant visible. Row-level security does the filtering. */
export async function asTenant<T>(pool: pg.Pool, tenant: string | null, f: (c: Tx) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin'); await c.query('set local role kshetra_app'); await c.query("select set_config('app.tenant_id', $1, true)", [tenant ?? '']);
    const r = await f(c); await c.query('commit'); return r;
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
}
