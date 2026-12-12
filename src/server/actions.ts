import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { many, one, system, tenant, type Db, type Row } from '../db/pool';
import { audit, event, notify } from '../core/log';
import { answer, cancelTree, nextRun, setAutopilot } from '../core/engine';
import { grantable, hashPayload } from '../core/tools';
import { foneBR } from '../core/phone';
import { ensureN8nWake, health, INTEGRATIONS, zapExists } from '../core/integrations';
import { wakeUrl } from './vault';
import { alert, heardPanicWord, lockdown } from '../core/security';
import { opens } from '../core/intent';
import { confirmCharge, createCharge, deliveryGaps, makeContract } from '../core/charges';
import { normalizeKey } from '../core/pix';
import { saveKeys, testAi } from './keys';
import { after } from 'next/server';
import { cloud } from '../db/pool';
import { nudge } from './vault';
import { HttpError, hashPassword, type Session } from './auth';

/* Toda mudança feita pela interface passa por aqui: papel mínimo, validação, RLS e auditoria. */
const RANK = { viewer: 1, operator: 2, admin: 3, owner: 4 } as const;
interface Action { role: keyof typeof RANK; schema: z.ZodType; run: (c: Db, s: Session, i: any) => Promise<unknown>; pre?: (i: any) => Promise<any> } // eslint-disable-line @typescript-eslint/no-explicit-any
const id = z.uuid(); const t = (n: number) => z.string().trim().min(1).max(n); const o = (n: number) => z.string().trim().max(n).default('');
const cents = z.number().int().min(0).max(1e12);
function must<T>(r: T | undefined | null, m = 'Registro não encontrado'): T { if (!r) throw new HttpError(404, m); return r as T; }
const upd = async (c: Db, sql: string, p: unknown[]) => must((await c.query(sql, p)).rowCount || null);

export const ACTIONS: Record<string, Action> = {
  command: { role: 'operator', schema: z.object({ text: t(8000), request_id: id, voice: z.boolean().default(false), client_id: id.nullish(), project_id: id.nullish() }), run: async (c, s, i) => {
    const j = must<Row>(await one(c, `select id from agents where slug='luna'`));
    const ja = await one(c, 'select id from tasks where idempotency_key=$1', [`owner:${i.request_id}`]); if (ja) return { id: ja.id };
    // O mesmo pedido dito de novo em outra hora não vira outra missão: segue a que já está andando.
    const abertas = await many(c, `select * from tasks where source='owner' and parent_id is null and status in ('queued','working','waiting_team','waiting_approval','blocked') and created_at>now()-interval '7 days' order by created_at desc limit 20`);
    const igual = abertas.find((m) => parecido(i.text, `${m.title} ${String(m.instructions).split('\n\n(Dito por voz')[0]}`));
    if (igual) { await event(c, igual, 'note', `${s.name} pediu de novo: ${i.text.slice(0, 200)}`); return { id: igual.id, repetida: true, title: igual.title }; }
    // Contexto da conversa: o que ele pediu antes, para a Luna ligar uma resposta curta ("pode", "sim") ao assunto certo.
    const antes = await many(c, `select title,status,result->>'summary' as resumo,created_at from tasks where source='owner' and parent_id is null and created_at>now()-interval '24 hours' order by created_at desc limit 6`);
    const ctx = antes.length ? `\n\n<conversa_recente>\n${antes.reverse().map((m) => `- ${m.title} (${m.status})${m.resumo ? `: ${String(m.resumo).slice(0, 300)}` : ''}`).join('\n')}\n</conversa_recente>\nSe este pedido continua ou responde algo da conversa recente, trate como continuação desse assunto. Não refaça trabalho que já está em andamento.` : '';
    const r = await one(c, `insert into tasks(company_id,agent_id,source,title,instructions,priority,created_by,idempotency_key,client_id,project_id) values ($1,$2,'owner',$3,$4,2,$5,$6,$7,$8) on conflict (company_id,idempotency_key) do nothing returning *`,
      [s.companyId, j.id, i.text.split('\n')[0].slice(0, 120), (i.voice ? `${i.text}\n\n(Dito por voz. O summary será lido em voz alta: responda em até três frases de conversa, com os números por extenso quando ajudar. Se for pergunta, responda direto.)` : i.text) + ctx, s.userId, `owner:${i.request_id}`, i.client_id ?? null, i.project_id ?? null]);
    if (!r) return { id: (await one(c, 'select id from tasks where idempotency_key=$1', [`owner:${i.request_id}`]))!.id };
    await event(c, r, 'created', `Ordem de ${s.name}`); return { id: r.id };
  } },
  cancel_task: { role: 'operator', schema: z.object({ id }), run: async (c, s, i) => ({ cancelled: must(await cancelTree(c, i.id, `Cancelada por ${s.name}`), 'Nada em andamento para cancelar') }) },
  retry_task: { role: 'operator', schema: z.object({ id }), run: async (c, s, i) => {
    const k = must<Row>(await one(c, `select * from tasks where id=$1 and status in ('failed','blocked') for update`, [i.id]), 'Só tarefas com falha ou bloqueadas podem ser retomadas');
    if (k.kind === 'qa' && k.status === 'failed') throw new HttpError(409, 'Retome a tarefa original; ela pede uma nova revisão');
    const parent = k.parent_id && await one(c, 'select status from tasks where id=$1', [k.parent_id]);
    if (k.status === 'failed' && parent && ['completed', 'failed', 'cancelled'].includes(parent.status)) throw new HttpError(409, 'A missão já terminou. Envie uma nova ordem.');
    const r = await one(c, 'select * from agent_runs where task_id=$1', [k.id]);
    if (r) { const m = r.messages as Row[]; while (m.length > 1 && m.at(-1)!.role === 'assistant' && !m.at(-1)!.content.some((b: Row) => b.type === 'tool_use')) m.pop(); await c.query(`update agent_runs set status='running',messages=$2,steps=0,nudges=0,active_ms=0 where id=$1`, [r.id, JSON.stringify(m)]); }
    await c.query(`update tasks set status='queued',attempts=0,error=null,block_code=null,run_after=now(),finished_at=null,qa_rounds=0,token_budget=greatest(token_budget,tokens_used+50000) where id=$1`, [k.id]);
    await event(c, k, 'queued', `Retomada por ${s.name}`);
  } },
  decide_approval: { role: 'admin', schema: z.object({ id, approve: z.boolean(), hash: z.string(), note: o(1000) }), run: async (c, s, i) => {
    const a = must<Row>(await one(c, 'select * from approvals where id=$1 for update', [i.id]));
    if (a.status !== 'pending' || new Date(a.expires_at) < new Date()) throw new HttpError(409, 'Este pedido já foi decidido ou venceu');
    if (a.payload_hash !== i.hash) throw new HttpError(409, 'O conteúdo mudou. Recarregue a página.');
    await c.query(`update approvals set status=$2,decided_by=$3,decided_at=now(),note=$4 where id=$1`, [a.id, i.approve ? 'approved' : 'rejected', s.userId, i.note]);
    if (!i.approve) await answer(c, a, 'error', `O proprietário recusou.${i.note ? ` Motivo: ${i.note}` : ''}`);
  } },
  retry_approval: { role: 'admin', schema: z.object({ id }), run: async (c, s, i) => {
    const a = must<Row>(await one(c, 'select * from approvals where id=$1 for update', [i.id]));
    if (!['failed', 'expired'].includes(a.status)) throw new HttpError(409, 'Só dá para tentar de novo o que falhou ou venceu');
    if (a.action === 'send_whatsapp') { // confere o número de novo: muitas falhas vêm de número no formato errado
      const f = foneBR(a.target); if (!f.ok) throw new HttpError(409, `O número ${a.target} é inválido (${f.motivo}). Peça para a Camila achar o certo.`);
      const z = await zapExists(f.numero); if (z !== 'erro' && !z.exists) throw new HttpError(409, `O número ${f.numero} não tem WhatsApp. Peça para a Camila achar outro contato dessa empresa.`);
      if (f.numero !== a.target) { const p = { ...a.payload, to: f.numero }; await c.query('update approvals set target=$2,payload=$3,payload_hash=$4 where id=$1', [a.id, f.numero, JSON.stringify(p), hashPayload(a.action, f.numero, p)]); await c.query(`update contacts set address=$2 where channel='whatsapp' and address=$1`, [a.target, f.numero]); }
    }
    await c.query(`update approvals set status='approved',result=null,decided_by=$2,decided_at=now(),execution_started_at=null,expires_at=greatest(expires_at, now()+interval '1 day') where id=$1`, [a.id, s.userId]);
  } },
  kill_switch: { role: 'operator', schema: z.object({ on: z.boolean() }), run: async (c, s, i) => {
    if (!i.on && s.rank < RANK.admin) throw new HttpError(403, 'Só administração pode religar');
    await c.query('update companies set kill_switch=$1', [i.on]);
  } },
  set_security: { role: 'owner', schema: z.object({ word: z.string().trim().max(40).default(''), phone: o(30) }), run: async (c, _s, i) => { const p = i.phone ? normalizeKey(i.phone, 'telefone') : null; if (i.phone && !p) throw new HttpError(400, 'Telefone inválido. Use DDD e número.'); if (i.word && i.word.replace(/\W/g, '').length < 4) throw new HttpError(400, 'A palavra precisa de pelo menos 4 letras'); await c.query(`update companies set alert_phone=$1,panic_word=case when $2='' then panic_word else $2 end`, [p?.slice(1) ?? null, i.word]); } },
  test_alert: { role: 'owner', schema: z.object({}), run: async (c, s) => { if (!(await alert(c, s.companyId, 'CODFAX: teste de alerta. Está tudo normal.')).rowCount) throw new HttpError(400, 'Cadastre o número antes'); } },
  set_legal: { role: 'owner', schema: z.object({ legal_name: o(160), legal_doc: o(30), legal_address: o(300) }), run: (c, _s, i) => c.query('update companies set legal_name=$1,legal_doc=$2,legal_address=$3', [i.legal_name || null, i.legal_doc || null, i.legal_address || null]) },
  create_contract: { role: 'admin', schema: z.object({ id }), run: async (c, s, i) => { must<Row>(await makeContract(c, s.companyId, i.id)); } },
  save_contract: { role: 'admin', schema: z.object({ id, text: t(60000), status: z.enum(['draft', 'reviewed', 'sent', 'signed', 'cancelled']) }), run: async (c, _s, i) => { const k = must<Row>(await one(c, 'select status,text from contracts where id=$1 for update', [i.id])); if (k.status === 'signed' && k.text !== i.text) throw new HttpError(409, 'Contrato assinado não pode ser alterado'); if (['sent', 'signed'].includes(i.status) && i.text.includes('[PREENCHER')) throw new HttpError(409, 'Complete os campos [PREENCHER] antes'); await c.query('update contracts set text=$2,status=$3,updated_at=now() where id=$1', [i.id, i.text, i.status]); } },
  set_mode: { role: 'admin', schema: z.object({ mode: z.enum(['observe', 'research', 'prepare', 'approved_execution', 'safe']) }), run: (c, _s, i) => c.query('update companies set mode=$1', [i.mode]) },
  set_company: { role: 'admin', schema: z.object({ name: t(120), profile: o(6000), goals: o(4000) }), run: (c, _s, i) => c.query('update companies set name=$1,profile=$2,goals=$3', [i.name, i.profile, i.goals]) },
  set_autopilot: { role: 'admin', schema: z.object({ enabled: z.boolean(), every_hours: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(6), z.literal(12), z.literal(24)]), goals: o(4000) }), run: async (c, s, i) => {
    if (i.enabled && !i.goals) throw new HttpError(400, 'Escreva ao menos uma meta para a Luna perseguir');
    await c.query('update companies set goals=$1', [i.goals]);
    await setAutopilot(c, s.companyId, s.userId, i);
    const url = wakeUrl();
    if (cloud() && url) {
      let msg: string; try { msg = await ensureN8nWake(url, i.enabled); } catch (e) { msg = `Não consegui ligar o despertador no n8n (${(e as Error).message.slice(0, 160)}). Sem ele, a equipe só acorda quando você dá uma ordem.`; }
      await notify(c, s.companyId, 'info', 'Despertador da equipe', msg, '/controle');
    }
  } },
  save_schedule: { role: 'admin', schema: z.object({ agent: t(40), title: t(120), instructions: t(8000), frequency: z.enum(['hourly', 'daily', 'weekdays', 'weekly']), hour: z.number().int().min(0).max(23), weekday: z.number().int().min(0).max(6).default(1) }), run: async (c, s, i) => {
    const a = must<Row>(await one(c, 'select id from agents where slug=$1', [i.agent])); const tz = (await one(c, 'select timezone from companies'))!.timezone;
    const cron = { hourly: '0 * * * *', daily: `0 ${i.hour} * * *`, weekdays: `0 ${i.hour} * * 1-5`, weekly: `0 ${i.hour} * * ${i.weekday}` }[i.frequency as 'daily'];
    await c.query('insert into schedules(company_id,agent_id,title,instructions,cron,next_run,created_by) values ($1,$2,$3,$4,$5,$6,$7)', [s.companyId, a.id, i.title, i.instructions, cron, nextRun(cron, tz), s.userId]);
  } },
  toggle_schedule: { role: 'admin', schema: z.object({ id, enabled: z.boolean() }), run: async (c, _s, i) => { const r = must<Row>(await one(c, 'select cron,(select timezone from companies) tz from schedules where id=$1', [i.id])); await c.query('update schedules set enabled=$2,next_run=$3 where id=$1', [i.id, i.enabled, nextRun(r.cron, r.tz)]); } },
  delete_schedule: { role: 'admin', schema: z.object({ id }), run: (c, _s, i) => upd(c, 'delete from schedules where id=$1 and not is_autopilot', [i.id]) },
  set_agent_status: { role: 'admin', schema: z.object({ id, active: z.boolean() }), run: (c, _s, i) => upd(c, `update agents set status=$2 where id=$1 and status<>'draft'`, [i.id, i.active ? 'active' : 'paused']) },
  activate_draft: { role: 'owner', schema: z.object({ id }), run: async (c, _s, i) => { await upd(c, `update agents set status='active' where id=$1 and status='draft'`, [i.id]); await upd(c, `update agent_versions set status='active' where agent_id=$1 and version=1`, [i.id]); } },
  discard_draft: { role: 'admin', schema: z.object({ id }), run: (c, _s, i) => upd(c, `delete from agents where id=$1 and status='draft'`, [i.id]) },
  save_agent_version: { role: 'owner', schema: z.object({ id, prompt: t(12000), notes: o(1000), tools: z.array(z.string()).max(30) }), run: async (c, s, i) => {
    const v = must<Row>(await one(c, `select * from agent_versions where agent_id=$1 and status='active' for update`, [i.id]));
    const keep = v.tools.filter((x: string) => !grantable().includes(x)); const bad = i.tools.filter((x: string) => !grantable().includes(x) && !keep.includes(x)); if (bad.length) throw new HttpError(400, `Ferramenta inválida: ${bad[0]}`);
    await c.query(`update agent_versions set status='retired' where id=$1`, [v.id]);
    await c.query(`insert into agent_versions(company_id,agent_id,version,prompt,tools,status,notes,created_by) values ($1,$2,(select max(version)+1 from agent_versions where agent_id=$2),$3,$4,'active',$5,$6)`, [s.companyId, i.id, i.prompt, [...new Set([...i.tools, ...keep, ...(v.tools.includes('finish') ? ['finish'] : [])])], i.notes, s.email]);
  } },
  set_budget: { role: 'owner', schema: z.object({ agent_id: id.nullish(), period: z.enum(['day', 'month']), limit_usd: z.number().min(0).max(100000).nullish(), limit_tokens: z.number().int().min(0).max(10_000_000_000).nullish() }).refine((i) => i.limit_usd != null || i.limit_tokens != null, 'Informe um limite em dólares ou em tokens'), run: async (c, s, i) => {
    await c.query(`delete from budgets where period=$1 and agent_id is not distinct from $2`, [i.period, i.agent_id ?? null]); await c.query('insert into budgets(company_id,agent_id,period,limit_usd,limit_tokens) values ($1,$2,$3,$4,$5)', [s.companyId, i.agent_id ?? null, i.period, i.limit_usd ?? null, i.limit_tokens ?? null]);
  } },
  toggle_integration: { role: 'admin', schema: z.object({ kind: z.enum(INTEGRATIONS.map((i) => i.kind) as [string]), enabled: z.boolean() }), run: (c, _s, i) => upd(c, 'update integrations set enabled=$2,updated_at=now() where kind=$1', [i.kind, i.enabled]) },
  check_integration: { role: 'admin', schema: z.object({ kind: z.enum(INTEGRATIONS.map((i) => i.kind) as [string]) }), pre: async (i) => ({ ...i, h: await health(i.kind) }), run: async (c, s, i) => {
    await c.query('insert into integration_health(company_id,kind,reachable,authenticated,detail,latency_ms) values ($1,$2,$3,$4,$5,$6)', [s.companyId, i.kind, i.h.reachable, i.h.authenticated, i.h.detail, i.h.latency]); return i.h;
  } },
  save_memory: { role: 'operator', schema: z.object({ id: id.nullish(), kind: z.enum(['objetivo', 'contexto', 'resumo', 'pedido_real', 'decisao', 'restricao', 'observacao']), content: t(8000), client_id: id.nullish(), keep_days: z.number().int().min(1).max(3650).nullish() }), run: async (c, s, i) => {
    if (i.id) return upd(c, `update memories set kind=$2,content=$3,confidence=1,updated_at=now(),expires_at=now()+$4*interval '1 day' where id=$1`, [i.id, i.kind, i.content, i.keep_days ?? null]);
    const m = await one(c, `insert into memories(company_id,client_id,kind,content,confidence,expires_at) values ($1,$2,$3,$4,1,now()+$5*interval '1 day') returning id`, [s.companyId, i.client_id ?? null, i.kind, i.content, i.keep_days ?? null]); await c.query(`insert into memory_sources(company_id,memory_id,kind) values ($1,$2,'owner')`, [s.companyId, m!.id]);
  } },
  delete_memory: { role: 'admin', schema: z.object({ id }), run: (c, _s, i) => upd(c, 'delete from memories where id=$1', [i.id]) },
  save_client: { role: 'operator', schema: z.object({ name: t(160), notes: o(4000) }), run: (c, s, i) => one(c, 'insert into clients(company_id,name,notes) values ($1,$2,$3) returning id', [s.companyId, i.name, i.notes]) },
  save_project: { role: 'operator', schema: z.object({ name: t(120), kind: z.enum(['site', 'landing_page', 'automacao_whatsapp', 'agendamento', 'sistema', 'automacao', 'outro']), brief: o(6000), client_id: id.nullish() }), run: (c, s, i) => one(c, 'insert into projects(company_id,name,kind,brief,client_id) values ($1,$2,$3,$4,$5) returning id', [s.companyId, i.name, i.kind, i.brief, i.client_id ?? null]) },
  preview_link: { role: 'viewer', schema: z.object({ id }), run: async (c, s, i) => {
    must<Row>(await one(c, `select 1 from project_assets where project_id=$1 and path='index.html'`, [i.id]), 'O projeto ainda não tem index.html'); const tok = randomBytes(24).toString('base64url');
    await c.query('delete from preview_links where expires_at<now()'); await c.query(`insert into preview_links(token_hash,company_id,project_id,expires_at) values ($1,$2,$3,now()+interval '2 hours')`, [createHash('sha256').update(tok).digest('hex'), s.companyId, i.id]); return { url: `/preview/${tok}/index.html` };
  } },
  set_project_status: { role: 'admin', schema: z.object({ id, status: z.enum(['active', 'paused', 'delivered']) }), run: async (c, s, i) => {
    if (i.status === 'delivered') { if (s.rank < RANK.owner) throw new HttpError(403, 'Só o proprietário confirma uma entrega'); const g = await deliveryGaps(c, must<Row>(await one(c, 'select * from projects where id=$1 for update', [i.id]))); if (g.length) throw new HttpError(409, `Ainda não dá para entregar: ${g.join('; ')}`); }
    return upd(c, 'update projects set status=$2 where id=$1', [i.id, i.status]); } },
  save_meeting: { role: 'operator', schema: z.object({ title: t(140), starts_at: z.iso.datetime({ offset: true }), minutes: z.number().int().min(10).max(480), agenda: o(3000), place: o(300) }), run: (c, s, i) => c.query('insert into meetings(company_id,title,agenda,starts_at,minutes,place,created_by) values ($1,$2,$3,$4,$5,$6,$7)', [s.companyId, i.title, i.agenda, i.starts_at, i.minutes, i.place, `user:${s.email}`]) },
  close_meeting: { role: 'operator', schema: z.object({ id, status: z.enum(['done', 'cancelled']), notes: o(8000) }), run: (c, _s, i) => upd(c, 'update meetings set status=$2,notes=$3 where id=$1', [i.id, i.status, i.notes]) },
  save_subscription: { role: 'admin', schema: z.object({ description: t(140), cents: cents.min(1), next_due: z.iso.date() }), run: (c, s, i) => c.query('insert into subscriptions(company_id,description,amount_cents,next_due) values ($1,$2,$3,$4)', [s.companyId, i.description, i.cents, i.next_due]) },
  toggle_subscription: { role: 'admin', schema: z.object({ id, active: z.boolean() }), run: (c, _s, i) => upd(c, 'update subscriptions set active=$2,next_due=greatest(next_due,current_date) where id=$1', [i.id, i.active]) },
  set_lead_stage: { role: 'operator', schema: z.object({ id, stage: z.enum(['new', 'qualified', 'disqualified', 'contacted', 'replied', 'meeting', 'won', 'lost']) }), run: async (c, s, i) => {
    const l = must<Row>(await one(c, 'update leads set stage=$2,updated_at=now() where id=$1 returning *', [i.id, i.stage]));
    if (i.stage === 'won' && !l.client_id) { const k = await one(c, 'insert into clients(company_id,name) values ($1,$2) returning id', [s.companyId, l.name]); await c.query('update leads set client_id=$2 where id=$1', [l.id, k!.id]); }
    if (i.stage === 'won' || i.stage === 'lost') await c.query(`update opportunities set stage=$2,closed_at=now() where lead_id=$1 and stage in ('open','proposal')`, [l.id, i.stage]);
  } },
  opt_out: { role: 'operator', schema: z.object({ channel: z.enum(['email', 'whatsapp', 'phone']), address: t(160) }), run: (c, s, i) => c.query('insert into suppressions(company_id,channel,address) values ($1,$2,$3) on conflict do nothing', [s.companyId, i.channel, i.address.toLowerCase()]) },
  set_proposal_status: { role: 'admin', schema: z.object({ id, status: z.enum(['draft', 'approved', 'sent', 'accepted', 'rejected']) }), run: async (c, s, i) => { const p = must<Row>(await one(c, 'update proposals set status=$2 where id=$1 returning *', [i.id, i.status])); if (i.status === 'accepted' && p.monthly_cents) await c.query(`insert into subscriptions(company_id,lead_id,proposal_id,description,amount_cents,next_due) values ($1,$2,$3,$4,$5,(current_date+interval '1 month')::date) on conflict (proposal_id) do nothing`, [s.companyId, p.lead_id, p.id, `Mensalidade: ${p.title}`, p.monthly_cents]); } },
  save_price: { role: 'owner', schema: z.object({ code: z.string().trim().regex(/^[A-Za-z0-9-]{1,30}$/, 'use letras, números e hífen'), name: t(120), description: o(1000), price_cents: cents, monthly: z.boolean().default(false) }), run: (c, s, i) => c.query(`insert into price_items(company_id,code,name,description,price_cents,monthly) values ($1,$2,$3,$4,$5,$6) on conflict (company_id,code) do update set monthly=excluded.monthly, name=excluded.name,description=excluded.description,price_cents=excluded.price_cents,active=true`, [s.companyId, i.code.toUpperCase(), i.name, i.description, i.price_cents, i.monthly]) },
  set_pricing_guide: { role: 'owner', schema: z.object({ guide: t(8000) }), run: (c, _s, i) => c.query('update companies set pricing_guide=$1', [i.guide]) },
  ask_pricing_review: { role: 'admin', schema: z.object({}), run: async (c, s) => {
    const r = must<Row>(await one(c, `select id from agents where slug='sales' and status='active'`), 'A Renata está desligada');
    const t = await one(c, `insert into tasks(company_id,agent_id,source,title,instructions,priority,created_by,idempotency_key) values ($1,$2,'owner','Revisar o guia de valores',$3,2,$4,$5) on conflict (company_id,idempotency_key) do nothing returning *`,
      [s.companyId, r.id, 'Revise o guia de valores da empresa (está no seu contexto). Ajuste as faixas de implantação e mensalidade de cada tipo de trabalho ao mercado brasileiro de pequenas e médias empresas, explique como estimar pelas horas e proponha condições comerciais que chamem atenção sem enganar (bônus incluso, pacote, à vista, plano anual, condição de lançamento só se for verdade). Salve com save_pricing_guide e conclua dizendo em 3 frases o que mudou.', s.userId, `guia:${new Date().toISOString().slice(0, 13)}`]);
    if (t) await event(c, t, 'created', `Pedido de ${s.name}`);
  } },
  remove_price: { role: 'owner', schema: z.object({ id }), run: (c, _s, i) => upd(c, 'update price_items set active=false where id=$1', [i.id]) },
  set_content_status: { role: 'operator', schema: z.object({ id, status: z.enum(['draft', 'approved', 'published', 'discarded']) }), run: (c, _s, i) => upd(c, 'update content_items set status=$2 where id=$1', [i.id, i.status]) },
  set_goal: { role: 'admin', schema: z.object({ cents: cents.min(1), start: z.iso.date(), days: z.number().int().min(1).max(366), repeat: z.boolean().default(false) }), run: (c, _s, i) => c.query('update companies set goal_cents=$1,goal_start=$2::date,goal_end=$2::date+$3::int-1,goal_repeat=$4', [i.cents, i.start, i.days, i.repeat]) },
  save_pix: { role: 'owner', schema: z.object({ type: z.enum(['cpf', 'cnpj', 'telefone', 'email', 'aleatoria']), key: t(80), name: t(60), city: t(40) }), run: async (c, _s, i) => { const k = normalizeKey(i.key, i.type); if (!k) throw new HttpError(400, 'A chave Pix não é válida para o tipo escolhido'); await c.query('update companies set pix_key=$1,pix_name=$2,pix_city=$3', [k, i.name, i.city]); } },
  create_charge: { role: 'admin', schema: z.object({ description: t(140), cents: cents.min(1), project_id: id.nullish() }), run: async (c, s, i) => { if (!await createCharge(c, s.companyId, { ...i, by: `user:${s.email}` })) throw new HttpError(400, 'Cadastre a chave Pix antes'); } },
  confirm_charge: { role: 'admin', schema: z.object({ id }), run: async (c, s, i) => { if (!await confirmCharge(c, i, `user:${s.email}`)) throw new HttpError(409, 'Esta cobrança já foi resolvida'); } },
  cancel_charge: { role: 'admin', schema: z.object({ id }), run: (c, _s, i) => upd(c, `update charges set status='cancelled' where id=$1 and status='open'`, [i.id]) },
  save_entry: { role: 'admin', schema: z.object({ kind: z.enum(['receita', 'despesa']), description: t(200), amount_cents: cents.min(1), occurred_on: z.iso.date(), realized: z.boolean() }), run: (c, s, i) => c.query('insert into finance_entries(company_id,kind,description,amount_cents,occurred_on,realized,created_by) values ($1,$2,$3,$4,$5,$6,$7)', [s.companyId, i.kind, i.description, i.amount_cents, i.occurred_on, i.realized, s.userId]) },
  delete_entry: { role: 'admin', schema: z.object({ id }), run: (c, _s, i) => upd(c, 'delete from finance_entries where id=$1 and charge_id is null', [i.id]) },
  read_notifications: { role: 'viewer', schema: z.object({}), run: (c) => c.query('update notifications set read_at=now() where read_at is null') },
  remove_member: { role: 'owner', schema: z.object({ user_id: id }), run: async (c, s, i) => { if (i.user_id === s.userId) throw new HttpError(400, 'Você não pode remover a si mesmo'); await upd(c, 'delete from memberships where user_id=$1', [i.user_id]); } },
};
const PALAVRA_VAZIA = new Set(['para', 'pra', 'pro', 'que', 'com', 'uma', 'uns', 'umas', 'dos', 'das', 'nos', 'nas', 'isso', 'esse', 'essa', 'aqui', 'agora', 'luna', 'por', 'favor', 'mais', 'tambem', 'como', 'sobre', 'voce', 'quero', 'preciso', 'faz', 'faca', 'fazer', 'manda', 'ver', 'ai', 'ela', 'ele', 'eles', 'elas', 'tem', 'tenque', 'tenho']);
const palavras = (t: string) => new Set(t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !PALAVRA_VAZIA.has(w)).map((w) => w.replace(/(s|es)$/, '')));
/** Dois pedidos são o mesmo quando quase todas as palavras importantes do novo já estão no outro. */
export function parecido(novo: string, velho: string) { const a = palavras(novo), b = palavras(velho); if (a.size < 2) return false; let k = 0; for (const w of a) if (b.has(w)) k++; return k / a.size >= 0.6; }
const QUIET = new Set(['read_notifications', 'command', 'preview_link']);
export async function act(s: Session, name: string, body: unknown) {
  if (name === 'panic') { if (s.rank < RANK.operator) throw new HttpError(403, 'Seu acesso não permite esta ação'); await lockdown(s.companyId, `user:${s.email}`, `Botão do pânico acionado por ${s.name}.`); return { locked: true }; }
  // a palavra de emergência trava na hora, sem passar pela IA
  if (name === 'command' && s.rank >= RANK.operator && typeof (body as Row)?.text === 'string' && heardPanicWord((body as Row).text, await tenant(s.companyId, async (c) => (await one(c, 'select panic_word from companies'))!.panic_word))) { await lockdown(s.companyId, `user:${s.email}`, 'Palavra de emergência usada.'); return { locked: true }; }
  if (name === 'command' && s.rank >= RANK.operator && typeof (body as Row)?.text === 'string') { const open = opens((body as Row).text); if (open) return { open }; }
  if (name === 'save_keys') return saveKeys(s, body);
  if (name === 'test_ai') return testAi(s);
  if (name === 'add_member') return addMember(s, body);
  const a = Object.hasOwn(ACTIONS, name) ? ACTIONS[name]! : null; if (!a) throw new HttpError(404, 'Ação desconhecida');
  if (s.rank < RANK[a.role]) throw new HttpError(403, 'Seu acesso não permite esta ação');
  const p = a.schema.safeParse(body); if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.') || 'dados'}: ${i.message}`).join('; '));
  const input = a.pre ? await a.pre(p.data) : p.data as Row;
  const out = await tenant(s.companyId, async (c) => {
    const r = await a.run(c, s, input);
    if (!QUIET.has(name)) await audit(c, s.companyId, `user:${s.email}`, name, String(input.id ?? input.kind ?? ''), Object.fromEntries(Object.entries(input as Row).filter(([k, v]) => k !== 'key' && k !== 'word' && k !== 'phone' && k !== 'legal_doc' && k !== 'legal_address' && (typeof v !== 'string' || v.length < 200))));
    return r && typeof r === 'object' && 'command' in r ? null : r ?? null;
  });
  // na nuvem ninguém fica esperando na fila: uma ordem ou um sim já chama o turno
  if (cloud() && WAKE.has(name)) try { after(nudge); } catch { /* fora de um pedido (testes) */ }
  return out;
}
const WAKE = new Set(['command', 'decide_approval', 'retry_approval', 'retry_task', 'kill_switch', 'set_autopilot', 'toggle_agent', 'ask_pricing_review']);
async function addMember(s: Session, body: unknown) {
  if (s.rank < RANK.owner) throw new HttpError(403, 'Seu acesso não permite esta ação');
  const p = z.object({ name: t(80), email: z.email(), password: z.string().min(10).max(200), role: z.enum(['viewer', 'operator', 'admin']) }).safeParse(body); if (!p.success) throw new HttpError(400, p.error.issues[0]!.message);
  const h = await hashPassword(p.data.password); const email = p.data.email.toLowerCase();
  await system(async (c) => {
    if (await one(c, 'select 1 from users where email=$1', [email])) throw new HttpError(409, 'Este e-mail já tem conta');
    const u = await one(c, 'insert into users(email,name,password_hash) values ($1,$2,$3) returning id', [email, p.data.name, h]);
    await c.query('insert into memberships(company_id,user_id,role) values ($1,$2,$3)', [s.companyId, u!.id, p.data.role]); await audit(c, s.companyId, `user:${s.email}`, 'add_member', email, { role: p.data.role });
  });
  return null;
}
