/**
 * The 3D world drawn inside MapLibre's own WebGL context: lit buildings with windows, planar sun shadows, trees,
 * glowing campaign trails, vehicles and boundary curtains. Coordinates are metres east and north of ORIGIN.
 */
import * as THREE from 'three';
import type { CustomLayerInterface, CustomRenderMethodInput, Map as GLMap } from 'maplibre-gl';
import * as C from '@kshetra/core';
import { BASE, PACKED, packedTile, loadTrees } from '../data.ts';
import { auto, car, palm, tree, walkers } from './models.ts';
import { mix, SCENE, type Light, type SceneLight } from './light.ts';

const ORIGIN: C.LL = [77.72, 14.41], S = 1 / (2 * Math.PI * 6371008.8 * Math.cos((ORIGIN[1] * Math.PI) / 180));
const mx = (lng: number) => (lng + 180) / 360, my = (lat: number) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2, OX = mx(ORIGIN[0]), OY = my(ORIGIN[1]);
export const toLocal = (p: ArrayLike<number>): [number, number] => [(mx(p[0]) - OX) / S, -(my(p[1]) - OY) / S];

/** Ground heights from the bundled elevation tiles, read the same way MapLibre reads them. */
class Dem {
  private t = new Map<string, Promise<void>>(); private d = new Map<string, Float32Array>(); private cv = document.createElement('canvas');
  constructor(private z: number, private ok: (x: number, y: number) => boolean) { this.cv.width = this.cv.height = 256; }
  private px(x: number, y: number) { const n = 2 ** this.z * 256; return [(OX + x * S) * n, (OY - y * S) * n]; }
  private tile(x: number, y: number) {
    const k = `${x}/${y}`; let p = this.t.get(k);
    if (!p) this.t.set(k, (p = this.ok(x, y) ? (async () => {
      const buf = PACKED ? (await packedTile(`pack://dem/${this.z}/${k}`)).data : await (await fetch(`${BASE}/data/dem/${this.z}/${k}.png`)).arrayBuffer(), im = await createImageBitmap(new Blob([buf], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const g = this.cv.getContext('2d', { willReadFrequently: true })!; g.drawImage(im, 0, 0); const a = g.getImageData(0, 0, 256, 256).data, o = new Float32Array(65536); for (let i = 0; i < 65536; i++) o[i] = a[i * 4] * 256 + a[i * 4 + 1] + a[i * 4 + 2] / 256 - 32768; this.d.set(k, o);
    })().catch(() => { this.t.delete(k); }) : Promise.resolve()));
    return p;
  }
  load(pts: ArrayLike<number>[]) { const s = new Set<string>(); for (const p of pts) { const [x, y] = this.px(p[0], p[1]); for (const e of [-2, 2]) s.add(`${Math.floor((x + e) / 256)}/${Math.floor((y + e) / 256)}`); } return Promise.all([...s].map(k => { const [x, y] = k.split('/').map(Number); return this.tile(x, y); })); }
  private get(i: number, j: number) { const a = this.d.get(`${i >> 8}/${j >> 8}`); return a ? a[(j & 255) * 256 + (i & 255)] : NaN; }
  at(x: number, y: number) { const [u, v] = this.px(x, y), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, q = [this.get(i, j), this.get(i + 1, j), this.get(i, j + 1), this.get(i + 1, j + 1)], f = q.find(n => !Number.isNaN(n)) ?? 350, [c, d, e, g] = q.map(n => (Number.isNaN(n) ? f : n)); return (c * (1 - a) + d * a) * (1 - b) + (e * (1 - a) + g * a) * b; }
}

const COMMON = /* glsl */ `
uniform float uEx,uGrow,uWaveR,uW,uTime,uLit,uAdd,uMpp; uniform vec2 uWaveC; uniform vec3 uCam,uSunDir,uSun,uAmb,uSky,uStreet,uFog;
float grow(vec2 p){ return uGrow*smoothstep(0.,420.,uWaveR-distance(p,uWaveC)); }
vec3 haze(vec3 c,float d){ return mix(c,uFog,smoothstep(2.2,7.5,d)*.82); }
vec3 shade(vec3 c,vec3 n,float z){ float d=max(dot(n,uSunDir),0.); return c*(uAmb*(.72+.28*n.z)+uSun*d+uStreet*exp(-z*.28)*(1.-.5*n.z)); }`;

const BUILDING_V = COMMON + /* glsl */ `
attribute vec4 aN,aM; uniform sampler2D uState; varying vec3 vN,vP; varying vec4 vM,vSt; varying float vD,vK;
void main(){ float g=grow(position.xy); vec3 p=vec3(position.xy,aM.x*uEx+(position.z<0.?position.z:position.z*g)); vN=aN.xyz; vK=aN.w; vP=vec3(p.xy,position.z); vM=aM; int i=int(aM.z+.5); vSt=texelFetch(uState,ivec2(i&511,i>>9),0);
  if(dot(uCam-p,vN)<0.) vN=-vN; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); vD=gl_Position.w/uW; }`;
const BUILDING_F = COMMON + /* glsl */ `
varying vec3 vN,vP; varying vec4 vM,vSt; varying float vD,vK;
float h(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
void main(){
  float id=floor(vM.z+.5),a=h(vec3(id,3.,7.)),b=h(vec3(id,11.,5.)); vec3 n=normalize(vN),tint=b<.46?vec3(.95,.93,.89):b<.58?vec3(.80,.88,.94):b<.69?vec3(.96,.84,.72):b<.78?vec3(.80,.91,.85):b<.87?vec3(.97,.91,.72):b<.94?vec3(.93,.79,.81):vec3(.74,.72,.70);
  vec3 c=tint*(.9+.14*a),glow=vec3(0.);
  if(vK>.7) c=vec3(.10,.11,.13); else if(n.z>.5) c=mix(vec3(.70,.69,.68),tint,.3)*(.84+.18*a);
  else if(vK<.2){
    float f=vP.z/3.1,u=vM.y/2.6+a*3.; vec2 q=fract(vec2(u,f)),w=vec2(fwidth(u),fwidth(f)),cell=floor(vec2(u,f)); float det=1.-smoothstep(.3,.95,max(w.x,w.y)),top=step(f*3.1,vM.w-.6);
    vec2 lo=smoothstep(vec2(.27,.36)-w,vec2(.27,.36)+w,q),hi=1.-smoothstep(vec2(.73,.80)-w,vec2(.73,.80)+w,q); float win=lo.x*lo.y*hi.x*hi.y*top*step(.28,h(vec3(cell,id))),on=step(1.-uLit,h(vec3(cell.yx,id+9.)));
    vec3 glass=mix(vec3(.16,.19,.24),uSky,.42+.3*q.y); c=mix(c,glass,win*det*(1.-on*step(.01,uLit))); glow=vec3(1.,.72,.36)*(win*on*det+.16*uLit*top*(1.-det))*step(.01,uLit)*1.05; c*=1.-win*on*det*.8*step(.01,uLit);
    c*=1.-.22*(1.-smoothstep(.0,.07+w.y,q.y))*det;
  }
  c*=mix(.62,1.,smoothstep(-.2,3.4,vP.z)); float tone=vSt.a*(n.z>.5?1.:.66); if(vSt.a>.02) c=mix(c,vSt.rgb*(.8+.3*n.z),tone);
  c=shade(c,n,vP.z)+glow; if(vSt.a>.02) c+=vSt.rgb*uAdd*.2*tone; gl_FragColor=vec4(haze(c,vD),1.); }`;
/** The building mesh again, pressed flat along the sun's rays. The stencil keeps overlapping shadows from doubling. */
const SHADOW = (inst: boolean, obj: boolean) => COMMON + /* glsl */ `
${inst ? 'attribute vec4 iT; attribute float iR;' : obj ? 'uniform float uBase;' : 'attribute vec4 aM;'} varying float vD;
void main(){ vec3 p=position; float base; ${inst ? 'float s=iT.w*grow(iT.xy),c=cos(iR),d=sin(iR); p=vec3(c*p.x-d*p.y,d*p.x+c*p.y,p.z)*s; p.xy+=iT.xy; base=iT.z*uEx;' : obj ? 'vec4 w=modelMatrix*vec4(p,1.); base=uBase*uEx; p=vec3(w.xy,w.z-base);' : 'base=aM.x*uEx; p.z=max(p.z,0.)*grow(p.xy);'}
  p.xy-=uSunDir.xy/max(uSunDir.z,.2)*p.z; gl_Position=projectionMatrix*viewMatrix*vec4(p.xy,base,1.); vD=gl_Position.w/uW; }`;
const SHADOW_F = COMMON + `uniform float uShadow; varying float vD; void main(){ gl_FragColor=vec4(.02,.02,.07,uShadow*(1.-smoothstep(2.,5.,vD))*uGrow); }`;
const SOLID = (inst: boolean) => COMMON + /* glsl */ `
attribute vec4 aC; ${inst ? 'attribute vec4 iT; attribute float iR;' : ''} varying vec3 vN; varying vec4 vC; varying float vD,vZ;
void main(){ ${inst ? 'float s=iT.w*grow(iT.xy),c=cos(iR),d=sin(iR); vec3 p=vec3(c*position.x-d*position.y,d*position.x+c*position.y,position.z)*s+vec3(iT.xy,iT.z*uEx); vN=vec3(c*normal.x-d*normal.y,d*normal.x+c*normal.y,normal.z); vC=vec4(aC.rgb*(.82+.36*fract(iR*3.7)),aC.a);' : 'vec3 p=(modelMatrix*vec4(position,1.)).xyz; vN=normalize(mat3(modelMatrix)*normal); vC=aC;'}
  vZ=position.z; if(dot(uCam-p,vN)<0.&&aC.a<.3) vN=mix(vN,-vN,${inst ? '.0' : '1.'}); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); vD=gl_Position.w/uW; }`;
const SOLID_F = COMMON + `varying vec3 vN; varying vec4 vC; varying float vD,vZ; void main(){ vec3 c=shade(vC.rgb*(.7+.3*smoothstep(0.,2.,vZ)),normalize(vN),vZ+1.); c=mix(c,vC.rgb*1.15,vC.a*max(uAdd,.55)); gl_FragColor=vec4(haze(c,vD),1.); }`;
const RIBBON_V = COMMON + /* glsl */ `
attribute vec4 aR; attribute vec2 aD; uniform float uM,uPx; varying float vS,vT,vL;
void main(){ vec3 p=vec3(position.xy,position.z*uEx+.6); vec4 c=projectionMatrix*viewMatrix*vec4(p,1.); float w=max(uM,uPx*uMpp*c.w/uW); p.xy+=vec2(-aD.y,aD.x)*aR.x*w; vS=aR.x; vT=aR.y; vL=aR.z; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`;
const RIBBON_F = COMMON + `uniform float uNow,uHot; uniform vec3 uC; varying float vS,vT,vL; void main(){ if(vT>uNow) discard; float x=abs(vS),core=1.-smoothstep(.22,.36,x),halo=pow(1.-x,2.2),age=exp(-(uNow-vT)/420.),run=pow(.5+.5*sin(vL*.055-uTime*5.),10.)*uHot; vec3 c=mix(uC,vec3(1.),core*(.1+.3*age*uHot+.45*run)); gl_FragColor=vec4(c,(core*.8+halo*(.2+.3*age))*(.5+.4*max(age,uHot))*(1.-.22*uAdd)); }`;
const CURTAIN_V = COMMON + `attribute float aV; uniform float uH; varying float vV; varying vec2 vQ; void main(){ vV=aV; vQ=position.xy; vec3 p=vec3(position.xy,position.z*uEx+aV*uH); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`;
const CURTAIN_F = COMMON + `uniform vec3 uC; uniform float uO; varying float vV; varying vec2 vQ; void main(){ float a=pow(1.-vV,2.2)*.62+(1.-smoothstep(0.,.05,vV))*.5; gl_FragColor=vec4(mix(uC,vec3(1.),.25*(1.-smoothstep(0.,.06,vV))),a*uO); }`;
const PUCK_V = COMMON + `uniform vec3 uAt; uniform float uM,uPx; varying vec2 vQ; void main(){ vQ=position.xy; vec3 p=vec3(uAt.xy,uAt.z*uEx+.7); vec4 c=projectionMatrix*viewMatrix*vec4(p,1.); p.xy+=position.xy*max(uM,uPx*uMpp*c.w/uW); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`;
const PUCK_F = COMMON + `uniform vec3 uC; varying vec2 vQ; void main(){ float r=length(vQ),t=fract(uTime*.6),ring=smoothstep(.06,.0,abs(r-.62)),pulse=smoothstep(.09,0.,abs(r-t))*(1.-t); if(r>1.) discard; gl_FragColor=vec4(mix(uC,vec3(1.),ring*.4),ring*.95+pulse*.7+(1.-smoothstep(0.,.62,r))*.34); }`;
const BEAM_V = COMMON + `uniform vec3 uAt; uniform float uPx; varying vec2 vQ; void main(){ vQ=position.xy; vec3 p=vec3(uAt.xy,uAt.z*uEx); vec4 c=projectionMatrix*viewMatrix*vec4(p,1.); float k=uMpp*c.w/uW; vec2 to=normalize(uCam.xy-p.xy+vec2(.001)); p.xy+=vec2(-to.y,to.x)*position.x*5.*k; p.z+=position.y*uPx*k; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`;
const BEAM_F = COMMON + `uniform vec3 uC; varying vec2 vQ; void main(){ float x=abs(vQ.x); gl_FragColor=vec4(mix(uC,vec3(1.),1.-smoothstep(0.,.3,x)),pow(1.-x,1.6)*pow(1.-vQ.y,1.4)*.95); }`;
const LAMP_V = COMMON + `varying vec2 vQ; void main(){ vQ=position.xy; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }`;
const LAMP_F = COMMON + `varying vec2 vQ; void main(){ float d=vQ.x/16.,s=abs(vQ.y)/(1.+vQ.x*.42); gl_FragColor=vec4(1.,.86,.6,pow(max(0.,1.-d),1.7)*(1.-smoothstep(.35,1.,s))*.62*uAdd); }`;

const COLUMN_V = COMMON + /* glsl */ `
attribute float aId; uniform sampler2D uCT,uHT; uniform float uK; varying vec3 vN; varying vec4 vC; varying float vT;
void main(){ ivec2 q=ivec2(int(aId+.5),0); vec4 h=texelFetch(uHT,q,0); float H=mix(h.r,h.g,uK); vC=texelFetch(uCT,q,0); vT=position.z; vec3 p=vec3(position.xy,position.z*H+h.b); vN=normal; if(dot(uCam-p,vN)<0.) vN=-vN; if(vC.a<.01) p.z=-1e5; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`;
const COLUMN_F = COMMON + `uniform float uLine; varying vec3 vN; varying vec4 vC; varying float vT; void main(){ vec3 n=normalize(vN); float side=1.-step(.5,n.z),d=.5+.5*dot(n,normalize(vec3(uSunDir.xy,.6))); vec3 c=vC.rgb*mix(.9+.12*uAdd,mix(.3,.62,d)*mix(.45,1.35,vT*vT),side); c=mix(c,mix(vC.rgb,vec3(1.),.62),uLine); gl_FragColor=vec4(c,1.); }`;
export interface TrackLine { id: string; c: string; mode: C.Mode; start: number; path: [number, number, number][] }
interface Live { t: TrackLine; xy: Float64Array; base: Float32Array; mesh: THREE.Mesh; body: THREE.Mesh; shadow: THREE.Mesh; puck: THREE.Mesh; beam: THREE.Mesh; lamp: THREE.Mesh; head: number }
interface House { i: number; h: string; ring: number[]; H: number; base: number; x: number; y: number }
export interface Pose { at: C.LL; heading: number; kmh: number; done: boolean; on: boolean }
export type Quality = 'high' | 'mid' | 'low';
const STATE: Record<string, [number, number, number, number]> = { met: [38, 224, 200, 235], locked: [255, 190, 60, 235], revisit: [255, 116, 82, 235] }, SEL: [number, number, number, number] = [255, 176, 32, 255], HOVER: [number, number, number, number] = [255, 255, 255, 110];
const PUCK = new THREE.PlaneGeometry(2, 2), BEAM = new THREE.PlaneGeometry(2, 1).translate(0, 0.5, 0), LAMP = new THREE.PlaneGeometry(16, 12, 8, 1).translate(8, 0, 0);
const CELL = 420, MAXID = 512 * 256;

export class Scene3D implements CustomLayerInterface {
  id = 'scene'; type = 'custom' as const; renderingMode = '3d' as const; show = { buildings: true, terrain: 1.7 }; quality: Quality = 'high';
  private r!: THREE.WebGLRenderer; private scene = new THREE.Scene(); private cam = new THREE.Camera(); private local = new THREE.Matrix4().makeTranslation(OX, OY, 0).multiply(new THREE.Matrix4().makeScale(S, -S, S)); private inv = new THREE.Matrix4();
  private map!: GLMap; private dem: Dem; private far: Dem; private cur: SceneLight = SCENE.dusk; private from: SceneLight = SCENE.dusk; private to: SceneLight = SCENE.dusk; private turn = 1;
  private st = new Uint8Array(MAXID * 4); private stTex = new THREE.DataTexture(this.st, 512, 256, THREE.RGBAFormat); private n = 0; private houses: House[] = []; private byHouse = new Map<string, number>(); private grid = new Map<string, number[]>(); private outcome = new Map<string, string>(); private sel = -1; private hov = -1;
  private town = new THREE.Group(); private green = new THREE.Group(); private runs = new THREE.Group(); private walls = { ac: new THREE.Group(), sel: new THREE.Group() }; private lives: Live[] = []; private clock = 0; private last = performance.now(); private waveOn = false; private pin: { puck: THREE.Mesh; beam: THREE.Mesh };
  private U = { uEx: { value: 1.7 }, uGrow: { value: 1 }, uWaveR: { value: 1e7 }, uWaveC: { value: new THREE.Vector2() }, uW: { value: 1 }, uTime: { value: 0 }, uLit: { value: 0 }, uAdd: { value: 0 }, uMpp: { value: 1 }, uCam: { value: new THREE.Vector3() }, uSunDir: { value: new THREE.Vector3(0, 0, 1) }, uSun: { value: new THREE.Vector3() }, uAmb: { value: new THREE.Vector3() }, uSky: { value: new THREE.Vector3() }, uStreet: { value: new THREE.Vector3() }, uFog: { value: new THREE.Vector3() }, uShadow: { value: 0.4 }, uState: { value: this.stTex } };
  private M: Record<'bld' | 'bldS' | 'inst' | 'instS' | 'solid', THREE.ShaderMaterial>; private treeG = tree(); private palmG = palm(); private models = new Map<string, THREE.BufferGeometry>();
  /** True while something moves, so the map keeps drawing. */ playing = false;

  constructor(tiles: Record<string, [number, number, number, number]>) {
    const within = (z: number) => (x: number, y: number) => { const [a, b, c, d] = tiles[z]; return x >= a && x <= b && y >= c && y <= d; };
    this.dem = new Dem(12, within(12)); this.far = new Dem(10, within(10));
    const solid = { transparent: true, blending: THREE.NoBlending, side: THREE.DoubleSide }, sh = { transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp, stencilZFail: THREE.KeepStencilOp };
    this.M = { bld: this.mat(BUILDING_V, BUILDING_F, solid), bldS: this.mat(SHADOW(false, false), SHADOW_F, sh), inst: this.mat(SOLID(true), SOLID_F, solid), instS: this.mat(SHADOW(true, false), SHADOW_F, sh), solid: this.mat(SOLID(false), SOLID_F, solid) };
    this.stTex.needsUpdate = true; this.scene.matrixWorldAutoUpdate = true; this.scene.add(this.town, this.green, this.runs, this.walls.ac, this.walls.sel); this.pin = { puck: this.puck('#ffb020', 5, 15), beam: this.beam('#ffb020', 110) }; this.pin.puck.visible = this.pin.beam.visible = false; this.scene.add(this.pin.puck, this.pin.beam);
  }
  private mat(v: string, f: string, o: THREE.ShaderMaterialParameters, u: Record<string, THREE.IUniform> = {}) { return new THREE.ShaderMaterial({ vertexShader: v, fragmentShader: f, uniforms: { ...this.U, ...u }, toneMapped: false, ...o }); }
  private glow(v: string, f: string, u: Record<string, THREE.IUniform>, depth = false) { return this.mat(v, f, { transparent: true, depthTest: depth, depthWrite: false, side: THREE.DoubleSide }, u); }
  private mesh(g: THREE.BufferGeometry, m: THREE.Material, order: number, cull = false) { const x = new THREE.Mesh(g, m); x.renderOrder = order; x.frustumCulled = cull; return x; }

  onAdd(map: GLMap, gl: WebGLRenderingContext | WebGL2RenderingContext) { this.map = map; this.r = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext }); this.r.autoClear = false; this.r.outputColorSpace = THREE.LinearSRGBColorSpace; }
  onRemove() { this.scene.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose(); }); this.r.dispose(); }
  repaint() { this.map?.triggerRepaint(); }

  setLight(l: Light, snap: boolean) { this.from = this.cur; this.to = SCENE[l]; this.turn = snap ? 1 : 0; if (snap) this.cur = this.to; this.blend(); this.repaint(); }
  private blend() { for (const m of this.additive) m.blending = this.to.add > 0.5 ? THREE.AdditiveBlending : THREE.NormalBlending; }
  private additive = new Set<THREE.ShaderMaterial>();
  /** Buildings rise outward from a point. */
  wave(at: C.LL) { const [x, y] = toLocal(at); this.U.uWaveC.value.set(x, y); this.U.uWaveR.value = 0; this.waveOn = true; this.repaint(); }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, a: CustomRenderMethodInput) {
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000), U = this.U, z = this.map.getZoom(); this.last = now;
    this.cam.projectionMatrix.fromArray(a.defaultProjectionData.mainMatrix as unknown as number[]).multiply(this.local); this.inv.copy(this.cam.projectionMatrix).invert(); this.cam.projectionMatrixInverse.copy(this.inv);
    const e = this.inv.elements; U.uCam.value.set(e[8] / e[11], e[9] / e[11], e[10] / e[11]);
    const c = this.map.getCenter(), [cx, cy] = toLocal([c.lng, c.lat]), ex = this.map.getTerrain() ? this.show.terrain : 0, m = this.cam.projectionMatrix.elements; U.uEx.value = ex; U.uW.value = m[3] * cx + m[7] * cy + m[11] * this.dem.at(cx, cy) * ex + m[15];
    U.uMpp.value = (2 * Math.PI * 6371008.8 * Math.cos((c.lat * Math.PI) / 180)) / (512 * 2 ** z);
    if (this.playing) this.clock += dt; U.uTime.value = this.clock;
    if (this.turn < 1) { this.turn = Math.min(1, this.turn + dt / 1.1); this.cur = mix(this.from, this.to, this.turn * this.turn * (3 - 2 * this.turn)); this.repaint(); }
    const L = this.cur; U.uSunDir.value.set(...L.sunDir).normalize(); U.uSun.value.set(...L.sun); U.uAmb.value.set(...L.amb); U.uSky.value.set(...L.sky); U.uStreet.value.set(...L.street); U.uFog.value.set(...L.fog); U.uLit.value = L.lit; U.uAdd.value = L.add; U.uShadow.value = L.shadow;
    const col = this.cols.get(this.col); if (col && this.kNow < 1) { this.kNow = Math.min(1, this.kNow + dt / 0.9); col.k.value = 1 - (1 - this.kNow) ** 3; if (this.kNow === 1) col.k.value = 1; this.repaint(); }
    if (this.waveOn) { U.uWaveR.value += dt * (500 + U.uWaveR.value * 1.1); if (U.uWaveR.value > 9000) { U.uWaveR.value = 1e7; this.waveOn = false; } this.repaint(); }
    U.uGrow.value = Math.max(0, Math.min(1, (z - 13) / 1.1)); const near = z > 13 && this.show.buildings; this.town.visible = near; this.green.visible = near && z > 13.9 && this.quality !== 'low'; const shadows = z > 14.4 && this.quality !== 'low';
    // Chunks past the haze are not worth drawing, least of all on phones.
    const lim = (this.quality === 'high' ? 5200 : this.quality === 'mid' ? 2600 : 1700) * Math.max(1, 2 ** (15 - z)); for (const g of [this.town, this.green]) if (g.visible) for (const o of g.children) { const s = o.userData as { x: number; y: number; shadow: boolean }; o.visible = Math.hypot(s.x - cx, s.y - cy) < lim && (!s.shadow || (shadows && Math.hypot(s.x - cx, s.y - cy) < 2200)); }
    for (const l of this.lives) this.place(l);
    this.r.resetState(); this.r.clear(false, false, true); this.r.render(this.scene, this.cam); this.r.resetState(); if (this.playing) this.repaint();
  }

  // ---- buildings ----
  async addVillage(v: number, feats: GeoJSON.Feature[]) {
    const cells = new Map<string, House[]>(), all: House[] = [];
    for (const f of feats) {
      if (this.n >= MAXID) break; const r = (f.geometry as GeoJSON.Polygon).coordinates[0], ring: number[] = []; let ar = 0, x = 0, y = 0; for (let i = 0; i < r.length - 1; i++) { const p = toLocal(r[i]); ring.push(p[0], p[1]); x += p[0]; y += p[1]; }
      const k = ring.length / 2; for (let i = 0; i < k; i++) { const j = (i + 1) % k; ar += (ring[2 * i] - ring[0]) * (ring[2 * j + 1] - ring[1]) - (ring[2 * j] - ring[0]) * (ring[2 * i + 1] - ring[1]); } if (k < 3 || !ar) continue; if (ar < 0) { const q: number[] = []; for (let i = k - 1; i >= 0; i--) q.push(ring[2 * i], ring[2 * i + 1]); ring.splice(0, ring.length, ...q); }
      const o: House = { i: this.n++, h: f.properties!.h, ring, H: f.properties!.z, base: 0, x: x / k, y: y / k }, key = `${Math.floor(o.x / CELL)},${Math.floor(o.y / CELL)}`; all.push(o); const c = cells.get(key); if (c) c.push(o); else cells.set(key, [o]);
    }
    const tr = loadTrees(v).then(t => t.map(toLocal)); await this.dem.load(all.map(o => [o.x, o.y])); const eye = this.map.getCenter(), [ex, ey] = toLocal([eye.lng, eye.lat]); let t0 = performance.now();
    for (const [, list] of [...cells].sort((p, q) => Math.hypot(p[1][0].x - ex, p[1][0].y - ey) - Math.hypot(q[1][0].x - ex, q[1][0].y - ey))) {
      for (const o of list) { o.base = this.dem.at(o.x, o.y); this.houses[o.i] = o; this.byHouse.set(o.h, o.i); const k = `${Math.floor(o.x / 40)},${Math.floor(o.y / 40)}`, g = this.grid.get(k); if (g) g.push(o.i); else this.grid.set(k, [o.i]); this.tint(o.i); }
      const g = this.block(list), c = g.boundingSphere!.center; for (const [m, q, s] of [[this.M.bld, 4, false], [this.M.bldS, 1, true]] as [THREE.Material, number, boolean][]) { const x = this.mesh(g, m, q, true); x.userData = { x: c.x, y: c.y, shadow: s }; this.town.add(x); }
      if (performance.now() - t0 > 14) { this.stTex.needsUpdate = true; this.repaint(); await new Promise(r => setTimeout(r)); t0 = performance.now(); }
    }
    this.stTex.needsUpdate = true; this.plant(await tr); this.repaint();
  }
  private block(list: House[]) {
    const P: number[] = [], N: number[] = [], M: number[] = [], I: number[] = [], q = (o: House, u: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, k: number) => { P.push(x, y, z); N.push(nx * 127, ny * 127, nz * 127, k * 127); M.push(o.base, u, o.i, o.H); }, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    const wall = (o: House, ring: number[], z0: number, z1: number, k: number) => { let u = 0; const n = ring.length / 2; for (let i = 0; i < n; i++) { const j = (i + 1) % n, ax = ring[2 * i], ay = ring[2 * i + 1], bx = ring[2 * j], by = ring[2 * j + 1], l = Math.hypot(bx - ax, by - ay) || 1, nx = (by - ay) / l, ny = -(bx - ax) / l, s = P.length / 3; q(o, u, ax, ay, z0, nx, ny, 0, k); q(o, u + l, bx, by, z0, nx, ny, 0, k); q(o, u + l, bx, by, z1, nx, ny, 0, k); q(o, u, ax, ay, z1, nx, ny, 0, k); I.push(s, s + 1, s + 2, s, s + 2, s + 3); u += l; } };
    const cap = (o: House, ring: number[], z: number, k: number) => { const s = P.length / 3, v: THREE.Vector2[] = []; for (let i = 0; i < ring.length; i += 2) { v.push(new THREE.Vector2(ring[i], ring[i + 1])); q(o, 0, ring[i], ring[i + 1], z, 0, 0, 1, k); } for (const f of THREE.ShapeUtils.triangulateShape(v, [])) I.push(s + f[0], s + f[1], s + f[2]); };
    for (const o of list) {
      const r = o.ring, R = (o.i * 7919) % 1000 / 1000, par = o.H > 3 ? 0.75 : 0.1; wall(o, r, -4, o.H + par, 0); cap(o, r, o.H, 0.4); lo[0] = Math.min(lo[0], o.x); lo[1] = Math.min(lo[1], o.y); lo[2] = Math.min(lo[2], o.base); hi[0] = Math.max(hi[0], o.x); hi[1] = Math.max(hi[1], o.y); hi[2] = Math.max(hi[2], o.base);
      if (this.quality === 'low') continue; let bx = 0, by = 0, bl = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length, dx = r[j] - r[i], dy = r[j + 1] - r[i + 1], l = Math.hypot(dx, dy); if (l > bl) { bl = l; bx = dx / l; by = dy / l; } }
      const rect = (x: number, y: number, w: number, d: number) => { const g: number[] = []; for (const [a, b] of [[-w, -d], [w, -d], [w, d], [-w, d]]) g.push(x + bx * a - by * b, y + by * a + bx * b); return g; }, fits = (g: number[]) => { for (let i = 0; i < g.length; i += 2) if (!inRing(g[i], g[i + 1], r)) return false; return true; };
      if (R < 0.42) { const g = rect(o.x, o.y, 1.6, 1.25); if (fits(g)) { wall(o, g, o.H, o.H + 2.4, 0.4); cap(o, g, o.H + 2.4, 0.4); } }
      if (R > 0.3 && R < 0.82) { const cx = o.x + bx * bl * 0.27, cy = o.y + by * bl * 0.27, g: number[] = []; for (let i = 0; i < 7; i++) g.push(cx + 0.68 * Math.cos((i * 2 * Math.PI) / 7), cy + 0.68 * Math.sin((i * 2 * Math.PI) / 7)); if (fits(g)) { wall(o, g, o.H, o.H + 1.55, 1); cap(o, g, o.H + 1.55, 1); } }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aN', new THREE.BufferAttribute(new Int8Array(N), 4, true)); g.setAttribute('aM', new THREE.Float32BufferAttribute(M, 4)); g.setIndex(I);
    const a = [0, 1, 2].map(i => (lo[i] + hi[i]) / 2), rad = Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) / 2 + 60; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(a[0], a[1], a[2] * this.show.terrain), rad + (hi[2] - lo[2]) * 1.7 + a[2] * 0.05); return g;
  }
  private async plant(t: [number, number][]) {
    if (!t.length) return; await this.dem.load(t); const cells = new Map<string, [number, number][]>(); for (const p of t) { const k = `${Math.floor(p[0] / 900)},${Math.floor(p[1] / 900)}`, c = cells.get(k); if (c) c.push(p); else cells.set(k, [p]); }
    for (const [, list] of cells) for (const kind of [0, 1]) {
      const l = list.filter(p => (Math.abs(Math.round(p[0] * 13 + p[1] * 7)) % 6 === 0 ? 1 : 0) === kind); if (!l.length) continue; const src = kind ? this.palmG : this.treeG, g = new THREE.InstancedBufferGeometry(); for (const k of ['position', 'normal', 'aC']) g.setAttribute(k, src.attributes[k]);
      const T = new Float32Array(l.length * 4), R = new Float32Array(l.length); let x = 0, y = 0, zc = 0; l.forEach((p, i) => { const h = Math.abs(Math.sin(p[0] * 12.9 + p[1] * 78.2)), b = this.dem.at(p[0], p[1]); T.set([p[0], p[1], b, kind ? 0.75 + h * 0.5 : 0.6 + h * 0.75], i * 4); R[i] = h * 6.283; x += p[0] / l.length; y += p[1] / l.length; zc += b / l.length; });
      g.setAttribute('iT', new THREE.InstancedBufferAttribute(T, 4)); g.setAttribute('iR', new THREE.InstancedBufferAttribute(R, 1)); g.instanceCount = l.length; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, y, zc * this.show.terrain), 900);
      for (const [m, q, s] of [[this.M.inst, 5, false], [this.M.instS, 1, true]] as [THREE.Material, number, boolean][]) { const o = this.mesh(g, m, q, true); o.userData = { x, y, shadow: s }; this.green.add(o); }
    }
    this.repaint();
  }
  private tint(i: number) { const h = this.houses[i], c = i === this.sel ? SEL : STATE[this.outcome.get(h?.h ?? '') ?? ''] ?? (i === this.hov ? HOVER : [0, 0, 0, 0]); this.st.set(c, i * 4); }
  setVisits(m: Map<string, string>) { const old = this.outcome; this.outcome = new Map(m); for (const k of new Set([...old.keys(), ...m.keys()])) if (old.get(k) !== m.get(k)) { const i = this.byHouse.get(k); if (i !== undefined) this.tint(i); } this.stTex.needsUpdate = true; this.repaint(); }
  hover(i: number) { if (i === this.hov) return; const o = this.hov; this.hov = i; for (const k of [o, i]) if (k >= 0) this.tint(k); this.stTex.needsUpdate = true; this.repaint(); }
  /** Marks one house. Returns its position once the building has loaded. */
  selectHouse(h?: string): C.LL | null {
    const o = this.sel; this.sel = h === undefined ? -1 : this.byHouse.get(h) ?? -1; for (const k of [o, this.sel]) if (k >= 0) this.tint(k); this.stTex.needsUpdate = true; const x = this.houses[this.sel]; this.pin.puck.visible = this.pin.beam.visible = !!x; if (x) for (const m of [this.pin.puck, this.pin.beam]) ((m.material as THREE.ShaderMaterial).uniforms.uAt.value as THREE.Vector3).set(x.x, x.y, x.base); this.repaint(); return x ? this.toLL(x.x, x.y) : null;
  }
  private toLL(x: number, y: number): C.LL { return [(OX + x * S) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * (OY - y * S)))) * 180) / Math.PI]; }
  /** The building under a screen point. `ground` is where the same ray meets the terrain. */
  pick(nx: number, ny: number, ground: C.LL): { i: number; h: string } | null {
    if (!this.town.visible) return null; const a = new THREE.Vector3(nx, ny, -1).applyMatrix4(this.inv), b = new THREE.Vector3(nx, ny, 0.9).applyMatrix4(this.inv).sub(a), [gx, gy] = toLocal(ground), ex = this.U.uEx.value; let best = -1, bt = Infinity;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (const k of this.grid.get(`${Math.floor(gx / 40) + i},${Math.floor(gy / 40) + j}`) ?? []) { const o = this.houses[k]; for (let z = o.H; z >= 0; z -= 0.6) { const t = (o.base * ex + z - a.z) / b.z; if (t < bt && t > 0 && inRing(a.x + b.x * t, a.y + b.y * t, o.ring)) { bt = t; best = k; break; } } }
    return best < 0 ? null : { i: best, h: this.houses[best].h };
  }

  // ---- boundary curtains ----
  async curtain(which: 'ac' | 'sel', g: C.MultiPoly | null, color = '#ffb020', height = 200, step = 60) {
    const G = this.walls[which], old = [...G.children] as THREE.Mesh[], drop = () => old.forEach(o => { G.remove(o); o.geometry.dispose(); this.additive.delete(o.material as THREE.ShaderMaterial); }); G.userData.job = (G.userData.job ?? 0) + 1; const job = G.userData.job; if (!g) { drop(); return this.repaint(); }
    const dem = which === 'ac' ? this.far : this.dem, rings = g.flatMap(p => p.slice(0, 1)).map(r => { const o: [number, number][] = []; r.map(toLocal).forEach((p, i, a) => { if (i) { const q = a[i - 1], n = Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / step); for (let k = 1; k <= n; k++) o.push([q[0] + ((p[0] - q[0]) * k) / n, q[1] + ((p[1] - q[1]) * k) / n]); } else o.push(p); }); return o; });
    await dem.load(rings.flat()); if (job !== G.userData.job) return; drop(); const P: number[] = [], V: number[] = [], I: number[] = [];
    for (const r of rings) r.forEach(([x, y], i) => { const z = dem.at(x, y) - 1, s = P.length / 3; P.push(x, y, z, x, y, z); V.push(0, 1); if (i) I.push(s - 2, s, s + 1, s - 2, s + 1, s - 1); });
    const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); b.setAttribute('aV', new THREE.Float32BufferAttribute(V, 1)); b.setIndex(I);
    const m = this.glow(CURTAIN_V, CURTAIN_F, { uC: { value: rgb(color) }, uH: { value: height }, uO: { value: which === 'ac' ? 0.75 : 0.9 } }, true); this.additive.add(m); this.blend(); G.add(this.mesh(b, m, 8)); this.repaint();
  }
  showCurtains(ac: boolean, sel: boolean) { this.walls.ac.visible = ac; this.walls.sel.visible = sel; this.pin.beam.visible &&= sel; this.pin.puck.visible &&= sel; }

  // ---- 3D statistics ----
  private cols = new Map<string, { o: THREE.Group; c: Uint8Array; h: Float32Array; ct: THREE.DataTexture; ht: THREE.DataTexture; k: THREE.IUniform }>(); private col = ''; private kNow = 1;
  /** One lit column per area. Heights glide from the values shown before to the new ones. */
  columns(src: string, areas: C.MultiPoly[] | null, rows: { c: string; h: number }[], snap: boolean) {
    for (const [k, v] of this.cols) v.o.visible = k === src && !!areas; if (!areas) { this.col = ''; return this.repaint(); }
    let v = this.cols.get(src); const fresh = this.col !== src; this.col = src;
    if (!v) {
      const c = new Uint8Array(512 * 4), h = new Float32Array(512 * 4), ct = new THREE.DataTexture(c, 512, 1, THREE.RGBAFormat), ht = new THREE.DataTexture(h, 512, 1, THREE.RGBAFormat, THREE.FloatType), k = { value: 1 }, u = { uCT: { value: ct }, uHT: { value: ht }, uK: k }, P: number[] = [], N: number[] = [], A: number[] = [], I: number[] = [], L: number[] = [], LA: number[] = [];
      areas.forEach((g, id) => { for (const poly of g) { // drawn slightly inside its outline, so neighbours read as separate blocks
        const r = poly[0].slice(0, -1).map(toLocal), b = [0, 1].map(o => { const q = r.map(p => p[o]); return (Math.min(...q) + Math.max(...q)) / 2; }), p = r.map(q => [b[0] + (q[0] - b[0]) * 0.962, b[1] + (q[1] - b[1]) * 0.962]); if (THREE.ShapeUtils.area(p.map(q => new THREE.Vector2(q[0], q[1]))) < 0) p.reverse(); const n = p.length; if (n < 3) continue;
        for (let i = 0; i < n; i++) { const a = p[i], d = p[(i + 1) % n], l = Math.hypot(d[0] - a[0], d[1] - a[1]) || 1, s = P.length / 3; for (const [q, z] of [[a, 0], [d, 0], [d, 1], [a, 1]] as [number[], number][]) { P.push(q[0], q[1], z); N.push((d[1] - a[1]) / l, -(d[0] - a[0]) / l, 0); A.push(id); } I.push(s, s + 1, s + 2, s, s + 2, s + 3); L.push(a[0], a[1], 1, d[0], d[1], 1); LA.push(id, id); }
        const s = P.length / 3, vs = p.map(q => new THREE.Vector2(q[0], q[1])); for (const q of p) { P.push(q[0], q[1], 1); N.push(0, 0, 1); A.push(id); } for (const f of THREE.ShapeUtils.triangulateShape(vs, [])) I.push(s + f[0], s + f[1], s + f[2]);
      } });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('aId', new THREE.Float32BufferAttribute(A, 1)); g.setIndex(I);
      const e = new THREE.BufferGeometry(); e.setAttribute('position', new THREE.Float32BufferAttribute(L, 3)); e.setAttribute('normal', new THREE.Float32BufferAttribute(L.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3)); e.setAttribute('aId', new THREE.Float32BufferAttribute(LA, 1));
      const o = new THREE.Group(), m = this.mat(COLUMN_V, COLUMN_F, { transparent: true, blending: THREE.NoBlending, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 }, { ...u, uLine: { value: 0 } }), lm = this.mat(COLUMN_V, COLUMN_F, { transparent: true, opacity: 1, blending: THREE.NoBlending }, { ...u, uLine: { value: 1 } }), ls = new THREE.LineSegments(e, lm); ls.frustumCulled = false; ls.renderOrder = 10; o.add(this.mesh(g, m, 9), ls); this.scene.add(o); this.cols.set(src, (v = { o, c, h, ct, ht, k }));
    }
    v.o.visible = true; const at = this.kNow, x = v; rows.forEach((r, i) => { const o = i * 4, was = fresh ? 0 : x.h[o] + (x.h[o + 1] - x.h[o]) * at, q = parseInt(r.c.slice(1), 16); x.h[o] = was; x.h[o + 1] = Math.max(r.h, 1); x.h[o + 2] = 12; x.c.set([q >> 16, (q >> 8) & 255, q & 255, r.h < 0 ? 0 : 255], o); });
    x.ct.needsUpdate = x.ht.needsUpdate = true; this.kNow = x.k.value = snap ? 1 : 0; this.repaint();
  }

  // ---- campaigns ----
  private puck(c: string, m: number, px: number) { const u = this.glow(PUCK_V, PUCK_F, { uC: { value: rgb(c) }, uAt: { value: new THREE.Vector3() }, uM: { value: m }, uPx: { value: px } }); return this.mesh(PUCK, u, 3); }
  private beam(c: string, px: number) { const u = this.glow(BEAM_V, BEAM_F, { uC: { value: rgb(c) }, uAt: { value: new THREE.Vector3() }, uPx: { value: px } }); return this.mesh(BEAM, u, 7); }
  private model(mode: C.Mode, c: string) { let g = this.models.get(mode + c); if (!g) this.models.set(mode + c, (g = { walk: walkers, auto, car }[mode](c))); return g; }
  async setTracks(list: TrackLine[]) {
    this.trackJob++; const job = this.trackJob, pts = list.map(t => t.path.map(toLocal)); await this.dem.load(pts.flat()); if (job !== this.trackJob) return;
    const old = this.lives; this.runs.clear();
    this.lives = list.map((t, k) => {
      const xy = smooth(pts[k], t.path, t.mode === 'walk' ? 2 : 3), n = t.path.length, base = new Float32Array(n), P: number[] = [], R: number[] = [], D: number[] = [], I: number[] = []; let len = 0;
      for (let i = 0; i < n; i++) { const x = xy[2 * i], y = xy[2 * i + 1], a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = xy[2 * b] - xy[2 * a], dy = xy[2 * b + 1] - xy[2 * a + 1], d = Math.hypot(dx, dy) || 1; base[i] = this.dem.at(x, y); if (i) len += Math.hypot(x - xy[2 * i - 2], y - xy[2 * i - 1]); for (const s of [-1, 1]) { P.push(x, y, base[i]); R.push(s, t.path[i][2], len, 0); D.push(dx / d, dy / d); } if (i) { const s = 2 * i; I.push(s - 2, s - 1, s, s, s - 1, s + 1); } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aR', new THREE.Float32BufferAttribute(R, 4)); g.setAttribute('aD', new THREE.Float32BufferAttribute(D, 2)); g.setIndex(I);
      const rib = this.glow(RIBBON_V, RIBBON_F, { uC: { value: rgb(t.c) }, uNow: { value: -1 }, uHot: { value: 0 }, uM: { value: 5 }, uPx: { value: 7 } }); this.additive.add(rib);
      const sm = this.mat(SHADOW(false, true), SHADOW_F, { transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp }, { uBase: { value: 0 } }), geo = this.model(t.mode, t.c), lamp = this.glow(LAMP_V, LAMP_F, {}); lamp.blending = THREE.AdditiveBlending;
      const l: Live = { t, xy, base, mesh: this.mesh(g, rib, 2), body: this.mesh(geo, this.M.solid, 6), shadow: this.mesh(geo, sm, 1), puck: this.puck(t.c, 3.4, 13), beam: this.beam(t.c, 90), lamp: this.mesh(LAMP, lamp, 3), head: 0 }; this.runs.add(l.mesh, l.body, l.shadow, l.puck, l.beam, l.lamp); return l;
    });
    for (const l of old) { l.mesh.geometry.dispose(); this.additive.delete(l.mesh.material as THREE.ShaderMaterial); for (const m of [l.mesh, l.shadow, l.puck, l.beam, l.lamp]) (m.material as THREE.Material).dispose(); }
    this.blend(); this.repaint();
  }
  private trackJob = 0; private now = 0; private lead = '';
  setTime(sec: number, lead = '') { this.now = sec; this.lead = lead; this.repaint(); }
  private find(l: Live, t: number) { const p = l.t.path; let lo = 0, hi = p.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (p[m][2] <= t) lo = m; else hi = m - 1; } const b = Math.min(lo + 1, p.length - 1), k = p[b][2] > p[lo][2] ? Math.max(0, Math.min(1, (t - p[lo][2]) / (p[b][2] - p[lo][2]))) : 0, f = (a: ArrayLike<number>, s: number, o: number) => a[lo * s + o] + (a[b * s + o] - a[lo * s + o]) * k; return { x: f(l.xy, 2, 0), y: f(l.xy, 2, 1), z: f(l.base, 1, 0) }; }
  pose(id: string, sec = this.now): Pose | null {
    const l = this.lives.find(x => x.t.id === id); if (!l?.t.path.length) return null; const t = (sec - l.t.start) / 1000, end = l.t.path[l.t.path.length - 1][2], w = l.t.mode === 'walk' ? 14 : 5, p = this.find(l, t), a = this.find(l, Math.max(0, t - w)), b = this.find(l, Math.min(end, t + w)), d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d > 1.5) l.head = Math.atan2(b.y - a.y, b.x - a.x); return { at: this.toLL(p.x, p.y), heading: (90 - (l.head * 180) / Math.PI + 360) % 360, kmh: (d / Math.max(1, Math.min(end, t + w) - Math.max(0, t - w))) * 3.6, done: t >= end, on: t >= 0 && t <= end };
  }
  private place(l: Live) {
    const t = (this.now - l.t.start) / 1000, u = (l.mesh.material as THREE.ShaderMaterial).uniforms, lead = l.t.id === this.lead, end = l.t.path[l.t.path.length - 1]?.[2] ?? 0, on = t >= 0 && t <= end + 1, dim = !!this.lead && !lead; u.uNow.value = t; u.uHot.value = lead || !this.lead ? 1 : 0; u.uPx.value = lead ? 9 : dim ? 4 : 6.5; u.uM.value = lead ? 2.7 : 2.6; l.mesh.visible = t >= 0;
    for (const m of [l.body, l.shadow, l.puck, l.beam, l.lamp]) m.visible = on; if (!on) return; this.pose(l.t.id); const p = this.find(l, t), sc = Math.max(lead ? 2.3 : 1.7, Math.min(9, 17 * this.U.uMpp.value / 2.7)), bob = l.t.mode === 'walk' && this.playing ? Math.abs(Math.sin(this.clock * 7)) * 0.06 : 0;
    for (const m of [l.body, l.shadow, l.lamp]) { m.position.set(p.x, p.y, p.z * this.U.uEx.value + (m === l.lamp ? 0.4 : bob)); m.rotation.z = l.head; m.scale.setScalar(sc); } if (l.t.mode === 'walk') l.lamp.visible = false; else l.lamp.position.add(new THREE.Vector3(Math.cos(l.head) * 1.3 * sc, Math.sin(l.head) * 1.3 * sc, 0));
    (l.shadow.material as THREE.ShaderMaterial).uniforms.uBase.value = p.z; for (const m of [l.puck, l.beam]) ((m.material as THREE.ShaderMaterial).uniforms.uAt.value as THREE.Vector3).set(p.x, p.y, p.z); l.beam.visible = !lead && !(this.lead && this.map.getZoom() > 15);
  }
}
const rgb = (h: string) => new THREE.Vector3(...([1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]));
function inRing(x: number, y: number, r: number[]) { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if (r[i + 1] > y !== r[j + 1] > y && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; }
/** Rounds the corners a little, so vehicles turn instead of snapping round. */
function smooth(p: [number, number][], t: ArrayLike<number>[], times: number) { void t; let a = Float64Array.from(p.flat()); for (let k = 0; k < times; k++) { const b = a.slice(); for (let i = 1; i < p.length - 1; i++) for (const o of [0, 1]) b[2 * i + o] = (a[2 * i - 2 + o] + 2 * a[2 * i + o] + a[2 * i + 2 + o]) / 4; a = b; } return a; }
