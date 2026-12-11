'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { post, type Row } from '../lib';
import { say } from '../speech';
/* Fala com a voz do gateway (Luna ou Diana). Enquanto alguém fala, o microfone pausa para não ouvir a si mesmo. */
let falandoAgora = 0; const ouvintes = new Set<() => void>(); const avisa = () => ouvintes.forEach((f) => f());
let atual: HTMLAudioElement | null = null; let corta: (() => void) | null = null;
export const calar = () => { atual?.pause(); atual = null; corta?.(); corta = null; };
export async function falar(quem: 'luna' | 'diana', texto: string): Promise<void> {
  calar(); falandoAgora++; avisa();
  try {
    const r = await fetch('/api/voz', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ who: quem, text: texto.slice(0, 1200) }) }).catch(() => null);
    if (r?.ok && r.status === 200) { const url = URL.createObjectURL(await r.blob()); const a = new Audio(url); atual = a; await new Promise<void>((ok) => { a.onended = a.onerror = () => ok(); a.play().catch(() => ok()); corta = () => ok(); }); URL.revokeObjectURL(url); return; }
    await new Promise<void>((ok) => { const stop = say(texto, ok, { luna: true, pitch: quem === 'diana' ? .95 : 1.05 }); corta = () => { stop(); ok(); }; });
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
  const iniciar = useCallback(() => {
    if (rec.current || !vivo.current) return; const E = Motor(); if (!E) { setEstado('sem'); return; }
    const r: Rec = new E(); rec.current = r; r.lang = 'pt-BR'; r.continuous = true; r.interimResults = false; let bloqueou = false;
    r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) { const t = String(e.results[i][0].transcript ?? '').trim(); if (t) cb.current(t); } };
    r.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { bloqueou = true; setEstado('bloqueado'); } };
    r.onend = () => { if (rec.current === r) rec.current = null; if (!bloqueou && vivo.current) setTimeout(() => setTick((x) => x + 1), 400); };
    try { r.start(); setEstado('ouvindo'); } catch { rec.current = null; }
  }, []);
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
