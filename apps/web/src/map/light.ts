/** Day and night for the whole app: the map's colours, the panels, and the sun in the optional 3D view. */
export type Light = 'day' | 'night';
type V = [number, number, number];

/** The flat map. */
export interface FlatLook { land: string; road: string; edge: string; main: string; mainEdge: string; roof: string; roofLine: string; water: string; park: string; veil: string; blank: string; ink: string; quiet: string; halo: string; line: string; met: string; locked: string; revisit: string }
export const FLAT: Record<Light, FlatLook> = {
  day: { land: '#eef0ec', road: '#ffffff', edge: '#ccd4d0', main: '#fddf8d', mainEdge: '#dfae4b', roof: '#d6dcd9', roofLine: '#b9c4bf', water: '#9ad2eb', park: '#cfe6c6', veil: '#ffffff', blank: '#e9eeec', ink: '#102f37', quiet: '#51676e', halo: '#ffffff', line: '#ef9500', met: '#008362', locked: '#e3a008', revisit: '#d5521b' },
  night: { land: '#24333d', road: '#4d6370', edge: '#1b2831', main: '#93743b', mainEdge: '#2d2a20', roof: '#3b4d58', roofLine: '#51656f', water: '#1d4c68', park: '#2b4d40', veil: '#0d1f26', blank: '#14262e', ink: '#f2f7f8', quiet: '#b0c4cc', halo: '#17272f', line: '#ffb020', met: '#23c39a', locked: '#f2b632', revisit: '#ff8150' },
};

/** Roads and sky over satellite imagery and in 3D. `far` is imagery brightness, saturation and contrast; `near` is how much of it shows close up. */
export interface GroundLook { bg: string; road: string; main: string; edge: string; water: string; mask: string; far: V; near: number; line: string; sky: string; horizon: string; fog: string }
export const GROUND: Record<Light, GroundLook> = {
  day: { bg: '#d3cbbb', road: '#fbfaf7', main: '#ffe6a3', edge: '#8d8a80', water: '#6fb2cf', mask: '#e9eeec', far: [1, 0.12, 0.08], near: 0.42, line: '#ffffff', sky: '#4f9be0', horizon: '#dbe9f3', fog: '#d5e1ea' },
  night: { bg: '#161c2a', road: '#364058', main: '#6b5a48', edge: '#0d121d', water: '#12304a', mask: '#14262e', far: [0.42, -0.3, 0.1], near: 0.3, line: '#b0c4cc', sky: '#050914', horizon: '#26365c', fog: '#131b2e' },
};

export interface SceneLight { sunDir: V; sun: V; amb: V; sky: V; street: V; lit: number; fog: V; shadow: number; add: number }
const dir = (az: number, el: number): V => { const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180; return [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)]; };
const hex = (h: string): V => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as V;
export const SCENE: Record<Light, SceneLight> = {
  day: { sunDir: dir(128, 46), sun: [0.68, 0.6, 0.47], amb: [0.58, 0.59, 0.62], sky: hex('#9cc4e4'), street: [0, 0, 0], lit: 0, fog: hex('#d5e1ea'), shadow: 0.3, add: 0 },
  night: { sunDir: dir(210, 52), sun: [0.12, 0.16, 0.26], amb: [0.13, 0.16, 0.25], sky: hex('#1c2948'), street: [0.44, 0.26, 0.1], lit: 0.5, fog: hex('#131b2e'), shadow: 0.35, add: 1 },
};
export const mix = (a: SceneLight, b: SceneLight, k: number): SceneLight => Object.fromEntries((Object.keys(a) as (keyof SceneLight)[]).map(q => { const x = a[q], y = b[q]; return [q, Array.isArray(x) ? x.map((v, i) => v + ((y as V)[i] - v) * k) : (x as number) + ((y as number) - (x as number)) * k]; })) as unknown as SceneLight;
