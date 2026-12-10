"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity, Bot, BrainCircuit, BriefcaseBusiness, CheckCircle2, ChevronDown, CircleDollarSign, Clock3, Command, Cpu, Globe2, LoaderCircle, Menu, MessageSquareText, Play, RefreshCw, Search, ShieldCheck, Target, Workflow, X, Zap } from "lucide-react";

type WorkflowItem = { id: string; name: string; active: boolean; updatedAt?: string | null; tags?: string[] };
type ApiState = { connected: boolean; status: string; workflows: WorkflowItem[]; count?: number };
type Agent = { name: string; job: string; keys: string[]; icon: typeof Bot; tone: string };

const agents: Agent[] = [
  { name: "Growth Hunter", job: "Pesquisa empresas, mercado e oportunidades", keys: ["growth","lead","prospect","hunter","pesquisa"], icon: Target, tone: "lime" },
  { name: "SDR", job: "Qualifica leads e prepara abordagens comerciais", keys: ["sdr","sales","comercial","outreach"], icon: MessageSquareText, tone: "cyan" },
  { name: "Agent Builder", job: "Cria e configura agentes de IA", keys: ["agent","builder","agente","ia"], icon: Bot, tone: "violet" },
  { name: "Landing Studio", job: "Cria páginas e experiências de conversão", keys: ["landing","site","page","web"], icon: Globe2, tone: "gold" },
  { name: "Engineering", job: "Desenvolvimento, integrações e testes", keys: ["dev","engineering","code","qa","build"], icon: Cpu, tone: "blue" },
  { name: "Finance", job: "Analisa receita, custos e metas", keys: ["finance","financeiro","revenue","billing"], icon: CircleDollarSign, tone: "green" },
];

function matchAgent(agent: Agent, items: WorkflowItem[]) {
  const words = agent.keys;
  return items.find(w => w.active && words.some(k => w.name.toLowerCase().includes(k) || (w.tags || []).some(t => t.toLowerCase().includes(k))));
}
function dateLabel(value?: string | null) {
  if (!value) return "sem atualização";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "data indisponível" : d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export default function Home() {
  const [api, setApi] = useState<ApiState | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState("");
  const [task, setTask] = useState("");
  const [context, setContext] = useState("");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("Comando central");
  const [updatedAt, setUpdatedAt] = useState("");

  async function refresh() {
    setLoading(true); setError("");
    try {
      const res = await fetch("/api/integrations/n8n/workflows", { cache: "no-store" });
      const body = await res.json();
      setApi({ connected: Boolean(body.connected || res.ok), status: body.status || (res.ok ? "connected" : "unreachable"), workflows: body.workflows || [], count: body.count || 0 });
      setUpdatedAt(new Date().toISOString());
      if (!res.ok) setError("O n8n não respondeu. Os agentes ficam indisponíveis até a conexão voltar.");
    } catch {
      setApi({ connected: false, status: "unreachable", workflows: [] });
      setError("Não foi possível alcançar o n8n.");
    } finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, []);

  const workflows = api?.workflows || [];
  const active = workflows.filter(w => w.active);
  const matched = useMemo(() => agents.map(a => ({ agent: a, workflow: matchAgent(a, workflows) })), [workflows]);
  const filtered = workflows.filter(w => w.name.toLowerCase().includes(filter.toLowerCase()));
  const chosen = workflows.find(w => w.id === selected);

  async function runTask(workflowId?: string, agentName?: string) {
    const id = workflowId || selected;
    if (!id || !task.trim()) { setError("Escolha um workflow ativo e descreva a tarefa."); return; }
    let extra: unknown = {};
    try { extra = context.trim() ? JSON.parse(context) : {}; }
    catch { setError("O contexto adicional precisa estar em JSON válido."); return; }
    setRunning(true); setError(""); setResult(null);
    try {
      const res = await fetch(`/api/integrations/n8n/workflows/${encodeURIComponent(id)}/execute`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task: task.trim(), agent: agentName || "JARVIS", context: extra, requestedAt: new Date().toISOString() })
      });
      const body = await res.json();
      setResult(body);
      if (!res.ok || !body.accepted) setError(body.message || body.error || "O workflow recusou a execução.");
    } catch { setError("Falha ao iniciar a execução no n8n."); }
    finally { setRunning(false); }
  }

  return <main className="command-shell">
    <aside className={menuOpen ? "side-nav open" : "side-nav"}>
      <div className="brand"><div className="brand-icon"><Command size={21}/></div><div><b>CODFAX</b><span>AI COMPANY</span></div><button className="close-nav" onClick={() => setMenuOpen(false)}><X size={18}/></button></div>
      <div className="workspace"><div className="workspace-mark">C</div><div><b>Codfax Operations</b><small>JARVIS command workspace</small></div></div>
      <div className="nav-label">JARVIS CONTROL</div>
      {["Comando central","Agentes","Prospecção","Soluções","Execuções","Financeiro"].map((n,i)=>{const icons=[BrainCircuit,Bot,Target,BriefcaseBusiness,Workflow,CircleDollarSign];const I=icons[i];return <button key={n} className={activeTab===n?"nav-link selected":"nav-link"} onClick={()=>{setActiveTab(n);setMenuOpen(false);document.getElementById(n==="Agentes"?"agents":n==="Execuções"?"runs":"command")?.scrollIntoView({behavior:"smooth"});}}><I size={17}/>{n}</button>})}
      <div className="side-bottom"><div className="security"><ShieldCheck size={17}/><div><b>Aprovação humana</b><small>Sem disparos externos automáticos</small></div></div><div className="owner"><div className="owner-avatar">W</div><div><b>Proprietário</b><small>Controle da CODFAX</small></div></div></div>
    </aside>
    {menuOpen && <button className="mobile-scrim" onClick={()=>setMenuOpen(false)} aria-label="Fechar menu"/>}
    <section className="main-panel">
      <header className="topbar"><button className="mobile-menu" onClick={()=>setMenuOpen(true)}><Menu/></button><div className="breadcrumb">CODFAX <span>/</span> <b>{activeTab}</b></div><div className="top-right"><div className={api?.connected?"connection online":"connection offline"}><i/>{api?.connected?"n8n conectado":"n8n indisponível"}</div><button className="refresh" onClick={()=>void refresh()} disabled={loading}><RefreshCw size={15}/>{loading?"Atualizando":"Sincronizar"}</button></div></header>
      <div className="page-content">
        <section className="intro"><div><div className="eyebrow"><span/> CENTRAL DE COMANDO</div><h1>JARVIS <em>COMMAND CORE</em></h1><p>Um comandante. Agentes subordinados. Execuções reais por workflows conectados.</p></div><div className="live-clock"><RadioIcon/><span>ESTADO DO SISTEMA</span><b>{api?.connected?"CONECTADO":"SEM CONEXÃO"}</b></div></section>
        <section className="command-hero" id="command"><div className="hero-copy"><div className="jarvis-label"><span className="pulse"/> JARVIS <small>COMANDANTE CENTRAL</small></div><h2>Comando e execução.<br/><em>Sem agentes de fachada.</em></h2><p>JARVIS distribui tarefas para workflows ativos do n8n. Cada agente só aparece como operacional quando existe um fluxo ativo correspondente.</p><div className="hero-tags"><span><ShieldCheck size={13}/> Aprovação humana</span><span><Zap size={13}/> Execução via n8n</span></div></div><div className="core-visual"><div className="ring ring-a"/><div className="ring ring-b"/><div className="ring ring-c"/><div className="core"><BrainCircuit size={38}/><b>JARVIS</b></div><div className="sat sat-a"><Target size={17}/></div><div className="sat sat-b"><Bot size={17}/></div><div className="sat sat-c"><Cpu size={17}/></div><div className="sat sat-d"><Globe2 size={17}/></div></div></section>
        <section className="metrics"><article><span>Workflows encontrados</span><b>{loading?"…":workflows.length}</b><small>Inventário real do n8n</small></article><article><span>Workflows ativos</span><b>{loading?"…":active.length}</b><small>Disponíveis para execução</small></article><article><span>Agentes operacionais</span><b>{loading?"…":matched.filter(x=>x.workflow).length}/6</b><small>Vinculados a workflows ativos</small></article><article><span>Execução contínua</span><b>OFF</b><small>Scheduler persistente não instalado</small></article></section>
        <section className="office-heading" id="agents"><div><div className="eyebrow"><span/> EQUIPE SUBORDINADA AO JARVIS</div><h2>Agentes da CODFAX</h2><p>Vínculo automático por nome e tags dos workflows. Sem fluxo compatível, agente fica aguardando conexão.</p></div><div className="floor-legend"><i/> operacional <i className="yellow"/> aguardando</div></section>
        <section className="agent-grid">{matched.map(({agent,workflow})=>{const Icon=agent.icon;return <article className="agent-card" key={agent.name}><div className="agent-card-top"><div className={`agent-icon ${agent.tone}`}><Icon size={21}/></div><span className={workflow?"agent-live":"agent-wait"}><i/>{workflow?"WORKFLOW ATIVO":"AGUARDANDO"}</span></div><h3>{agent.name}</h3><p>{agent.job}</p><div className="agent-workflow">{workflow?<><b>{workflow.name}</b><small>Atualizado {dateLabel(workflow.updatedAt)}</small><button disabled={running} onClick={()=>{setSelected(workflow.id);document.getElementById("runs")?.scrollIntoView({behavior:"smooth"});}}>Enviar tarefa <Play size={13}/></button></>:<><b>Nenhum workflow vinculado</b><small>Crie/ative um workflow no n8n com nome ou tag compatível.</small></>}</div></article>})}</section>
        <section className="office-heading"><div><div className="eyebrow"><span/> ESCRITÓRIO VIRTUAL</div><h2>Centro de operações</h2><p>Estações mostram a estrutura; status é alimentado pelos workflows reais.</p></div></section>
        <section className="virtual-office"><div className="office-wall wall-back"><div className="wall-brand">CODFAX <span>INTELLIGENCE FLOOR</span></div><div className="wall-display"><small>JARVIS SYSTEM</small><b>{api?.connected?"ONLINE":"OFFLINE"}</b><span>{active.length} ACTIVE WORKFLOWS</span></div><div className="wall-display secondary"><small>AGENTS READY</small><b>{matched.filter(x=>x.workflow).length}/6</b><span>LIVE WORKFLOW MATCH</span></div></div><div className="office-floor"><div className="floor-grid"/><div className="desk commander-desk"><div className="desk-screen"><BrainCircuit size={20}/><b>JARVIS</b><small>COMMAND CORE</small></div><div className="desk-caption">COMANDO CENTRAL</div></div>{matched.map(({agent,workflow},i)=>{const Icon=agent.icon;return <div className={`desk agent-desk desk-${i+1}`} key={agent.name}><div className={`agent-avatar ${agent.tone}`}><Icon size={19}/></div><div className="desk-screen"><span className="screen-line"/><span className="screen-line short"/><span className="screen-chart"/></div><div className="desk-caption">{agent.name.toUpperCase()}</div><div className="agent-state"><i className={workflow?"is-live":""}/>{workflow?"WORKFLOW ATIVO":"AGUARDANDO N8N"}</div></div>})}<div className="floor-plant plant-a"/><div className="floor-plant plant-b"/><div className="floor-table"><ShieldCheck size={15}/><span>HUMAN APPROVAL</span></div></div><div className="office-front"><span>CODFAX AI COMPANY</span><span>JARVIS COMMAND FLOOR</span></div></section>
        <section className="lower-grid" id="runs"><article className="panel run-panel"><div className="panel-head"><div><div className="eyebrow">TASK DISPATCHER</div><h3>Enviar tarefa ao agente</h3></div><Workflow size={18}/></div><label>WORKFLOW ATIVO</label><div className="select-wrap"><select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Selecione um workflow</option>{active.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select><ChevronDown size={15}/></div><label>TAREFA</label><textarea value={task} onChange={e=>setTask(e.target.value)} placeholder="Ex.: Pesquise 20 clínicas em Santo André com contato público e identifique oportunidades de automação." rows={4}/><label>CONTEXTO ADICIONAL (JSON OPCIONAL)</label><textarea className="context-input" value={context} onChange={e=>setContext(e.target.value)} placeholder='{"segmento":"clínicas","cidade":"Santo André"}' rows={2}/><button className="run-button" disabled={running||!selected||!task.trim()||!chosen?.active} onClick={()=>void runTask()}>{running?<LoaderCircle size={16} className="spin"/>:<Play size={15}/>} {running?"Executando no n8n…":"Executar tarefa"}</button><small className="safety-copy">O workflow escolhido será realmente acionado. Confira o fluxo no n8n: efeitos externos dependem da configuração dele.</small>{error&&<div className="error-box">{error}</div>}{result&&<pre className="result-box">{JSON.stringify(result,null,2)}</pre>}</article>
          <article className="panel"><div className="panel-head"><div><div className="eyebrow">N8N / LIVE INVENTORY</div><h3>Workflows disponíveis</h3></div><span className="count">{workflows.length}</span></div><div className="search-box"><Search size={15}/><input value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Buscar workflow"/></div>{loading?<div className="empty">Consultando n8n…</div>:!filtered.length?<div className="empty">{api?.connected?"Nenhum workflow retornado.":"n8n indisponível; não é possível listar fluxos."}</div>:<div className="workflow-list">{filtered.map(w=><div className="workflow-row" key={w.id}><div className="workflow-icon"><Workflow size={16}/></div><div className="workflow-info"><b>{w.name}</b><small>ID {w.id} · {dateLabel(w.updatedAt)}</small></div><span className={w.active?"wf-active":"wf-inactive"}><i/>{w.active?"ATIVO":"INATIVO"}</span></div>)}</div>}<p className="last-check"><Clock3 size={13}/> Última consulta: {updatedAt?dateLabel(updatedAt):"—"}</p></article></section>
        <footer><span>CODFAX AI COMPANY</span><span>JARVIS COMMANDER · WORKFLOW-BACKED AGENTS</span></footer>
      </div>
    </section>
  </main>;
}
function RadioIcon(){return <Activity size={15}/>}
