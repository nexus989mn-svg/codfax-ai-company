/* Planta do escritório (metros; x para a direita, z para a frente). Só dados: as telas e os testes usam a mesma planta. */
export type V2 = [number, number];
export type Box = [x: number, y: number, z: number, w: number, h: number, d: number, color: string];
import { Kit, balcao, banqueta, bancada, cafe, cadeira, estacao, estante, geladeira, mesaLuna, mesaReuniao, mesinha, pebolim, pendente, planta, puff, quadroParede, sinuca, sofa, type Peca } from './mobilia';
export type Sala = 'trabalho' | 'reuniao' | 'luna' | 'lounge' | 'cozinha' | 'recepcao';
export const SALAS: Record<Sala, { nome: string; x0: number; x1: number; z0: number; z1: number; chao: string }> = {
  reuniao: { nome: 'Sala de reunião', x0: -20, x1: -8, z0: -14, z1: -4, chao: 'madeira' },
  luna: { nome: 'Sala da Luna', x0: -20, x1: -8, z0: -4, z1: 6, chao: 'carpete-marinho' },
  trabalho: { nome: 'Trabalho', x0: -8, x1: 8, z0: -14, z1: -2, chao: 'carpete' },
  recepcao: { nome: 'Recepção', x0: -8, x1: 8, z0: -2, z1: 6, chao: 'pedra' },
  lounge: { nome: 'Lounge', x0: 8, x1: 20, z0: -14, z1: -2, chao: 'madeira-escura' },
  cozinha: { nome: 'Cozinha', x0: 8, x1: 20, z0: -2, z1: 6, chao: 'azulejo' },
};
export const ALTURA = 2.9; const E = .2; const PORTA = 1.8;
const C = { parede: '#eef0f3', rodape: '#15171c', madeira: '#7a5235', madeiraClara: '#a97c50', escuro: '#26201c', mesa: '#e9e2d6', cinza: '#8d8d8a', verde: '#2f6b3f', feltro: '#2e7d4f', tela: '#121614', sofa: '#c9b9a3', vermelho: '#9a2f2a', branco: '#efece6', inox: '#b7bcbf', marca: '#b9f04a' };
/** Paredes: [x0,z0,x1,z1, portas em metros a partir do início]. */
const PAREDES: [number, number, number, number, number[]][] = [
  [-20, -14, 20, -14, []], [-20, 6, 20, 6, [20]], [-20, -14, -20, 6, []], [20, -14, 20, 6, []],
  [-8, -14, -8, -2, [8]], [-8, -2, -8, 6, [3.5]], [8, -14, 8, -2, [8]], [8, -2, 8, 6, [3.5]],
  [-20, -4, -8, -4, []], [-8, -2, 8, -2, [8]], [8, -2, 20, -2, [6]],
];
export const PORTAS: { a: Sala; b: Sala; p: V2 }[] = [
  { a: 'trabalho', b: 'recepcao', p: [0, -2] }, { a: 'trabalho', b: 'reuniao', p: [-8, -6] }, { a: 'recepcao', b: 'luna', p: [-8, 1.5] },
  { a: 'trabalho', b: 'lounge', p: [8, -6] }, { a: 'recepcao', b: 'cozinha', p: [8, 1.5] }, { a: 'lounge', b: 'cozinha', p: [14, -2] },
];
export const ENTRADA: V2 = [0, 6];
const MESAS_X = [-5.6, -2, 2, 5.6], FILEIRAS = [-11.6, -8, -4.4];
/** Cadeira de cada mesa (onde a pessoa senta) e o corredor na frente dela. */
export const ASSENTOS: { p: V2; corredor: V2 }[] = FILEIRAS.flatMap((z) => MESAS_X.map((x) => ({ p: [x, z + .95] as V2, corredor: [x, z + 1.85] as V2 })));
/** Lugares de quem está livre: lounge e cozinha. */
export const LIVRE: { p: V2; olha: number; senta?: boolean }[] = [
  { p: [11, -11.2], olha: 0, senta: true }, { p: [12.4, -11.2], olha: 0, senta: true }, { p: [13.8, -11.2], olha: 0, senta: true },
  { p: [16.2, -7.4], olha: -1.57 }, { p: [18.6, -7.4], olha: 1.57 }, { p: [10.4, -5.2], olha: .8 }, { p: [11.6, -4.1], olha: 2.4 },
  { p: [11.2, 3.6], olha: 3.14, senta: true }, { p: [12.4, 3.6], olha: 3.14, senta: true }, { p: [17.8, -.6], olha: 3.14 }, { p: [15.4, 1.8], olha: -1.2 }, { p: [9.6, 4.8], olha: 1.2 },
];
/** Reunião na sala da Luna: a Luna em pé perto da mesa dela; a equipe em arco. */
export const LUNA_REUNIAO: V2 = [-14, -1.6];
export const RODA = (i: number, n: number): V2 => { const a = Math.PI * (.12 + .76 * (n < 2 ? .5 : i / (n - 1))); return [-14 + Math.cos(a) * 3.6, -1.6 + Math.sin(a) * 3.4]; };

export function salaDe([x, z]: V2): Sala { for (const [k, s] of Object.entries(SALAS)) if (x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1) return k as Sala; return 'recepcao'; }
/** Caminho por portas (busca em largura) e chegada pelo corredor certo. */
export function rota(de: V2, para: V2, via?: V2): V2[] {
  const a = salaDe(de), b = salaDe(para); const ant = new Map<Sala, { s: Sala; p: V2 } | null>([[a, null]]); const fila: Sala[] = [a];
  while (fila.length) { const s = fila.shift()!; if (s === b) break; for (const d of PORTAS) { const o = d.a === s ? d.b : d.b === s ? d.a : null; if (o && !ant.has(o)) { ant.set(o, { s, p: d.p }); fila.push(o); } } }
  const portas: V2[] = []; for (let s: Sala | undefined = b; s && ant.get(s); s = ant.get(s)!.s) { const x = ant.get(s)!; const [px, pz] = x.p; const lado = px === -8 || px === 8; const antes: V2 = lado ? [px + (salaDe([px - .5, pz]) === x.s ? -.9 : .9), pz] : [px, pz + (salaDe([px, pz - .5]) === x.s ? -.9 : .9)]; portas.unshift(antes, [2 * px - antes[0], 2 * pz - antes[1]]); }
  // dentro da área de mesas, anda pelos corredores e pelo corredor central (x = 0)
  const sai = salaDe(de) === 'trabalho' ? corredor(de, portas[0] ?? para) : [], entra = salaDe(para) === 'trabalho' ? corredor(para, portas.at(-1) ?? de).reverse() : [];
  return [...sai, ...portas, ...entra, ...(via ? [via] : []), para];
}
const corr = (z: number) => FILEIRAS.reduce((m, r) => Math.abs(z - (r + 1.85)) < Math.abs(z - (m + 1.85)) ? r : m) + 1.85;
function corredor([x, z]: V2, alvo: V2): V2[] { const c = corr(z); const lateral = Math.abs(alvo[0]) > 6 && alvo[1] < -4; const fim = lateral ? -6.15 : c; return [[x, c], [0, c], ...(fim !== c ? [[0, fim] as V2] : [])]; }

/** Obstáculos para quem anda no modo Entrar (retângulos no chão). */
export const COLISAO: [number, number, number, number][] = [];
/** Só as paredes: para a câmera não atravessar. */
export const MUROS: [number, number, number, number][] = [];
/** Paredes à parte: na vista de cima as internas e a da frente ficam baixas (casa de bonecas); ao entrar, altura cheia. [caixa, altura baixa] */
export const PAREDE: [Box, number][] = [];
export function construir(): Peca[] {
  const k = new Kit(); COLISAO.length = 0; PAREDE.length = 0; MUROS.length = 0;
  const so = (x: number, z: number, w: number, d: number) => COLISAO.push([x - w / 2, z - d / 2, x + w / 2, z + d / 2]);
  k.b(0, -.15, -4, 56, .3, 38, '#2c4a2c'); k.b(0, .02, 9.5, 3.6, .04, 7, '#c9ccd1'); for (const x of [-2.3, 2.3]) for (const z of [7.5, 10.5]) { k.c(x, .3, z, .05, .6, '#15171c'); k.l(x, .64, z, .09, .06, .09, '#ffe9b8'); }
  for (const [x0, z0, x1, z1, portas] of PAREDES) {
    const len = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / len, uz = (z1 - z0) / len; const cortes = [0, ...portas.flatMap((p) => [p - PORTA / 2, p + PORTA / 2]), len];
    const baixa = z0 === -14 && z1 === -14 || Math.abs(x0) === 20 && x0 === x1 ? ALTURA : z0 === 6 && z1 === 6 ? .9 : 1.5; const externa = baixa !== 1.5;
    for (let i = 0; i < cortes.length; i += 2) { const a = cortes[i]!, c = cortes[i + 1]!; if (c - a < .05) continue; const m = (a + c) / 2, cx = x0 + ux * m, cz = z0 + uz * m, w = (ux ? c - a : 0) + E, d = (uz ? c - a : 0) + E;
      PAREDE.push([[cx, ALTURA / 2, cz, w, ALTURA, d, C.parede], baixa]); COLISAO.push([cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2]); MUROS.push(COLISAO.at(-1)!); k.b(cx, .07, cz, w + .04, .14, d + .04, C.rodape);
      if (externa && baixa === ALTURA) { const n = Math.floor((c - a) / 2.4); for (let j = 0; j < n; j++) { const t = a + (j + .5) * (c - a) / n, wx = x0 + ux * t, wz = z0 + uz * t, nx = uz ? (x0 > 0 ? -1 : 1) : 0, nz = ux ? (z0 > 0 ? -1 : 1) : 0; k.b(wx + nx * .11, 1.75, wz + nz * .11, ux ? 1.6 : .02, 1.1, uz ? 1.6 : .02, '#15171c'); k.l(wx + nx * .125, 1.75, wz + nz * .125, ux ? 1.48 : .01, .98, uz ? 1.48 : .01, '#28406e'); } } }
    for (const p of portas) { const cx = x0 + ux * p, cz = z0 + uz * p; PAREDE.push([[cx, ALTURA - .2, cz, ux ? PORTA : E, .4, uz ? PORTA : E, C.parede], 0]); }
  }
  // Trabalho: 12 estações com dois monitores, luminárias pendentes, quadro e plantas
  FILEIRAS.forEach((z, r) => MESAS_X.forEach((x, i) => { estacao(k, x, z, true); so(x, z - .1, 1.76, .95); if (i % 2 === 0) pendente(k, x + 1.8, z - .2); void r; }));
  planta(k, -7.4, -13.4, 1.3); planta(k, 7.4, -13.4, 1.3); planta(k, -7.4, -2.6, 1); planta(k, 7.4, -2.6, 1); so(-7.4, -13.4, .6, .6); so(7.4, -13.4, .6, .6);
  k.b(-3.6, 1, -13.75, .5, 2, .5, '#15171c'); k.b(3.6, .5, -13.7, 1.2, 1, .5, '#2b2f37'); for (let i = 0; i < 3; i++) k.b(3.6, 1.05 + i * .02, -13.7, .4, .02, .3, '#f2f4f7');
  // Sala de reunião
  mesaReuniao(k, -14, -9, 5.6, 1.8); so(-14, -9, 5.6, 1.8); estante(k, -19.75, -9, Math.PI / 2, 3, 1.4); planta(k, -9, -13.2, 1.1); planta(k, -19.2, -4.8, .9); pendente(k, -15.4, -9); pendente(k, -12.6, -9);
  // Sala da Luna
  mesaLuna(k, -14, -2.8); so(-14, -2.8, 2.6, 1.1); estante(k, -19.75, -1, Math.PI / 2, 3.6, 2.2); so(-19.6, -1, .5, 3.6); sofa(k, -14, 5.2, Math.PI, 3.6, '#14306e'); so(-14, 5.2, 3.6, .9); mesinha(k, -14, 3.6, 1.6, .8); so(-14, 3.6, 1.6, .8);
  cadeira(k, -16.6, 3.4, Math.PI / 2, '#f2f4f7'); cadeira(k, -11.4, 3.4, -Math.PI / 2, '#f2f4f7'); planta(k, -9, -3.4, 1.2); planta(k, -19.3, 5.3, 1.1); quadroParede(k, -14, 1.7, -3.87, 0, 1.8, .9, '#1f4fd1'); pendente(k, -14, -2.8);
  // Recepção: balcão, tela com a logo, espera
  balcao(k, 0, 2.6, 4.4); so(0, 2.6, 4.4, .8); for (const s of [-1, 1]) { sofa(k, s * 5.6, 5.1, Math.PI, 2.6, '#15171c'); so(s * 5.6, 5.1, 2.6, .9); mesinha(k, s * 5.6, 3.6, 1.2, .6); planta(k, s * 7.3, 5.4, 1); }
  for (const x of [-7, -1.8]) { k.b(x, .04, -1.55, .7, .08, .45, '#15171c'); k.b(x, 1.05, -1.55, .1, 2.05, .1, '#15171c'); } k.b(-4.4, 1.75, -1.6, 5.4, 1.62, .08, '#15171c'); planta(k, 4.6, -1.4, 1.1);
  // Lounge: duas sinucas, pebolim, sofá, pufes, máquina de petiscos
  sinuca(k, 17.4, -7.6); so(17.4, -7.6, 1.5, 2.6); sinuca(k, 11.4, -7.8); so(11.4, -7.8, 1.5, 2.6); pebolim(k, 15.6, -3.4); so(15.6, -3.4, 1.3, .8);
  sofa(k, 12.4, -12.9, 0, 4.6, '#1f4fd1'); so(12.4, -12.9, 4.6, .9); mesinha(k, 12.4, -11.2, 1.6, .7); puff(k, 18.8, -12.4, '#f2f4f7'); puff(k, 18.5, -4, '#15171c'); puff(k, 9.2, -4, '#1f4fd1');
  k.b(19.5, 1, -10.4, .7, 2, .9, '#15171c'); k.l(19.14, 1.25, -10.4, .01, 1.1, .7, '#3d6df2'); so(19.5, -10.4, .7, .9); planta(k, 8.7, -13.3, 1.2); pendente(k, 17.4, -7.6); pendente(k, 11.4, -7.8);
  // Cozinha: bancadas com armários, geladeira, café, ilha e banquetas
  bancada(k, 14.2, 5.45, Math.PI, 10.2); so(14.2, 5.45, 10.2, .7); bancada(k, 19.45, 1.8, -Math.PI / 2, 5); so(19.45, 1.8, .7, 5); geladeira(k, 8.75, 5.35, Math.PI); so(8.75, 5.35, .8, .7); cafe(k, 17.8, 5.4, Math.PI); k.b(12, .95, 5.4, .6, .08, .45, '#b9c0c8');
  k.b(12.4, .46, 2.2, 3, .9, 1, '#15171c'); k.b(12.4, .93, 2.2, 3.2, .05, 1.2, '#f2f4f7'); so(12.4, 2.2, 3.2, 1.2); for (const x of [11.2, 12.4, 13.6]) { banqueta(k, x, 3.2); k.c(x, .98, 2.2, .05, .09, '#f2f4f7'); } k.e(12.4, 1.02, 1.9, .16, .06, .16, '#f2f4f7'); pendente(k, 11.6, 2.2); pendente(k, 13.2, 2.2);
  ALTAS.length = 0; ALTAS.push(...k.altas); return k.pecas;
}
export const ALTAS: Peca[] = [];
/** Tela com a logo na recepção (sala do meio), de frente para a entrada. */
export const TELA_LOGO = { x: -4.4, y: 1.75, z: -1.55, w: 5.2, h: 1.06 };
export const ARVORES: V2[] = [[-23, -16], [-23, -8], [-23, 2], [-23, 9], [23, -16], [23, -6], [23, 4], [-12, 11], [-6, 12], [6, 12], [13, 11], [-17, -17], [-4, -17.5], [8, -17], [17, -17.5]];
