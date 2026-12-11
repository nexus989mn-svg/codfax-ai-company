'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useState, type ReactNode } from 'react';
import './install';
import { Bell, Bot, Brain, Briefcase, Building2, CalendarDays, CircleStop, KeyRound, FolderKanban, ListChecks, Menu, Play, ShieldCheck, Siren, SlidersHorizontal, Smartphone, Wallet } from 'lucide-react';
import { ToastProvider, useAct, useQ, type Row } from './lib';
export const NAV = [['/', 'Escritório', Building2], ['/missoes', 'Missões', ListChecks], ['/aprovacoes', 'Aprovações', ShieldCheck], ['/negocios', 'Negócios', Briefcase], ['/projetos', 'Projetos', FolderKanban], ['/reunioes', 'Reuniões', CalendarDays], ['/agentes', 'Agentes', Bot], ['/memoria', 'Memória', Brain], ['/financeiro', 'Financeiro', Wallet], ['/controle', 'Controle', SlidersHorizontal], ['/chaves', 'Chaves', KeyRound], ['/celular', 'Celular', Smartphone]] as const;
const Office = createContext<{ data: Row | null; error: string | null; meet: boolean; setMeet: (v: boolean) => void; pip: boolean; toCorner: () => void }>({ data: null, error: null, meet: false, setMeet: () => {}, pip: false, toCorner: () => {} });
export const useOffice = () => useContext(Office);
function Inner({ children }: { children: ReactNode }) {
  const path = usePathname(); const q = useQ('office', 2000); const { run, busy } = useAct(); const d = q.data; const stopped = d?.company.kill_switch; const [meet, setMeet] = useState(false);
  const toggle = () => { if (stopped || confirm('Parar todos os agentes agora? Nada novo será executado até você religar.')) run('kill_switch', { on: !stopped }, stopped ? 'Equipe religada' : 'Tudo parado'); };
  return <Office.Provider value={{ ...q, meet, setMeet, pip: false, toCorner: () => {} }}><header className="top"><Link href="/" className="brand">CODFAX</Link>{d && <button className={`btn small ${stopped ? 'main' : 'stop'}`} onClick={toggle} disabled={busy}>{stopped ? <Play size={17} /> : <CircleStop size={17} />}{stopped ? 'Religar' : 'Parar tudo'}</button>}{d && <button className="icon" style={{ color: 'var(--red)' }} aria-label="Botão do pânico: travar o sistema" title="Pânico: travar o sistema" disabled={busy} onClick={async () => { if (confirm('PÂNICO: parar os agentes, derrubar todos os acessos e trancar o sistema? Só a senha do proprietário destrava.') && await run('panic')) location.href = '/entrar'; }}><Siren size={21} /></button>}<Link href="/avisos" className="icon" aria-label={`Avisos${d?.unread ? `: ${d.unread} não lidos` : ''}`}><Bell size={20} />{!!d?.unread && <span className="dot" style={{ position: 'absolute', margin: 0, top: 3, left: 24 }}>{d.unread}</span>}</Link></header>
    <nav className="nav" aria-label="Principal">{NAV.map(([h, l, I], i) => <Link key={h} href={h} className={i > 3 ? 'extra' : ''} aria-current={path === h ? 'page' : undefined}><I size={21} aria-hidden />{l}{h === '/aprovacoes' && !!d?.approvals && <span className="dot">{d.approvals}</span>}</Link>)}<Link href="/mais" className="more" aria-current={NAV.slice(4).some(([h]) => h === path) || path === '/mais' ? 'page' : undefined}><Menu size={21} aria-hidden />Mais</Link></nav>
    <div className="shell">{children}</div></Office.Provider>;
}
export default function Shell({ children }: { children: ReactNode }) { return <ToastProvider><Inner>{children}</Inner></ToastProvider>; }
