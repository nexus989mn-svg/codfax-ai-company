'use client';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { Load, State, usd, useAct, useQ, when, type Row } from './lib';
import { TOOL } from './labels';
export default function AgentSheet({ id, live, onClose }: { id: string; live?: Row; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null); const q = useQ(`agent?id=${id}`, 4000); const { run, busy } = useAct(); const a = q.data; const v = a?.versions.find((x: Row) => x.status === 'active');
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  return <dialog ref={ref} className="sheet" onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }} aria-label={live?.name}>
    
    <div className="stack" style={{ gap: '1.25rem', paddingTop: '.5rem' }}><div className="row between"><div><h2>{live?.name}</h2>{live && <State s={live.switch === 'paused' ? 'paused' : live.state} />}</div><button className="icon" onClick={onClose} aria-label="Fechar"><X size={20} /></button></div>
      <Load q={q} />{a && <><p>{a.mission}</p>{live?.task_title && <Link className="note" href={`/missoes?t=${live.task_id}`} style={{ textDecoration: 'none' }}><span className="sm mut">Tarefa</span><br />{live.task_title}</Link>}
        <div className="row wrap"><button className="btn small" disabled={busy} onClick={() => run('set_agent_status', { id, active: a.status !== 'active' }, a.status === 'active' ? `${a.name} em pausa` : `${a.name} de volta`)}>{a.status === 'active' ? 'Pausar' : 'Retomar'}</button><Link className="btn small ghost" href="/agentes">Ver instruções</Link></div>
        <div><h3>Custo de IA</h3><p className="num">{usd(a.cost.day)} em 24 horas, {usd(a.cost.month)} em 30 dias</p></div>
        <div><h3>Ferramentas permitidas</h3><p className="mut">{v?.tools.map((t: string) => TOOL[t] ?? t).join(', ')}</p></div>
        <div><h3>Histórico</h3>{a.tasks.length ? <div className="list">{a.tasks.map((t: Row) => <Link key={t.id} href={`/missoes?t=${t.id}`} style={{ textDecoration: 'none' }} className="row between"><span className="grow">{t.title}</span><State s={t.status} /></Link>)}</div> : <p className="mut">Nenhuma tarefa ainda.</p>}</div>
        {!!a.events.length && <details><summary>Registro detalhado</summary><ul className="sm mut" style={{ paddingLeft: '1.1rem', overflowWrap: 'anywhere' }}>{a.events.map((e: Row) => <li key={e.id}>{when(e.at)}: {e.message}</li>)}</ul></details>}</>}</div></dialog>;
}
