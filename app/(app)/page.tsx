'use client';
import { avisarEstado, pedirNotebook } from '@/ui/notebook';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, DoorOpen, Eye, Footprints, Maximize2, Mic, MicOff, Send, X } from 'lucide-react';
import { useOffice } from '@/ui/shell';
import { Load, State, brl, useAct, useQ, when, type Row } from '@/ui/lib';
import AgentSheet from '@/ui/agent-sheet';
import { SALAS, type Sala } from '@/ui/predio/planta';
import type { Controle, Qualidade, Vista } from '@/ui/predio/cena';
import { calar, falar, perguntarLuna, relato, semAcento, useEscuta } from '@/ui/predio/voz';
const Cena = dynamic(() => import('@/ui/predio/cena'), { ssr: false, loading: () => <p className="mut" style={{ padding: '1.5rem' }}>Abrindo o escritório…</p> });
class Guard extends Component<{ children: ReactNode; onFail: () => void }, { bad: boolean }> { state = { bad: false }; static getDerivedStateFromError() { return { bad: true }; } componentDidCatch(e: unknown) { console.error('Falha no 3D:', e); this.props.onFail(); } render() { return this.state.bad ? null : this.props.children; } }
const ORDEM: Sala[] = ['trabalho', 'reuniao', 'luna', 'lounge', 'cozinha', 'recepcao'];
/** Começa leve em notebook comum e celular; sobe só em máquina forte. O usuário pode trocar. */
function qualidadeInicial(): Qualidade { try { const q = localStorage.getItem('codfax-qualidade'); if (q === 'baixa' || q === 'media' || q === 'alta') return q; } catch { /* armazenamento bloqueado */ } const fraco = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency ?? 4) <= 4 || ((navigator as unknown as Row).deviceMemory ?? 8) <= 4; return fraco ? 'baixa' : 'media'; }
function Aviso({ d }: { d: Row }) {
  if (d.company.kill_switch) return <p className="note bad">Tudo parado. A equipe só volta quando você religar.</p>;
  if (d.company.mode !== 'approved_execution') return <p className="note warn">A equipe só faz rascunhos: assim ela não consegue mandar mensagem a ninguém. Para prospectar no WhatsApp, escolha <strong>Executar com aprovação</strong> em <Link href="/controle">Controle</Link>. Cada mensagem continua passando por você.</p>;
  if (!d.zap) return <p className="note warn">O WhatsApp está desligado para a equipe. Em <Link href="/controle">Controle, aba Integrações</Link>, teste e ligue o WhatsApp.</p>;
  if (!d.worker.online && d.worker.cloud) return <p className="note">A equipe está descansando. Ela acorda sozinha quando você dá uma ordem.</p>;
  if (!d.worker.online) return <p className="note bad">O motor da equipe está desligado. As ordens ficam na fila até ele voltar.</p>;
  if (!d.worker.llm) return <p className="note warn">Falta a chave de IA. Sem ela, ninguém trabalha. <Link href="/chaves">Colocar a chave</Link></p>;
  return null;
}
/** Controle na tela para o celular: arrastar o círculo anda. */
function Joystick({ mexe }: { mexe: (x: number, z: number, correr: boolean) => void }) {
  const [p, setP] = useState<[number, number] | null>(null); const base = useRef<HTMLDivElement>(null);
  const mover = (e: React.PointerEvent) => { const r = base.current!.getBoundingClientRect(); let x = (e.clientX - r.left - r.width / 2) / (r.width / 2), y = (e.clientY - r.top - r.height / 2) / (r.height / 2); const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; } mexe(x, y, m > .95); setP([x, y]); };
  const solta = () => { mexe(0, 0, false); setP(null); };
  return <div ref={base} className="joy" aria-label="Controle para andar" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); mover(e); }} onPointerMove={(e) => p && mover(e)} onPointerUp={solta} onPointerCancel={solta}><i style={{ transform: `translate(${(p?.[0] ?? 0) * 34}px, ${(p?.[1] ?? 0) * 34}px)` }} /></div>;
}
export default function Escritorio() {
  const q = useOffice(); const d = q.data; const { run, busy } = useAct(); const fala = useQ('meetings', 30_000);
  // O escritório abre em tela inteira; "Voltar" mostra os painéis e o menu de novo.
  const [cheia, setCheia] = useState(true);
  const [vista, setVista] = useState<Vista>('geral'); const [primeira, setPrimeira] = useState(false); const [pick, setPick] = useState<string | null>(null); const [aba, setAba] = useState<'cena' | 'painel' | 'equipe' | 'conversa'>('cena');
  const [qualidade, setQ] = useState<Qualidade>('baixa'); // eslint-disable-next-line react-hooks/set-state-in-effect -- só no navegador se sabe a força do aparelho
  useEffect(() => { setQ(qualidadeInicial()); }, []); const mudaQ = useCallback((v: Qualidade) => { setQ(v); try { localStorage.setItem('codfax-qualidade', v); } catch { /* idem */ } }, []);
  const [sem3d, setSem3d] = useState(false); const { meet: reuniao, setMeet } = q; const [falando, setFalando] = useState<string | null>(null); const [legenda, setLegenda] = useState(''); const [texto, setTexto] = useState(''); const pedido = useRef<string | null>(null);
  const controle = useRef<Controle>({ x: 0, z: 0, olharX: 0, olharY: 0, correr: false });
  const agentes: Row[] = useMemo(() => d?.agents ?? [], [d?.agents]); const luna = agentes.find((a) => a.slug === 'luna'); const diana = agentes.find((a) => a.slug === 'qa');
  // Conversa: depois que você chama "Luna", ela segue ouvindo e respondendo sem precisar repetir o nome.
  // Só depois de um tempo em silêncio é que precisa chamar "Luna" de novo.
  const conversaAte = useRef(0); const CONVERSA_MS = 60_000;
  const dizer = useCallback(async (quem: 'luna' | 'diana', t: string) => { const a = quem === 'luna' ? luna : diana; setFalando(a?.id ?? null); setLegenda(`${quem === 'luna' ? 'Luna' : 'Diana'}: ${t}`); await falar(quem, t); setFalando(null); if (quem === 'luna') conversaAte.current = Date.now() + CONVERSA_MS; }, [luna, diana]);
  const abrirReuniao = useCallback(() => { setMeet(true); setVista('luna'); setAba('cena'); void dizer('luna', 'Equipe reunida. Pode chamar pelo nome quem você quer ouvir. A Diana apresenta.'); }, [setMeet, dizer]);
  const fecharReuniao = useCallback(() => { calar(); setMeet(false); setFalando(null); setLegenda(''); setVista('geral'); }, [setMeet]);
  const apresentar = useCallback(async (a: Row | null) => { const t: Row[] = fala.data?.talk ?? []; if (!a) { const com = t.filter((x) => x.slug !== 'luna' && (x.now || x.last)); await dizer('diana', com.length ? com.map((x) => relato(x, x.slug === 'qa')).join(' ') : 'Ninguém tem trabalho para mostrar ainda.'); return; } const r = t.find((x) => x.id === a.id) ?? a; await dizer('diana', relato(r, r.slug === 'qa')); }, [fala.data, dizer]);
  const aoAbrir = useCallback((o: string) => { if (o === 'team') abrirReuniao(); else setVista('geral'); }, [abrirReuniao]);
  // Aberto pela Luna do notebook com ?reuniao=1: já entra na reunião
  const pediuReuniao = useRef(false);
  useEffect(() => { if (!d || pediuReuniao.current || typeof location === 'undefined' || !new URLSearchParams(location.search).has('reuniao')) return; pediuReuniao.current = true; history.replaceState(null, '', '/'); abrirReuniao(); }, [d, abrirReuniao]);
  /** Ninguém responde sem ser chamado: só "Luna", ou o nome de alguém durante a reunião. A palavra de emergência vale sempre. */
  const ouvir = useCallback((frase: string) => {
    const s = semAcento(frase); if (/\bclover\b/.test(s)) { void perguntarLuna(frase, aoAbrir); return; }
    const i = s.lastIndexOf('luna'); const emConversa = i < 0 && Date.now() < conversaAte.current && !(reuniao && agentes.some((a) => a.slug !== 'luna' && s.includes(semAcento(a.name)))); if (i >= 0 || emConversa) { conversaAte.current = Date.now() + CONVERSA_MS; const resto = (emConversa ? frase : frase.slice(i + 4)).replace(/^[\s,.!?:-]+/, '').trim(); const r = semAcento(resto); setLegenda(`Você: ${frase}`);
      if (/(encerr|termin|fim d)\w*.*reuni|encerr/.test(r) && reuniao) { void dizer('luna', 'Reunião encerrada.').then(fecharReuniao); return; } if (/reuni|reun[ei]r|chama.*equipe/.test(r)) { abrirReuniao(); return; } if (!resto) { void dizer('luna', 'Oi. Pode falar.'); return; }
      setFalando(luna?.id ?? null); void (async () => { const nb = await pedirNotebook(resto); if (nb) { await dizer('luna', nb); return; } await perguntarLuna(resto, aoAbrir); })().catch((e) => dizer('luna', (e as Error).message)).finally(() => { setFalando(null); conversaAte.current = Date.now() + CONVERSA_MS; }); return; }
    if (!reuniao) return; const outro = agentes.find((a) => a.slug !== 'luna' && a.slug !== 'qa' && s.includes(semAcento(a.name))); if (outro) { setLegenda(`Você: ${frase}`); void apresentar(outro); return; } if (diana && s.includes('diana')) { setLegenda(`Você: ${frase}`); void apresentar(/\b(sua|seu|voce)\b/.test(s) ? diana : null); }
  }, [agentes, diana, luna, reuniao, aoAbrir, abrirReuniao, fecharReuniao, apresentar, dizer]);
  const esc = useEscuta(ouvir, !!d);
  // No notebook, o átomo da Luna na tela acompanha: ouvindo, pensando, falando ou silenciada.
  const modoLuna = esc.mudo ? 'mudo' : esc.estado === 'falando' ? 'falando' : falando && falando === luna?.id ? 'pensando' : esc.estado === 'ouvindo' ? 'ouvindo' : 'off';
  useEffect(() => { void avisarEstado(modoLuna); const id = setInterval(() => void avisarEstado(modoLuna), 4000); return () => clearInterval(id); }, [modoLuna]);
  useEffect(() => { if (vista !== 'entrar') return; const k = (e: KeyboardEvent) => { if ((e.target as HTMLElement)?.closest('input,textarea')) return; if (e.key === 'Escape') setVista('geral'); if (e.key.toLowerCase() === 'v') setPrimeira((x) => !x); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [vista]);
  const enviar = async () => { if (!texto.trim() || busy) return; pedido.current ??= crypto.randomUUID(); const r = await run('command', { text: texto, request_id: pedido.current }); if (r?.data?.locked) { location.href = '/entrar'; return; } if (r?.data?.open) aoAbrir(r.data.open); if (r) { setTexto(''); pedido.current = null; } };
  if (!d) return <div className="page"><h1>Escritório</h1><Load q={q} /></div>;
  const ativos = agentes.filter((a) => a.state === 'working').length; const equipe = agentes.filter((a) => a.slug !== 'luna'); const meta = d.stats.goal;
  const ESC = { ouvindo: ['Ouvindo', 'Diga "Luna" para falar com ela.'], mudo: ['Microfone desligado', 'Toque para ouvir de novo.'], falando: ['Falando', 'O microfone volta quando terminar.'], bloqueado: ['Microfone bloqueado', 'Libere o microfone deste site no navegador.'], sem: ['Sem reconhecimento de voz', 'Use o Chrome ou o Edge.'], parado: ['Microfone parado', 'Toque para ouvir.'] } as const;
  return <main className={`predio${cheia ? ' cheia' : ''}`} data-aba={cheia ? 'cena' : aba}><h1 className="sr">Escritório da {d.company.name}</h1>
    <section className="palco" aria-label="Escritório em 3D">
      <div className="vistas" role="toolbar" aria-label="Ir para">{cheia ? <button className="btn small" onClick={() => setCheia(false)}><ArrowLeft size={16} />Voltar</button> : <button className="btn small" onClick={() => setCheia(true)}><Maximize2 size={16} />Tela inteira</button>}{vista === 'entrar' ? <><button className="btn small" onClick={() => setVista('geral')}><X size={16} />Sair</button><button className="btn small" onClick={() => setPrimeira((x) => !x)}><Eye size={16} />{primeira ? 'Terceira pessoa' : 'Primeira pessoa'}</button></> : <><button className="btn small" aria-pressed={vista === 'geral'} onClick={() => { setVista('geral'); setPick(null); }}>Visão geral</button>{ORDEM.map((s) => <button key={s} className="btn small" aria-pressed={vista === s} onClick={() => { setVista(s); setPick(null); }}>{SALAS[s].nome}</button>)}<button className="btn small main" onClick={() => setVista('entrar')}><Footprints size={16} />Entrar</button></>}</div>
      <button className={`escuta ${esc.estado}`} onClick={() => { if (esc.estado === 'ouvindo') esc.setMudo(true); else { esc.setMudo(false); esc.tentar(); } }} aria-label={`${ESC[esc.estado][0]}. ${ESC[esc.estado][1]}`} title={ESC[esc.estado][1]}>{esc.estado === 'ouvindo' || esc.estado === 'falando' ? <Mic size={16} /> : <MicOff size={16} />}<span>{ESC[esc.estado][0]}</span></button>
      <div className="aviso"><Aviso d={d} /></div>
      {sem3d ? <div className="flat">{agentes.map((a) => <button key={a.id} onClick={() => setPick(a.id)}><h3>{a.name}</h3><State s={a.switch === 'paused' ? 'paused' : a.state} /><span className="sm mut">{a.task_title ?? a.department}</span></button>)}</div>
        : <Guard onFail={() => setSem3d(true)}><Cena data={d} vista={vista} primeira={primeira} reuniao={reuniao} falando={falando} pick={pick} onPick={setPick} controle={controle} qualidade={qualidade} onQualidade={mudaQ} onFalha={() => setSem3d(true)} /></Guard>}
      {vista === 'entrar' && <><Joystick mexe={(x, z, correr) => { Object.assign(controle.current, { x, z, correr }); }} /><p className="dica sm">No computador: W A S D anda, Shift corre, arraste para olhar, V troca a câmera, Esc sai.</p></>}
      {(reuniao || legenda) && <div className="legenda" aria-live="polite">{legenda && <p>{legenda}</p>}{reuniao && <div className="row wrap"><button className="btn small" onClick={() => apresentar(null)}>Diana, apresente tudo</button><button className="btn small ghost" onClick={fecharReuniao}><DoorOpen size={16} />Encerrar reunião</button></div>}</div>}
      <label className="qual sm"><span className="sr">Qualidade</span><select value={qualidade} onChange={(e) => mudaQ(e.target.value as Qualidade)} aria-label="Qualidade do 3D"><option value="baixa">Leve</option><option value="media">Normal</option><option value="alta">Alta</option></select></label>
    </section>
    <aside className="painel esq" aria-label="Painel">
      <div className="numeros"><div><b className="num">{ativos}/{agentes.length}</b><span>trabalhando</span></div><div><b className="num">{d.stats.open}</b><span>em andamento</span></div><div><b className="num">{d.stats.done_today}</b><span>concluídas hoje</span></div><div><b className="num">{meta ? `${Math.min(100, Math.round(meta.done / meta.cents * 100))}%` : '—'}</b><span>{meta ? `de ${brl(meta.cents)}` : 'sem meta'}</span></div></div>
      <form className="stack tarefa" onSubmit={(e) => { e.preventDefault(); enviar(); }}><label htmlFor="ordem"><h2>Nova tarefa para a equipe</h2></label><textarea id="ordem" placeholder="Ex.: encontre 10 barbearias em São Paulo sem site" value={texto} onChange={(e) => { setTexto(e.target.value); pedido.current = null; }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); enviar(); } }} /><button className="btn main" disabled={busy || !texto.trim()}><Send size={17} />Enviar para a Luna</button></form>
      <div className="equipe"><h2>Equipe</h2><ul>{equipe.map((a) => <li key={a.id}><button onClick={() => { if (reuniao) void apresentar(a); else { setPick(a.id); setAba('cena'); } }} aria-pressed={pick === a.id}><span><strong>{a.name}</strong> <span className="mut sm">{a.department}</span></span><State s={a.switch === 'paused' ? 'paused' : a.state} /><span className="sm mut task">{a.task_title ?? ''}</span></button></li>)}</ul>{reuniao && <p className="sm mut">Na reunião, tocar em alguém faz a Diana contar o trabalho dessa pessoa.</p>}</div>
    </aside>
    <aside className="painel dir" aria-label="Conversa da equipe"><h2>Conversa da equipe</h2>{d.events.length ? <ul>{d.events.map((e: Row) => <li key={e.id}><Link href={`/missoes?t=${e.task_id}`}><strong>{e.agent}</strong> <span className="mut num sm">{when(e.at)}</span><br />{e.message}</Link></li>)}</ul> : <p className="empty">Nada ainda. Dê a primeira tarefa.</p>}</aside>
    <nav className="abas" aria-label="Seções do escritório">{([['cena', 'Escritório'], ['painel', 'Painel'], ['equipe', 'Equipe'], ['conversa', 'Conversa']] as const).map(([k, l]) => <button key={k} aria-pressed={aba === k} onClick={() => setAba(k)}>{l}</button>)}</nav>
    {pick && !reuniao && <AgentSheet id={pick} live={agentes.find((a) => a.id === pick)} onClose={() => setPick(null)} />}</main>;
}
