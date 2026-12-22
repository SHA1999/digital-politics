import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
const N = 2 ** 15, r = 8, p = 1, opt = { N, r, p, maxmem: 128 * N * r * 2 };
const run = (pw: string, salt: Buffer) => new Promise<Buffer>((ok, no) => scrypt(pw.normalize('NFKC'), salt, 32, opt, (e, k) => (e ? no(e) : ok(k))));
export async function hashPassword(pw: string) { const salt = randomBytes(16); return `scrypt$${salt.toString('base64')}$${(await run(pw, salt)).toString('base64')}`; }
const DUMMY = `scrypt$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(32).toString('base64')}`;
/** Does the same work for an unknown account, so response time does not reveal which emails exist. */
export async function checkPassword(pw: string, stored: string | undefined) { const [, s, k] = (stored ?? DUMMY).split('$'), got = await run(pw, Buffer.from(s, 'base64')); return timingSafeEqual(got, Buffer.from(k, 'base64')) && stored !== undefined; }
