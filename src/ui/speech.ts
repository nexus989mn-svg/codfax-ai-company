'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { post, type Row } from './lib';
interface Rec { lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void; abort: () => void; onresult: (e: Row) => void; onerror: (e: Row) => void; onend: () => void }
const Engine = () => (window as unknown as Row).SpeechRecognition ?? (window as unknown as Row).webkitSpeechRecognition;
const ERR: Record<string, string> = { 'not-allowed': 'Libere o microfone para este site no navegador.', 'no-speech': 'Não ouvi nada. Toque e fale de novo.', network: 'O serviço de voz do navegador não respondeu.', 'audio-capture': 'Nenhum microfone encontrado.' };
const synth = () => 'speechSynthesis' in window ? window.speechSynthesis : null;
export const hush = () => synth()?.cancel();
/** Lê em voz alta. Sem voz instalada, espera o tempo de leitura. Devolve a função que interrompe. */
export function say(text: string, done: () => void, opt: { pitch?: number; luna?: boolean; blocked?: () => void } = {}) {
  let over = false, h: ReturnType<typeof setTimeout>; const end = () => { if (!over) { over = true; clearTimeout(h); done(); } }; const quiet = () => { clearTimeout(h); h = setTimeout(end, 1200 + text.length * 55); }; const s = synth(); if (!s) { quiet(); return () => { over = true; clearTimeout(h); }; }
  s.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'pt-BR'; u.pitch = opt.pitch ?? 1; u.rate = 1.03; const v = s.getVoices().filter((x) => x.lang.replace('_', '-').startsWith('pt-BR')); const hers = v.find((x) => /francisca|thalita|maria|luciana|female|google/i.test(x.name)) ?? v[0]; u.voice = (opt.luna ? hers : v[Math.round((opt.pitch ?? 1) * 100) % v.length]) ?? null;
  h = setTimeout(quiet, 3000); u.onstart = () => clearTimeout(h); u.onend = end; u.onerror = (e) => { if (over) return; if (e.error === 'not-allowed' && opt.blocked) { over = true; clearTimeout(h); opt.blocked(); } else if (e.error !== 'interrupted' && e.error !== 'canceled') quiet(); }; s.speak(u); return () => { over = true; clearTimeout(h); s.cancel(); };
}
export type VoiceState = 'idle' | 'hear' | 'think' | 'speak';
/** Conversa com a Luna: ouve depois do toque, envia a ordem real, espera a missão e lê a resposta. */
export function useVoice(onOpen: (w: 'team' | 'office') => void) {
  const rec = useRef<Rec | null>(null); const alive = useRef(true); const cut = useRef<() => void>(() => {}); const cb = useRef(onOpen); const [st, setSt] = useState<VoiceState>('idle'); const [me, setMe] = useState(''); const [her, setHer] = useState('Pode falar. Pergunte sobre os resultados, me dê uma ordem ou peça para reunir os agentes.'); const [err, setErr] = useState('');
  useEffect(() => { cb.current = onOpen; });
  const speak = useCallback((text: string) => { if (!alive.current) return; cut.current(); setHer(text); setSt('speak'); cut.current = say(text, () => { if (alive.current) setSt('idle'); }, { luna: true }); }, []);
  const ask = useCallback(async (text: string) => {
    setSt('think'); try {
      const r0 = await post('/api/a/command', { text, voice: true, request_id: crypto.randomUUID() }); if (!alive.current) return;
      if (r0.locked) { speak('Sistema travado. Ninguém entra sem a sua senha.'); setTimeout(() => { location.href = '/entrar'; }, 4000); return; }
      if (r0.open) { setHer(r0.open === 'team' ? 'Chamando todo mundo.' : 'O escritório está aberto.'); setSt('idle'); cb.current(r0.open); return; }
      const t0 = Date.now();
      while (alive.current) {
        await new Promise((r) => setTimeout(r, 1000)); if (Date.now() - t0 > 180_000) return speak('Ainda estou trabalhando nisso. O resultado vai aparecer em Missões.'); const r = await fetch(`/api/q/mission?id=${r0.id}`).catch(() => null); if (r?.status === 401) { location.href = '/entrar'; return; } if (!r?.ok) continue;
        const root = (await r.json()).data.tasks.find((t: Row) => t.id === r0.id); if (root.status === 'completed') return speak(root.result.summary); if (['failed', 'blocked', 'cancelled'].includes(root.status)) return speak(`Não consegui concluir. ${root.error ?? ''}`); if (root.status === 'waiting_team') return speak('Passei para a equipe. Você acompanha em Missões.');
      }
    } catch (e) { if (alive.current) { setErr((e as Error).message); setSt('idle'); } }
  }, [speak]);
  const listen = () => {
    setErr(''); cut.current(); const E = Engine(); if (!E) return setErr('Este navegador não reconhece voz. Use o Chrome ou o Edge.');
    const r: Rec = new E(); rec.current = r; r.lang = 'pt-BR'; r.interimResults = true; r.continuous = false; let said = '', bad = false; setMe(''); setSt('hear');
    r.onresult = (e) => { said = Array.from(e.results as ArrayLike<Row>).map((x) => x[0].transcript).join(' '); setMe(said); }; r.onerror = (e) => { if (e.error === 'aborted') return; bad = true; setErr(ERR[e.error] ?? 'Não consegui ouvir. Tente de novo.'); }; r.onend = () => { rec.current = null; if (!alive.current) return; if (said.trim() && !bad) ask(said.trim()); else setSt('idle'); }; r.start();
  };
  useEffect(() => { alive.current = true; synth()?.getVoices(); return () => { alive.current = false; rec.current?.abort(); cut.current(); }; }, []);
  return { st, me, her, err, listen, finish: () => rec.current?.stop(), interrupt: () => { cut.current(); setSt('idle'); } };
}
export const energyOf = (st: VoiceState) => ({ speak: 1.3, think: .9, hear: .5, idle: .15 })[st];
