'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Load, Md, State, Tabs, usd, useAct, useQ, when, type Row } from '@/ui/lib';
const OPEN = ['queued', 'working', 'waiting_team', 'waiting_approval', 'blocked'];
function Mission({ id }: { id: string }) {
  const q = useQ(`mission?id=${id}`, 2500); const { run, busy } = useAct(); const d = q.data; const root = d?.tasks.find((t: Row) => !t.parent_id);
  const buttons = (t: Row) => <div className="row wrap">{['failed', 'blocked'].includes(t.status) && t.kind === 'work' && <button className="btn small" disabled={busy} onClick={() => run('retry_task', { id: t.id }, 'De volta à fila')}>Tentar de novo</button>}{OPEN.includes(t.status) && <button className="btn small ghost" disabled={busy} onClick={() => confirm('Cancelar esta tarefa e tudo que depende dela?') && run('cancel_task', { id: t.id }, 'Cancelada')}>Cancelar</button>}</div>;
  return <main className="page"><Link href="/missoes" className="mut">Todas as missões</Link><Load q={q} />{root && <><header className="stack"><h1>{root.title}</h1><div className="row wrap"><State s={root.status} /><span className="mut sm num">{when(root.created_at)}, {usd(d!.tasks.reduce((s: number, t: Row) => s + t.cost, 0))} de IA</span></div>{root.error && <p className="note bad">{root.error}</p>}{buttons(root)}</header>
    {root.result && <section className="stack"><h2>Relatório da Luna</h2><Md text={root.result.result} />{!!root.result.limitations?.length && <div className="note warn"><strong>Limitações</strong><ul style={{ paddingLeft: '1.2rem' }}>{root.result.limitations.map((x: string) => <li key={x}>{x}</li>)}</ul></div>}</section>}
    <div className="grid2"><section className="stack"><h2>Tarefas da equipe</h2>{d!.tasks.length < 2 ? <p className="mut">A Luna ainda não delegou nada nesta missão.</p> : <div className="list">{d!.tasks.filter((t: Row) => t.parent_id).map((t: Row) => <details key={t.id}><summary><span className="grow"><strong>{t.agent_name}</strong><br />{t.title}</span><State s={t.status} /></summary><div className="stack sm">{t.error && <p className="note bad">{t.error}</p>}{buttons(t)}<p className="mut num">{usd(t.cost)}, {t.tokens_used.toLocaleString('pt-BR')} tokens{t.needs_qa && `, revisões: ${t.qa_rounds}`}</p>{t.result ? <Md text={t.result.result} /> : <pre>{t.instructions}</pre>}</div></details>)}</div>}</section>
      <section className="stack"><h2>Linha do tempo</h2><ol className="list" style={{ padding: 0, listStyle: 'none' }}>{d!.events.map((e: Row) => <li key={e.id} className="sm" style={{ overflowWrap: 'anywhere' }}><strong>{e.agent}</strong> <span className="mut num">{when(e.at)}</span><br />{e.message}</li>)}</ol></section></div></>}</main>;
}
function List() {
  const [f, setF] = useState('todas'); const q = useQ<Row[]>(`tasks?filter=${f}`, 4000);
  return <main className="page"><h1>Missões</h1><Tabs items={[['todas', 'Todas'], ['abertas', 'Em andamento'], ['fechadas', 'Encerradas']]} value={f} onChange={setF} /><Load q={q} />{q.data && (q.data.length ? <div className="list">{q.data.map((t) => <Link key={t.id} href={`/missoes?t=${t.id}`} style={{ textDecoration: 'none' }} className="row between"><span className="grow">{t.title}<br /><span className="sm mut num">{when(t.created_at)}{t.source === 'schedule' && ', aberta por rotina'}{!!t.children && `, ${t.done} de ${t.children} tarefas prontas`}</span></span><State s={t.status} /></Link>)}</div> : <p className="empty">Nenhuma missão aqui. Dê uma ordem para a Luna no Escritório.</p>)}</main>;
}
function Pick() { const t = useSearchParams().get('t'); return t ? <Mission key={t} id={t} /> : <List />; }
export default function Page() { return <Suspense><Pick /></Suspense>; }
