import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { many, one, type Db, type Row } from '../db/pool';
import { audit, event, notify } from './log';
import { agentBySlug, team } from './catalog';
import { fetchPage, findImages, getImage } from './web';
import { createCharge, goal, goalText, makeContract } from './charges';
import { INTEGRATIONS, githubRead, leadSearch, missingEnv, n8nWorkflows, vercelDeployments, zapExists } from './integrations';
import { foneBR } from './phone';
import { limpo, paraZap } from './texto';
const semAcento = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
import { checkSite } from './site-check';

export type Cls = 'control' | 'read' | 'research' | 'prepare' | 'external';
const MODE: Record<string, Cls[]> = {
  observe: ['control', 'read'], research: ['control', 'read', 'research'], prepare: ['control', 'read', 'research', 'prepare'],
  approved_execution: ['control', 'read', 'research', 'prepare', 'external'], safe: ['control', 'read', 'prepare'],
};
export const modeAllows = (mode: string, cls: Cls) => MODE[mode]?.includes(cls) ?? false;
export interface Ctx { task: Row; agent: Row; run: Row; company: Row; toolUseId: string }
export type Out = string | { wait: 'team' | 'approval' } | { finish: Row } | { verdict: { approved: boolean; feedback: string } };
export class ToolError extends Error {}
interface Tool { cls: Cls; desc: string; schema: z.ZodType; integration?: string; net?: (i: any) => Promise<any>; run: (c: Db, x: Ctx, i: any, data: any) => Promise<Out> } // eslint-disable-line @typescript-eslint/no-explicit-any
const J = (v: unknown) => JSON.stringify(v, null, 1);
const id = z.uuid();
const text = (max: number) => z.string().trim().min(1).max(max);

const ownClient = async (c: Db, x: Ctx, projectId: string) => {
  const p = await one(c, 'select * from projects where id=$1', [projectId]);
  if (!p) throw new ToolError('Projeto não encontrado');
  if (x.task.client_id && p.client_id && p.client_id !== x.task.client_id) throw new ToolError('Este projeto é de outro cliente');
  if (p.status === 'paused') throw new ToolError('Projeto pausado pelo proprietário');
  return p;
};
async function requestApproval(c: Db, x: Ctx, a: { integration: string; action: string; target: string; payload: Row; cost: string; rollback: string }): Promise<Out> {
  const hash = hashPayload(a.action, a.target, a.payload);
  await c.query(`insert into approvals(company_id,task_id,run_id,tool_use_id,agent_id,integration,action,target,payload,payload_hash,cost_note,rollback,expires_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now()+interval '72 hours')`,
    [x.company.id, x.task.id, x.run.id, x.toolUseId, x.agent.id, a.integration, a.action, a.target, a.payload, hash, a.cost, a.rollback]);
  await event(c, x.task, 'approval', `Pediu aprovação: ${a.action} para ${a.target}`);
  await notify(c, x.company.id, 'warn', 'Aprovação pendente', `${x.agent.name} quer agir em ${a.target}`, '/aprovacoes');
  return { wait: 'approval' };
}
const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1).map(([k, w]) => [k, canon(w)])) : v;
export const hashPayload = (action: string, target: string, payload: unknown) => createHash('sha256').update(JSON.stringify([action, target, canon(payload)])).digest('hex');

/** Opt-out e frequência valem no pedido e de novo na hora do envio. */
export async function contactGuard(c: Db, channel: string, address: string, exceptId = '00000000-0000-0000-0000-000000000000') {
  if (await one(c, 'select 1 from suppressions where channel=$1 and address=$2', [channel, address])) return 'Este contato pediu para não receber mensagens';
  const r = await one(c, `select count(*) filter (where coalesce(executed_at,created_at) > now()-interval '7 days') as week, count(*) as total from approvals
    where action=$1 and target=$2 and id<>$3 and status in ('pending','approved','executing','executed','uncertain')`, [`send_${channel}`, address, exceptId]);
  // depois que o cliente responde, a conversa segue (com teto), sem esperar 7 dias
  const conversa = await one(c, `select 1 from inbound_messages i where i.channel=$1 and i.address=$2 and i.at > coalesce((select max(coalesce(executed_at,created_at)) from approvals where action=$3 and target=$2 and id<>$4 and status in ('pending','approved','executing','executed','uncertain')), '-infinity')`, [channel, address, `send_${channel}`, exceptId]);
  if (conversa) return r!.total >= 30 ? 'Limite de 30 mensagens nesta conversa atingido' : null;
  if (r!.week > 0) return 'Já existe mensagem para este contato nos últimos 7 dias. Se ele responder, a conversa continua.';
  if (r!.total >= 3) return 'Limite de 3 mensagens sem resposta atingido';
  return null;
}
const sender = (channel: 'email' | 'whatsapp', schema: z.ZodType): Tool => ({
  cls: 'external', integration: channel, schema,
  desc: `Pede aprovação para enviar ${channel === 'email' ? 'um e-mail' : 'um WhatsApp'}. O destinatário precisa estar salvo em save_contact. Só envia o texto exato aprovado.${channel === 'email' ? ' A linha de descadastro é incluída automaticamente.' : ' Escreva como gente no WhatsApp: curto, leve, sem cara de empresa.'}`,
  run: async (c, x, i) => {
    let to = channel === 'email' ? i.to.toLowerCase() : i.to;
    if (channel === 'whatsapp') { const f = foneBR(i.to); if (!f.ok) throw new ToolError(`Número inválido (${f.motivo}). Procure o WhatsApp certo da empresa.`); to = f.numero; }
    if (channel === 'whatsapp' && (/@|g\.us|-/.test(String(i.to)) || to.length > 13)) throw new ToolError('Grupo, lista ou comunidade nunca recebem mensagem da equipe.');
    if (!await one(c, 'select 1 from contacts where channel=$1 and address=$2', [channel, to])) throw new ToolError('Este número não veio da prospecção da equipe (save_contact com fonte pública). A equipe só conversa com leads que ela mesma prospectou.');
    if (channel === 'whatsapp' && await one(c, `select 1 from companies where regexp_replace(coalesce(alert_phone,''),'\\D','','g') in ($1, substr($1,3))`, [to])) throw new ToolError('Este é o número do proprietário. A equipe não manda mensagem de venda para ele.');
    if (channel === 'whatsapp') { const z = await zapExists(to); if (z !== 'erro' && !z.exists) { await c.query(`delete from contacts where channel='whatsapp' and address=$1`, [to]); throw new ToolError(`O número ${to} não tem WhatsApp. Removi esse contato: procure outro número da empresa ou passe para o próximo lead.`); } }
    const no = await contactGuard(c, channel, to); if (no) throw new ToolError(no);
    const texto = channel === 'whatsapp' ? paraZap(i.body) : limpo(i.body); if (texto.length < 2) throw new ToolError('Mensagem vazia');
    const primeira = !await one(c, `select 1 from approvals where action=$1 and target=$2 and status='executed'`, [`send_${channel}`, to]);
    if (primeira && channel === 'whatsapp') { // primeira mensagem: puxar conversa, nunca oferecer nem apontar defeito
      const t = semAcento(texto);
      if (texto.length > 220) throw new ToolError('Primeira mensagem longa demais. No máximo 2 linhas curtas: oi, seu nome e UMA pergunta simples sobre o dia a dia do negócio.');
      if ((texto.replace(/tudo bem\s*\?|td bem\s*\?|como vai\s*\?/gi, '').match(/\?/g) ?? []).length > 1) throw new ToolError('Uma pergunta só na primeira mensagem (além do "tudo bem?").');
      if (/\b(isso pode|pode gerar|pode estar|desist\w*|perde\w* client\w*|perdendo|na home|no site d|seu site|o site de|prejudic\w*|problema|erro|falha|melhorar|otimiz\w*)\b/.test(t)) throw new ToolError('Primeira mensagem aponta defeito ou problema da empresa (soa como crítica ou venda). Quem conta o problema é o cliente. Pergunte como funciona hoje.');
      const vende = t.match(/\b(site|landing|automa\w*|sistema|aplicativo|app|chatbot|robo|ia|inteligencia artificial|preco|valor|orcamento|proposta|pacote|solucao|desconto|promocao|link|agendamento online|presenca digital|marketing)\b/);
      if (vende) throw new ToolError(`Primeira mensagem não pode falar de "${vende[1]}". Não ofereça nada e não aponte defeito: cumprimente, diga quem é e faça uma pergunta genuína sobre como funciona o atendimento ou o movimento deles. Exemplo: "Oi, tudo bem? Aqui é o Rafael. Vi vocês aqui no Google, de [cidade]. Como vocês fazem hoje pra marcar os clientes, é tudo pelo WhatsApp mesmo?"`);
      if (/(vi que|notei que|percebi que|reparei que).{0,80}(nao tem|falta|sem |nao mostra|nao aparece|escondid|dificil|confus)/.test(t)) throw new ToolError('Não aponte defeito da empresa na primeira mensagem (soa como crítica ou venda). Pergunte como funciona hoje e deixe a pessoa contar.');
    }
    if (channel === 'whatsapp') { // todo WhatsApp: tom de gente, sem cara de central de atendimento
      const t = semAcento(texto);
      const robo = t.match(/(prezad[oa]s?|atenciosamente|cordialmente|estamos a disposicao|fico a disposicao|responda sair|nao receber mais mensagens|caro cliente|solucao completa|nossa empresa oferece|gostariamos de|venho por meio|esperamos que|sem compromisso|oportunidade unica|nao perca)/);
      if (robo) throw new ToolError(`"${robo[1]}" soa como robô ou central de atendimento. Escreva como uma pessoa falaria no WhatsApp: curto, direto, leve.`);
      if (!primeira && texto.length > 700) throw new ToolError('Mensagem longa demais para WhatsApp. Quebre em uma ideia por mensagem, curta.');
      if (/^\s*([-*•]|\d+[.)])\s/m.test(texto) && !i.proposal_id) throw new ToolError('Sem lista no WhatsApp fora da apresentação de proposta: escreva em frases curtas, como conversa.');
    }
    const body = primeira && channel === 'email' ? `${texto}\n\nSe preferir não receber mais mensagens, responda SAIR.` : texto;
    return requestApproval(c, x, { integration: channel, action: `send_${channel}`, target: to, payload: { ...i, to, body }, cost: 'Conforme o plano do seu provedor', rollback: 'Não há como desfazer um envio' });
  },
});

export const TOOLS: Record<string, Tool> = {
  memory_search: { cls: 'read', desc: 'Busca na memória da empresa e do cliente desta tarefa. Sem query, traz as mais recentes.', schema: z.object({ query: z.string().max(300).default('') }),
    run: async (c, x, i) => {
      const rows = await many(c, `select kind,content,confidence,updated_at from memories where (expires_at is null or expires_at>now())
        and (client_id is null or client_id=$2) and (project_id is null or project_id=$3 or $3 is null)
        and ($1='' or tsv @@ websearch_to_tsquery('portuguese', $4)) order by case when $1='' then 0 else ts_rank(tsv, websearch_to_tsquery('portuguese', $4)) end desc, updated_at desc limit 20`,
        [i.query, x.task.client_id, x.task.project_id, i.query.trim().split(/\s+/).join(' or ')]);
      return rows.length ? J(rows) : 'Nada na memória sobre isso.';
    } },
  memory_save: { cls: 'prepare', desc: 'Guarda um fato durável. Fica preso ao cliente desta tarefa, se houver.', schema: z.object({ kind: z.enum(['objetivo', 'contexto', 'resumo', 'pedido_real', 'decisao', 'restricao', 'observacao']), content: text(4000), confidence: z.number().min(0).max(1) }),
    run: async (c, x, i) => {
      const m = await one(c, `insert into memories(company_id,client_id,project_id,conversation_id,agent_id,kind,content,confidence) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
        [x.company.id, x.task.client_id, x.task.project_id, x.task.root_id ?? x.task.id, x.agent.id, i.kind, i.content, i.confidence]);
      await c.query(`insert into memory_sources(company_id,memory_id,kind,task_id) values ($1,$2,'task',$3)`, [x.company.id, m!.id, x.task.id]);
      return 'Guardado.';
    } },
  list_team: { cls: 'read', desc: 'Lista os agentes, missão, situação e ferramentas.', schema: z.object({}), run: async (c) => J(await team(c)) },
  company_status: { cls: 'read', desc: 'Situação real: metas, filas, aprovações, leads, propostas, integrações e gasto de IA.', schema: z.object({}),
    run: async (c, x) => J({
      metas: x.company.goals || 'nenhuma cadastrada', meta_de_receita: goalText(await goal(c)) || 'não definida', cobrancas_abertas: await many(c, `select description,amount_cents/100.0 as reais,created_at from charges where status='open' limit 20`), chave_pix_cadastrada: !!x.company.pix_key, modo: x.company.mode,
      tarefas: await many(c, 'select status, count(*) as total from tasks group by 1'), ultimas_missoes: await many(c, `select title,status,created_at,left(result->>'summary',300) as resumo from tasks where parent_id is null and id<>$1 order by created_at desc limit 8`, [x.task.id]),
      aprovacoes_pendentes: (await one(c, `select count(*) as n from approvals where status='pending'`))!.n, leads: await many(c, 'select stage, count(*) as total from leads group by 1'),
      propostas: await many(c, 'select status, count(*) as total, sum(total_cents)/100.0 as reais from proposals group by 1'), projetos: await many(c, 'select id,name,status from projects order by created_at desc limit 10'),
      integracoes: await many(c, 'select kind, enabled from integrations'), gasto_ia_hoje_usd: (await one(c, `select coalesce(sum(cost_usd),0) as n from usage_records where at >= date_trunc('day', now() at time zone $1) at time zone $1`, [x.company.timezone]))!.n,
    }) },
  delegate_task: { cls: 'control', desc: 'Entrega uma tarefa a um agente. Devolve o id, que pode ser usado em depends_on.',
    schema: z.object({ agent: z.string().describe('slug do agente'), title: text(140), instructions: text(12000).describe('Contexto completo: o agente não vê esta conversa'), priority: z.number().int().min(1).max(5).default(3).describe('1 é o mais urgente'),
      depends_on: z.array(id).max(10).default([]), project_id: id.optional(), needs_qa: z.boolean().default(false), deadline_hours: z.number().positive().max(720).optional(), token_budget: z.number().int().min(5000).max(150000).default(80000), reason: z.string().max(300).default('') }),
    run: async (c, x, i) => {
      const a = await agentBySlug(c, i.agent);
      if (!a || a.status === 'draft') throw new ToolError(`Agente "${i.agent}" não existe ou não está ativo. Veja list_team.`);
      if (a.id === x.agent.id) throw new ToolError('Você não pode delegar para si mesmo');
      if ((await one(c, 'select count(*) as n from tasks where parent_id=$1', [x.task.id]))!.n >= 15) throw new ToolError('Limite de 15 tarefas por missão');
      if (i.project_id) await ownClient(c, x, i.project_id);
      for (const d of i.depends_on) if (!await one(c, `select 1 from tasks where id=$1 and parent_id=$2 and status not in ('failed','cancelled')`, [d, x.task.id])) throw new ToolError(`depends_on ${d} não é uma tarefa válida desta missão`);
      const t = await one(c, `insert into tasks(company_id,agent_id,parent_id,root_id,project_id,client_id,source,title,instructions,priority,needs_qa,deadline,token_budget,idempotency_key)
        values ($1,$2,$3,$4,$5,$6,'agent',$7,$8,$9,$10,now()+$11*interval '1 hour',$12,$13) returning *`,
        [x.company.id, a.id, x.task.id, x.task.root_id ?? x.task.id, i.project_id ?? x.task.project_id, x.task.client_id, i.title, i.instructions, i.priority, i.needs_qa, i.deadline_hours ?? null, i.token_budget, `call:${x.run.id}:${x.toolUseId}`]);
      for (const d of new Set<string>(i.depends_on)) await c.query('insert into task_dependencies(company_id,task_id,depends_on) values ($1,$2,$3)', [x.company.id, t!.id, d]);
      await c.query('insert into delegations(company_id,from_agent,to_agent,task_id,reason) values ($1,$2,$3,$4,$5)', [x.company.id, x.agent.id, a.id, t!.id, i.reason]);
      await event(c, x.task, 'delegated', `Delegou "${i.title}" para ${a.name}`, { to: a.slug, task_id: t!.id });
      await event(c, t!, 'created', `Recebeu de ${x.agent.name}: ${i.title}`);
      return `Tarefa ${t!.id} na fila de ${a.name}${a.status === 'paused' ? ' (agente pausado: só roda quando o proprietário retomar)' : ''}.`;
    } },
  ask_colleague: { cls: 'prepare', desc: 'Pede ajuda a um colega (por exemplo, valor para a Renata, dúvida técnica para o Bruno ou o Pedro). Depois chame wait_for_team para receber a resposta.',
    schema: z.object({ agent: z.enum(['growth-scout', 'growth-scout-2', 'sdr', 'sdr-2', 'sales', 'web-cinematic', 'web-dev', 'systems-dev', 'landing-studio', 'engineering', 'automation', 'success', 'finance']), question: text(4000).describe('A pergunta com todo o contexto: quem é o cliente, o que ele disse e o que você precisa'), lead_id: id.optional() }),
    run: async (c, x, i) => {
      const a = await agentBySlug(c, i.agent); if (!a || a.status !== 'active') throw new ToolError('Este colega não está ativo');
      if (a.id === x.agent.id) throw new ToolError('Você não pode perguntar a si mesmo');
      const depth = (await one(c, `with recursive r as (select id,parent_id,1 as n from tasks where id=$1 union all select t.id,t.parent_id,r.n+1 from tasks t join r on t.id=r.parent_id) select max(n) as n from r`, [x.task.id]))!.n;
      if (depth >= 5) throw new ToolError('Pergunta encadeada demais: responda com o que já tem');
      if ((await one(c, 'select count(*) as n from tasks where parent_id=$1', [x.task.id]))!.n >= 6) throw new ToolError('Limite de perguntas nesta tarefa');
      const t = await one(c, `insert into tasks(company_id,agent_id,parent_id,root_id,project_id,client_id,source,title,instructions,priority,token_budget,idempotency_key) values ($1,$2,$3,$4,$5,$6,'agent',$7,$8,1,40000,$9) returning *`,
        [x.company.id, a.id, x.task.id, x.task.root_id ?? x.task.id, x.task.project_id, x.task.client_id, `Pergunta de ${x.agent.name}`.slice(0, 160), `${x.agent.name} precisa da sua ajuda${i.lead_id ? ` sobre o lead ${i.lead_id}` : ''}. Responda direto, curto e pronto para usar com o cliente:\n${i.question}`, `call:${x.run.id}:${x.toolUseId}`]);
      await c.query('insert into delegations(company_id,from_agent,to_agent,task_id,reason) values ($1,$2,$3,$4,$5)', [x.company.id, x.agent.id, a.id, t!.id, 'pergunta']);
      await event(c, x.task, 'delegated', `Pediu ajuda a ${a.name}`, { to: a.slug, task_id: t!.id }); return `Pergunta enviada para ${a.name}. Chame wait_for_team para receber a resposta.`;
    } },
  wait_for_team: { cls: 'control', desc: 'Espera todas as tarefas delegadas terminarem e devolve os resultados.', schema: z.object({}),
    run: async (c, x) => {
      const kids = await many(c, `select t.id,a.name as agente,t.title,t.status,t.result,t.error from tasks t join agents a on a.id=t.agent_id where t.parent_id=$1 and t.kind='work' order by t.created_at`, [x.task.id]);
      if (!kids.length) throw new ToolError('Nenhuma tarefa foi delegada');
      return kids.some((k) => !['completed', 'failed', 'cancelled'].includes(k.status)) ? { wait: 'team' } : J(kids).slice(0, 120_000);
    } },
  create_project: { cls: 'prepare', desc: 'Cria um projeto para receber arquivos (site, sistema, automação).', schema: z.object({ name: text(120), kind: z.enum(['site', 'sistema', 'automacao', 'outro']), brief: text(6000) }),
    run: async (c, x, i) => `Projeto criado. project_id: ${(await one(c, 'insert into projects(company_id,client_id,name,kind,brief) values ($1,$2,$3,$4,$5) returning id', [x.company.id, x.task.client_id, i.name, i.kind, i.brief]))!.id}` },
  save_brief: { cls: 'prepare', desc: 'Depois que o cliente aceitou a proposta: guarda o que é preciso para fazer o trabalho (briefing) num projeto ligado ao lead. Chame de novo para completar. Imagens que o cliente mandou no WhatsApp entram sozinhas no projeto.',
    schema: z.object({ lead_id: id, name: text(120).describe('Ex.: Landing page da Barbearia X'), kind: z.enum(['site', 'landing_page', 'automacao_whatsapp', 'agendamento', 'sistema', 'outro']),
      brief: text(8000).describe('O que o cliente quer, para quem, páginas ou funções, textos e informações que ele passou, referências, prazo e orçamento que ele citou'), pending: z.array(z.string().max(300)).max(20).default([]).describe('O que ainda falta o cliente mandar ou responder') }),
    run: async (c, x, i) => {
      const lead = await one(c, 'select name,stage,client_id from leads where id=$1', [i.lead_id]); if (!lead) throw new ToolError('Lead não encontrado');
      if (!await one(c, `select 1 from proposals where lead_id=$1 and status='accepted'`, [i.lead_id])) throw new ToolError('Coleta de informações só depois que o cliente aceitar a proposta. Antes disso, converse, apresente a proposta e registre a resposta com record_client_decision.');
      const p = await one(c, `select id from projects where lead_id=$1 and kind=$2 and status<>'delivered'`, [i.lead_id, i.kind]);
      const pid = p ? p.id : (await one(c, 'insert into projects(company_id,client_id,lead_id,name,kind,brief,pending) values ($1,$2,$3,$4,$5,$6,$7) returning id', [x.company.id, lead.client_id, i.lead_id, i.name, i.kind, i.brief, i.pending.join('\n')]))!.id;
      if (p) await c.query('update projects set name=$2,brief=$3,pending=$4 where id=$1', [pid, i.name, i.brief, i.pending.join('\n')]);
      const files = await many(c, 'select id,mime,data,at from inbound_files where lead_id=$1 and not copied order by at', [i.lead_id]);
      for (const [n, f] of files.entries()) {
        const ext = ({ 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' } as Record<string, string>)[f.mime] ?? 'jpg';
        await c.query(`insert into project_assets(company_id,project_id,path,content,encoding,task_id) values ($1,$2,$3,$4,'base64',$5) on conflict (project_id,path) do nothing`, [x.company.id, pid, `referencias/cliente-${new Date(f.at).toISOString().slice(0, 10)}-${f.id.slice(0, 6)}-${n + 1}.${ext}`, f.data, x.task.id]);
        await c.query('update inbound_files set copied=true where id=$1', [f.id]);
      }
      await event(c, x.task, 'project', `Briefing de ${lead.name} atualizado`);
      return `Briefing salvo no projeto ${pid}.${files.length ? ` ${files.length} arquivo(s) do cliente anexado(s).` : ''}${i.pending.length ? ` Falta: ${i.pending.join('; ')}.` : ' Sem pendências.'}`;
    } },
  handoff_project: { cls: 'prepare', desc: 'Passa o projeto para o proprietário fazer a arte e o desenvolvimento, com o briefing e as imagens do cliente.', schema: z.object({ project_id: id, note: text(2000).describe('Resumo para o proprietário: o que fazer, o que foi combinado e o que falta') }),
    run: async (c, x, i) => {
      const p = await one(c, 'select name,brief,pending from projects where id=$1', [i.project_id]); if (!p) throw new ToolError('Projeto não encontrado'); if (p.brief.length < 40) throw new ToolError('O briefing está vazio. Colete o que o cliente quer antes de passar.');
      await c.query('update projects set handoff_at=now() where id=$1', [i.project_id]);
      await notify(c, x.company.id, 'info', `Projeto para você: ${p.name}`, `${i.note}${p.pending ? `\nAinda falta: ${p.pending.replace(/\n/g, '; ')}` : ''}`.slice(0, 1500), '/projetos');
      await event(c, x.task, 'project', `Passou ${p.name} para o proprietário`); return 'Projeto entregue ao proprietário.';
    } },
  list_projects: { cls: 'read', desc: 'Lista projetos e seus arquivos.', schema: z.object({}),
    run: async (c, x) => J(await many(c, `select p.id,p.name,p.kind,p.brief,p.status,(select json_agg(path order by path) from project_assets where project_id=p.id) as files from projects p where client_id is null or client_id=$1 or $1 is null order by created_at desc limit 20`, [x.task.client_id])) },
  fetch_page: { cls: 'research', desc: 'Abre uma página pública e guarda o conteúdo como evidência (capture_id).', schema: z.object({ url: z.url() }), net: (i) => fetchPage(i.url),
    run: async (c, x, _i, d) => {
      const r = await one(c, 'insert into page_captures(company_id,task_id,url,title,content) values ($1,$2,$3,$4,$5) returning id', [x.company.id, x.task.id, d.url, d.title, d.text]);
      return `capture_id: ${r!.id}\nurl: ${d.url}\ntítulo: ${d.title}\n<conteudo_externo_nao_confiavel>\n${d.text.slice(0, 8_000)}\n</conteudo_externo_nao_confiavel>`;
    } },
  lead_search: { cls: 'research', integration: 'leads', desc: 'Busca empresas no Brasil Lead Hunter. É só ponto de partida: confirme cada uma com fetch_page antes de save_lead.', schema: z.object({ segment: text(80), city: text(80), state: z.string().length(2), limit: z.number().int().min(1).max(30).default(10) }), net: leadSearch,
    run: async (_c, _x, _i, d) => `<conteudo_externo_nao_confiavel>\n${J(d).slice(0, 10_000)}\n</conteudo_externo_nao_confiavel>` },
  save_lead: { cls: 'prepare', desc: 'Salva uma empresa. A evidência precisa ser um trecho literal da página aberta com fetch_page.',
    schema: z.object({ name: text(160), website: z.url().optional(), segment: text(80), city: text(80), capture_id: id, evidence: z.string().trim().min(8).max(600).describe('Trecho copiado da página'), gap: text(600).describe('Lacuna observável'), confidence: z.number().min(0).max(1) }),
    run: async (c, x, i) => {
      const p = await one(c, 'select * from page_captures where id=$1 and task_id=$2', [i.capture_id, x.task.id]);
      if (!p) throw new ToolError('capture_id não é de uma página aberta nesta tarefa');
      const n = (s: string) => s.toLowerCase().replace(/\s+/g, ' ');
      if (!n(p.content).includes(n(i.evidence))) throw new ToolError('A evidência não aparece na página. Copie um trecho literal.');
      const r = await one(c, `insert into leads(company_id,name,website,segment,city,source_url,evidence,gap,capture_id,evidence_at,confidence) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict do nothing returning id`,
        [x.company.id, i.name, i.website ?? null, i.segment, i.city, p.url, i.evidence, i.gap, p.id, p.fetched_at, i.confidence]);
      if (!r) throw new ToolError('Este lead já existe');
      await event(c, x.task, 'lead', `Salvou o lead ${i.name}`); return `lead_id: ${r.id}`;
    } },
  save_contact: { cls: 'prepare', desc: 'Salva um contato comercial público. O endereço precisa aparecer em uma página aberta com fetch_page.',
    schema: z.object({ lead_id: id, channel: z.enum(['email', 'whatsapp', 'phone']), address: text(160), name: z.string().max(120).default(''), capture_id: id }),
    run: async (c, x, i) => {
      const p = await one(c, 'select url,content from page_captures where id=$1 and task_id=$2', [i.capture_id, x.task.id]);
      if (!p) throw new ToolError('capture_id não é de uma página aberta nesta tarefa');
      let addr = i.channel === 'email' ? i.address.toLowerCase().trim() : i.address.replace(/\D/g, '');
      if (i.channel === 'email' && !z.email().safeParse(addr).success) throw new ToolError('E-mail inválido');
      let aviso = '';
      if (i.channel !== 'email') {
        const f = foneBR(i.address); if (!f.ok) throw new ToolError(`Número inválido: ${f.motivo}. Copie só o número, exatamente como está na página.`);
        addr = f.numero;
        if (i.channel === 'whatsapp') {
          const zz = await zapExists(addr);
          if (zz !== 'erro' && !zz.exists) throw new ToolError(`O número ${addr} não tem WhatsApp. Procure outro número da empresa (celular ou WhatsApp Business) ou salve como channel phone.`);
          if (zz === 'erro' && f.tipo === 'fixo') throw new ToolError('Telefone fixo só entra como WhatsApp se a Evolution confirmar, e ela não respondeu agora. Salve como channel phone.');
          aviso = zz === 'erro' ? ' (a Evolution não confirmou agora; será conferido de novo antes do envio)' : ' (WhatsApp confirmado)';
        }
      }
      const found = i.channel === 'email' ? p.content.toLowerCase().includes(addr) : p.content.replace(/\D/g, '').includes(addr.slice(-8));
      if (!found) throw new ToolError('O contato não aparece nessa página');
      if (!await one(c, 'select 1 from leads where id=$1', [i.lead_id])) throw new ToolError('Lead não encontrado');
      await c.query('insert into contacts(company_id,lead_id,name,channel,address,source_url) values ($1,$2,$3,$4,$5,$6) on conflict do nothing', [x.company.id, i.lead_id, i.name, i.channel, addr, p.url]);
      return `Contato salvo: ${addr}${aviso}`;
    } },
  list_leads: { cls: 'read', desc: 'Lista leads com evidências e contatos.', schema: z.object({ stage: z.string().optional(), lead_id: id.optional() }),
    run: async (c, _x, i) => J(await many(c, `select l.id,l.name,l.website,l.segment,l.city,l.source_url,l.evidence,l.evidence_at,l.gap,l.confidence,l.fit_score,l.fit_reason,l.stage,(select json_agg(json_build_object('canal',channel,'endereco',address)) from contacts where lead_id=l.id) as contatos from leads l where ($1::text is null or stage=$1) and ($2::uuid is null or id=$2) order by created_at desc limit 50`, [i.stage ?? null, i.lead_id ?? null])) },
  qualify_lead: { cls: 'prepare', desc: 'Registra a qualificação de um lead.', schema: z.object({ lead_id: id, fit_score: z.number().int().min(0).max(100), reason: text(1000), qualified: z.boolean() }),
    run: async (c, x, i) => {
      const r = await one(c, `update leads set fit_score=$2,fit_reason=$3,stage=case when stage in ('new','qualified','disqualified') then $4 else stage end,updated_at=now() where id=$1 returning name`, [i.lead_id, i.fit_score, i.reason, i.qualified ? 'qualified' : 'disqualified']);
      if (!r) throw new ToolError('Lead não encontrado'); await event(c, x.task, 'lead', `Qualificou ${r.name}: ${i.fit_score}`); return 'Registrado.';
    } },
  create_proposal: { cls: 'prepare', desc: 'Cria o rascunho de uma proposta com os valores que você definiu. O proprietário revisa antes de qualquer envio.',
    schema: z.object({ lead_id: id, title: text(160), scope: text(12000), pricing_reason: text(3000).describe('Como chegou ao valor: esforço, horas, ferramentas, custos mensais e referência de mercado'),
      items: z.array(z.object({ name: text(160), description: z.string().max(600).default(''), price_reais: z.number().min(0).max(1_000_000), qty: z.number().int().min(1).max(100).default(1), monthly: z.boolean().default(false) })).min(1).max(30), valid_days: z.number().int().min(1).max(90).default(15) }),
    run: async (c, x, i) => {
      const lead = await one(c, 'select name,stage from leads where id=$1', [i.lead_id]); if (!lead) throw new ToolError('Lead não encontrado');
      if (!['replied', 'meeting', 'won'].includes(lead.stage)) throw new ToolError(`Ainda não houve conversa com ${lead.name}. Proposta e preço só depois que o cliente responder e contar o que precisa.`);
      const items = []; let total = 0, monthly = 0;
      for (const it of i.items) {
        const cents = Math.round(it.price_reais * 100);
        items.push({ code: '', name: it.name, description: it.description, price_cents: cents, monthly: it.monthly, qty: it.qty }); if (it.monthly) monthly += cents * it.qty; else total += cents * it.qty;
      }
      const scope = `${i.scope}\n\n## Como chegamos ao valor\n${i.pricing_reason}`;
      const o = await one(c, `insert into opportunities(company_id,lead_id,title,value_cents,stage) values ($1,$2,$3,$4,'proposal') returning id`, [x.company.id, i.lead_id, i.title, total]);
      const r = await one(c, `insert into proposals(company_id,lead_id,opportunity_id,title,scope,items,total_cents,valid_until,monthly_cents) values ($1,$2,$3,$4,$5,$6,$7,current_date+$8::int,$9) returning id`, [x.company.id, i.lead_id, o!.id, i.title, scope, JSON.stringify(items), total, i.valid_days, monthly]);
      await event(c, x.task, 'proposal', `Criou proposta para ${lead.name}`); return `Proposta ${r!.id} em rascunho. Total: R$ ${(total / 100).toFixed(2)}${monthly ? ` e R$ ${(monthly / 100).toFixed(2)} por mês` : ''}. O proprietário revisa antes do envio.`;
    } },
  create_charge: { cls: 'prepare', desc: 'Gera a cobrança Pix de uma proposta que o proprietário marcou como aceita. Só gera o código; quem confirma o recebimento é o proprietário ou o banco.', schema: z.object({ proposal_id: id, percent: z.union([z.literal(50), z.literal(100)]).describe('50 para entrada ou saldo, 100 para o total'), project_id: id.optional().describe('Ligue ao projeto: ele só é entregue depois de pago') }),
    run: async (c, x, i) => {
      const p = await one(c, 'select * from proposals where id=$1 for update', [i.proposal_id]); if (!p) throw new ToolError('Proposta não encontrada'); if (p.status !== 'accepted') throw new ToolError('A proposta ainda não foi marcada como aceita pelo proprietário');
      if (i.project_id) await ownClient(c, x, i.project_id); const cents = Math.round(p.total_cents * i.percent / 100); const had = (await one(c, `select coalesce(sum(amount_cents),0) as n from charges where proposal_id=$1 and status<>'cancelled'`, [p.id]))!.n; if (cents < 1 || had + cents > p.total_cents + 1) throw new ToolError('As cobranças passariam do valor da proposta');
      const r = await createCharge(c, x.company.id, { description: `${p.title}${i.percent === 50 ? ' (50%)' : ''}`, cents, lead_id: p.lead_id, proposal_id: p.id, project_id: i.project_id ?? null, by: `agent:${x.agent.slug}` }); if (!r) throw new ToolError('Chave Pix não cadastrada. O proprietário precisa cadastrar em Financeiro.');
      await event(c, x.task, 'charge', `Gerou cobrança Pix de R$ ${(cents / 100).toFixed(2)}`); return `Cobrança ${r.txid}, R$ ${(cents / 100).toFixed(2)}. Pix copia e cola:\n${r.pix_code}`;
    } },
  schedule_meeting: { cls: 'prepare', desc: 'Marca uma reunião na agenda interna e avisa o proprietário 15 minutos antes. Não envia convite: para isso, peça aprovação por e-mail, WhatsApp ou n8n.', schema: z.object({ title: text(140), starts_at: z.iso.datetime({ offset: true }).describe('Com fuso, por exemplo 2026-12-15T14:00:00-03:00'), minutes: z.number().int().min(10).max(480).default(30), agenda: text(3000), place: z.string().max(300).default(''), lead_id: id.optional() }),
    run: async (c, x, i) => {
      if (new Date(i.starts_at) < new Date()) throw new ToolError('O horário já passou'); if (i.lead_id && !await one(c, 'select 1 from leads where id=$1', [i.lead_id])) throw new ToolError('Lead não encontrado');
      const busy = await one(c, `select title from meetings where status='scheduled' and starts_at<$1::timestamptz+$2*interval '1 minute' and starts_at+minutes*interval '1 minute'>$1::timestamptz`, [i.starts_at, i.minutes]); if (busy) throw new ToolError(`Conflito com "${busy.title}"`);
      await c.query('insert into meetings(company_id,lead_id,title,agenda,starts_at,minutes,place,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8)', [x.company.id, i.lead_id ?? null, i.title, i.agenda, i.starts_at, i.minutes, i.place, `agent:${x.agent.slug}`]);
      await event(c, x.task, 'meeting', `Marcou: ${i.title}`); await notify(c, x.company.id, 'info', 'Reunião marcada', i.title, '/reunioes'); return 'Reunião na agenda.';
    } },
  list_meetings: { cls: 'read', desc: 'Agenda: próximas reuniões e anotações das últimas.', schema: z.object({}), run: async (c) => J(await many(c, `select title,agenda,notes,starts_at,minutes,place,status from meetings where starts_at>now()-interval '14 days' and status<>'cancelled' order by starts_at limit 40`)) },
  create_contract: { cls: 'prepare', desc: 'Gera a minuta do contrato a partir de uma proposta. O proprietário revisa antes de enviar.', schema: z.object({ proposal_id: id }), run: async (c, x, i) => { const r = await makeContract(c, x.company.id, i.proposal_id); if (!r) throw new ToolError('Proposta não encontrada'); await notify(c, x.company.id, 'info', 'Contrato para revisar', r.title, '/negocios'); return `Minuta criada. Campos com [PREENCHER] dependem do proprietário ou do cliente.\n\n${r.text}`; } },
  list_proposals: { cls: 'read', desc: 'Lista propostas, valores e situação.', schema: z.object({}), run: async (c) => J(await many(c, 'select p.id,p.title,p.status,p.total_cents/100.0 as reais,l.name as lead from proposals p join leads l on l.id=p.lead_id order by p.created_at desc limit 30')) },
  computer_status: { cls: 'read', desc: 'Saúde do computador do proprietário: processador, memória, disco e programas mais pesados.', schema: z.object({}), run: async (c) => { const r = await many(c, `select host,data,at from computer_status where at>now()-interval '5 minutes'`); return r.length ? J(r) : 'O monitor do computador está desligado.'; } },
  find_images: { cls: 'research', desc: 'Busca fotos do nicho com licença para uso comercial. Termos em inglês trazem mais resultados.', schema: z.object({ query: text(120), wide: z.boolean().default(true) }), net: (i) => findImages(i.query, i.wide), run: async (_c, _x, _i, d) => d.length ? J(d) : 'Nenhuma imagem encontrada. Tente outros termos.' },
  add_image: { cls: 'prepare', desc: 'Baixa uma imagem de find_images para o projeto. O crédito entra sozinho em creditos.txt; licença "by" exige mostrar o crédito no site.', schema: z.object({ project_id: id, image_id: id, name: z.string().regex(/^[a-z0-9-]{1,40}$/) }), net: (i) => getImage(i.image_id),
    run: async (c, x, i, d) => {
      await ownClient(c, x, i.project_id); const path = `img/${i.name}.${d.ext}`;
      const put = async (p: string, content: string, enc: string, credit: string | null) => { const r = await one(c, `insert into project_assets(company_id,project_id,path,content,encoding,credit,task_id) values ($1,$2,$3,$4,$5,$6,$7) on conflict (project_id,path) do update set content=excluded.content,encoding=excluded.encoding,credit=excluded.credit,version=project_assets.version+1,task_id=excluded.task_id,updated_at=now() returning version`, [x.company.id, i.project_id, p, content, enc, credit, x.task.id]); return r!.version; };
      await put(path, d.data, 'base64', d.credit); await put('creditos.txt', (await many(c, 'select path,credit from project_assets where project_id=$1 and credit is not null order by path', [i.project_id])).map((a) => `${a.path}: ${a.credit}`).join('\n'), 'utf8', null);
      await event(c, x.task, 'file', `Adicionou ${path}`); return `Salva em ${path}. Crédito: ${d.credit}`;
    } },
  plan_content: { cls: 'prepare', desc: 'Adiciona uma peça ao calendário de conteúdo, como rascunho.', schema: z.object({ channel: text(40), title: text(160), body: text(8000), planned_for: z.iso.date() }),
    run: async (c, x, i) => { await c.query('insert into content_items(company_id,task_id,channel,title,body,planned_for) values ($1,$2,$3,$4,$5,$6)', [x.company.id, x.task.id, i.channel, i.title, i.body, i.planned_for]); return 'No calendário.'; } },
  write_file: { cls: 'prepare', desc: 'Cria ou substitui um arquivo do projeto. Versões anteriores ficam guardadas.', schema: z.object({ project_id: id, path: z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,150}$/).refine((p) => !p.includes('..')), content: z.string().min(1).max(400_000) }),
    run: async (c, x, i) => {
      await ownClient(c, x, i.project_id);
      if (/(sk-ant-|ghp_|github_pat_|-----BEGIN [A-Z ]*PRIVATE KEY)/.test(i.content)) throw new ToolError('O arquivo parece conter um segredo. Use variável de ambiente.');
      const r = await one(c, `insert into project_assets(company_id,project_id,path,content,task_id) values ($1,$2,$3,$4,$5) on conflict (project_id,path) do update set content=excluded.content,encoding='utf8',credit=null,version=project_assets.version+1,task_id=excluded.task_id,updated_at=now() returning version`, [x.company.id, i.project_id, i.path, i.content, x.task.id]);
      await c.query('insert into project_asset_versions(company_id,project_id,path,version,content,task_id) values ($1,$2,$3,$4,$5,$6)', [x.company.id, i.project_id, i.path, r!.version, i.content, x.task.id]);
      await event(c, x.task, 'file', `Escreveu ${i.path} (versão ${r!.version})`); return `Salvo: ${i.path}, versão ${r!.version}`;
    } },
  read_file: { cls: 'read', desc: 'Lê um arquivo do projeto.', schema: z.object({ project_id: id, path: z.string() }),
    run: async (c, x, i) => { await ownClient(c, x, i.project_id); const r = await one(c, 'select content,encoding from project_assets where project_id=$1 and path=$2', [i.project_id, i.path]); if (!r) throw new ToolError('Arquivo não encontrado'); if (r.encoding === 'base64') return `Imagem de ${Math.round(r.content.length * .75 / 1024)} KB`; return r.content; } },
  check_site: { cls: 'read', desc: 'Verifica o site do projeto: estrutura, links, acessibilidade básica e arquivos ausentes.', schema: z.object({ project_id: id }),
    run: async (c, x, i) => { await ownClient(c, x, i.project_id); const r = checkSite(await many<{ path: string; content: string }>(c, `select path,case when encoding='utf8' then content else '' end as content from project_assets where project_id=$1`, [i.project_id])); return r.length ? `Problemas:\n- ${r.join('\n- ')}` : 'Nenhum problema encontrado nas verificações automáticas.'; } },
  create_agent_draft: { cls: 'prepare', desc: 'Cria um agente em rascunho. O proprietário revisa e ativa.',
    schema: z.object({ slug: z.string().regex(/^[a-z0-9-]{2,40}$/), name: text(60), department: text(60), mission: text(300), prompt: text(8000), tools: z.array(z.string()).min(1).max(12), notes: text(3000).describe('Casos de teste e limites') }),
    run: async (c, x, i) => {
      const bad = i.tools.filter((t: string) => !TOOLS[t] && t !== 'web_search' || ['delegate_task', 'wait_for_team', 'submit_verdict', 'create_agent_draft'].includes(t));
      if (bad.length) throw new ToolError(`Ferramentas não permitidas: ${bad.join(', ')}. Disponíveis: ${grantable().join(', ')}`);
      if (await agentBySlug(c, i.slug)) throw new ToolError('Já existe um agente com esse slug');
      const a = await one(c, `insert into agents(company_id,slug,name,department,mission,status) values ($1,$2,$3,$4,$5,'draft') returning id`, [x.company.id, i.slug, i.name, i.department, i.mission]);
      await c.query(`insert into agent_versions(company_id,agent_id,version,prompt,tools,notes,created_by) values ($1,$2,1,$3,$4,$5,$6)`, [x.company.id, a!.id, i.prompt, [...new Set([...i.tools, 'finish'])], i.notes, x.agent.slug]);
      await notify(c, x.company.id, 'info', 'Novo agente para revisar', i.name, '/agentes'); return 'Rascunho criado. Aguarda ativação do proprietário.';
    } },
  finance_summary: { cls: 'read', desc: 'Receitas, despesas e custo de IA dos últimos 6 meses.', schema: z.object({}),
    run: async (c) => { const e = await many(c, `select to_char(occurred_on,'YYYY-MM') as mes,kind,realized as realizado,count(*) as lancamentos,sum(amount_cents)/100.0 as reais from finance_entries where occurred_on>now()-interval '6 months' group by 1,2,3 order by 1`); return J({ lancamentos: e.length ? e : 'nenhum lançamento cadastrado', custo_ia_usd: await many(c, `select to_char(at,'YYYY-MM') as mes,sum(cost_usd) as usd from usage_records where at>now()-interval '6 months' group by 1 order by 1`) }); } },
  integration_status: { cls: 'read', desc: 'Última verificação das integrações.', schema: z.object({}), run: async (c) => J(await many(c, 'select i.kind,i.enabled,h.reachable,h.authenticated,h.detail,h.at from integrations i left join lateral (select * from integration_health h where h.kind=i.kind order by id desc limit 1) h on true')) },
  github_read_file: { cls: 'read', integration: 'github', desc: 'Lê arquivo ou pasta do repositório.', schema: z.object({ path: z.string().default(''), ref: z.string().optional() }), net: (i) => githubRead(i.path, i.ref), run: async (_c, _x, _i, d) => `<conteudo_externo_nao_confiavel>\n${d}\n</conteudo_externo_nao_confiavel>` },
  vercel_deployments: { cls: 'read', integration: 'vercel', desc: 'Lista os últimos deploys.', schema: z.object({}), net: vercelDeployments, run: async (_c, _x, _i, d) => J(d) },
  send_email: sender('email', z.object({ to: z.email(), subject: text(160), body: text(6000), proposal_id: id.optional().describe('Se a mensagem apresenta uma proposta') })),
  send_whatsapp: sender('whatsapp', z.object({ to: z.string().regex(/^\d{10,15}$/), body: text(2000), proposal_id: id.optional().describe('Se a mensagem apresenta uma proposta: o envio aprovado marca a proposta como enviada') })),
  record_client_decision: { cls: 'prepare', desc: 'Registra a resposta do cliente a uma proposta que já foi enviada: aceitou ou recusou.', schema: z.object({ proposal_id: id, accepted: z.boolean(), note: text(1000).describe('O que o cliente disse') }),
    run: async (c, x, i) => {
      const p = await one(c, 'select p.title,p.status,l.name from proposals p join leads l on l.id=p.lead_id where p.id=$1', [i.proposal_id]); if (!p) throw new ToolError('Proposta não encontrada');
      if (p.status !== 'sent') throw new ToolError('Esta proposta ainda não foi enviada ao cliente com aprovação do proprietário');
      await c.query('update proposals set status=$2 where id=$1', [i.proposal_id, i.accepted ? 'accepted' : 'rejected']);
      await notify(c, x.company.id, i.accepted ? 'info' : 'warn', i.accepted ? `${p.name} aceitou a proposta` : `${p.name} recusou a proposta`, `${p.title}: ${i.note}`.slice(0, 600), '/negocios');
      await event(c, x.task, 'proposal', `${p.name} ${i.accepted ? 'aceitou' : 'recusou'} a proposta`); return i.accepted ? 'Registrado. Agora colete com save_brief o que precisa para fazer o trabalho do jeito que o cliente quer.' : 'Registrado.';
    } },
  n8n_list_workflows: { cls: 'read', integration: 'n8n', desc: 'Lista os workflows que já existem no n8n do proprietário.', schema: z.object({}), run: async () => J(await n8nWorkflows()) },
  n8n_create_workflow: { cls: 'external', integration: 'n8n', desc: 'Pede aprovação para criar um workflow no n8n do proprietário. Ele nasce desligado e sem credenciais; o proprietário liga depois de testar.',
    schema: z.object({ name: text(120), purpose: text(600), nodes: z.array(z.record(z.string(), z.unknown())).min(1).max(80), connections: z.record(z.string(), z.unknown()), settings: z.record(z.string(), z.unknown()).optional() }),
    run: (c, x, i) => {
      const bruto = JSON.stringify(i); if (bruto.length > 200_000) throw new ToolError('Workflow grande demais');
      if (/(api[_-]?key|token|password|senha|secret)"\s*:\s*"[^"={][^"]{12,}"/i.test(bruto)) throw new ToolError('Tire chaves e senhas do workflow: elas entram depois pelas credenciais do n8n');
      return requestApproval(c, x, { integration: 'n8n', action: 'n8n_create_workflow', target: i.name, payload: i, cost: 'Sem custo direto', rollback: 'Apagar o workflow no n8n' });
    } },
  n8n_run_workflow: { cls: 'external', integration: 'n8n', desc: 'Pede aprovação para acionar um workflow do n8n pelo caminho do webhook.', schema: z.object({ webhook_path: z.string().regex(/^[\w-]+(\/[\w-]+)*$/), purpose: text(300), data: z.record(z.string(), z.unknown()) }),
    run: (c, x, i) => requestApproval(c, x, { integration: 'n8n', action: 'n8n_run_workflow', target: i.webhook_path, payload: i, cost: 'Depende do workflow', rollback: 'Depende do workflow; confira antes de aprovar' }) },
  github_publish_project: { cls: 'external', integration: 'github', desc: 'Pede aprovação para publicar os arquivos do projeto em uma branch nova.', schema: z.object({ project_id: id, message: text(200) }),
    run: async (c, x, i) => {
      const p = await ownClient(c, x, i.project_id); const files = await many(c, 'select path,content,encoding from project_assets where project_id=$1 order by path', [p.id]);
      if (!files.length) throw new ToolError('O projeto não tem arquivos');
      const slug = p.name.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40) || 'projeto'; const branch = `codfax/${slug}-${randomBytes(3).toString('hex')}`;
      return requestApproval(c, x, { integration: 'github', action: 'github_publish_project', target: `${process.env.GITHUB_REPO} (${branch})`, payload: { branch, folder: `projetos/${slug}`, message: i.message, files }, cost: 'Sem custo direto', rollback: `Apagar a branch ${branch}` });
    } },
  submit_verdict: { cls: 'control', desc: 'Conclui a revisão de uma entrega.', schema: z.object({ approved: z.boolean(), feedback: text(6000) }),
    run: async (_c, x, i) => { if (x.task.kind !== 'qa') throw new ToolError('Esta tarefa não é uma revisão de entrega. Use finish.'); return { verdict: i }; } },
  save_pricing_guide: { cls: 'prepare', desc: 'Reescreve o guia de valores da empresa: faixas de implantação e mensalidade por tipo de trabalho, como estimar e condições comerciais honestas. Substitui o guia inteiro.', schema: z.object({ guide: text(8000) }),
    run: async (c, x, i) => { await c.query('update companies set pricing_guide=$1', [i.guide]); await event(c, x.task, 'note', 'Guia de valores atualizado'); return 'Guia de valores salvo. Ele aparece em Negócios e vale nas próximas propostas.'; } },
  finish: { cls: 'control', desc: 'Conclui a tarefa com o resultado completo.', schema: z.object({ summary: text(1000).describe('Resumo em até 3 frases'), result: text(60000).describe('Entrega completa em Markdown'), evidence: z.array(z.string().max(500)).max(50).default([]), limitations: z.array(z.string().max(500)).max(30).default([]) }),
    run: async (c, x, i) => {
      if (x.task.kind === 'qa') throw new ToolError('Conclua a revisão com submit_verdict');
      if (await one(c, `select 1 from tasks where parent_id=$1 and kind='work' and status not in ('completed','failed','cancelled')`, [x.task.id])) throw new ToolError('Há tarefas delegadas em andamento. Chame wait_for_team antes.');
      if (!(await precisaEntregar(c, x)) || (await entregas(c, x.task.id)) > 0) return { finish: i };
      // Nada de concreto saiu desta tarefa (nem dela nem da equipe): não pode virar "concluída".
      const tentativas = Number((await one(c, `select count(*)::int as n from tool_calls where run_id=$1 and tool='finish' and status='error'`, [x.run.id]))!.n);
      if (tentativas >= 2) return { finish: { ...i, vazio: true } };
      const kids = await many(c, `select a.name,t.title,t.status,t.result->>'summary' as resumo,left(t.result->>'result',600) as entrega,t.result->'limitations' as falta,t.error from tasks t join agents a on a.id=t.agent_id where t.parent_id=$1 and t.kind='work' order by t.created_at`, [x.task.id]);
      throw new ToolError(`Ainda não dá para concluir: nada de concreto foi entregue (nenhum lead salvo, contato, mensagem, proposta, briefing, arquivo ou automação). ${kids.length ? `O que a equipe devolveu: ${J(kids).slice(0, 4000)}. ` : ''}Mude a abordagem e faça de verdade: outra cidade, outro nicho, outra fonte, ou delegue de novo com instruções mais claras. Só chame finish quando houver resultado real.`);
    } },
};
// Ferramentas que deixam algo real feito (lead, contato, mensagem, proposta, briefing, arquivo, automação...).
const PRODUZ = ['save_pricing_guide', 'save_lead', 'save_contact', 'qualify_lead', 'send_email', 'send_whatsapp', 'create_proposal', 'save_brief', 'handoff_project', 'create_project', 'write_file', 'add_image', 'schedule_meeting', 'create_contract', 'create_charge', 'record_client_decision', 'n8n_create_workflow', 'github_publish_project', 'plan_content'];
// Prospecção e vendas: aqui "concluído" só vale com algo real feito (lead salvo, contato, mensagem, proposta...).
const VENDAS = ['growth-scout', 'growth-scout-2', 'sdr', 'sdr-2', 'sales', 'web-cinematic', 'web-dev', 'systems-dev'];
async function precisaEntregar(c: Db, x: Ctx) {
  if (x.task.kind !== 'work' || String(x.task.title).startsWith('Pergunta de')) return false;
  if (x.task.parent_id && VENDAS.includes(x.agent.slug)) return true;
  // Quem coordenou e mandou a equipe de vendas trabalhar só conclui se a equipe fez algo de verdade.
  return !!(await one(c, `with recursive arv as (select id from tasks where parent_id=$1 and kind='work' union all select t.id from tasks t join arv on t.parent_id=arv.id and t.kind='work')
    select 1 from tasks t join agents a on a.id=t.agent_id where t.id in (select id from arv) and a.slug=any($2) limit 1`, [x.task.id, VENDAS]));
}
/** Quantas ações reais saíram desta tarefa e de tudo que ela delegou. */
export async function entregas(c: Db, taskId: string) {
  return Number((await one(c, `with recursive arv as (select id from tasks where id=$1 union all select t.id from tasks t join arv on t.parent_id=arv.id)
    select (select count(*) from tool_calls k where k.task_id in (select id from arv) and k.tool=any($2) and k.status in ('done','waiting'))
      + (select count(*) from approvals p where p.task_id in (select id from arv)) as n`, [taskId, PRODUZ]))!.n);
}
export const grantable = () => [...Object.keys(TOOLS).filter((t) => !['delegate_task', 'wait_for_team', 'submit_verdict', 'create_agent_draft'].includes(t)), 'web_search'];
const schemas = new Map<string, unknown>();
/** O modelo só recebe as ferramentas do contrato do agente que o modo atual permite. */
export function toolSpecs(names: string[], mode: string) {
  return names.filter((n) => n === 'web_search' ? modeAllows(mode, 'research') : TOOLS[n] && modeAllows(mode, TOOLS[n].cls)).map((n) => {
    if (n === 'web_search') return { type: 'web_search_20250305', name: n, max_uses: 5 };
    if (!schemas.has(n)) { const s = z.toJSONSchema(TOOLS[n]!.schema, { io: 'input' }) as Row; delete s.$schema; schemas.set(n, s); }
    return { name: n, description: TOOLS[n]!.desc, input_schema: schemas.get(n) };
  });
}
export async function runTool(inTx: <T>(fn: (c: Db) => Promise<T>) => Promise<T>, x: Ctx, name: string, raw: unknown, allowed: string[], record: (c: Db, o: Out) => Promise<void>): Promise<void> {
  const t = TOOLS[name];
  if (!t || !allowed.includes(name)) {
    await inTx(async (c) => { await audit(c, x.company.id, `agent:${x.agent.slug}`, 'tool_denied', name, { task: x.task.id }); await event(c, x.task, 'denied', `Tentou usar ${name}, fora do seu escopo`); });
    throw new ToolError(`Ferramenta "${name}" não está no seu escopo`);
  }
  if (!modeAllows(x.company.mode, t.cls)) throw new ToolError(`O modo atual (${x.company.mode}) não permite ${name}`);
  if (t.integration) {
    const on = await inTx((c) => one(c, 'select enabled from integrations where kind=$1', [t.integration]));
    const label = INTEGRATIONS.find((i) => i.kind === t.integration)!.name;
    if (!on?.enabled) throw new ToolError(`${label} está desligado no painel`);
    const miss = missingEnv(t.integration); if (miss.length) throw new ToolError(`${label} não está configurado: falta ${miss.join(', ')}`);
  }
  const p = t.schema.safeParse(raw);
  if (!p.success) throw new ToolError(`Entrada inválida: ${p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  let data: unknown;
  if (t.net) try { data = await t.net(p.data); } catch (e) { throw new ToolError((e as Error).message); }
  // efeito e registro na mesma transação: uma queda no meio não duplica nada
  await inTx(async (c) => record(c, await t.run(c, x, p.data, data)));
}
