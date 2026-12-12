'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Load, State, useAct, useQ, when, type Row } from '@/ui/lib';
import { ACTION } from '@/ui/labels';
import { useOffice } from '@/ui/shell';
function Content({ p }: { p: Row }) { return p.body ? <pre>{p.subject ? `Assunto: ${p.subject}\n\n` : ''}{p.body}</pre> : p.files ? <><p>{p.files.length} arquivos na branch {p.branch}</p>{p.files.map((f: Row) => <details key={f.path}><summary>{f.path}</summary><pre>{f.content}</pre></details>)}</> : <pre>{p.purpose}{'\n\n'}{JSON.stringify(p.data, null, 2)}</pre>; }
function Item({ a, can }: { a: Row; can: boolean }) {
  const [note, setNote] = useState(''); const { run, busy } = useAct(); const go = (approve: boolean) => run('decide_approval', { id: a.id, approve, hash: a.payload_hash, note }, approve ? 'Aprovado' : 'Recusado');
  return <article className="stack"><div className="row between wrap"><h2>{ACTION[a.action] ?? a.action}</h2><State s={a.status} /></div><p>Para <strong>{a.target}</strong></p><Content p={a.payload} /><p className="sm mut">{a.agent_name} pediu em <Link href={`/missoes?t=${a.mission_id}`}>{a.task_title}</Link>. Custo: {a.cost_note}. Para desfazer: {a.rollback}. Vale até {when(a.expires_at)}.</p>
    {can ? <><label className="f">Comentário para o agente (opcional)<input value={note} onChange={(e) => setNote(e.target.value)} /></label><div className="row"><button className="btn main" disabled={busy} onClick={() => go(true)}>Aprovar</button><button className="btn" disabled={busy} onClick={() => go(false)}>Recusar</button></div></> : <p className="mut">Só administração pode decidir.</p>}</article>;
}
export default function Page() {
  const q = useQ<Row[]>('approvals', 3000); const o = useOffice().data; const { run, busy } = useAct(); const open = q.data?.filter((a) => a.status === 'pending') ?? []; const old = q.data?.filter((a) => a.status !== 'pending') ?? [];
  return <main className="page"><h1>Aprovações</h1><p className="mut">Nada sai da empresa sem o seu sim. O que você lê aqui é exatamente o que será executado.</p>{o && o.company.mode !== 'approved_execution' && <p className="note">O modo atual não permite ações externas, nem aprovadas. Para liberar, mude para “Executar com aprovação” em <Link href="/controle">Controle</Link>.</p>}<Load q={q} />
    {q.data && (open.length ? <div className="list">{open.map((a) => <Item key={a.id} a={a} can={(o?.me.rank ?? 0) >= 3} />)}</div> : <p className="empty">Nenhum pedido esperando por você.</p>)}
    {!!old.length && <section><h2>Decididas</h2><div className="list" style={{ marginTop: '.75rem' }}>{old.map((a) => <details key={a.id}><summary><span className="grow">{ACTION[a.action] ?? a.action}<br /><span className="sm mut">{a.target}</span></span><State s={a.status} /></summary><div className="stack sm">{a.decided_name && <p>Decisão de {a.decided_name} em {when(a.decided_at)}{a.note && `: ${a.note}`}</p>}{a.result && <p>{a.result}</p>}{['failed', 'expired'].includes(a.status) && <div><button className="btn main" disabled={busy} onClick={() => run('retry_approval', { id: a.id }, 'Enviando de novo')}>Tentar novamente</button></div>}<Content p={a.payload} /></div></details>)}</div></section>}</main>;
}
