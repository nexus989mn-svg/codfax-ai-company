/* Móveis montados com peças simples (caixa, cilindro, esfera e luz). Cada tipo vira um único desenho na placa de vídeo, por isso o detalhe não pesa. */
export type Tipo = 'b' | 'c' | 'e' | 'l';
export type Peca = [tipo: Tipo, x: number, y: number, z: number, sx: number, sy: number, sz: number, cor: string, ry: number];
export class Kit {
  readonly pecas: Peca[] = []; /** Coisas do teto: só aparecem quando você entra. */ readonly altas: Peca[] = []; private alto = false; private ox = 0; private oz = 0; private r = 0; private cos = 1; private sin = 0;
  /** Desenha em coordenadas locais (origem em x,z, girada em r). */
  em(x: number, z: number, r: number, f: () => void) { const ox = this.ox, oz = this.oz, or = this.r; this.ox = ox + x * this.cos + z * this.sin; this.oz = oz - x * this.sin + z * this.cos; this.r = or + r; this.cos = Math.cos(this.r); this.sin = Math.sin(this.r); f(); this.ox = ox; this.oz = oz; this.r = or; this.cos = Math.cos(this.r); this.sin = Math.sin(this.r); }
  teto(f: () => void) { this.alto = true; f(); this.alto = false; }
  p(t: Tipo, x: number, y: number, z: number, sx: number, sy: number, sz: number, cor: string, ry = 0) { (this.alto ? this.altas : this.pecas).push([t, this.ox + x * this.cos + z * this.sin, y, this.oz - x * this.sin + z * this.cos, sx, sy, sz, cor, this.r + ry]); }
  b(x: number, y: number, z: number, sx: number, sy: number, sz: number, cor: string, ry = 0) { this.p('b', x, y, z, sx, sy, sz, cor, ry); }
  c(x: number, y: number, z: number, r: number, h: number, cor: string) { this.p('c', x, y, z, r, h, r, cor); }
  e(x: number, y: number, z: number, sx: number, sy: number, sz: number, cor: string) { this.p('e', x, y, z, sx, sy, sz, cor); }
  l(x: number, y: number, z: number, sx: number, sy: number, sz: number, cor: string) { this.p('l', x, y, z, sx, sy, sz, cor); }
}
const C = { preto: '#15171c', grafite: '#2b2f37', cinza: '#8c95a1', claro: '#d8dde4', branco: '#f2f4f7', madeira: '#2b2f37', madeiraEsc: '#15171c', madeiraClara: '#dfe3e9', inox: '#b9c0c8', tela: '#0b1426', vidro: '#9fc3e6', verde: '#3f7a3a', verdeEsc: '#2c5a2a', vaso: '#f2f4f7', terra: '#3d2b1e', feltro: '#1f4fd1', couro: '#14306e', azul: '#1f4fd1', marinho: '#0d1838' };
/** Cadeira de escritório com base de cinco pés, rodinhas, assento, encosto e braços. Olha para +z. */
export function cadeira(k: Kit, x: number, z: number, r: number, cor = C.grafite) { k.em(x, z, r, () => {
  for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; k.b(Math.sin(a) * .16, .06, Math.cos(a) * .16, .05, .04, .3, C.preto, a); k.e(Math.sin(a) * .3, .03, Math.cos(a) * .3, .03, .03, .03, C.preto); }
  k.c(0, .25, 0, .03, .38, C.inox); k.b(0, .47, 0, .5, .08, .48, cor); k.b(0, .8, -.24, .46, .56, .07, cor, 0); k.b(-.27, .62, 0, .05, .04, .34, C.preto); k.b(.27, .62, 0, .05, .04, .34, C.preto); k.b(-.27, .55, 0, .03, .14, .03, C.preto); k.b(.27, .55, 0, .03, .14, .03, C.preto);
}); }
/** Estação de trabalho: mesa, divisória, dois monitores, teclado, mouse, caneca e cadeira. A pessoa senta em +z olhando para -z. */
export function estacao(k: Kit, x: number, z: number, tela: boolean) { k.em(x, z, 0, () => {
  k.b(0, .74, 0, 1.7, .05, .8, C.branco); k.b(-.8, .36, 0, .05, .72, .74, C.cinza); k.b(.8, .36, 0, .05, .72, .74, C.cinza); k.b(0, .5, -.36, 1.56, .4, .03, C.cinza);
  k.b(0, 1.02, -.43, 1.76, .55, .05, '#3a4a6b'); k.b(.86, .9, -.05, .04, .3, .8, '#3a4a6b');
  for (const s of [-.33, .33]) { k.b(s, .78, -.22, .16, .02, .12, C.preto); k.b(s, .88, -.24, .04, .2, .04, C.preto); k.b(s, 1.1, -.22, .58, .34, .03, C.preto, -s * .5); k.p(tela ? 'l' : 'b', s, 1.1, -.2, .54, .3, .01, tela ? '#2c6f8a' : C.tela, -s * .5); }
  k.b(0, .77, .08, .5, .02, .16, C.grafite); k.b(.36, .77, .1, .06, .02, .1, C.grafite); k.c(-.62, .82, .1, .04, .1, ['#f2f4f7', '#1f4fd1', '#15171c'][Math.abs(Math.round(x * 3 + z)) % 3]!);
  k.b(-.55, .77, -.15, .22, .03, .3, C.branco); cadeira(k, 0, .7, Math.PI);
}); }
/** Planta em vaso, com folhas em várias alturas. */
export function planta(k: Kit, x: number, z: number, s = 1, vaso = C.vaso) { k.em(x, z, 0, () => {
  k.c(0, .22 * s, 0, .2 * s, .44 * s, vaso); k.c(0, .45 * s, 0, .18 * s, .02, C.terra);
  for (let i = 0; i < 9; i++) { const a = i * 2.4, h = (.6 + (i % 4) * .18) * s, d = (.08 + (i % 3) * .07) * s; k.e(Math.sin(a) * d, h, Math.cos(a) * d, .16 * s, .26 * s, .16 * s, i % 2 ? C.verde : C.verdeEsc); }
}); }
/** Luminária pendente acesa. */
export function pendente(k: Kit, x: number, z: number, y = 2.9) { k.teto(() => { k.b(x, y - .35, z, .01, .7, .01, C.preto); k.c(x, y - .78, z, .22, .16, C.preto); k.l(x, y - .87, z, .18, .02, .18, '#ffe2a8'); }); }
export function sofa(k: Kit, x: number, z: number, r: number, w: number, cor: string) { k.em(x, z, r, () => {
  k.b(0, .22, 0, w, .3, .85, cor); k.b(0, .62, -.34, w, .55, .2, cor); k.b(-w / 2 + .1, .45, 0, .2, .38, .85, cor); k.b(w / 2 - .1, .45, 0, .2, .38, .85, cor);
  const n = Math.max(2, Math.round((w - .4) / .7)); for (let i = 0; i < n; i++) { const cx = -w / 2 + .2 + (i + .5) * (w - .4) / n; k.b(cx, .42, .04, (w - .4) / n - .04, .12, .7, cor); k.b(cx, .72, -.22, .34, .3, .1, i % 2 ? C.branco : C.azul, .1); }
  for (const s of [-1, 1]) k.b(s * (w / 2 - .1), .04, .3, .06, .08, .06, C.preto);
}); }
export function mesinha(k: Kit, x: number, z: number, w: number, d: number) { k.b(x, .4, z, w, .05, d, C.madeiraClara); for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.b(x + sx * (w / 2 - .06), .2, z + sz * (d / 2 - .06), .05, .4, .05, C.madeiraEsc); k.b(x - w * .2, .44, z, .3, .03, .22, C.azul); k.b(x + w * .15, .44, z + .05, .26, .03, .2, C.branco); }
export function sinuca(k: Kit, x: number, z: number) { k.em(x, z, 0, () => {
  k.b(0, .78, 0, 1.3, .06, 2.4, C.feltro); k.b(-.7, .82, 0, .12, .12, 2.6, C.madeiraEsc); k.b(.7, .82, 0, .12, .12, 2.6, C.madeiraEsc); k.b(0, .82, -1.24, 1.5, .12, .12, C.madeiraEsc); k.b(0, .82, 1.24, 1.5, .12, .12, C.madeiraEsc);
  k.b(0, .6, 0, 1.2, .3, 2.2, C.madeira); for (const sx of [-1, 1]) for (const sz of [-1, 1]) { k.b(sx * .55, .25, sz * 1, .16, .5, .16, C.madeiraEsc); k.c(sx * .64, .82, sz * 1.18, .06, .03, C.preto); } k.c(-.64, .82, 0, .06, .03, C.preto); k.c(.64, .82, 0, .06, .03, C.preto);
  const bolas = ['#f2f2ee', '#e3b52b', '#2a4fa8', '#c8322b', '#5b2a86', '#e2772b', '#2f7a45', '#1b1b1b'];
  bolas.forEach((cor, i) => k.e(-.3 + (i % 4) * .18, .84, -.5 + Math.floor(i / 4) * .2 + (i ? .3 : -.2), .035, .035, .035, cor));
  k.b(.2, .85, .4, .02, .02, 1.4, C.madeiraClara, .4);
}); }
export function pebolim(k: Kit, x: number, z: number) { k.em(x, z, 0, () => {
  k.b(0, .82, 0, 1.25, .2, .7, C.madeira); k.b(0, .74, 0, 1.1, .02, .6, C.feltro); for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.b(sx * .55, .38, sz * .28, .08, .76, .08, C.madeiraEsc);
  for (let i = 0; i < 6; i++) { const px = -.5 + i * .2; k.c(px, .9, 0, .015, .015, C.inox); k.b(px, .9, 0, .02, .02, 1.1, C.inox); for (const pz of [-.15, 0, .15]) k.b(px, .82, pz, .04, .14, .04, i % 2 ? '#c8322b' : '#2a4fa8'); }
}); }
export function puff(k: Kit, x: number, z: number, cor: string) { k.e(x, .22, z, .38, .26, .38, cor); }
export function estante(k: Kit, x: number, z: number, r: number, w: number, h = 2) { k.em(x, z, r, () => {
  k.b(0, h / 2, 0, w, h, .05, C.madeiraEsc); k.b(-w / 2, h / 2, .15, .05, h, .32, C.madeira); k.b(w / 2, h / 2, .15, .05, h, .32, C.madeira);
  const cores = ['#1f4fd1', '#f2f4f7', '#15171c', '#14306e', '#8c95a1', '#3d6df2'];
  for (let i = 0; i < 4; i++) { const y = .1 + i * (h / 4); k.b(0, y, .15, w, .04, .32, C.madeira); let px = -w / 2 + .08; let n = 0; while (px < w / 2 - .12) { const bw = .05 + ((n * 7 + i * 3) % 4) * .015, bh = .22 + ((n * 5 + i) % 3) * .05; if ((n + i) % 7 !== 3) k.b(px + bw / 2, y + .02 + bh / 2, .15, bw, bh, .22, cores[(n + i * 2) % cores.length]!, ((n % 5) === 4 ? .15 : 0)); px += bw + .01; n++; } }
}); }
export function quadroParede(k: Kit, x: number, y: number, z: number, r: number, w: number, h: number, cor: string) { k.em(x, z, r, () => { k.b(0, y, 0, w + .08, h + .08, .03, C.madeiraEsc); k.b(0, y, .02, w, h, .01, cor); }); }
export function bancada(k: Kit, x: number, z: number, r: number, w: number) { k.em(x, z, r, () => {
  k.b(0, .45, 0, w, .86, .62, C.branco); k.b(0, .9, .02, w + .04, .05, .68, C.preto); const n = Math.round(w / .6); for (let i = 0; i < n; i++) { const cx = -w / 2 + (i + .5) * w / n; k.b(cx, .47, .315, w / n - .03, .76, .01, '#e9ecf1'); k.b(cx, .78, .33, .14, .02, .02, C.inox); }
  k.b(0, 1.9, -.12, w, .6, .38, C.branco); for (let i = 0; i < n; i++) { const cx = -w / 2 + (i + .5) * w / n; k.b(cx, 1.68, .08, .12, .02, .02, C.inox); }
}); }
export function geladeira(k: Kit, x: number, z: number, r: number) { k.em(x, z, r, () => { k.b(0, 1, 0, .8, 2, .7, C.inox); k.b(0, 1.32, .355, .78, .01, .01, C.grafite); k.b(.32, 1.6, .37, .03, .4, .04, C.grafite); k.b(.32, .8, .37, .03, .5, .04, C.grafite); }); }
export function banqueta(k: Kit, x: number, z: number) { k.c(x, .72, z, .18, .06, C.preto); k.c(x, .36, z, .03, .7, C.inox); k.c(x, .03, z, .16, .03, C.inox); k.c(x, .3, z, .14, .02, C.inox); }
export function cafe(k: Kit, x: number, z: number, r: number) { k.em(x, z, r, () => { k.b(0, 1.1, 0, .36, .42, .34, C.grafite); k.b(0, 1.05, .12, .2, .14, .12, C.preto); k.c(-.06, .97, .15, .04, .08, C.branco); k.l(.1, 1.25, .175, .06, .03, .01, '#7fe07a'); }); }
export function mesaReuniao(k: Kit, x: number, z: number, w: number, d: number) { k.em(x, z, 0, () => {
  k.b(0, .76, 0, w, .06, d, C.madeira); k.b(-w / 2 + .5, .37, 0, .4, .72, d * .5, C.madeiraEsc); k.b(w / 2 - .5, .37, 0, .4, .72, d * .5, C.madeiraEsc);
  const n = Math.max(2, Math.floor(w / 1.1)); for (let i = 0; i < n; i++) { const cx = -w / 2 + (i + .5) * w / n; cadeira(k, cx, -d / 2 - .45, 0, C.preto); cadeira(k, cx, d / 2 + .45, Math.PI, C.preto); k.b(cx, .8, -d / 2 + .25, .3, .01, .22, C.branco); k.c(cx + .25, .82, d / 2 - .2, .04, .09, C.branco); }
}); }
export function balcao(k: Kit, x: number, z: number, w: number) { k.em(x, z, 0, () => {
  k.b(0, .55, 0, w, 1.1, .7, C.madeira); k.b(0, 1.12, .05, w + .1, .05, .85, C.madeiraClara); for (let i = 0; i < 6; i++) k.b(-w / 2 + .2 + i * (w - .4) / 5, .55, .355, .04, 1, .01, C.madeiraEsc);
  k.b(0, .76, -.6, w - .4, .05, .5, C.madeiraClara); k.b(-.6, .97, -.55, .5, .32, .03, C.preto); k.l(-.6, .97, -.53, .46, .28, .01, '#2c6f8a'); cadeira(k, -.6, -1.15, 0); planta(k, w / 2 - .25, -.6, .5);
}); }
export function mesaLuna(k: Kit, x: number, z: number) { k.em(x, z, 0, () => {
  k.b(0, .76, 0, 2.6, .07, 1.1, C.madeiraEsc); k.b(-1.15, .38, 0, .12, .72, 1, C.madeiraEsc); k.b(1.15, .38, 0, .12, .72, 1, C.madeiraEsc); k.b(0, .45, -.45, 2.2, .5, .04, C.madeiraEsc);
  k.b(0, 1.08, -.3, .75, .44, .03, C.preto); k.l(0, 1.08, -.28, .7, .4, .01, '#2c6f8a'); k.b(0, .86, -.3, .05, .16, .05, C.preto); k.e(.9, .92, .1, .14, .14, .14, '#3d6df2'); k.c(.9, .8, .1, .05, .06, C.madeiraEsc);
  k.c(-.9, .85, .1, .08, .14, '#c9cfd8'); k.e(-.9, .98, .1, .12, .1, .12, '#c9cfd8'); cadeira(k, 0, -.95, 0, C.couro);
}); }
export function tv(k: Kit, x: number, y: number, z: number, r: number, w: number, h: number) { k.em(x, z, r, () => { k.b(0, y, 0, w + .1, h + .1, .06, C.preto); }); }
export const CORES = C;
