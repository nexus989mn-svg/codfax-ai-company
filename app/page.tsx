"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, ArrowUpRight, Bot, CheckCircle2, ChevronDown, CircleAlert, Command, Cpu, LoaderCircle, Play, RefreshCw, ShieldCheck, Terminal, Workflow } from "lucide-react";

type WorkflowItem = { id: string; name: string; active: boolean; updatedAt: string | null; tags: string[] };
type RunResult = { accepted?: boolean; workflow?: { id: string; name: string }; executionStatus?: string; upstreamStatus?: number; result?: unknown; error?: string; message?: string };

export default function Home() {
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [selected, setSelected] = useState("");
  const [payload, setPayload] = useState('{\n  "task": "",\n  "context": {}\n}');
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<RunResult | null>(null);
  const [checkedAt, setCheckedAt] = useState("");

  const loadWorkflows = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/integrations/n8n/workflows", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Não foi possível consultar o n8n.");
      setWorkflows(data.workflows || []);
      setCheckedAt(data.checkedAt || "");
      setSelected((current) => current || data.workflows?.[0]?.id || "");
    } catch (e) { setError(e instanceof Error ? e.message : "Falha ao consultar fluxos."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void loadWorkflows(); }, [loadWorkflows]);

  const activeCount = useMemo(() => workflows.filter((w) => w.active).length, [workflows]);
  const selectedWorkflow = workflows.find((w) => w.id === selected);

  async function execute() {
    if (!selected) return;
    let body: unknown;
    try { body = JSON.parse(payload); }
    catch { setError("O contexto precisa estar em JSON válido."); return; }
    setRunning(true); setError(""); setResult(null);
    try {
      const response = await fetch(`/api/integrations/n8n/workflows/${encodeURIComponent(selected)}/execute`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
      });
      const data: RunResult = await response.json();
      if (!response.ok) throw Object.assign(new Error(data.message || data.error || "A execução não foi iniciada."), { data });
      setResult(data);
    } catch (e) {
      const err = e as Error & { data?: RunResult };
      if (err.data) setResult(err.data);
      setError(err.message || "Falha ao iniciar execução.");
    } finally { setRunning(false); }
  }

  return <main className="jarvis-shell">
    <header className="jarvis-topbar">
      <div className="jarvis-brand"><div className="jarvis-mark"><Command size={22}/></div><div><b>CODFAX</b><span>AI COMPANY / COMMAND SYSTEM</span></div></div>
      <div className="jarvis-live"><i/> CENTRAL JARVIS <span>•</span> CONEXÃO N8N</div>
      <button className="jarvis-refresh" onClick={() => void loadWorkflows()} disabled={loading}><RefreshCw size={15} className={loading ? "spin" : ""}/> Atualizar</button>
    </header>

    <section className="jarvis-main">
      <div className="jarvis-intro">
        <div className="jarvis-kicker"><span/> COMANDANTE CENTRAL</div>
        <h1>JARVIS<span>.</span></h1>
        <p>Central de comando da CODFAX. Selecione um fluxo real do n8n e envie uma tarefa com contexto explícito.</p>
      </div>

      <div className="jarvis-status-grid">
        <article><span>CONEXÃO</span><b className="ok"><i/> {error && !workflows.length ? "INDISPONÍVEL" : loading ? "VERIFICANDO" : "ONLINE"}</b></article>
        <article><span>FLUXOS ENCONTRADOS</span><b>{workflows.length}</b></article>
        <article><span>FLUXOS ATIVOS</span><b>{activeCount}</b></article>
        <article><span>EXECUÇÃO AUTÔNOMA</span><b className="pending">NÃO CONFIGURADA</b></article>
      </div>

      <div className="jarvis-workspace">
        <section className="jarvis-command-panel">
          <div className="jarvis-panel-head"><div className="jarvis-icon"><Cpu size={18}/></div><div><span>INTERFACE DE EXECUÇÃO</span><h2>Enviar comando a um fluxo</h2></div><span className="jarvis-secure"><ShieldCheck size={13}/> AÇÃO EXPLÍCITA</span></div>
          <label className="jarvis-label" htmlFor="workflow">FLUXO DO N8N</label>
          <div className="jarvis-select-wrap"><Workflow size={16}/><select id="workflow" value={selected} onChange={(e) => { setSelected(e.target.value); setResult(null); }}><option value="">Selecione um fluxo</option>{workflows.map((w) => <option key={w.id} value={w.id}>{w.name}{w.active ? "" : " (inativo)"}</option>)}</select><ChevronDown size={15}/></div>
          {selectedWorkflow && <div className="jarvis-flow-meta"><span className={selectedWorkflow.active ? "active-dot" : "inactive-dot"}/>{selectedWorkflow.active ? "Ativo no n8n" : "Inativo"} <span>·</span> ID {selectedWorkflow.id}</div>}
          <label className="jarvis-label" htmlFor="payload">DADOS DA TAREFA (JSON)</label>
          <textarea id="payload" className="jarvis-payload" spellCheck={false} value={payload} onChange={(e) => setPayload(e.target.value)}/>
          <div className="jarvis-command-footer"><p>O fluxo será disparado pelo Webhook configurado nele. Fluxos sem Webhook ativo não podem ser executados por esta central.</p><button className="jarvis-run" onClick={() => void execute()} disabled={!selected || running || !selectedWorkflow?.active}>{running ? <LoaderCircle size={16} className="spin"/> : <Play size={15}/>} {running ? "Iniciando..." : "Executar fluxo"}</button></div>
        </section>

        <aside className="jarvis-side">
          <div className="jarvis-panel-head"><div className="jarvis-icon"><Activity size={18}/></div><div><span>ESTADO DO SISTEMA</span><h2>Diagnóstico real</h2></div></div>
          <div className="jarvis-check"><CheckCircle2 size={16}/><div><b>API do n8n</b><small>Autenticação validada pela aplicação</small></div><em>OK</em></div>
          <div className="jarvis-check"><CheckCircle2 size={16}/><div><b>Leitura de workflows</b><small>{loading ? "Consultando instância..." : `${workflows.length} fluxo(s) retornado(s)`}</small></div><em>{loading ? "…" : "OK"}</em></div>
          <div className="jarvis-check warn"><CircleAlert size={16}/><div><b>Motor de agentes JARVIS</b><small>Modelo de IA, memória e despacho ainda não conectados</small></div><em>PENDENTE</em></div>
          <div className="jarvis-check warn"><CircleAlert size={16}/><div><b>Fila e aprovações</b><small>Não existe fila persistente nem caixa de aprovação</small></div><em>PENDENTE</em></div>
          <div className="jarvis-note"><ShieldCheck size={16}/><p>Nenhum envio externo é iniciado por conta própria. A execução abaixo exige sua ação e depende das permissões configuradas dentro do workflow.</p></div>
        </aside>
      </div>

      <section className="jarvis-output">
        <div className="jarvis-panel-head"><div className="jarvis-icon"><Terminal size={18}/></div><div><span>RETORNO DA EXECUÇÃO</span><h2>Console de atividade</h2></div><span className="jarvis-time">{checkedAt ? new Date(checkedAt).toLocaleString("pt-BR") : "Aguardando consulta"}</span></div>
        {error && <div className="jarvis-error"><CircleAlert size={16}/>{error}</div>}
        {result ? <pre className="jarvis-result">{JSON.stringify(result, null, 2)}</pre> : <div className="jarvis-empty"><Bot size={24}/><b>Nenhuma execução nesta sessão</b><span>O retorno do n8n aparecerá aqui depois de executar um fluxo compatível.</span></div>}
      </section>
      <footer className="jarvis-footer"><span>CODFAX AI COMPANY</span><span>JARVIS COMMAND SYSTEM · BUILD EM EVOLUÇÃO</span><a href="https://n8nv4.duckdns.org" target="_blank" rel="noreferrer">Abrir n8n <ArrowUpRight size={13}/></a></footer>
    </section>
  </main>;
}
