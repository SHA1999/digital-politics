import { buildApp } from './app.ts';
import { makePool } from './db.ts';
const { DATABASE_URL, JWT_SECRET, CORS_ORIGINS = 'http://localhost:5173', PORT = '8080', HOST = '0.0.0.0' } = process.env;
if (!DATABASE_URL || !JWT_SECRET) throw new Error('Set DATABASE_URL and JWT_SECRET (32 characters or more)');
const pool = makePool(DATABASE_URL), app = await buildApp({ pool, secret: JWT_SECRET, origins: CORS_ORIGINS.split(',').map(s => s.trim()).filter(Boolean), logger: true });
await app.listen({ port: +PORT, host: HOST });
for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => app.close().then(() => pool.end()).then(() => process.exit(0)));
