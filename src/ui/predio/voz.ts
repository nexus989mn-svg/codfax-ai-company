'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { post, type Row } from '../lib';
import { say } from '../speech';
/* Fala com a voz do gateway (Luna ou Diana). Enquanto alguém fala, o microfone pausa para não ouvir a si mesmo. */
let falandoAgora = 0; const ouvintes = new Set<() => void>(); const avisa = () => ouvintes.forEach((f) => f());
let atual: HTMLAudioElement | null = null; let corta: (() => void) | null = null;
// Celular (iPhone e Android) só deixa tocar som depois de um toque na tela: o primeiro toque destrava um tocador
// que fica guardado e é reaproveitado em todas as falas da Luna, mesmo as que chegam depois, sem toque.
const SILENCIO = 'data:audio/wav;base64,UklGRkQDAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YSADAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';
let tocador: HTMLAudioElement | null = null;
function destrava() {
  if (tocador) return;
  try { tocador = new Audio(SILENCIO); tocador.setAttribute('playsinline', ''); void tocador.play().catch(() => { tocador = null; }); } catch { tocador = null; }
  try { const s = window.speechSynthesis; if (s) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; s.speak(u); } } catch { /* sem voz do navegador */ }
}
if (typeof window !== 'undefined') for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) window.addEventListener(ev, destrava, { capture: true, passive: true });
export const calar = () => { atual?.pause(); atual = null; corta?.(); corta = null; };
export async function falar(quem: 'luna' | 'diana', texto: string): Promise<void> {
  calar(); falandoAgora++; avisa();
  try {
    const r = await fetch('/api/voz', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ who: quem, text: texto.slice(0, 1200) }) }).catch(() => null);
    const limite = 6000 + texto.length * 110; // nunca fica presa falando: depois disso o microfone volta
    if (r?.ok && r.status === 200) { const url = URL.createObjectURL(await r.blob()); const a = tocador ?? new Audio(); a.src = url; atual = a; let tocou = false; await new Promise<void>((ok) => { const t = setTimeout(ok, limite); a.onended = a.onerror = () => { clearTimeout(t); ok(); }; a.play().then(() => { tocou = true; }, () => { clearTimeout(t); ok(); }); corta = () => { clearTimeout(t); ok(); }; }); a.pause(); URL.revokeObjectURL(url); if (tocou) return; }
    await new Promise<void>((ok) => { const t = setTimeout(ok, limite); const fim = () => { clearTimeout(t); ok(); }; const stop = say(texto, fim, { luna: true, pitch: quem === 'diana' ? .95 : 1.05 }); corta = () => { stop(); fim(); }; });
  } finally { falandoAgora--; avisa(); }
}
export const semAcento = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
interface Rec { lang: string; interimResults: boolean; continuous: boolean; start: () => void; abort: () => void; onresult: (e: Row) => void; onerror: (e: Row) => void; onend: () => void }
const Motor = () => (window as unknown as Row).SpeechRecognition ?? (window as unknown as Row).webkitSpeechRecognition;
export type Escuta = 'ouvindo' | 'mudo' | 'falando' | 'bloqueado' | 'sem' | 'parado';
/** Microfone aberto sem botão: cada frase completa vai para onFrase. Quem decide se alguém responde é quem recebe a frase. */
export function useEscuta(onFrase: (t: string) => void, ligado: boolean) {
  const [mudo, setMudo] = useState(false); const [estado, setEstado] = useState<Escuta>('parado'); const [tick, setTick] = useState(0); const cb = useRef(onFrase); const rec = useRef<Rec | null>(null); const vivo = useRef(true);
  useEffect(() => { cb.current = onFrase; });
  const parar = useCallback(() => { const r = rec.current; rec.current = null; r?.abort(); }, []);
  const buf = useRef<string[]>([]); const parcial = useRef(''); const silencio = useRef<ReturnType<typeof setTimeout> | null>(null); const ultimo = useRef(0);
  // A frase só vai quando a pessoa para de falar: pausas no meio não cortam o pedido.
  const fecha = useCallback(() => { if (silencio.current) clearTimeout(silencio.current); silencio.current = null; const t = [...buf.current, parcial.current].join(' ').replace(/\s+/g, ' ').trim(); buf.current = []; parcial.current = ''; if (t) cb.current(t); }, []);
  const espera = useCallback(() => { if (silencio.current) clearTimeout(silencio.current); const comLuna = /\bluna\b/i.test([...buf.current, parcial.current].join(' ')); silencio.current = setTimeout(fecha, comLuna ? 2200 : 1200); }, [fecha]);
  const iniciar = useCallback(() => {
    if (rec.current || !vivo.current) return; const E = Motor(); if (!E) { setEstado('sem'); return; }
    const r: Rec = new E(); rec.current = r; r.lang = 'pt-BR'; r.continuous = true; r.interimResults = true; let bloqueou = false; ultimo.current = Date.now();
    r.onresult = (e) => {
      ultimo.current = Date.now(); let inter = '';
      for (let i = e.resultIndex; i < e.results.length; i++) { const t = String(e.results[i][0].transcript ?? '').trim(); if (!t) continue; if (e.results[i].isFinal) buf.current.push(t); else inter += ` ${t}`; }
      parcial.current = inter.trim(); espera();
    };
    r.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { bloqueou = true; setEstado('bloqueado'); } };
    r.onend = () => { if (rec.current === r) rec.current = null; if (parcial.current) { buf.current.push(parcial.current); parcial.current = ''; espera(); } if (!bloqueou && vivo.current) setTimeout(() => setTick((x) => x + 1), 300); };
    try { r.start(); setEstado('ouvindo'); } catch { rec.current = null; setTimeout(() => setTick((x) => x + 1), 1000); }
  }, [espera]);
  // Vigia: se o reconhecimento travar ou morrer calado, liga de novo.
  useEffect(() => { const id = setInterval(() => { if (!vivo.current || document.hidden || falandoAgora > 0) return; if (rec.current && Date.now() - ultimo.current > 25_000) { const r = rec.current; rec.current = null; try { r.abort(); } catch { /* já parou */ } } setTick((x) => x + 1); }, 4000); return () => clearInterval(id); }, []);
  useEffect(() => { const f = () => setTick((x) => x + 1); ouvintes.add(f); const vis = () => setTick((x) => x + 1); document.addEventListener('visibilitychange', vis); return () => { ouvintes.delete(f); document.removeEventListener('visibilitychange', vis); }; }, []);
  useEffect(() => {
    // o microfone é um sistema externo: o efeito liga, desliga e informa o estado
    /* eslint-disable react-hooks/set-state-in-effect */
    if (!ligado || mudo || document.hidden) { parar(); setEstado((s) => s === 'bloqueado' || s === 'sem' ? s : mudo ? 'mudo' : 'parado'); return; }
    if (falandoAgora > 0) { parar(); setEstado('falando'); return; }
    if (estado === 'bloqueado' || estado === 'sem') return; iniciar();
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [ligado, mudo, tick, estado, iniciar, parar]);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; parar(); }; }, [parar]);
  return { estado, mudo, setMudo, tentar: () => { setEstado('parado'); setTick((x) => x + 1); } };
}
/** Ordem para a Luna: a mesma rota do texto. Ela responde em voz quando a missão termina. */
export async function perguntarLuna(texto: string, aoAbrir: (o: string) => void): Promise<void> {
  const r0 = await post('/api/a/command', { text: texto, voice: true, request_id: crypto.randomUUID() });
  if (r0.locked) { await falar('luna', 'Sistema travado. Ninguém entra sem a sua senha.'); location.href = '/entrar'; return; }
  if (r0.open) { aoAbrir(r0.open); return; }
  void falar('luna', r0.repetida ? `Isso já está em andamento: ${r0.title}. Vou te contando.` : 'Certo. Já estou cuidando disso.');
  const t0 = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 1500)); if (Date.now() - t0 > 240_000) return falar('luna', 'Ainda estou trabalhando nisso. O resultado vai aparecer em Missões.');
    const r = await fetch(`/api/q/mission?id=${r0.id}`).catch(() => null); if (r?.status === 401) { location.href = '/entrar'; return; } if (!r?.ok) continue;
    const raiz = (await r.json()).data.tasks.find((t: Row) => t.id === r0.id); if (!raiz) continue;
    if (raiz.status === 'completed') return falar('luna', raiz.result?.summary ?? 'Pronto.');
    if (['failed', 'blocked', 'cancelled'].includes(raiz.status)) return falar('luna', `Não consegui concluir. ${raiz.error ?? ''}`);
    if (raiz.status === 'waiting_team') return falar('luna', 'Passei para a equipe. Te aviso quando terminarem.');
  }
}
const AGORA: Record<string, string> = { working: 'está trabalhando em', queued: 'tem na fila', waiting_team: 'espera a equipe terminar', waiting_approval: 'precisa da sua aprovação para', blocked: 'está travado em' };
/** A Diana conta o trabalho real de alguém. Sem trabalho, diz que não tem. */
export function relato(a: Row, diana: boolean): string {
  const quem = diana ? 'Eu' : a.name; const v = (eu: string, ele: string) => diana ? eu : ele;
  const p = [a.day ? `${quem} ${v('concluí', 'concluiu')} ${a.day} ${a.day === 1 ? 'tarefa' : 'tarefas'} nas últimas 24 horas.` : '', a.last ? `A última entrega foi ${a.last.title}. ${(a.last.summary ?? '').trim()}` : '',
    a.now ? `Agora ${v(AGORA[a.now.status]!.replace('está', 'estou').replace('tem', 'tenho').replace('precisa', 'preciso'), AGORA[a.now.status]!)} ${a.now.title}.${a.now.status === 'blocked' && a.now.error ? ` Motivo: ${a.now.error}` : ''}` : ''].filter(Boolean).join(' ');
  return p || `${quem} ainda não ${v('tenho', 'tem')} trabalho para mostrar.`;
}
