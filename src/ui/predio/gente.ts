import * as THREE from 'three';
/* Humanoides low poly feitos aqui mesmo (sem modelos de terceiros). Poucos polígonos e material barato para não pesar no notebook. */
export interface Visual { mulher: boolean; pele: string; cabelo: 'curto' | 'longo' | 'coque' | 'rabo' | 'raspado' | 'chanel'; corCabelo: string; camisa: string; calca: string; sapato?: string; manga?: boolean; barba?: boolean; oculos?: boolean; saia?: boolean; altura?: number }
export const VISUAL: Record<string, Visual> = {
  luna: { mulher: true, pele: '#c98f6b', cabelo: 'longo', corCabelo: '#1d1512', camisa: '#1f3a2c', calca: '#1b1d1c', manga: true, altura: 1.02 },
  qa: { mulher: true, pele: '#e2b394', cabelo: 'coque', corCabelo: '#6b3e22', camisa: '#2d3f63', calca: '#2b2b30', manga: true, oculos: true },
  'growth-scout': { mulher: true, pele: '#8d5a3c', cabelo: 'rabo', corCabelo: '#2a1a12', camisa: '#e0a23a', calca: '#3b3f4a' },
  sdr: { mulher: false, pele: '#d9a383', cabelo: 'curto', corCabelo: '#3a2416', camisa: '#c7d3dd', calca: '#2f3a4c', manga: true },
  'growth-scout-2': { mulher: true, pele: '#d8a585', cabelo: 'longo', corCabelo: '#7a3b1e', camisa: '#2f7fb0', calca: '#2c2f38' },
  'sdr-2': { mulher: false, pele: '#7a4b33', cabelo: 'curto', corCabelo: '#0f0b09', camisa: '#e0e6ea', calca: '#3a3f4a', manga: true, barba: true },
  'web-cinematic': { mulher: false, pele: '#c99674', cabelo: 'curto', corCabelo: '#2b1d14', camisa: '#151a22', calca: '#2a2f3a', oculos: true },
  'web-dev': { mulher: true, pele: '#efc3a2', cabelo: 'longo', corCabelo: '#2d1c12', camisa: '#5b8def', calca: '#262a33' },
  'systems-dev': { mulher: false, pele: '#8a5a3e', cabelo: 'raspado', corCabelo: '#100c0a', camisa: '#3b4a5c', calca: '#1f2530', barba: true, manga: true },
  sales: { mulher: true, pele: '#f0c8a8', cabelo: 'chanel', corCabelo: '#b8823e', camisa: '#a8323a', calca: '#22252b', saia: true },
  marketing: { mulher: true, pele: '#b57a55', cabelo: 'longo', corCabelo: '#4a2a18', camisa: '#e7e2d8', calca: '#55607a' },
  'agent-builder': { mulher: false, pele: '#6e4430', cabelo: 'raspado', corCabelo: '#120d0a', camisa: '#3f6e52', calca: '#2b2b2b', barba: true },
  'landing-studio': { mulher: true, pele: '#e8bb9a', cabelo: 'coque', corCabelo: '#e3c27a', camisa: '#7d4ea0', calca: '#2a2a33', oculos: true },
  engineering: { mulher: false, pele: '#c48b66', cabelo: 'curto', corCabelo: '#1c1410', camisa: '#2a2d33', calca: '#3c4a5e', oculos: true },
  automation: { mulher: false, pele: '#e5b591', cabelo: 'curto', corCabelo: '#8a5a2e', camisa: '#b23f2f', calca: '#263243', barba: true, manga: true },
  success: { mulher: true, pele: '#9b6446', cabelo: 'rabo', corCabelo: '#150f0c', camisa: '#3f8f8a', calca: '#2c2c34', manga: true },
  finance: { mulher: false, pele: '#f2cdb0', cabelo: 'raspado', corCabelo: '#6b6560', camisa: '#e9e6df', calca: '#1f2a3a', manga: true, barba: true, altura: 1.04 },
  voce: { mulher: false, pele: '#a8714f', cabelo: 'curto', corCabelo: '#120d0a', camisa: '#1b2430', calca: '#2a2f38', manga: true },
};
const MAT = new Map<string, THREE.MeshLambertMaterial>();
export const mat = (c: string) => { let m = MAT.get(c); if (!m) MAT.set(c, m = new THREE.MeshLambertMaterial({ color: c, flatShading: true })); return m; };
const G = { cil: new THREE.CylinderGeometry(1, 1, 1, 6), cone: new THREE.CylinderGeometry(.8, 1, 1, 6), cab: new THREE.IcosahedronGeometry(1, 1), cubo: new THREE.BoxGeometry(1, 1, 1), calota: new THREE.SphereGeometry(1, 7, 5, 0, Math.PI * 2, 0, Math.PI * .55), bola: new THREE.IcosahedronGeometry(1, 0) };
const peca = (pai: THREE.Object3D, g: THREE.BufferGeometry, cor: string, p: [number, number, number], s: [number, number, number], sombra: boolean) => { const m = new THREE.Mesh(g, mat(cor)); m.position.set(...p); m.scale.set(...s); m.castShadow = sombra; pai.add(m); return m; };
export interface Corpo { raiz: THREE.Group; quadril: THREE.Group; tronco: THREE.Group; cabeca: THREE.Group; boca: THREE.Mesh; om: [THREE.Group, THREE.Group]; co: [THREE.Group, THREE.Group]; pe: [THREE.Group, THREE.Group]; jo: [THREE.Group, THREE.Group] }
/** Monta a pessoa olhando para +z, com os pés em y = 0. */
export function pessoa(v: Visual, sombra = false): Corpo {
  const raiz = new THREE.Group(); const k = (v.altura ?? 1) * (v.mulher ? .95 : 1) * 1.12; raiz.scale.setScalar(k);
  const quadril = new THREE.Group(); quadril.position.y = .92; raiz.add(quadril);
  peca(quadril, G.cil, v.calca, [0, 0, 0], [.17, .16, .11], sombra);
  if (v.saia) peca(quadril, G.cone, v.calca, [0, -.16, 0], [.2, .34, .14], sombra);
  const tronco = new THREE.Group(); tronco.position.y = .06; quadril.add(tronco);
  peca(tronco, G.cil, v.camisa, [0, .26, 0], v.mulher ? [.16, .44, .105] : [.19, .46, .12], sombra);
  peca(tronco, G.cil, v.camisa, [0, .46, 0], v.mulher ? [.18, .08, .11] : [.22, .09, .125], sombra);
  peca(tronco, G.cil, v.pele, [0, .54, 0], [.045, .08, .045], false);
  const cabeca = new THREE.Group(); cabeca.position.y = .6; tronco.add(cabeca);
  peca(cabeca, G.cab, v.pele, [0, .11, 0], [.1, .125, .11], sombra);
  for (const x of [-.036, .036]) { peca(cabeca, G.cubo, '#1a1412', [x, .125, .1], [.018, .022, .01], false); peca(cabeca, G.cubo, v.corCabelo, [x, .158, .098], [.03, .007, .01], false); }
  peca(cabeca, G.cubo, v.pele, [0, .1, .108], [.018, .03, .02], false);
  const boca = peca(cabeca, G.cubo, '#7a3b33', [0, .062, .101], [.032, .007, .01], false);
  if (v.oculos) { for (const x of [-.036, .036]) peca(cabeca, G.cubo, '#151515', [x, .125, .108], [.032, .026, .004], false); peca(cabeca, G.cubo, '#151515', [0, .13, .108], [.02, .004, .004], false); }
  if (v.barba) peca(cabeca, G.cab, v.corCabelo, [0, .055, .045], [.085, .06, .075], false);
  const cc = v.corCabelo;
  if (v.cabelo !== 'raspado') peca(cabeca, G.calota, cc, [0, .12, -.004], [.108, .13, .118], false); else peca(cabeca, G.calota, cc, [0, .13, -.004], [.103, .11, .114], false);
  if (v.cabelo === 'longo') peca(cabeca, G.cubo, cc, [0, .02, -.06], [.2, .3, .06], false);
  if (v.cabelo === 'chanel') peca(cabeca, G.cubo, cc, [0, .07, -.03], [.22, .14, .12], false);
  if (v.cabelo === 'coque') peca(cabeca, G.bola, cc, [0, .25, -.07], [.05, .05, .05], false);
  if (v.cabelo === 'rabo') peca(cabeca, G.cil, cc, [0, .07, -.13], [.03, .18, .03], false).rotation.x = .35;
  const om: THREE.Group[] = [], co: THREE.Group[] = [], pe: THREE.Group[] = [], jo: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const o = new THREE.Group(); o.position.set(s * (v.mulher ? .2 : .235), .44, 0); tronco.add(o); om.push(o);
    peca(o, G.cil, v.camisa, [0, -.13, 0], [.045, .28, .045], sombra);
    const c = new THREE.Group(); c.position.y = -.27; o.add(c); co.push(c);
    peca(c, G.cil, v.manga ? v.camisa : v.pele, [0, -.12, 0], [.038, .25, .038], sombra); peca(c, G.cubo, v.pele, [0, -.27, .005], [.05, .07, .03], false);
    const p = new THREE.Group(); p.position.set(s * .085, -.04, 0); quadril.add(p); pe.push(p);
    peca(p, G.cil, v.calca, [0, -.21, 0], [.06, .43, .06], sombra);
    const j = new THREE.Group(); j.position.y = -.43; p.add(j); jo.push(j);
    peca(j, G.cil, v.saia ? v.pele : v.calca, [0, -.2, 0], [.048, .42, .048], sombra); peca(j, G.cubo, v.sapato ?? '#1d1b1a', [0, -.43, .04], [.09, .06, .2], sombra);
  }
  return { raiz, quadril, tronco, cabeca, boca, om: om as [THREE.Group, THREE.Group], co: co as [THREE.Group, THREE.Group], pe: pe as [THREE.Group, THREE.Group], jo: jo as [THREE.Group, THREE.Group] };
}
export type Pose = 'pe' | 'anda' | 'corre' | 'senta' | 'digita' | 'fala' | 'sinuca';
/** Animação por ângulos. t em segundos; f é uma fase própria de cada pessoa. */
export function posar(c: Corpo, pose: Pose, t: number, f = 0) {
  const w = pose === 'corre' ? 13 : 8.4, a = Math.sin(t * w + f), sentado = pose === 'senta' || pose === 'digita';
  const anda = pose === 'anda' || pose === 'corre', amp = pose === 'corre' ? .9 : .55;
  c.quadril.position.y = sentado ? .52 : .92 + (anda ? Math.abs(Math.cos(t * w + f)) * .035 : Math.sin(t * 1.6 + f) * .004);
  c.tronco.rotation.x = sentado ? -.05 : anda ? .06 : pose === 'sinuca' ? .55 : 0; c.tronco.rotation.y = anda ? a * .06 : 0;
  for (const i of [0, 1] as const) {
    const s = i ? -1 : 1;
    c.pe[i].rotation.x = sentado ? -1.5 : anda ? s * a * amp : pose === 'sinuca' ? -.25 : 0; c.jo[i].rotation.x = sentado ? 1.5 : anda ? Math.max(0, -s * a) * amp * 1.4 : pose === 'sinuca' ? .3 : 0;
    c.om[i].rotation.set(anda ? -s * a * amp * .8 : pose === 'digita' ? -.75 : pose === 'sinuca' ? -1.25 : pose === 'fala' && i ? -.5 - Math.sin(t * 3 + f) * .25 : .04, 0, (i ? -1 : 1) * (anda ? .06 : .1) * (i ? 1 : -1));
    c.co[i].rotation.x = pose === 'digita' ? -.85 + Math.sin(t * 18 + i * 2 + f) * .08 : anda ? -.35 : pose === 'sinuca' ? -.3 : pose === 'fala' && i ? -.9 : -.12;
  }
  c.cabeca.rotation.set(pose === 'digita' ? .12 : pose === 'fala' ? Math.sin(t * 2.2 + f) * .06 : 0, pose === 'pe' || pose === 'senta' ? Math.sin(t * .4 + f) * .35 : pose === 'fala' ? Math.sin(t * .9 + f) * .12 : 0, 0);
  c.boca.scale.y = pose === 'fala' ? .007 + Math.abs(Math.sin(t * 14 + f)) * .02 : .007;
}
