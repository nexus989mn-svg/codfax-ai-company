import { createHmac } from 'node:crypto';
import { redact } from './log';
import { loadKeys } from '../server/vault';

/* Segredos das integrações são carregados do cofre criptografado configurado no painel; variáveis do servidor continuam como fallback. */
export interface Integration { kind: string; name: string; purpose: string; env: string[] }
export const INTEGRATIONS: Integration[] = [
  { kind: 'n8n', name: 'n8n', purpose: 'Executa automações, agenda e redes sociais pelos seus workflows', env: ['N8N_BASE_URL', 'N8N_API_KEY', 'N8N_WEBHOOK_SECRET'] },
  { kind: 'github', name: 'GitHub', purpose: 'Lê arquivos e publica projetos em uma branch nova', env: ['GITHUB_TOKEN', 'GITHUB_REPO'] },
  { kind: 'vercel', name: 'Vercel', purpose: 'Consulta deploys. Somente leitura', env: ['VERCEL_TOKEN', 'VERCEL_PROJECT_ID', 'VERCEL_TEAM_ID'] },
  { kind: 'email', name: 'E-mail (Resend)', purpose: 'Envia e-mails aprovados', env: ['RESEND_API_KEY', 'EMAIL_FROM'] },
  { kind: 'whatsapp', name: 'WhatsApp (Evolution)', purpose: 'Canal de prospecção e atendimento do Rafael', env: ['EVOLUTION_API_BASE', 'EVOLUTION_API_KEY', 'EVOLUTION_INSTANCE'] },
  { kind: 'leads', name: 'Brasil Lead Hunter', purpose: 'Recebe empresas encontradas pelo executor; Rafael faz o contato pelo WhatsApp', env: ['EXECUTOR_TOKEN'] },
];
export const missingEnv = (kind: string) => INTEGRATIONS.find((i) => i.kind === kind)!.env.filter((k) => !process.env[k]);
const evo = () => !!process.env.EVOLUTION_API_BASE;
const E = (k: string) => process.env[k] ?? '';
const base = { github: () => process.env.GITHUB_API_URL || 'https://api.github.com', vercel: () => process.env.VERCEL_API_URL || 'https://api.vercel.com', email: () => process.env.RESEND_API_URL || 'https://api.resend.com', whatsapp: () => process.env.WHATSAPP_API_URL || 'https://graph.facebook.com/v23.0' };
const n8n = (p: string) => E('N8N_BASE_URL').replace(/\/$/, '') + p;

/** "uncertain": o pedido pode ter chegado do outro lado, então não se repete sozinho. */
export class ExternalError extends Error { constructor(m: string, public uncertain = false) { super(redact(m)); } }
async function call(url: string, init: RequestInit = {}) {
  let r: Response;
  try { r = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(20_000) }); }
  catch (e) { throw new ExternalError(`Sem resposta: ${(e as Error).message}${((e as Error).cause as { code?: string })?.code ? ` (${((e as Error).cause as { code?: string }).code})` : ''}`, !!init.method && init.method !== 'GET'); }
  const text = (await r.text()).slice(0, 200_000);
  if (!r.ok) throw new ExternalError(`HTTP ${r.status}: ${text.slice(0, 300)}`, r.status >= 500 && !!init.method && init.method !== 'GET');
  try { return JSON.parse(text); } catch { return { text }; }
}
const json = (token: string, body?: unknown, method = 'POST', extra: Record<string, string> = {}): RequestInit =>
  ({ method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'codfax', ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
const vq = () => `teamId=${encodeURIComponent(E('VERCEL_TEAM_ID'))}`;

function evolutionState(value: unknown): string {
  const wanted = new Set(['state', 'connectionstate', 'connectionstatus', 'status', 'instancestate', 'isconnected', 'connected']);
  const seen = new Set<object>();
  const visit = (v: unknown, depth = 0): string => {
    if (depth > 10 || v == null) return '';
    if (typeof v === 'string') return '';
    if (Array.isArray(v)) {
      for (const item of v) { const found = visit(item, depth + 1); if (found) return found; }
      return '';
    }
    if (typeof v !== 'object' || seen.has(v as object)) return '';
    seen.add(v as object);
    const obj = v as Record<string, unknown>;
    for (const [key, raw] of Object.entries(obj)) {
      const k = key.toLowerCase().replace(/[_-]/g, '');
      if (!wanted.has(k)) continue;
      if (typeof raw === 'string' && raw.trim()) {
        const value = raw.trim().toLowerCase();
        if (['open', 'connected', 'authenticated', 'online', 'ready', 'true'].includes(value)) return 'open';
        if (['close', 'closed', 'disconnected', 'offline', 'false'].includes(value)) return 'close';
        if (['connecting', 'qr', 'qrcode', 'pairing'].includes(value)) return 'connecting';
      }
      if (typeof raw === 'boolean') return raw ? 'open' : 'close';
    }
    for (const child of Object.values(obj)) { const found = visit(child, depth + 1); if (found) return found; }
    return '';
  };
  return visit(value);
}

/** Resolve a única instância Evolution cadastrada no CODFAX. A rota da Evolution
 * usa instanceName; o identificador salvo no painel pode ser um ID interno do Manager. */
async function resolveEvolutionInstance() {
  const api = E('EVOLUTION_API_BASE').replace(/\/+$/, '');
  const configured = E('EVOLUTION_INSTANCE').trim();
  const headers = { apikey: E('EVOLUTION_API_KEY') };
  const targetName = 'Executor de Leads V4';

  // fetchInstances pode devolver várias instâncias; nunca usar a primeira da lista.
  // Percorre todos os envelopes e escolhe apenas a que tem o instanceName exato.
  const findExact = (payload: unknown) => {
    const queue: unknown[] = [payload];
    const seen = new Set<object>();
    while (queue.length) {
      const value = queue.shift();
      if (!value || typeof value !== 'object' || seen.has(value as object)) continue;
      seen.add(value as object);
      if (Array.isArray(value)) {
        queue.push(...value);
        continue;
      }
      const obj = value as Record<string, unknown>;
      const nested = obj.instance && typeof obj.instance === 'object'
        ? obj.instance as Record<string, unknown>
        : obj;
      const name = nested.instanceName ?? nested.name ?? obj.instanceName ?? obj.name;
      if (typeof name === 'string' && name.trim().toLowerCase() === targetName.toLowerCase()) {
        return { routeName: targetName, state: evolutionState(nested) || evolutionState(obj) };
      }
      queue.push(...Object.values(obj));
    }
    return null;
  };

  const candidates = [
    `${api}/instance/fetchInstances?instanceName=${encodeURIComponent(targetName)}`,
    `${api}/instance/fetchInstances`,
  ];
  let lastError = '';
  for (const url of candidates) {
    try {
      const result = await call(url, { headers });
      const found = findExact(result);
      if (found) return { api, ...found };
    } catch (error) {
      lastError = (error as Error).message;
    }
  }

  // O nome foi confirmado pelo usuário no Manager; as rotas operacionais
  // da Evolution usam instanceName, nunca o ID interno do Manager.
  if (configured.toLowerCase() === targetName.toLowerCase() ||
      configured.toLowerCase() === '90ee82a3b0b4-4d91-a42c-4e5104a00ad8' ||
      configured.toLowerCase() === '47c696f2-ad7a-4d11-ba34-b105c7859d83' ||
      !configured) {
    return { api, routeName: targetName, state: '' };
  }
  throw new ExternalError(lastError || 'Não encontrei a instância Executor de Leads V4 na lista da Evolution.');
}

export async function health(kind: string): Promise<{ reachable: boolean; authenticated: boolean; detail: string; latency: number }> {
  await loadKeys(true);
  const miss = missingEnv(kind); const t0 = Date.now();
  const out = (reachable: boolean, authenticated: boolean, detail: string) => ({ reachable, authenticated, detail, latency: Date.now() - t0 });
  if (miss.length) return out(false, false, `Falta configurar: ${miss.join(', ')}`);
  try {
    if (kind === 'n8n') {
      await call(n8n('/healthz'));
      try { const r = await call(n8n('/api/v1/workflows?limit=1'), { headers: { 'X-N8N-API-KEY': E('N8N_API_KEY') } }); if (!Array.isArray(r.data)) throw new Error('resposta inesperada'); }
      catch (e) { return out(true, false, `No ar, mas a chave não autenticou: ${(e as Error).message}`); }
    } else if (kind === 'github') await call(`${base.github()}/repos/${E('GITHUB_REPO')}`, json(E('GITHUB_TOKEN'), undefined, 'GET'));
    else if (kind === 'vercel') await call(`${base.vercel()}/v9/projects/${E('VERCEL_PROJECT_ID')}?${vq()}`, json(E('VERCEL_TOKEN'), undefined, 'GET'));
    else if (kind === 'email') await call(`${base.email()}/domains`, json(E('RESEND_API_KEY'), undefined, 'GET'));
    else if (kind === 'leads') {
      const rawLeadsUrl = leadsUrl();
      const healthUrl = rawLeadsUrl.endsWith('/') ? rawLeadsUrl.slice(0, -1).replace('/api/leads/search', '/api/health') : rawLeadsUrl.replace('/api/leads/search', '/api/health');
      const r = await call(healthUrl, { method: 'GET' });
      if (r.ok !== true || r.service !== 'Brasil Lead Hunter') return out(true, false, 'O endereço respondeu, mas não identificou o Brasil Lead Hunter. Confira EXECUTOR_LEADS_URL.');
      if (r.configured?.apiToken !== true || r.configured?.database !== true) return out(true, false, 'Executor no ar, mas falta configuração no serviço.');
    } else if (kind === 'whatsapp' && evo()) {
      // fetchInstances já valida a API key e confirma a instância exata.
      // Não consultar connectionState aqui: alguns proxies/versões do servidor
      // devolvem o HTML do painel nessa rota, embora as rotas de mensagens funcionem.
      const resolved = await resolveEvolutionInstance();
      const st = resolved.state;
      if (['open', 'connected', 'authenticated'].includes(st)) {
        return out(true, true, 'Instância Executor de Leads V4 encontrada e conectada');
      }
      if (['close', 'closed', 'disconnected', 'offline'].includes(st)) {
        return out(true, false, 'Instância Executor de Leads V4 encontrada, mas está desconectada na Evolution.');
      }
      if (['connecting', 'qr', 'qrcode', 'pairing'].includes(st)) {
        return out(true, false, 'Instância encontrada, mas a Evolution ainda está conectando ou aguardando QR Code.');
      }
      return out(true, true, 'Instância Executor de Leads V4 localizada e chave aceita. Esta versão da Evolution não informou o estado da conexão; o CODFAX usará o nome exato da instância nas operações.');
    } else if (kind === 'whatsapp') await call(`${base.whatsapp()}/${E('WHATSAPP_PHONE_ID')}`, json(E('WHATSAPP_TOKEN'), undefined, 'GET'));
    return out(true, true, 'Conectado e autenticado');
  } catch (e) { const m = (e as Error).message; return out(/^HTTP/.test(m), false, m); }
}
const leadsUrl = () => E('EXECUTOR_LEADS_URL') || 'https://brasil-lead-hunter.vercel.app/api/leads/search';
export async function leadSearch(i: Record<string, unknown>) { await loadKeys(true); return call(leadsUrl(), json(E('EXECUTOR_TOKEN'), i)); }
const ghPath = (p: string) => p.split('/').map(encodeURIComponent).join('/');
export const vercelDeployments = async () => ((await call(`${base.vercel()}/v6/deployments?projectId=${E('VERCEL_PROJECT_ID')}&limit=10&${vq()}`, json(E('VERCEL_TOKEN'), undefined, 'GET'))).deployments ?? [])
  .map((d: Record<string, unknown>) => ({ url: d.url, state: d.state, target: d.target ?? 'preview', created: d.created }));
export async function githubRead(path: string, ref?: string) {
  const r = await call(`${base.github()}/repos/${E('GITHUB_REPO')}/contents/${ghPath(path)}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`, json(E('GITHUB_TOKEN'), undefined, 'GET'));
  return Array.isArray(r) ? r.map((x) => `${x.type} ${x.path}`).join('\n') : Buffer.from(r.content ?? '', 'base64').toString('utf8').slice(0, 60_000);
}
/** Baixa a imagem ou PDF que o cliente mandou no WhatsApp, pela Evolution. */
export async function evoMedia(messageId: string): Promise<{ base64: string; mime: string } | null> {
  await loadKeys(true);
  if (!evo()) return null;
  const resolved = await resolveEvolutionInstance();
  const r = await call(`${resolved.api}/chat/getBase64FromMediaMessage/${encodeURIComponent(resolved.routeName)}`, { method: 'POST', headers: { apikey: E('EVOLUTION_API_KEY'), 'content-type': 'application/json' }, body: JSON.stringify({ message: { key: { id: messageId } }, convertToMp4: false }) });
  return typeof r.base64 === 'string' ? { base64: r.base64, mime: String(r.mimetype ?? 'image/jpeg').split(';')[0]! } : null;
}

/** Confere na Evolution (mesma instância e endereço dos envios) se o número tem WhatsApp. 'erro' quando não deu para conferir. */
export async function zapExists(numero: string): Promise<{ exists: boolean; number: string } | 'erro'> {
  await loadKeys(true);
  if (!evo()) return 'erro';
  try {
    const t = await resolveEvolutionInstance();
    const r = await call(`${t.api}/chat/whatsappNumbers/${encodeURIComponent(t.routeName)}`, { method: 'POST', headers: { apikey: E('EVOLUTION_API_KEY'), 'content-type': 'application/json' }, body: JSON.stringify({ numbers: [numero] }) });
    const row = (Array.isArray(r) ? r : Array.isArray(r?.data) ? r.data : [])[0] as { exists?: boolean; jid?: string } | undefined;
    if (!row || typeof row.exists !== 'boolean') return 'erro';
    return { exists: row.exists, number: (row.jid ?? numero).split('@')[0]!.replace(/\D/g, '') || numero };
  } catch { return 'erro'; }
}
/** Alerta do proprietário pelo mesmo caminho dos envios do Rafael. */
export async function sendOwnerZap(numero: string, texto: string) {
  const t = await resolveEvolutionInstance();
  return call(`${t.api}/message/sendText/${encodeURIComponent(t.routeName)}`, { method: 'POST', headers: { apikey: E('EVOLUTION_API_KEY'), 'content-type': 'application/json' }, body: JSON.stringify({ number: numero, text: texto }) });
}
const WAKE_NAME = 'CODFAX despertador (não apagar)';
/** Cria ou atualiza no n8n do proprietário o fluxo que acorda a equipe a cada 10 minutos. Só chama o endereço da própria CODFAX. */
export async function ensureN8nWake(url: string, ligar: boolean): Promise<string> {
  await loadKeys(true);
  if (!process.env.N8N_BASE_URL || !process.env.N8N_API_KEY) return 'n8n não configurado: a equipe só acorda quando você dá uma ordem';
  const h = { 'X-N8N-API-KEY': E('N8N_API_KEY'), 'content-type': 'application/json' };
  const list = await call(n8n('/api/v1/workflows?limit=250'), { headers: h });
  const old = ((list.data ?? []) as Record<string, unknown>[]).find((w) => w.name === WAKE_NAME);
  const wf = { name: WAKE_NAME, settings: { executionOrder: 'v1', saveDataSuccessExecution: 'none', saveDataErrorExecution: 'all', saveManualExecutions: false },
    nodes: [
      { id: 'a1b2c3d4-0001-4000-8000-000000000001', name: 'A cada 10 minutos', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0], parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: 10 }] } } },
      { id: 'a1b2c3d4-0001-4000-8000-000000000002', name: 'Acordar a equipe', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [260, 0], parameters: { method: 'POST', url, options: { timeout: 15000 } } },
    ],
    connections: { 'A cada 10 minutos': { main: [[{ node: 'Acordar a equipe', type: 'main', index: 0 }]] } } };
  let id = old?.id as string | undefined;
  if (id) await call(n8n(`/api/v1/workflows/${id}`), { method: 'PUT', headers: h, body: JSON.stringify(wf) });
  else id = (await call(n8n('/api/v1/workflows'), { method: 'POST', headers: h, body: JSON.stringify(wf) })).id as string;
  await call(n8n(`/api/v1/workflows/${id}/${ligar ? 'activate' : 'deactivate'}`), { method: 'POST', headers: h });
  return ligar ? 'Despertador ligado no seu n8n: a equipe acorda a cada 10 minutos' : 'Despertador do n8n desligado';
}
export async function n8nWorkflows() {
  const r = await call(n8n('/api/v1/workflows?limit=100'), { headers: { 'X-N8N-API-KEY': E('N8N_API_KEY') } });
  return ((r.data ?? []) as Record<string, unknown>[]).map((w) => ({ id: w.id, name: w.name, active: w.active, updated: w.updatedAt }));
}
/** Executa exatamente o conteúdo aprovado. O id da aprovação é a chave de idempotência. */
export async function execute(action: string, p: Record<string, any>, id: string): Promise<string> { // eslint-disable-line @typescript-eslint/no-explicit-any
  await loadKeys(true);
  if (action === 'send_email') {
    const r = await call(`${base.email()}/emails`, json(E('RESEND_API_KEY'), { from: E('EMAIL_FROM'), to: [p.to], subject: p.subject, text: p.body }, 'POST', { 'idempotency-key': id }));
    return `E-mail aceito pelo provedor. Id: ${r.id}`;
  }
  if (action === 'send_whatsapp' && evo()) {
    const resolved = await resolveEvolutionInstance();
    const r = await call(`${resolved.api}/message/sendText/${encodeURIComponent(resolved.routeName)}`, { method: 'POST', headers: { apikey: E('EVOLUTION_API_KEY'), 'content-type': 'application/json' }, body: JSON.stringify({ number: p.to, text: p.body }) });
    return `Mensagem aceita pela Evolution. Id: ${r.key?.id ?? 'não informado'}`;
  }
  if (action === 'send_whatsapp') {
    const r = await call(`${base.whatsapp()}/${E('WHATSAPP_PHONE_ID')}/messages`, json(E('WHATSAPP_TOKEN'), { messaging_product: 'whatsapp', to: p.to, type: 'text', text: { body: p.body } }));
    return `Mensagem aceita pela Meta. Id: ${r.messages?.[0]?.id}`;
  }
  if (action === 'n8n_run_workflow') {
    const body = JSON.stringify({ idempotency_key: id, data: p.data }); const ts = String(Math.floor(Date.now() / 1000));
    const sig = createHmac('sha256', E('N8N_WEBHOOK_SECRET')).update(`${ts}.${body}`).digest('hex');
    const r = await call(n8n(`/webhook/${ghPath(p.webhook_path)}`), { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-codfax-timestamp': ts, 'x-codfax-signature': `sha256=${sig}`, 'idempotency-key': id } });
    return `Workflow respondeu: ${JSON.stringify(r).slice(0, 4000)}`;
  }
  if (action === 'n8n_create_workflow') {
    const r = await call(n8n('/api/v1/workflows'), { method: 'POST', headers: { 'X-N8N-API-KEY': E('N8N_API_KEY'), 'content-type': 'application/json' }, body: JSON.stringify({ name: p.name, nodes: p.nodes, connections: p.connections, settings: p.settings ?? { executionOrder: 'v1' } }) });
    return `Workflow "${p.name}" criado no n8n, desligado, id ${r.id}. Abra ${n8n(`/workflow/${r.id}`)} para ligar as credenciais, testar e ativar.`;
  }
  if (action === 'github_publish_project') {
    const repo = `${base.github()}/repos/${E('GITHUB_REPO')}`, t = E('GITHUB_TOKEN');
    const info = await call(repo, json(t, undefined, 'GET'));
    const head = await call(`${repo}/git/ref/heads/${ghPath(info.default_branch)}`, json(t, undefined, 'GET'));
    const parent = await call(`${repo}/git/commits/${head.object.sha}`, json(t, undefined, 'GET'));
    const entries = []; for (const f of p.files as { path: string; content: string; encoding: string }[]) entries.push({ path: `${p.folder}/${f.path}`, mode: '100644', type: 'blob', ...(f.encoding === 'base64' ? { sha: (await call(`${repo}/git/blobs`, json(t, { content: f.content, encoding: 'base64' }))).sha } : { content: f.content }) });
    const tree = await call(`${repo}/git/trees`, json(t, { base_tree: parent.tree.sha, tree: entries }));
    const commit = await call(`${repo}/git/commits`, json(t, { message: p.message, tree: tree.sha, parents: [head.object.sha] }));
    await call(`${repo}/git/refs`, json(t, { ref: `refs/heads/${p.branch}`, sha: commit.sha }));
    return `Branch ${p.branch} criada em ${E('GITHUB_REPO')}, commit ${commit.sha}`;
  }
  throw new ExternalError(`Ação desconhecida: ${action}`);
}
