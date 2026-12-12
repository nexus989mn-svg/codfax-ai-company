'use client';
/* eslint-disable react-hooks/immutability -- a cena 3D muda posições de objetos three.js a cada quadro, que é o modelo do React Three Fiber */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls, PerformanceMonitor } from '@react-three/drei';
import { ARVORES, ALTAS, ASSENTOS, COLISAO, LIVRE, LUNA_REUNIAO, MUROS, PAREDE, RODA, SALAS, TELA_LOGO, construir, rota, type Sala, type V2 } from './planta';
import type { Peca } from './mobilia';
import { VISUAL, mat, pessoa, posar, type Pose } from './gente';
import { brl, type Row } from '../lib';
// Quem trabalha menos na mesa fica por último: com mais gente que mesas, esses trabalham do lounge.
const FIM = ['agent-builder', 'finance', 'marketing', 'success'];

export type Vista = 'geral' | Sala | 'entrar';
export interface Controle { x: number; z: number; olharX: number; olharY: number; correr: boolean }
export type Qualidade = 'baixa' | 'media' | 'alta';
/* Estados com tarefa: a pessoa vai para a mesa. Sem tarefa: lounge ou cozinha. Nada é inventado: a posição vem do estado real. */
const NA_MESA = new Set(['working', 'queued', 'waiting_approval', 'waiting_team', 'blocked', 'failed']);

const GEO = { b: new THREE.BoxGeometry(), c: new THREE.CylinderGeometry(1, 1, 1, 10), e: new THREE.IcosahedronGeometry(1, 1), l: new THREE.BoxGeometry() };
/** Todas as peças de um tipo num único desenho. Luzes ("l") não recebem sombra nem iluminação. */
function Pecas({ lista, sombra }: { lista: Peca[]; sombra: boolean }) {
  const grupos = useMemo(() => (['b', 'c', 'e', 'l'] as const).map((t) => [t, lista.filter((p) => p[0] === t)] as const), [lista]);
  return <>{grupos.map(([t, l]) => <Tipo key={t} t={t} l={l} sombra={sombra} />)}</>;
}
function Tipo({ t, l, sombra }: { t: Peca[0]; l: Peca[]; sombra: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useEffect(() => { const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color(); l.forEach((p, i) => { m.compose(new THREE.Vector3(p[1], p[2], p[3]), q.setFromEuler(e.set(0, p[8], 0)), new THREE.Vector3(p[4], p[5], p[6])); ref.current!.setMatrixAt(i, m); ref.current!.setColorAt(i, c.set(p[7])); }); ref.current!.instanceMatrix.needsUpdate = true; if (ref.current!.instanceColor) ref.current!.instanceColor.needsUpdate = true; ref.current!.computeBoundingSphere(); }, [l]);
  return <instancedMesh ref={ref} args={[GEO[t], undefined, l.length]} castShadow={sombra && t !== 'l'} receiveShadow={sombra && t !== 'l'}>{t === 'l' ? <meshBasicMaterial toneMapped={false} /> : <meshLambertMaterial flatShading={t !== 'c'} />}</instancedMesh>;
}
/** Pisos com textura desenhada aqui: carpete, madeira, pedra e azulejo. */
function piso(tipo: string) {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!; let rep = 2;
  const ruido = (base: string, n: number, a: number) => { g.fillStyle = base; g.fillRect(0, 0, 256, 256); for (let i = 0; i < n; i++) { g.fillStyle = `rgba(${Math.random() < .5 ? '255,255,255' : '0,0,0'},${Math.random() * a})`; g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2); } };
  if (tipo.startsWith('carpete')) { ruido(tipo === 'carpete' ? '#1c2b4f' : '#0f1a36', 5000, .12); g.strokeStyle = 'rgba(255,255,255,.05)'; for (let i = 0; i < 256; i += 32) { g.strokeRect(i, 0, 32, 256); } rep = 4; }
  else if (tipo.startsWith('madeira')) { const esc = tipo === 'madeira-escura'; for (let y = 0; y < 256; y += 32) for (let x = -((y / 32) % 2) * 64; x < 256; x += 128) { const v = Math.random() * 18 - 9; g.fillStyle = esc ? `rgb(${44 + v},${48 + v},${56 + v})` : `rgb(${205 + v},${208 + v},${214 + v})`; g.fillRect(x, y, 128, 32); g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(x, y, 128, 1.5); g.fillRect(x, y, 1.5, 32); } rep = 3; }
  else if (tipo === 'pedra') { ruido('#e9ecf0', 2500, .06); g.strokeStyle = 'rgba(20,30,50,.12)'; g.lineWidth = 2; for (let i = 0; i <= 256; i += 128) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); } rep = 4; }
  else { ruido('#f4f6f8', 800, .05); g.strokeStyle = 'rgba(20,30,50,.18)'; g.lineWidth = 2; for (let i = 0; i <= 256; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); } rep = 3; }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return { t, rep };
}
function Pisos({ sombra }: { sombra: boolean }) {
  const lista = useMemo(() => Object.values(SALAS).map((s) => { const { t, rep } = piso(s.chao); const w = s.x1 - s.x0, d = s.z1 - s.z0; t.repeat.set(w / rep, d / rep); return { s, t, w, d }; }), []);
  useEffect(() => () => lista.forEach((x) => x.t.dispose()), [lista]);
  return <>{lista.map(({ s, t, w, d }) => <mesh key={s.nome} position={[(s.x0 + s.x1) / 2, .03, (s.z0 + s.z1) / 2]} rotation-x={-Math.PI / 2} receiveShadow={sombra}><planeGeometry args={[w, d]} /><meshLambertMaterial map={t} /></mesh>)}</>;
}
/** A logo da Codfax na tela grande da recepção. */
function TelaLogo() {
  const tex = useMemo(() => { const t = new THREE.TextureLoader().load('/codfax-logo.jpg'); t.colorSpace = THREE.SRGBColorSpace; return t; }, []); useEffect(() => () => tex.dispose(), [tex]);
  return <mesh position={[TELA_LOGO.x, TELA_LOGO.y, TELA_LOGO.z + .05]}><planeGeometry args={[TELA_LOGO.w, TELA_LOGO.h]} /><meshBasicMaterial map={tex} toneMapped={false} /></mesh>;
}
/** Paredes baixas na vista de cima, cheias ao entrar. */
function Paredes({ cheia, sombra }: { cheia: boolean; sombra: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useEffect(() => { const m = new THREE.Matrix4(), c = new THREE.Color(); PAREDE.forEach(([b, baixa], i) => { const h = cheia ? b[4] : Math.min(b[4], baixa); const y = b[4] === .4 ? b[1] : h / 2; m.makeScale(b[3], h || 1e-4, b[5]).setPosition(b[0], cheia || baixa ? y : -5, b[2]); ref.current!.setMatrixAt(i, m); ref.current!.setColorAt(i, c.set(b[6])); }); ref.current!.instanceMatrix.needsUpdate = true; if (ref.current!.instanceColor) ref.current!.instanceColor.needsUpdate = true; ref.current!.computeBoundingSphere(); }, [cheia]);
  return <instancedMesh ref={ref} args={[undefined, undefined, PAREDE.length]} castShadow={sombra} receiveShadow={sombra}><boxGeometry /><meshLambertMaterial /></instancedMesh>;
}
function Arvores() {
  const tronco = useRef<THREE.InstancedMesh>(null), copa = useRef<THREE.InstancedMesh>(null);
  useEffect(() => { const m = new THREE.Matrix4(); ARVORES.forEach(([x, z], i) => { const s = .8 + ((i * 37) % 10) / 20; m.makeScale(.25, 1.4 * s, .25).setPosition(x, .7 * s, z); tronco.current!.setMatrixAt(i, m); m.makeScale(1.4 * s, 2.6 * s, 1.4 * s).setPosition(x, 2.4 * s, z); copa.current!.setMatrixAt(i, m); }); tronco.current!.instanceMatrix.needsUpdate = copa.current!.instanceMatrix.needsUpdate = true; tronco.current!.computeBoundingSphere(); copa.current!.computeBoundingSphere(); }, []);
  return <><instancedMesh ref={tronco} args={[undefined, mat('#5b3b26'), ARVORES.length]}><cylinderGeometry args={[1, 1, 1, 5]} /></instancedMesh><instancedMesh ref={copa} args={[undefined, mat('#2f5d34'), ARVORES.length]}><coneGeometry args={[1, 1, 6]} /></instancedMesh></>;
}
function useTela(w: number, h: number, chave: string, desenha: (g: CanvasRenderingContext2D) => void) {
  const tex = useMemo(() => { const c = document.createElement('canvas'); c.width = w; c.height = h; const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }, [w, h]);
  useEffect(() => () => tex.dispose(), [tex]);
  useEffect(() => { const go = () => { const g = (tex.image as HTMLCanvasElement).getContext('2d')!; g.clearRect(0, 0, w, h); desenha(g); tex.needsUpdate = true; }; go(); document.fonts?.ready.then(go); }, [chave]); // eslint-disable-line react-hooks/exhaustive-deps
  return tex;
}
const fonte = (g: CanvasRenderingContext2D, px: number, peso = 600) => { g.font = `${peso} ${px}px "Archivo Variable", system-ui, sans-serif`; };
function Placa({ p, r = 0, w, h, tex }: { p: [number, number, number]; r?: number; w: number; h: number; tex: THREE.Texture }) { return <mesh position={p} rotation-y={r}><planeGeometry args={[w, h]} /><meshBasicMaterial map={tex} toneMapped={false} /></mesh>; }
/** Quadros com números reais: quadro do projeto (trabalho), TV da reunião (agenda) e o logotipo na recepção. */
function Quadros({ d, dentro }: { d: Row; dentro: boolean }) {
  const s = d.stats, meta = s.goal;
  const quadro = useTela(1024, 512, JSON.stringify([s.done_today, s.open, s.blocked, meta?.done, meta?.cents, d.approvals]), (g) => {
    g.fillStyle = '#f2f4f7'; g.fillRect(0, 0, 1024, 512); g.fillStyle = '#1b1d1c'; fonte(g, 40, 720); g.fillText('QUADRO DA EQUIPE', 48, 72);
    fonte(g, 30, 500); g.fillStyle = '#5a5a55'; g.fillText(meta ? `Meta: ${brl(meta.done)} de ${brl(meta.cents)}` : 'Sem meta definida', 48, 128);
    if (meta) { g.fillStyle = '#d8dde4'; g.fillRect(48, 150, 928, 26); g.fillStyle = '#1f4fd1'; g.fillRect(48, 150, 928 * Math.min(1, meta.done / meta.cents), 26); }
    const n = (x: number, v: number, l: string, c = '#1b1d1c') => { fonte(g, 96, 760); g.fillStyle = c; g.fillText(String(v), x, 330); fonte(g, 28, 500); g.fillStyle = '#5a5a55'; g.fillText(l, x, 372); };
    n(48, s.done_today, 'concluídas hoje'); n(300, s.open, 'em andamento'); n(560, d.approvals, 'esperam você', d.approvals ? '#b8741a' : '#1b1d1c'); n(800, s.blocked, 'travadas', s.blocked ? '#a33' : '#1b1d1c');
  });
  const tv = useTela(1024, 576, JSON.stringify(d.meetings ?? []), (g) => {
    g.fillStyle = '#0b1426'; g.fillRect(0, 0, 1024, 576); g.fillStyle = '#5b86ff'; fonte(g, 44, 720); g.fillText('Próximas reuniões', 56, 92); fonte(g, 32, 500); g.fillStyle = '#dfe7e2';
    const r: Row[] = d.meetings ?? []; if (!r.length) g.fillText('Nenhuma reunião marcada.', 56, 170); r.slice(0, 5).forEach((m, i) => { g.fillText(`${new Date(m.starts_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}  ${m.title}`.slice(0, 52), 56, 170 + i * 72); });
  });
  const nomes = useTela(1024, 128, 'salas', (g) => { fonte(g, 46, 700); g.fillStyle = '#efe8dc'; g.textAlign = 'center'; ['TRABALHO', 'REUNIÃO', 'LUNA', 'LOUNGE', 'COZINHA'].forEach((t, i) => { g.fillStyle = '#15171c'; g.fillRect(i * 204 + 6, 18, 192, 92); g.fillStyle = '#efe8dc'; g.fillText(t, i * 204 + 102, 82); }); });
  const plaq = useMemo(() => [0, 1, 2, 3, 4].map((i) => { const t = nomes.clone(); t.repeat.set(.2, 1); t.offset.set(i * .2, 0); t.needsUpdate = true; return t; }), [nomes]);
  return <><Placa p={[0, 2.05, -13.88]} w={4.6} h={2.3} tex={quadro} /><Placa p={[-14, 1.7, -13.8]} w={3.3} h={1.85} tex={tv} />{dentro && <>
    <Placa p={[0, 2.7, -1.88]} r={Math.PI} w={1.6} h={.2} tex={plaq[0]!} /><Placa p={[-8.12, 2.7, -7.6]} r={-Math.PI / 2} w={1.6} h={.2} tex={plaq[1]!} /><Placa p={[-8.12, 2.7, 3.1]} r={-Math.PI / 2} w={1.6} h={.2} tex={plaq[2]!} /><Placa p={[8.12, 2.7, -7.6]} r={Math.PI / 2} w={1.6} h={.2} tex={plaq[3]!} /><Placa p={[8.12, 2.7, 3.1]} r={Math.PI / 2} w={1.6} h={.2} tex={plaq[4]!} /></>}</>;
}
/** Uma pessoa da equipe. O destino muda só quando o estado real muda (ou a cada intervalo quando está livre). */
function Membro({ a, i, n, reuniao, falando, perto, still, sombra, onPick, escolhido, jogador }: { a: Row; i: number; n: number; reuniao: boolean; falando: boolean; perto: boolean; still: boolean; sombra: boolean; onPick: (id: string) => void; escolhido: boolean; jogador: React.RefObject<THREE.Vector3 | null> }) {
  const corpo = useMemo(() => pessoa(VISUAL[a.slug] ?? VISUAL.sdr!, sombra), [a.slug, sombra]); const caminho = useRef<V2[]>([]); const pos = useRef<V2 | null>(null); const [vez, setVez] = useState(0);
  const luna = a.slug === 'luna'; const estado = a.switch === 'paused' ? 'paused' : a.state as string; const mesa = NA_MESA.has(estado);
  const lugar = luna ? null : LIVRE[(i * 5 + vez) % LIVRE.length]!;
  const alvo: V2 = luna ? LUNA_REUNIAO : reuniao ? RODA(i, n) : mesa ? (ASSENTOS[i] ?? LIVRE[i % LIVRE.length]!).p : lugar!.p;
  const olha = luna ? 0 : reuniao ? Math.atan2(LUNA_REUNIAO[0] - alvo[0], LUNA_REUNIAO[1] - alvo[1]) : mesa ? Math.PI : lugar!.olha;
  const sentaNoLugar = !reuniao && !mesa && !!lugar?.senta;
  useEffect(() => { if (mesa || reuniao || luna || still) return; const h = setTimeout(() => setVez((v) => v + 1), 45_000 + ((i * 7919) % 50) * 1000); return () => clearTimeout(h); }, [mesa, reuniao, luna, still, vez, i]);
  useEffect(() => { if (!pos.current || still) { pos.current = alvo; corpo.raiz.position.set(alvo[0], 0, alvo[1]); corpo.raiz.rotation.y = olha; caminho.current = []; return; } caminho.current = rota(pos.current, alvo); }, [alvo[0], alvo[1], still]); // eslint-disable-line react-hooks/exhaustive-deps
  const tag = useTela(512, 96, `${a.name}|${a.department}`, (g) => { g.fillStyle = '#121714ee'; g.beginPath(); g.roundRect(8, 8, 496, 80, 16); g.fill(); fonte(g, 38, 700); g.fillStyle = '#eef2ee'; g.textAlign = 'center'; g.fillText(`${a.name} · ${a.department}`.slice(0, 30), 256, 62); });
  const placa = useRef<THREE.Sprite>(null);
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime, o = corpo.raiz, prox = caminho.current[0]; let pose: Pose;
    if (prox) { const dx = prox[0] - o.position.x, dz = prox[1] - o.position.z, d = Math.hypot(dx, dz), v = Math.min(dt, .1) * 1.5; if (d <= v) { o.position.x = prox[0]; o.position.z = prox[1]; caminho.current.shift(); } else { o.position.x += dx / d * v; o.position.z += dz / d * v; } pos.current = [o.position.x, o.position.z]; const r = Math.atan2(dx, dz); let df = r - o.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df)); o.rotation.y += df * Math.min(1, dt * 10); pose = 'anda'; }
    else { let df = olha - o.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df)); o.rotation.y += df * Math.min(1, dt * 6); pose = falando ? 'fala' : mesa && !reuniao ? (estado === 'working' ? 'digita' : 'senta') : sentaNoLugar ? 'senta' : !reuniao && !mesa && lugar && (i % 3 === 1) && lugar.p[0] > 15 && lugar.p[1] < -6 ? 'sinuca' : 'pe'; if (pose === 'senta' || pose === 'digita') o.position.y = 0; }
    posar(corpo, still ? (pose === 'anda' ? 'pe' : pose) : pose, still ? 0 : t, i * 1.7);
    if (placa.current) { const pj = jogador.current; placa.current.visible = escolhido || (perto && !!pj && Math.hypot(pj.x - o.position.x, pj.z - o.position.z) < 3.2); }
  });
  return <group onClick={(e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onPick(a.id); }}><primitive object={corpo.raiz}><sprite ref={placa} visible={false} position-y={2.05} scale={[1.6, .3, 1]} renderOrder={4}><spriteMaterial map={tag} depthTest={false} toneMapped={false} /></sprite></primitive></group>;
}
const CAMERA: Record<Exclude<Vista, 'entrar'>, { alvo: [number, number, number]; dist: number }> = {
  geral: { alvo: [0, 0, -4.5], dist: 56 }, trabalho: { alvo: [0, 0, -8], dist: 20 }, reuniao: { alvo: [-14, 0, -9], dist: 19 }, luna: { alvo: [-14, 0, .5], dist: 21 }, lounge: { alvo: [14, 0, -8], dist: 16 }, cozinha: { alvo: [14, 0, 2], dist: 15 }, recepcao: { alvo: [-2.4, .8, 0], dist: 14 },
};
function Orbita({ vista, foco, still }: { vista: Exclude<Vista, 'entrar'>; foco: V2 | null; still: boolean }) {
  const { camera, size } = useThree(); const ctl = useRef<{ target: THREE.Vector3; update: () => void } | null>(null); const alvo = useRef<{ p: THREE.Vector3; t: THREE.Vector3 } | null>(null);
  useEffect(() => { const c = CAMERA[vista]; const t = foco ? new THREE.Vector3(foco[0], 0, foco[1]) : new THREE.Vector3(...c.alvo); const asp = size.width / size.height; const d = (foco ? 11 : c.dist) * (asp < 1 ? 1.25 / Math.max(.55, asp) : 1); const p = t.clone().add(new THREE.Vector3(.35, 1.3, .8).normalize().multiplyScalar(d)); alvo.current = { p, t }; if (still || !ctl.current) { camera.position.copy(p); ctl.current?.target.copy(t); ctl.current?.update(); alvo.current = null; } }, [vista, foco?.[0], foco?.[1], size.width, size.height]); // eslint-disable-line react-hooks/exhaustive-deps
  useFrame((_, dt) => { const k = alvo.current; if (!k || !ctl.current) return; const e = 1 - Math.exp(-dt * 3.5); camera.position.lerp(k.p, e); ctl.current.target.lerp(k.t, e); ctl.current.update(); if (camera.position.distanceTo(k.p) < .05) alvo.current = null; });
  return <OrbitControls ref={ctl as never} makeDefault enableDamping={!still} minDistance={6} maxDistance={70} maxPolarAngle={1.32} onStart={() => { alvo.current = null; }} />;
}
/** Modo Entrar: você anda pelo prédio. Primeira ou terceira pessoa; teclado, arrastar para olhar, ou o controle na tela. */
function Andar({ controle, primeira, jogador, sombra }: { controle: React.RefObject<Controle>; primeira: boolean; jogador: React.RefObject<THREE.Vector3 | null>; sombra: boolean }) {
  const { camera, gl } = useThree(); const corpo = useMemo(() => pessoa(VISUAL.voce!, sombra), [sombra]); const yaw = useRef(Math.PI), pitch = useRef(-.05); const teclas = useRef(new Set<string>()); const p = useRef(new THREE.Vector3(0, 0, 9));
  useEffect(() => { jogador.current = p.current; const dn = (e: KeyboardEvent) => { if ((e.target as HTMLElement)?.closest('input,textarea')) return; teclas.current.add(e.key.toLowerCase()); }, up = (e: KeyboardEvent) => teclas.current.delete(e.key.toLowerCase());
    let arr: { x: number; y: number } | null = null; const el = gl.domElement; const pd = (e: PointerEvent) => { arr = { x: e.clientX, y: e.clientY }; }, pm = (e: PointerEvent) => { if (!arr) return; yaw.current -= (e.clientX - arr.x) * .005; pitch.current = THREE.MathUtils.clamp(pitch.current - (e.clientY - arr.y) * .004, -.9, .6); arr = { x: e.clientX, y: e.clientY }; }, pu = () => { arr = null; };
    addEventListener('keydown', dn); addEventListener('keyup', up); el.addEventListener('pointerdown', pd); addEventListener('pointermove', pm); addEventListener('pointerup', pu);
    return () => { jogador.current = null; removeEventListener('keydown', dn); removeEventListener('keyup', up); el.removeEventListener('pointerdown', pd); removeEventListener('pointermove', pm); removeEventListener('pointerup', pu); }; }, [gl, jogador]);
  useFrame(({ clock }, dt) => {
    const k = teclas.current, c = controle.current!; yaw.current -= c.olharX * dt * 2.2; pitch.current = THREE.MathUtils.clamp(pitch.current - c.olharY * dt * 1.6, -.9, .6);
    let fx = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0) - c.z, sx = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0) + c.x; const m = Math.hypot(fx, sx); if (m > 1) { fx /= m; sx /= m; }
    const run = k.has('shift') || c.correr, v = (run ? 4.2 : 2.2) * Math.min(dt, .1); const sy = Math.sin(yaw.current), cy = Math.cos(yaw.current);
    const nx = p.current.x + (sy * fx - cy * sx) * v, nz = p.current.z + (cy * fx + sy * sx) * v; const q = bater(nx, nz); p.current.set(q[0], 0, q[1]);
    corpo.raiz.position.copy(p.current); corpo.raiz.rotation.y = yaw.current; corpo.raiz.visible = !primeira; posar(corpo, m > .1 ? (run ? 'corre' : 'anda') : 'pe', clock.elapsedTime);
    const olho = new THREE.Vector3(p.current.x, 1.62, p.current.z), dir = new THREE.Vector3(Math.sin(yaw.current) * Math.cos(pitch.current), Math.sin(pitch.current), Math.cos(yaw.current) * Math.cos(pitch.current));
    if (primeira) { camera.position.copy(olho); camera.lookAt(olho.clone().add(dir)); } else { const atras = olho.clone().add(new THREE.Vector3(-dir.x * 2.8, .7 - dir.y * 1.6, -dir.z * 2.8)); const k = livre(olho.x, olho.z, atras.x, atras.z); atras.x = olho.x + (atras.x - olho.x) * k; atras.z = olho.z + (atras.z - olho.z) * k; camera.position.lerp(atras, 1 - Math.exp(-dt * 12)); camera.lookAt(olho.clone().add(dir.multiplyScalar(2))); }
  });
  return <primitive object={corpo.raiz} />;
}
/** Quanto do segmento do jogador até a câmera fica livre de paredes (0 a 1). */
function livre(x0: number, z0: number, x1: number, z1: number) { let t = 1; const dx = x1 - x0, dz = z1 - z0; for (const [a, b, c, d] of MUROS) { let lo = 0, hi = 1; for (const [p, q, mn, mx] of [[x0, dx, a - .15, c + .15], [z0, dz, b - .15, d + .15]] as const) { if (Math.abs(q) < 1e-9) { if (p < mn || p > mx) { lo = 2; break; } } else { let u = (mn - p) / q, v = (mx - p) / q; if (u > v) [u, v] = [v, u]; lo = Math.max(lo, u); hi = Math.min(hi, v); } } if (lo <= hi && lo < t) t = Math.max(.12, lo - .05); } return t; }
/** Empurra o círculo de 0,3 m para fora de paredes e móveis. */
function bater(x: number, z: number): V2 { const r = .3; for (const [x0, z0, x1, z1] of COLISAO) { const cx = Math.max(x0, Math.min(x, x1)), cz = Math.max(z0, Math.min(z, z1)); const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz); if (d < r) { if (d < 1e-6) { const l = x - x0, rr = x1 - x, t = z - z0, b = z1 - z; const mn = Math.min(l, rr, t, b); if (mn === l) x = x0 - r; else if (mn === rr) x = x1 + r; else if (mn === t) z = z0 - r; else z = z1 + r; } else { x = cx + dx / d * r; z = cz + dz / d * r; } } } return [THREE.MathUtils.clamp(x, -24, 24), THREE.MathUtils.clamp(z, -18, 14)]; }
/** 30 quadros por segundo bastam; parado quando a aba some. Poupa o notebook. */
function Ritmo({ fps }: { fps: number }) { const invalidate = useThree((s) => s.invalidate); useEffect(() => { let h = 0; const go = () => { if (!document.hidden) invalidate(); }; h = window.setInterval(go, 1000 / fps); return () => clearInterval(h); }, [fps, invalidate]); return null; }

export default function Cena({ data, vista, primeira, reuniao, falando, pick, onPick, controle, qualidade, onQualidade, onFalha }: { data: Row; vista: Vista; primeira: boolean; reuniao: boolean; falando: string | null; pick: string | null; onPick: (id: string | null) => void; controle: React.RefObject<Controle>; qualidade: Qualidade; onQualidade: (q: Qualidade) => void; onFalha: () => void }) {
  const [still] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches); const blocos = useMemo(() => construir(), []); const jogador = useRef<THREE.Vector3 | null>(null);
  const equipe = useMemo(() => (data.agents as Row[]).filter((a) => a.slug !== 'luna').sort((a, b) => FIM.indexOf(a.slug) - FIM.indexOf(b.slug)), [data.agents]); const luna = (data.agents as Row[]).find((a) => a.slug === 'luna');
  const sombra = qualidade === 'alta'; const dpr = qualidade === 'baixa' ? .75 : qualidade === 'media' ? 1 : Math.min(1.5, devicePixelRatio);
  const sel = equipe.findIndex((a) => a.id === pick); const fa = equipe[sel]; const foco: V2 | null = vista !== 'entrar' && fa && !reuniao ? (NA_MESA.has(fa.state) ? (ASSENTOS[sel] ?? LIVRE[sel % LIVRE.length]!).p : LIVRE[(sel * 5) % LIVRE.length]!.p) : null;
  return <Canvas key={qualidade} shadows={sombra} dpr={dpr} frameloop="demand" camera={{ fov: vista === 'entrar' ? 70 : 32, near: .1, far: 160 }} gl={{ antialias: qualidade !== 'baixa', powerPreference: 'default' }} onPointerMissed={() => onPick(null)}
    onCreated={({ gl, scene }) => { scene.background = new THREE.Color('#0b1020'); scene.fog = new THREE.Fog('#0b1020', 70, 130); gl.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); setTimeout(() => { if (gl.domElement.isConnected) onFalha(); }, 300); }); /* ao trocar a qualidade o 3D reinicia: isso não é falha */ }}>
    <PerformanceMonitor onDecline={() => onQualidade(qualidade === 'alta' ? 'media' : 'baixa')} flipflops={1} onFallback={() => onQualidade('baixa')} />
    <Ritmo fps={still ? 2 : 30} /><hemisphereLight args={['#eef2ff', '#1c2230', 1.55]} />
    <directionalLight position={[14, 26, 16]} intensity={2.6} color="#fff4e2" castShadow={sombra} shadow-mapSize={[1024, 1024]} shadow-bias={-.0005}><orthographicCamera attach="shadow-camera" args={[-26, 26, 18, -18, 1, 70]} /></directionalLight>
    <Pisos sombra={sombra} /><Pecas lista={blocos} sombra={sombra} />{vista === 'entrar' && <Pecas lista={ALTAS} sombra={false} />}<TelaLogo /><Paredes cheia={vista === 'entrar'} sombra={sombra} /><Arvores /><Quadros d={data} dentro={vista === 'entrar'} />
    {vista === 'entrar' ? <Andar controle={controle} primeira={primeira} jogador={jogador} sombra={sombra} /> : <Orbita vista={vista} foco={foco} still={still} />}
    {reuniao && luna && <Membro a={luna} i={0} n={1} reuniao falando={falando === luna.id} perto={vista === 'entrar'} still={still} sombra={sombra} onPick={onPick} escolhido={pick === luna.id} jogador={jogador} />}
    {equipe.map((a, i) => <Membro key={a.id} a={a} i={i} n={equipe.length} reuniao={reuniao} falando={falando === a.id} perto={vista === 'entrar'} still={still} sombra={sombra} onPick={onPick} escolhido={pick === a.id} jogador={jogador} />)}
  </Canvas>;
}
export { SALAS };
