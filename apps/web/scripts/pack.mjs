// Turns dist/ into dist-packed/: the same app with map tiles and buildings grouped into about 30 JSON files.
// Build first with VITE_PACKED=1. Useful where a host limits the number of files.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { packName } from '../src/packs.ts';
const root = join(import.meta.dirname, '..'), from = join(root, 'dist'), to = join(root, 'dist-packed'), packs = {};
rmSync(to, { recursive: true, force: true }); cpSync(from, to, { recursive: true, filter: f => !/data\/(sat|dem|b)$|sw\.js$|workbox-[0-9a-f]+\.js$/.test(f) });
for (const kind of ['sat', 'dem']) for (const z of readdirSync(join(from, 'data', kind))) for (const x of readdirSync(join(from, 'data', kind, z))) for (const f of readdirSync(join(from, 'data', kind, z, x))) (packs[packName(kind, +z, +x)] ??= {})[`${z}/${x}/${f.split('.')[0]}`] = readFileSync(join(from, 'data', kind, z, x, f)).toString('base64');
for (const f of readdirSync(join(from, 'data/b'))) (packs[packName('b', 0, +f.split('.')[0])] ??= {})[f.split('.')[0]] = JSON.parse(readFileSync(join(from, 'data/b', f), 'utf8'));
mkdirSync(join(to, 'data/p')); for (const [n, p] of Object.entries(packs)) writeFileSync(join(to, 'data/p', `${n}.json`), JSON.stringify(p));
console.log(Object.keys(packs).length, 'packs');
