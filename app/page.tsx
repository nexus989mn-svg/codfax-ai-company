"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity, Bot, BrainCircuit, BriefcaseBusiness, ChevronDown, CircleDollarSign, Clock3, Command, Cpu, ExternalLink, Globe2, Layers3, Menu, MessageSquareText, Plus, Radio, RefreshCw, Search, ShieldCheck, Sparkles, Target, Workflow, X, Zap } from "lucide-react";

type WorkflowItem = { id: string; name: string; active: boolean; updatedAt?: string | null; tags?: string[] };
type WorkflowResponse = { connected: boolean; status: string; workflows: WorkflowItem[]; count?: number; checkedAt?: string };

const departments = [
  { title: "Growth Hunter", role: "Pesquisa de mercado e oportunidades", icon: Target, tone: "gold" },
  { title: "SDR", role: "Qualificação e preparação comercial", icon: MessageSquareText, tone: "green" },
  { title: "Agent Builder", role: "Arquitetura e criação de agentes", icon: Bot, tone: "blue" },
  { title: "Landing Pages", role: "Experiências e páginas de conversão", icon: Globe2, tone: "purple" },
  { title: "Engineering", role: "Desenvolvimento, integrações e QA", icon: Cpu, tone: "cyan" },
  { title: "Finance", role: "Receita, custos e metas", icon: CircleDollarSign, tone: "gold" },
];

function formatDate(value?: string | null) {
  if (!value) return "Sem registro de atualização";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Data indisponível" : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export default function Home() {
  const [data, setData] = useState<WorkflowResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [tab, setTab] = useState("Comando central");
  const [query, setQuery] = useState("");
  const [lastChecked, setLastChecked] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    try {
      const response = await fetch("/api/integrations/n8n/workflows", { cache: "no-store" });
      const result = await response.json();
      setData(result);
      setLastChecked(new Date().toISOString());
    } catch {
      setData({ connected: false, status: "unreachable", workflows: [] });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void refresh(); }, []);

  const active = useMemo(() => data?.workflows?.filter(w => w.active).length ?? 0, [data]);
  const filtered = useMemo(() => (data?.workflows ?? []).filter(w => w.name.toLowerCase().includes(query.toLowerCase())), [data, query]);

  return (
    <main className="command-shell">
      <aside className={mobileOpen ? "side-nav open" : "side-nav"}>
        <div className="brand"><div className="brand-icon"><Command size={21}/></div><div><b>CODFAX</b><span>AI COMPANY</span></div><button className="close-nav" onClick={() => setMobileOpen(false)}><X size={18}/></button></div>
        <div className="workspace"><div className="workspace-mark">C</div><div><b>Codfax Operations</b><small>Command workspace</small></div><ChevronDown size={15}/></div>
        <div className="nav-label">JARVIS CONTROL</div>
        {[["Comando central",BrainCircuit],["Agentes",Bot],["Prospecção",Target],["Soluções",Layers3],["Execuções",Workflow],["Financeiro",CircleDollarSign]].map(([name, Icon]: any) => <button key={name} onClick={() => {setTab(name);setMobileOpen(false)}} className={tab === name ? "nav-link selected" : "nav-link"}><Icon size={17}/><span>{name}</span>{name === "Comando central" && <i/>}</button>)}
        <div className="side-bottom"><div className="security"><ShieldCheck size={17}/><div><b>Human approval gate</b><small>Nenhuma ação externa sem aprovação</small></div></div><div className="owner"><div className="owner-avatar">W</div><div><b>Owner</b><small>Controle total da operação</small></div></div></div>
      </aside>
      {mobileOpen && <button className="mobile-scrim" onClick={() => setMobileOpen(false)} aria-label="Fechar menu"/>}
      <section className="main-panel">
        <header className="topbar"><button className="mobile-menu" onClick={() => setMobileOpen(true)}><Menu/></button><div className="breadcrumb">CODFAX <span>/</span> <b>{tab}</b></div><div className="top-right"><div className={data?.connected ? "connection online" : "connection offline"}><i/>{data?.connected ? "n8n conectado" : "n8n desconectado"}</div><button className="refresh" onClick={() => void refresh()} disabled={loading}><RefreshCw size={15}/><span>{loading ? "Atualizando" : "Sincronizar"}</span></button></div></header>
        <div className="page-content">
          <section className="intro"><div><div className="eyebrow"><span/> CENTRAL DE COMANDO JARVIS</div><h1>Uma operação.<em> Um comandante.</em></h1><p>JARVIS coordena os departamentos, distribui tarefas e supervisiona cada execução.</p></div><div className="live-clock"><Radio size={15}/><span>ESTADO DO SISTEMA</span><b>{data?.connected ? "ONLINE" : "SEM CONEXÃO"}</b></div></section>
          <section className="command-hero">
            <div className="hero-copy"><div className="jarvis-label"><span className="pulse"/> JARVIS <small>COMMANDER / CORE</small></div><h2>O que precisa ser<br/><em>colocado em operação?</em></h2><p>O comandante central supervisiona prospecção, criação de agentes, desenvolvimento e receita. As ações externas permanecem bloqueadas até sua aprovação.</p><div className="hero-tags"><span><ShieldCheck size={13}/> Aprovação humana</span><span><Zap size={13}/> Delegação centralizada</span></div></div>
            <div className="core-visual"><div className="ring ring-a"/><div className="ring ring-b"/><div className="ring ring-c"/><div className="core"><BrainCircuit size={42}/><b>J</b></div><div className="sat sat-a"><Target size={17}/></div><div className="sat sat-b"><Bot size={17}/></div><div className="sat sat-c"><Cpu size={17}/></div><div className="sat sat-d"><Globe2 size={17}/></div></div>
          </section>
          <section className="metrics">
            <article><span>Workflows encontrados</span><b>{loading ? "…" : data?.count ?? 0}</b><small>Inventário real do n8n</small></article>
            <article><span>Workflows ativos</span><b>{loading ? "…" : active}</b><small>Ativos no n8n agora</small></article>
            <article><span>Agentes autônomos</span><b>—</b><small>Runtime de agentes ainda não instalado</small></article>
            <article><span>Receita confirmada</span><b>—</b><small>Sem CRM/financeiro conectado</small></article>
          </section>
          <section className="office-heading"><div><div className="eyebrow"><span/> AMBIENTE OPERACIONAL</div><h2>Escritório virtual CODFAX</h2><p>Departamentos subordinados ao JARVIS. Status de agente não é inventado.</p></div><div className="floor-legend"><i/> departamentos <i className="yellow"/> comandante</div></section>
          <section className="virtual-office">
            <div className="office-wall wall-back"><div className="wall-brand">CODFAX <span>INTELLIGENCE FLOOR</span></div><div className="wall-display"><small>JARVIS SYSTEM STATUS</small><b>{data?.connected ? "CONNECTED" : "OFFLINE"}</b><span>{data?.count ?? 0} WORKFLOWS DETECTED</span></div><div className="wall-display secondary"><small>ACTIVE WORKFLOWS</small><b>{active}</b><span>LIVE N8N INVENTORY</span></div></div>
            <div className="office-floor">
              <div className="floor-grid"/>
              <div className="desk commander-desk"><div className="desk-screen"><BrainCircuit size={20}/><b>JARVIS</b><small>COMMAND CORE</small></div><div className="desk-caption">COMANDO CENTRAL</div></div>
              {departments.map((agent, index) => { const Icon = agent.icon; return <div className={`desk agent-desk desk-${index + 1}`} key={agent.title}><div className={`agent-avatar ${agent.tone}`}><Icon size={19}/></div><div className="desk-screen"><span className="screen-line"/><span className="screen-line short"/><span className="screen-chart"/></div><div className="desk-caption">{agent.title.toUpperCase()}</div><div className="agent-state"><i/> PREPARADO / SEM RUNTIME</div></div>; })}
              <div className="floor-plant plant-a"/><div className="floor-plant plant-b"/><div className="floor-table"><Sparkles size={15}/><span>APPROVAL DESK</span></div>
            </div>
            <div className="office-front"><span>CODFAX AI COMPANY</span><span>HUMAN-IN-THE-LOOP OPERATIONS</span></div>
          </section>
          <section className="lower-grid">
            <article className="panel workflow-panel"><div className="panel-head"><div><div className="eyebrow">N8N / LIVE INVENTORY</div><h3>Workflows reais</h3></div><span className="count">{data?.count ?? 0}</span></div><div className="search-box"><Search size={15}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar workflow conectado"/></div>{loading ? <div className="empty">Consultando o n8n…</div> : !filtered.length ? <div className="empty">{data?.connected ? "Nenhum workflow encontrado no n8n." : "Não foi possível consultar o n8n. Verifique a conexão."}</div> : <div className="workflow-list">{filtered.map(w => <div className="workflow-row" key={w.id}><div className="workflow-icon"><Workflow size={16}/></div><div className="workflow-info"><b>{w.name}</b><small>ID {w.id} · Atualizado {formatDate(w.updatedAt)}</small></div><span className={w.active ? "wf-active" : "wf-inactive"}><i/>{w.active ? "ATIVO" : "INATIVO"}</span></div>)}</div>}</article>
            <article className="panel status-panel"><div className="eyebrow">INTEGRIDADE OPERACIONAL</div><h3>O que está realmente conectado</h3><div className="status-line"><span>Vercel / produção</span><b className="ok">ONLINE</b></div><div className="status-line"><span>n8n API</span><b className={data?.connected ? "ok" : "bad"}>{data?.connected ? "CONECTADO" : "OFFLINE"}</b></div><div className="status-line"><span>Runtime multiagente</span><b className="pending">PENDENTE</b></div><div className="status-line"><span>Banco operacional</span><b className="pending">NÃO CONFIGURADO</b></div><div className="status-line"><span>Fila persistente / scheduler</span><b className="pending">NÃO CONFIGURADO</b></div><p className="last-check"><Clock3 size={13}/> Última verificação: {lastChecked ? formatDate(lastChecked) : "—"}</p></article>
          </section>
          <footer><span>CODFAX AI COMPANY</span><span>JARVIS COMMAND CORE · BUILD EM EVOLUÇÃO</span></footer>
        </div>
      </section>
    </main>
  );
}
