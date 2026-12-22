/** Small models built from primitives, so nothing has to be downloaded. Metres, x forward, z up. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type P = [number, number, number];
/** Gives a part one colour. `emi` is how much it glows. */
function paint(g: THREE.BufferGeometry, color: string, emi = 0) {
  g = g.index ? g.toNonIndexed() : g; const n = g.attributes.position.count, c = new THREE.Color(color).convertLinearToSRGB(), a = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b, emi], i * 4);
  g.setAttribute('aC', new THREE.BufferAttribute(a, 4)); g.deleteAttribute('uv'); return g;
}
const box = (s: P, at: P, color: string, emi = 0, taper = 1, shift = 0) => {
  const g = new THREE.BoxGeometry(...s), p = g.attributes.position;
  if (taper !== 1) { for (let i = 0; i < p.count; i++) if (p.getZ(i) > 0) p.setXYZ(i, p.getX(i) * taper + shift, p.getY(i) * (taper + (1 - taper) * 0.45), p.getZ(i)); g.computeVertexNormals(); }
  return paint(g.translate(...at), color, emi);
};
const cyl = (r: number, h: number, at: P, color: string, axis: 'x' | 'y' | 'z' = 'z', r2 = r, seg = 10, emi = 0) => { const g = new THREE.CylinderGeometry(r2, r, h, seg); if (axis === 'z') g.rotateX(Math.PI / 2); if (axis === 'x') g.rotateZ(-Math.PI / 2); return paint(g.translate(...at), color, emi); };
const ball = (r: number, at: P, color: string, detail = 1, sq: P = [1, 1, 1]) => paint(new THREE.IcosahedronGeometry(r, detail).scale(...sq).translate(...at), color);
const join = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts)!;
const wheels = (xs: [number, number][], r: number, w: number) => xs.flatMap(([x, y]) => [cyl(r, w, [x, y, r], '#15171b', 'y', r, 12), cyl(r * 0.5, w + 0.02, [x, y, r], '#b9bec6', 'y', r * 0.5, 8)]);
const flag = (at: P, h: number, color: string) => { const s = new THREE.PlaneGeometry(1, 0.6, 5, 1).rotateX(Math.PI / 2), p = s.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, Math.sin(p.getX(i) * 5) * 0.09); s.translate(at[0] - 0.5, at[1], at[2] + h - 0.32); s.computeVertexNormals(); return [cyl(0.025, h, [at[0], at[1], at[2] + h / 2], '#d8dade', 'z', 0.025, 5), paint(s, color, 0.25)]; };
const speaker = (at: P, back = false) => [cyl(back ? 0.24 : 0.09, 0.38, at, '#c9ced6', 'x', back ? 0.09 : 0.24, 10)];

export const auto = (c: string) => join([
  box([1.5, 1.24, 0.62], [-0.42, 0, 0.62], '#12663f'), box([1.5, 1.28, 0.1], [-0.42, 0, 0.98], '#f5b81c'), box([0.95, 1.0, 0.72], [0.72, 0, 0.66], '#f5b81c', 0, 0.62, -0.12),
  box([0.06, 1.0, 0.56], [0.5, 0, 1.32], '#9fc4d8', 0.1), box([1.95, 1.3, 0.14], [-0.22, 0, 1.76], '#f5b81c', 0, 0.9), box([0.1, 1.24, 0.75], [-1.12, 0, 1.36], '#f5b81c'), ...[0.6, -0.6].map(y => box([0.06, 0.06, 0.8], [0.48, y, 1.36], '#1a1c20')),
  box([0.5, 1.1, 0.42], [-0.7, 0, 1.14], '#2b2d33'), cyl(0.13, 0.08, [1.2, 0, 0.82], '#fff6d8', 'x', 0.13, 10, 1), ...[0.5, -0.5].map(y => box([0.05, 0.14, 0.1], [-1.19, y, 0.7], '#ff3b30', 0.9)),
  ...wheels([[0.98, 0], [-0.75, 0.6], [-0.75, -0.6]], 0.24, 0.12), ...speaker([0.35, 0, 2.0]), ...speaker([-0.55, 0, 2.0], true), ...flag([-0.95, 0.5, 1.8], 1.5, c),
]);
export const car = (c: string) => join([
  box([4.3, 1.8, 0.62], [0, 0, 0.72], '#f2f4f7', 0, 0.97), box([4.36, 1.84, 0.2], [0, 0, 0.42], '#23262d'), box([2.7, 1.62, 0.66], [-0.3, 0, 1.34], '#1b2430', 0.05, 0.8, -0.05), box([2.1, 1.36, 0.06], [-0.35, 0, 1.69], '#f2f4f7'),
  ...[0.62, -0.62].flatMap(y => [box([0.08, 0.36, 0.14], [2.13, y, 0.8], '#fff6d8', 1), box([0.06, 0.3, 0.16], [-2.14, y, 0.84], '#ff3b30', 0.9)]), box([0.06, 0.9, 0.18], [2.14, 0, 0.7], '#30343c'),
  ...wheels([[1.35, 0.84], [1.35, -0.84], [-1.35, 0.84], [-1.35, -0.84]], 0.36, 0.22), ...speaker([0.3, 0.35, 1.92]), ...speaker([0.3, -0.35, 1.92]), ...speaker([-0.8, 0, 1.92], true), ...flag([1.7, 0.75, 1.0], 1.5, c), ...flag([1.7, -0.75, 1.0], 1.5, c),
]);
const person = (x: number, y: number, top: string, legs: string, step: number) => [
  ...[0.09, -0.09].map((o, i) => cyl(0.075, 0.8, [x + (i ? step : -step), y + o, 0.4], legs, 'z', 0.09, 6)), cyl(0.17, 0.62, [x, y, 1.08], top, 'z', 0.21, 8), ball(0.13, [x, y, 1.56], '#7a4a2f', 1), ball(0.135, [x - 0.02, y, 1.6], '#17120f', 1, [1, 1, 0.85]),
  ...[0.25, -0.25].map((o, i) => cyl(0.05, 0.55, [x + (i ? -step : step), y + o, 1.08], top, 'z', 0.055, 5)),
];
export const walkers = (c: string) => join([...person(0.9, 0, '#f7f7f4', '#f7f7f4', 0.12), ...person(0, 0.75, '#e9d7b8', '#39445c', -0.1), ...person(-0.1, -0.7, '#c7556f', '#7e2f49', 0.1), ...person(-1.1, 0.25, '#7fa7c9', '#2e3340', 0.12), ...person(-1.3, -0.95, '#f0b43c', '#b05c2c', -0.12), ...flag([0.05, 1.05, 0.9], 1.9, c), ...flag([-1.25, 0.0, 0.9], 1.9, c)]);

const leaf = ['#5f9a45', '#74ad52', '#4f8540'];
export const tree = () => join([cyl(0.16, 2.2, [0, 0, 1.1], '#5b4634', 'z', 0.1, 5), ball(1.7, [0, 0, 3.3], leaf[0], 1, [1, 1, 0.82]), ball(1.15, [1.0, 0.4, 2.9], leaf[1], 0), ball(1.1, [-0.8, 0.8, 3.1], leaf[2], 0), ball(1.05, [-0.2, -1.0, 2.8], leaf[1], 0)]);
export const palm = () => {
  const fr: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) { const g = new THREE.PlaneGeometry(2.7, 0.62, 4, 1), p = g.attributes.position; for (let k = 0; k < p.count; k++) { const x = p.getX(k) + 1.35, w = 1 - Math.abs(x / 2.7 - 0.4) * 1.3; p.setXYZ(k, x, p.getY(k) * w, 0.55 * x - 0.36 * x * x); } g.computeVertexNormals(); g.rotateZ((i / 9) * Math.PI * 2 + (i % 2) * 0.2).translate(0.35, 0, 6.6 + (i % 2) * 0.25); fr.push(paint(g, i % 2 ? '#7db04f' : '#639a45')); }
  return join([cyl(0.17, 6.7, [0.17, 0, 3.35], '#7a6650', 'z', 0.11, 6), ...fr]);
};
