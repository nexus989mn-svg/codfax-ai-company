'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(url: string, init?: RequestInit) {
  let r: Response; try { r = await fetch(url, init); } catch { throw new Error('Sem conexão com o servidor'); }
  if (r.status === 401 && !url.startsWith('/api/auth')) { location.href = '/entrar'; throw new Error('Entre para continuar'); }
  const j = await r.json().catch(() => ({ error: 'Resposta inesperada do servidor' })); if (!r.ok) throw new Error(j.error); return j.data;
}
export const post = (url: string, body: unknown = {}) => call(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const bus = new Set<() => void>();
/** Lê do servidor e atualiza em intervalo, só com a aba visível. */
export function useQ<T = Row>(path: string | null, every = 5000) {
  const [s, set] = useState<{ path: string | null; data: T | null; error: string | null }>({ path: null, data: null, error: null });
  useEffect(() => {
    if (!path) return; let off = false, h: ReturnType<typeof setTimeout>, n = 0;
    const go = async () => { clearTimeout(h); const k = ++n; if (!document.hidden) try { const d = await call(`/api/q/${path}`); if (!off && k === n) set({ path, data: d, error: null }); } catch (e) { if (!off && k === n) set((x) => ({ path, data: x.path === path ? x.data : null, error: (e as Error).message })); } if (!off && k === n) h = setTimeout(go, document.documentElement.dataset.nuvem ? Math.max(every * 2, 6000) : every); };
    go(); bus.add(go); document.addEventListener('visibilitychange', go);
    return () => { off = true; clearTimeout(h); bus.delete(go); document.removeEventListener('visibilitychange', go); };
  }, [path, every]);
  return s.path === path ? { data: s.data, error: s.error } : { data: null, error: null };
}
const Toast = createContext<(m: string, bad?: boolean) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [t, set] = useState<{ m: string; bad?: boolean } | null>(null); const h = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((m: string, bad?: boolean) => { clearTimeout(h.current); set({ m, bad }); h.current = setTimeout(() => set(null), bad ? 7000 : 3500); }, []);
  return <Toast.Provider value={show}>{children}<div role="status" aria-live="polite">{t && <div className={`toast ${t.bad ? 'bad' : ''}`}>{t.m}</div>}</div></Toast.Provider>;
}
export function useAct() {
  const toast = useContext(Toast); const [busy, setBusy] = useState(false);
  const run = useCallback(async (name: string, body: unknown = {}, ok?: string): Promise<{ data: any } | null> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    setBusy(true); try { const data = await post(`/api/a/${name}`, body); if (ok) toast(ok); bus.forEach((f) => f()); return { data }; } catch (e) { toast((e as Error).message, true); return null; } finally { setBusy(false); }
  }, [toast]);
  return { run, busy };
}
export const STATE: Record<string, [string, string]> = { idle: ['Livre', '#7d8a84'], queued: ['Na fila', '#c9d3cd'], working: ['Trabalhando', '#7c9cff'], waiting_team: ['Aguardando equipe', '#8fd0d8'], waiting_approval: ['Aguardando você', '#f3b548'], blocked: ['Bloqueado', '#ff7a66'], failed: ['Falhou', '#ff7a66'], completed: ['Concluído', '#6fcf7c'], cancelled: ['Cancelado', '#7d8a84'], paused: ['Pausado', '#7d8a84'],
  pending: ['Aguardando você', '#f3b548'], approved: ['Aprovado', '#8fd0d8'], rejected: ['Recusado', '#7d8a84'], expired: ['Vencido', '#7d8a84'], executing: ['Executando', '#7c9cff'], executed: ['Executado', '#6fcf7c'], uncertain: ['Confira manualmente', '#ff7a66'] };
export const State = ({ s }: { s: string }) => <span className="state" style={{ '--c': STATE[s]?.[1] } as never}>{STATE[s]?.[0] ?? s}</span>;
export const MODES: Record<string, [string, string]> = { observe: ['Observar', 'Só leitura'], research: ['Pesquisar', 'Leitura e pesquisa pública'], prepare: ['Preparar', 'Cria rascunhos e arquivos, sem agir fora'], approved_execution: ['Executar com aprovação', 'Age fora só depois do seu sim em cada ação'], safe: ['Modo seguro', 'Suspende pesquisa e ações externas'] };
export const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const usd = (n: number) => `US$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: n > 0 && n < 0.1 ? 4 : 2 })}`;
export const when = (d: string) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export const day = (d: string) => d.slice(0, 10).split('-').reverse().join('/');
export const cents = (v: string) => Math.round(Number(v.replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) * 100);
export const Load = ({ q }: { q: { data: unknown; error: string | null } }) => q.error ? <p className="note bad" role="alert">{q.error}</p> : q.data ? null : <p className="mut">Carregando…</p>;

export interface Field { name: string; label: string; type?: 'text' | 'area' | 'select' | 'date' | 'number' | 'password' | 'email' | 'check'; options?: [string, string][]; value?: string; required?: boolean; hint?: string }
/** Formulário simples: monta os campos, valida e só limpa quando o servidor confirma. */
export function Form({ fields, submit, onSubmit }: { fields: Field[]; submit: string; onSubmit: (v: Record<string, string>) => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const go = async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = e.currentTarget; setBusy(true); const ok = await onSubmit(Object.fromEntries(new FormData(f)) as Record<string, string>); setBusy(false); if (ok) f.reset(); };
  return <form className="stack" onSubmit={go}>{fields.map((f) => f.type === 'check' ? <label key={f.name} className="row"><input type="checkbox" name={f.name} defaultChecked={f.value === 'on'} />{f.label}</label> :
    <label key={f.name} className="f">{f.label}{f.type === 'area' ? <textarea name={f.name} defaultValue={f.value} required={f.required !== false} /> : f.type === 'select' ? <select name={f.name} defaultValue={f.value}>{f.options!.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select> : <input name={f.name} type={f.type ?? 'text'} defaultValue={f.value} required={f.required !== false} step="any" autoComplete={f.type === 'password' ? 'new-password' : 'off'} />}{f.hint && <span>{f.hint}</span>}</label>)}
    <div><button className="btn main" disabled={busy}>{busy ? 'Salvando…' : submit}</button></div></form>;
}
/** Markdown mínimo, sem HTML cru: o texto dos agentes nunca vira marcação ativa. */
export function Md({ text }: { text: string }) {
  const inl = (s: string) => s.split(/(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s)\]]+)/g).map((p, i) => /^\*\*/.test(p) ? <strong key={i}>{p.slice(2, -2)}</strong> : /^`/.test(p) ? <code key={i}>{p.slice(1, -1)}</code> : /^https?:/.test(p) ? <a key={i} href={p} target="_blank" rel="noreferrer noopener">{p}</a> : p);
  const out: ReactNode[] = []; const lines = text.split('\n'); let i = 0;
  while (i < lines.length) { const l = lines[i]!;
    if (/^```/.test(l)) { const b = []; while (++i < lines.length && !/^```/.test(lines[i]!)) b.push(lines[i]); i++; out.push(<pre key={i}>{b.join('\n')}</pre>); continue; }
    if (/^\s*([-*]|\d+\.)\s/.test(l)) { const b = []; while (i < lines.length && /^\s*([-*]|\d+\.)\s/.test(lines[i]!)) b.push(lines[i++]!.replace(/^\s*([-*]|\d+\.)\s/, '')); out.push(<ul key={i}>{b.map((x, k) => <li key={k}>{inl(x)}</li>)}</ul>); continue; }
    if (/^\|/.test(l)) { const b = []; while (i < lines.length && /^\|/.test(lines[i]!)) b.push(lines[i++]!); out.push(<table key={i}><tbody>{b.filter((x) => !/^\|[\s:|-]+$/.test(x)).map((x, k) => <tr key={k}>{x.replace(/^\||\|$/g, '').split('|').map((c, j) => k ? <td key={j}>{inl(c.trim())}</td> : <th key={j}>{inl(c.trim())}</th>)}</tr>)}</tbody></table>); continue; }
    if (/^#+\s/.test(l)) out.push(<h3 key={i}>{inl(l.replace(/^#+\s/, ''))}</h3>); else if (l.trim()) out.push(<p key={i}>{inl(l)}</p>); i++; }
  return <div className="md">{out}</div>;
}
export function Tabs({ items, value, onChange }: { items: [string, string][]; value: string; onChange: (v: string) => void }) { return <div className="tabs" role="tablist">{items.map(([k, l]) => <button key={k} role="tab" aria-selected={k === value} onClick={() => onChange(k)}>{l}</button>)}</div>; }
