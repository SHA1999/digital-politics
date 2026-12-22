/** Three moods for the whole app: they set the sun, the ground, the sky and whether panels are light or dark. */
export type Light = 'day' | 'dusk' | 'night';
export const LIGHTS: Light[] = ['day', 'dusk', 'night'];
type V = [number, number, number];
export interface SceneLight { sunDir: V; sun: V; amb: V; sky: V; street: V; lit: number; fog: V; shadow: number; add: number }
export interface GroundLight { bg: string; road: string; main: string; edge: string; dash: string; water: string; mask: string; far: [number, number, number]; near: number; line: string; sky: string; horizon: string; fog: string; light: string; col: number }

const dir = (az: number, el: number): V => { const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180; return [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)]; };
const hex = (h: string): V => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as V;

export const SCENE: Record<Light, SceneLight> = {
  day: { sunDir: dir(128, 46), sun: [0.68, 0.6, 0.47], amb: [0.58, 0.59, 0.62], sky: hex('#9cc4e4'), street: [0, 0, 0], lit: 0, fog: hex('#d5e1ea'), shadow: 0.3, add: 0 },
  dusk: { sunDir: dir(262, 21), sun: [1.2, 0.77, 0.46], amb: [0.43, 0.45, 0.62], sky: hex('#6d7fb4'), street: [0.3, 0.17, 0.06], lit: 0.34, fog: hex('#d39a86'), shadow: 0.46, add: 0.75 },
  night: { sunDir: dir(210, 52), sun: [0.12, 0.16, 0.26], amb: [0.13, 0.16, 0.25], sky: hex('#1c2948'), street: [0.44, 0.26, 0.1], lit: 0.5, fog: hex('#131b2e'), shadow: 0.35, add: 1 },
};
/** `far`: satellite brightness, saturation and contrast. `near`: how much of it still shows between buildings, where 10 m pixels would only blur. */
export const GROUND: Record<Light, GroundLight> = {
  day: { bg: '#d3cbbb', road: '#fbfaf7', main: '#ffffff', edge: '#a9a294', dash: '#d8a93a', water: '#6fb2cf', mask: '#dfe6ea', far: [1, 0.12, 0.08], near: 0.42, line: '#ffffff', sky: '#4f9be0', horizon: '#dbe9f3', fog: '#d5e1ea', light: '#ffffff', col: 0.8 },
  dusk: { bg: '#8b7467', road: '#8f8a9e', main: '#a9a2b2', edge: '#4f4654', dash: '#ffd592', water: '#4f76a8', mask: '#1b2033', far: [0.86, 0.12, 0.12], near: 0.5, line: '#ffe3c2', sky: '#33498a', horizon: '#ffb07a', fog: '#d39a86', light: '#ffd9b8', col: 0.5 },
  night: { bg: '#161c2a', road: '#364058', main: '#6b5a48', edge: '#0d121d', dash: '#ffcf87', water: '#12304a', mask: '#070b14', far: [0.36, -0.3, 0.1], near: 0.3, line: '#9db4dd', sky: '#050914', horizon: '#26365c', fog: '#131b2e', light: '#c4d2f4', col: 0.42 },
};
export const mix = (a: SceneLight, b: SceneLight, k: number): SceneLight => Object.fromEntries((Object.keys(a) as (keyof SceneLight)[]).map(q => { const x = a[q], y = b[q]; return [q, Array.isArray(x) ? x.map((v, i) => v + ((y as V)[i] - v) * k) : (x as number) + ((y as number) - (x as number)) * k]; })) as unknown as SceneLight;
