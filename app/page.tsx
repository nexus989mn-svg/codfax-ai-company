"use client";

import { useState } from "react";
import {
  Activity, ArrowUpRight, Bot, CalendarDays, CheckCircle2, ChevronRight,
  CircleDollarSign, Clock3, Command, Cpu, Gauge, Headset, LayoutDashboard,
  Link2, Menu, MessageSquare, MoreHorizontal, Plus, Search, Settings2,
  ShieldCheck, Sparkles, Target, Users, X, Zap
} from "lucide-react";
import { BrandMark } from "./components/brand-mark";

const departments = [
  { name: "Prospecção", desc: "Pesquisa e qualificação de empresas", icon: Target, status: "Aguardando conexão" },
  { name: "Comercial", desc: "Abordagens, oportunidades e follow-up", icon: Users, status: "Aguardando conexão" },
  { name: "Atendimento", desc: "WhatsApp, e-mail e suporte", icon: Headset, status: "Aguardando conexão" },
  { name: "Agendamentos", desc: "Agenda e reuniões comerciais", icon: CalendarDays, status: "Aguardando conexão" },
  { name: "Marketing", desc: "Campanhas e conteúdo", icon: Sparkles, status: "Aguardando conexão" },
  { name: "Financeiro", desc: "Receitas, custos e indicadores", icon: CircleDollarSign, status: "Aguardando conexão" },
];

const nav = [
  { label: "Visão geral", icon: LayoutDashboard },
  { label: "Agentes", icon: Bot },
  { label: "Prospecção", icon: Target },
  { label: "Conversas", icon: MessageSquare },
  { label: "Reuniões", icon: CalendarDays },
  { label: "Relatórios", icon: Activity },
];

export default function Home() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [tab, setTab] = useState("Visão geral");
  const [connectOpen, setConnectOpen] = useState(false);
  const [n8nStatus, setN8nStatus] = useState("not_checked");
  const [checkingN8n, setCheckingN8n] = useState(false);
  async function checkN8n() {
    setCheckingN8n(true);
    try {
      const response = await fetch("/api/integrations/n8n/status", { cache: "no-store" });
      const data = await response.json();
      setN8nStatus(data.status || (data.connected ? "connected" : "unavailable"));
    } catch {
      setN8nStatus("unreachable");
    } finally {
      setCheckingN8n(false);
    }
  }

  return (
    <main className="app-shell">
      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`}>
        <div className="brand-area"><BrandMark size={38}/><button className="icon-btn mobile-close" onClick={() => setMobileOpen(false)} aria-label="Fechar menu"><X size={18}/></button></div>
        <div className="workspace-switch"><div className="workspace-avatar">C</div><div><b>Codfax Studio</b><small>Workspace principal</small></div><MoreHorizontal size={18}/></div>
        <div className="nav-caption">WORKSPACE</div>
        <nav>{nav.map(item => <button key={item.label} onClick={() => {setTab(item.label);setMobileOpen(false)}} className={tab === item.label ? "nav-item active" : "nav-item"}><item.icon size={18}/><span>{item.label}</span>{item.label === "Agentes" && <i className="nav-dot"/>}</button>)}</nav>
        <div className="nav-caption nav-caption-bottom">GESTÃO</div>
        <nav><button className="nav-item" onClick={() => setConnectOpen(true)}><Link2 size={18}/><span>Integrações</span><Plus size={15} className="nav-trailing"/></button><button className="nav-item"><Settings2 size={18}/><span>Configurações</span></button></nav>
        <div className="sidebar-bottom"><div className="security-note"><ShieldCheck size={17}/><span>Conexões protegidas<br/><small>Permissões sob seu controle</small></span></div><div className="profile"><div className="profile-avatar">C</div><div><b>Administrador</b><small>Proprietário</small></div><MoreHorizontal size={18}/></div></div>
      </aside>

      {mobileOpen && <button className="scrim" onClick={() => setMobileOpen(false)} aria-label="Fechar menu"/>}
      <section className="main-area">
        <header className="topbar"><button className="icon-btn mobile-menu" onClick={() => setMobileOpen(true)} aria-label="Abrir menu"><Menu/></button><div className="crumb"><span>Codfax</span><ChevronRight size={14}/><b>{tab}</b></div><div className="top-actions"><div className="system-state"><i/>Infraestrutura preparada</div><button className="icon-btn" aria-label="Pesquisar"><Search size={18}/></button><button className="connect-btn" onClick={() => setConnectOpen(true)}><Plus size={16}/> Conectar conta</button></div></header>

        <div className="content">
          <div className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-line"/> CENTRAL DE OPERAÇÕES</div><h1>Sua empresa. <em>Em expansão.</em></h1><p className="muted">Acompanhe a operação digital da Codfax em um só lugar.</p></div><div className="date-chip"><Clock3 size={15}/> Painel em tempo real</div></div>

          <section className="hero-card"><div className="hero-glow"/><div className="hero-content"><div className="hero-brand"><BrandMark size={52} compact/><span>CODFAX INTELLIGENCE</span></div><h2>Uma equipe inteligente.<br/><em>Uma operação conectada.</em></h2><p>Conecte suas ferramentas, configure seus agentes e acompanhe cada atividade com transparência.</p><button className="hero-button" onClick={() => setConnectOpen(true)}>Configurar operação <ArrowUpRight size={17}/></button></div><div className="hero-orbit"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="orbit-core"><BrandMark size={76} compact/></div><div className="orbit-node node-one"><Bot size={18}/></div><div className="orbit-node node-two"><Zap size={18}/></div><div className="orbit-node node-three"><Cpu size={18}/></div></div><div className="hero-watermark">C</div></section>

          <div className="section-heading"><div><div className="eyebrow">ACOMPANHAMENTO</div><h2>Visão da operação</h2></div><span className="soft-pill"><i/> Aguardando integrações</span></div>
          <div className="metric-grid">
            {[{label:"Agentes ativos",value:"—",note:"Conecte o runtime",icon:Bot},{label:"Leads qualificados",value:"—",note:"Aguardando fonte de dados",icon:Target},{label:"Reuniões marcadas",value:"—",note:"Aguardando agenda",icon:CalendarDays},{label:"Receita registrada",value:"—",note:"Aguardando financeiro",icon:CircleDollarSign}].map(m=><article className="metric-card" key={m.label}><div className="metric-top"><span>{m.label}</span><m.icon size={17}/></div><strong>{m.value}</strong><small>{m.note}</small></article>)}
          </div>

          <div className="section-heading department-heading"><div><div className="eyebrow">ESTRUTURA DIGITAL</div><h2>Departamentos inteligentes</h2></div><button className="text-btn" onClick={() => setConnectOpen(true)}>Configurar departamentos <ChevronRight size={16}/></button></div>
          <div className="department-grid">{departments.map(d=><article className="department-card" key={d.name}><div className="department-icon"><d.icon size={19}/></div><div className="department-copy"><b>{d.name}</b><p>{d.desc}</p><small><i/>{d.status}</small></div><ChevronRight size={17} className="department-arrow"/></article>)}</div>

          <div className="bottom-grid"><article className="panel-card"><div className="panel-title"><div><div className="eyebrow">CENTRAL DE ATIVIDADES</div><h3>Últimas movimentações</h3></div><MoreHorizontal size={19}/></div><div className="empty-activity"><div className="empty-logo"><BrandMark size={36} compact/></div><b>A operação ainda não foi conectada</b><p>Quando os agentes começarem a executar tarefas, o histórico aparecerá aqui.</p></div></article><article className="panel-card connect-panel"><div className="panel-title"><div><div className="eyebrow">ECOSSISTEMA</div><h3>Suas integrações</h3></div><Link2 size={18}/></div><div className="integration-placeholder"><div className="integration-symbol"><Link2 size={20}/></div><div><b>Conecte suas contas</b><p>Autorize apenas os serviços que cada agente precisa acessar.</p></div></div><button className="outline-wide" onClick={() => setConnectOpen(true)}>Gerenciar conexões <ChevronRight size={16}/></button></article></div>
          <footer><BrandMark size={21} compact/><span>CODFAX AI COMPANY</span><span className="footer-right">Sua inteligência. Sua operação. Seu controle.</span></footer>
        </div>
      </section>

      {connectOpen && <div className="modal-backdrop" onClick={() => setConnectOpen(false)}><section className="connect-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><BrandMark size={34}/><button className="icon-btn" onClick={() => setConnectOpen(false)}><X size={18}/></button></div><div className="eyebrow">CENTRAL DE INTEGRAÇÕES</div><h2>Conecte seu ecossistema</h2><p>As conexões serão ativadas individualmente, com permissões explícitas e armazenamento seguro de credenciais.</p><div className="integration-list">{["Google Workspace","WhatsApp Business","Instagram e Facebook","E-mail comercial","Calendário","Provedor de IA"].map((n,i)=><div className="integration-row" key={n}><div className="integration-mini">{["G","W","M","@","◷","✳"][i]}</div><div><b>{n}</b><small>Não conectado</small></div><span className="coming-soon">Configuração pendente</span></div>)}<div className="integration-row"><div className="integration-mini">⌘</div><div><b>n8n / Oracle Cloud</b><small>{n8nStatus === "connected" ? "Conectado e respondendo" : n8nStatus === "missing_api_key" ? "URL definida · falta chave API" : n8nStatus === "invalid_credentials" ? "Chave API inválida" : n8nStatus === "unreachable" ? "Servidor não respondeu" : n8nStatus === "upstream_error" ? "Erro no servidor n8n" : "Verificar conexão"}</small></div><button className="coming-soon" disabled={checkingN8n} onClick={checkN8n}>{checkingN8n ? "Testando..." : "Testar conexão"}</button></div></div><button className="outline-wide" onClick={() => setConnectOpen(false)}>Fechar</button></section></div>}
    </main>
  );
}