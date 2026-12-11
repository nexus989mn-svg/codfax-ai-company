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
  const wanted = new Set(['state', 'connectionstate', 'connectionstatus', 'status', 'instancestate']);
  const seen = new Set<object>();
  const visit = (v: unknown, depth = 0): string => {
    if (depth > 6 || v == null) return '';
    if (typeof v === 'string') return '';
    if (Array.isArray(v)) { for (const item of v) { const found = visit(item, depth + 1); if (found) return found; } return ''; }
    if (typeof v !== 'object' || seen.has(v as object)) return '';
    seen.add(v as object);
    const obj = v as Record<string, unknown>;
    for (const [k, x] of Object.entries(obj)) {
      if (wanted.has(k.toLowerCase().replace(/[_-]/g, '')) && typeof x === 'string' && x.trim()) return x.trim().toLowerCase();
    }
    for (const x of Object.values(obj)) { const found = visit(x, depth + 1); if (found) return found; }
    return '';
  };
  return visit(value);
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
      // Verifica o serviço do Executor sem disparar uma busca real nem consumir cota.
      const r = await call(leadsUrl().replace(/\/api\/leads\/search\/?$/, '/api/health'), { method: 'GET' });
      if (r.ok !== true || r.service !== 'Brasil Lead Hunter') return out(true, false, 'O endereço respondeu, mas não identificou o Brasil Lead Hunter. Confira EXECUTOR_LEADS_URL.');
      if (r.configured?.apiToken !== true || r.configured?.database !== true) return out(true, false, `Executor no ar, mas falta configuração no serviço: ${[!r.configured?.apiToken && 'token da API', !r.configured?.database && 'banco de leads'].filter(Boolean).join(' e ')}.`);
    }
    else if (kind === 'whatsapp' && evo()) {
      const api = E('EVOLUTION_API_BASE').replace(/\/$/, '');
      const instance = E('EVOLUTION_INSTANCE');
      const headers = { apikey: E('EVOLUTION_API_KEY') };
      const r = await call(`${api}/instance/connectionState/${encodeURIComponent(instance)}`, { headers });
      let st = evolutionState(r);
      // Algumas versões/instalações retornam um envelope diferente no connectionState.
      // Nesse caso, consulta a lista oficial e seleciona somente a instância já cadastrada.
      if (!st) {
        const all = await call(`${api}/instance/fetchInstances`, { headers });
        const rows = Array.isArray(all) ? all : Array.isArray(all.instances) ? all.instances : Array.isArray(all.data) ? all.data : [];
        const match = rows.find((x: Record<string, unknown>) => String(x.instanceName ?? x.name ?? x.instance ?? '') === instance);
        if (match) st = evolutionState(match);
      }
      if (!['open', 'connected', 'authenticated'].includes(st)) {
        const label = st || 'resposta sem campo de estado';
        const advice = st === 'close' || st === 'closed' ? 'A instância está desconectada. Reconecte a mesma instância na Evolution.' : st === 'connecting' ? 'A instância ainda está conectando. Aguarde e teste novamente.' : 'A API respondeu, mas não informou um estado reconhecível para essa instância. Confira a versão e a resposta da Evolution.';
        return out(true, false, `Evolution respondeu; instância "${instance}": "${label}". ${advice}`);
      }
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
  const r = await call(`${E('EVOLUTION_API_BASE').replace(/\/$/, '')}/chat/getBase64FromMediaMessage/${encodeURIComponent(E('EVOLUTION_INSTANCE'))}`, { method: 'POST', headers: { apikey: E('EVOLUTION_API_KEY'), 'content-type': 'application/json' }, body: JSON.stringify({ message: { key: { id: messageId } }, convertToMp4: false }) });
  return typeof r.base64 === 'string' ? { base64: r.base64, mime: String(r.mimetype ?? 'image/jpeg').split(';')[0]! } : null;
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
    const r = await call(`${E('EVOLUTION_API_BASE').replace(/\/$/, '')}/message/sendText/${encodeURIComponent(E('EVOLUTION_INSTANCE'))}`, { method: 'POST', headers: { apikey: E('EVOLUTION_API_KEY'), 'content-type': 'application/json' }, body: JSON.stringify({ number: p.to, text: p.body }) });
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
