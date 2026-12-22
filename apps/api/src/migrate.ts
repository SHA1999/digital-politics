import { readdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

const DIR = new URL('../../../db/migrations/', import.meta.url);
/** Applies new files in db/migrations in name order, each in its own transaction. */
export async function migrate(url: string, log = console.log) {
  const c = new pg.Client(url); await c.connect();
  try {
    await c.query('select pg_advisory_lock(7201160)');
    await c.query('create table if not exists public.schema_migration (name text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await c.query('select name from public.schema_migration')).rows.map(r => r.name));
    for (const f of (await readdir(DIR)).filter(x => x.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      await c.query('begin');
      try { await c.query(await readFile(new URL(f, DIR), 'utf8')); await c.query('insert into public.schema_migration (name) values ($1)', [f]); await c.query('commit'); log(`applied ${f}`); } catch (e) { await c.query('rollback'); throw new Error(`${f}: ${(e as Error).message}`); }
    }
  } finally { await c.end(); }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) { if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL'); await migrate(process.env.DATABASE_URL); }
