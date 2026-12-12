import { randomUUID } from 'node:crypto';
import { Cron } from 'croner';
import { cloud, many, one, system, tenant, type Db, type Row } from '../db/pool';
import { audit, event, log, notify, redact } from './log';
import { systemPrompt } from './catalog';
import { ConfigError, TransientError, callModel, cost, llmReady, worstCase, type Block, type Msg } from './llm';
import { ToolError, contactGuard, hashPayload, modeAllows, runTool, toolSpecs, type Out } from './tools';
import { ExternalError, ensureN8nWake, execute, missingEnv } from './integrations';
import { wakeUrl } from '../server/vault';
import { billSubscriptions, goal, goalText, rollGoal } from './charges';
import { monitor } from './monitor';
import { lockdown, sendAlerts, watch } from './security';

export const LEASE_S = Number(process.env.LEASE_SECONDS ?? 60);
class LostLease extends Error {}
const END = ['completed', 'failed', 'cancelled'];

/** Reserva uma tarefa. A trava por agente garante uma execução por vez em cada mesa. */
export const claim = (worker: string) => system(async (c) => {
  const cand = await many(c, `select t.id, t.agent_id from tasks t join companies co on co.id=t.company_id join agents a on a.id=t.agent_id left join projects p on p.id=t.project_id
    where not co.kill_switch and a.status='active' and coalesce(p.status,'active')<>'paused'
      and ((t.status='queued' and t.run_after<=now()) or (t.status='working' and t.lease_until<now()))
      and not exists (select 1 from tasks w where w.agent_id=t.agent_id and w.id<>t.id and w.status='working' and w.lease_until>=now())
      and not exists (select 1 from task_dependencies d join tasks x on x.id=d.depends_on where d.task_id=t.id and x.status<>'completed')
    order by t.priority, t.deadline nulls last, t.created_at limit 10`);
  for (const k of cand) {
    if (!(await one(c, 'select pg_try_advisory_xact_lock(hashtextextended($1,7)) as ok', [k.agent_id]))!.ok) continue;
    const t = await one(c, `update tasks t set status='working', lease_owner=$2, lease_until=now()+$3*interval '1 second', started_at=coalesce(started_at,now()), error=null, block_code=null, attempts=attempts+(case when status='working' then 1 else 0 end)
      where id=$1 and ((status='queued' and run_after<=now()) or (status='working' and lease_until<now()))
        and not exists (select 1 from tasks w where w.agent_id=t.agent_id and w.id<>t.id and w.status='working' and w.lease_until>=now())
        and not exists (select 1 from companies where id=t.company_id and kill_switch)
      returning *`, [k.id, worker, LEASE_S]);
    if (t) { await event(c, t, 'working', t.attempts ? `Retomou a tarefa (tentativa ${t.attempts + 1})` : 'Começou a trabalhar'); return t; }
  }
  return null;
});

async function guard(c: Db, t: Row, worker: string) {
  const r = await one(c, 'select lease_owner,status from tasks where id=$1 for update', [t.id]);
  if (!r || r.lease_owner !== worker || r.status !== 'working') throw new LostLease();
}
async function settle(c: Db, t: Row, status: string, extra: Row = {}) {
  await c.query(`update tasks set status=$2,lease_owner=null,lease_until=null,result=coalesce($3,result),error=$4,block_code=$5,finished_at=case when $2=any($6) then now() end where id=$1`,
    [t.id, status, extra.result ? JSON.stringify(extra.result) : null, extra.error ? redact(extra.error).slice(0, 2000) : null, extra.code ?? null, END]);
  if (END.includes(status)) {
    await c.query(`update agent_runs set status='done',updated_at=now() where task_id=$1`, [t.id]);
    await c.query(`update approvals set status='expired',note='Tarefa encerrada' where task_id=$1 and status='pending'`, [t.id]);
    if (status !== 'completed') for (const d of await many(c, `select x.* from task_dependencies d join tasks x on x.id=d.task_id where d.depends_on=$1 and x.status='queued'`, [t.id])) {
      await event(c, d, 'failed', 'Uma tarefa da qual esta depende não foi concluída'); await settle(c, d, 'failed', { error: `Dependência não concluída: ${t.title}` });
    }
    await wakeParent(c, t);
  }
}
async function wakeParent(c: Db, t: Row) {
  if (!t.parent_id || t.kind !== 'work') return;
  // trava a mãe antes de contar, para dois filhos terminando juntos não se perderem
  const p = await one(c, 'select * from tasks where id=$1 for update', [t.parent_id]);
  if (p?.status !== 'waiting_team' || await one(c, `select 1 from tasks where parent_id=$1 and kind='work' and not (status=any($2))`, [p.id, END])) return;
  await c.query(`update tasks set status='queued',run_after=now() where id=$1`, [p.id]);
  await event(c, p, 'queued', 'Equipe terminou; volta para consolidar');
}
export async function cancelTree(c: Db, taskId: string, why: string) {
  const all = await many(c, `with recursive r as (select * from tasks where id=$1 union all select t.* from tasks t join r on t.parent_id=r.id) select * from r where not (status=any($2)) order by created_at desc`, [taskId, END]);
  for (const t of all) { await event(c, t, 'cancelled', why); await settle(c, t, 'cancelled', { error: why }); }
  return all.length;
}

/** Erro de orçamento sai antes de gastar. Retorna null se há saldo para a próxima chamada. */
async function overBudget(c: Db, company: Row, t: Row, next: number) {
  for (const b of await many(c, 'select * from budgets where agent_id is null or agent_id=$1', [t.agent_id])) {
    const s = (await one(c, `select coalesce(sum(cost_usd),0) as n, coalesce(sum(input_tokens+output_tokens+cache_read+cache_write),0)::bigint as tk from usage_records where ($1::uuid is null or agent_id=$1) and at >= date_trunc($2, now() at time zone $3) at time zone $3`, [b.agent_id, b.period, company.timezone]))!;
    const quando = `${b.period === 'day' ? 'diário' : 'mensal'}${b.agent_id ? ' do agente' : ''}`;
    if (b.limit_usd != null && Number(s.n) + next > Number(b.limit_usd)) return `Orçamento ${quando} de US$ ${Number(b.limit_usd).toFixed(2)} atingido (gasto: US$ ${Number(s.n).toFixed(2)})`;
    if (b.limit_tokens != null && Number(s.tk) >= Number(b.limit_tokens)) return `Limite ${quando} de ${Number(b.limit_tokens).toLocaleString('pt-BR')} tokens atingido (usados: ${Number(s.tk).toLocaleString('pt-BR')})`;
  }
  return null;
}
const blockTask = (c: Db, t: Row, code: string, msg: string) => settle(c, t, 'blocked', { error: msg, code })
  .then(() => event(c, t, 'blocked', msg)).then(() => notify(c, t.company_id, 'warn', 'Tarefa bloqueada', msg, `/missoes?t=${t.root_id ?? t.id}`));

/** Cada chamada reenviaria a conversa inteira. Resultados antigos de ferramentas vão encurtados:
 *  o que importa já foi salvo (leads, capturas, arquivos) e o agente ainda vê o começo de cada um. */
export function compact(msgs: Msg[], keep = 2, max = 700): Msg[] {
  let seen = 0; const out: Msg[] = [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]!; const tool = m.role === 'user' && Array.isArray(m.content) && m.content.some((b) => b.type === 'tool_result');
    if (tool && seen++ >= keep) out.unshift({ ...m, content: m.content.map((b) => b.type === 'tool_result' && typeof b.content === 'string' && b.content.length > max ? { ...b, content: `${b.content.slice(0, max)}\n[resultado antigo encurtado para economizar tokens; o que importava já foi salvo]` } : b) });
    else out.unshift(m);
  }
  return out;
}
export async function processTask(t: Row, worker: string, stop: AbortSignal, drain?: AbortSignal): Promise<void> {
  const tn = <T>(fn: (c: Db) => Promise<T>) => tenant(t.company_id, fn);
  const inTx = <T>(fn: (c: Db) => Promise<T>) => tn(async (c) => { await guard(c, t, worker); return fn(c); });
  const lost = new AbortController(); const signal = AbortSignal.any([stop, lost.signal]);
  const beat = setInterval(() => {
    tn((c) => c.query(`update tasks set lease_until=now()+$3*interval '1 second' where id=$1 and lease_owner=$2 and status='working' and not exists (select 1 from companies where kill_switch) returning 1`, [t.id, worker, LEASE_S]))
      .then((r) => { if (!r.rowCount) lost.abort(); }, (e) => log('warn', 'falha ao renovar reserva', { task: t.id, error: e.message }));
  }, Math.min(LEASE_S * 1000 / 3, 5000));
  try {
    const agent = (await tn((c) => one(c, 'select * from agents where id=$1', [t.agent_id])))!;
    if (t.attempts >= agent.max_attempts) return await inTx(async (c) => { await event(c, t, 'failed', 'Limite de tentativas atingido'); await fail(c, t, `Falhou ${t.attempts} vezes. Último erro: ${t.error ?? 'processo interrompido'}`); });
    const run = await inTx(async (c) => await one(c, 'select * from agent_runs where task_id=$1', [t.id]) ?? await startRun(c, t));
    const version = (await tn((c) => one(c, 'select * from agent_versions where id=$1', [run.version_id])))!;
    const started = Date.now() - run.active_ms;
    for (;;) {
      if (signal.aborted || drain?.aborted) throw new LostLease(); // fim do turno: o próximo continua deste ponto
      const { company, live } = await inTx(async (c) => ({ company: (await one(c, 'select * from companies'))!, live: (await one(c, 'select status from agents where id=$1', [t.agent_id]))!.status }));
      if (company.kill_switch || live !== 'active') return await inTx(async (c) => { await settle(c, t, 'queued'); await event(c, t, 'queued', company.kill_switch ? 'Parada geral: volta para a fila' : 'Agente pausado: volta para a fila'); });
      const msgs = run.messages as Msg[]; const last = msgs.at(-1)!;
      const save = (c: Db) => c.query('update agent_runs set messages=$2,last_stop=$3,steps=$4,nudges=$5,active_ms=$6,updated_at=now() where id=$1', [run.id, JSON.stringify(run.messages), run.last_stop, run.steps, run.nudges, Date.now() - started]);
      if (last.role === 'assistant' && run.last_stop !== 'pause_turn') {
        const uses = last.content.filter((b) => b.type === 'tool_use');
        if (!uses.length) {
          if (run.nudges >= 2) return await inTx((c) => { return fail(c, t, 'O agente parou sem concluir a tarefa'); });
          run.nudges++; msgs.push({ role: 'user', content: [{ type: 'text', text: 'Conclua chamando a ferramenta de encerramento com o resultado completo.' }] });
          await inTx(save); continue;
        }
        let waiting: string | null = null;
        for (const u of uses) {
          const prev = await inTx((c) => one(c, 'select status,tool from tool_calls where run_id=$1 and tool_use_id=$2', [run.id, u.id]));
          if (prev && prev.status !== 'waiting') continue;
          if (prev && prev.tool !== 'wait_for_team') { waiting = 'waiting_approval'; continue; }
          const rec = (c: Db, status: string, result: string | null) => c.query(`insert into tool_calls(run_id,tool_use_id,company_id,task_id,tool,input,status,result) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (run_id,tool_use_id) do update set status=excluded.status,result=excluded.result`,
            [run.id, u.id, t.company_id, t.id, u.name, JSON.stringify(u.input ?? {}), status, result && redact(result)]);
          try {
            if (run.last_stop === 'max_tokens' && u === uses.at(-1)) throw new ToolError('Sua resposta foi cortada por tamanho. Divida em chamadas menores.');
            if (waiting && ['finish', 'submit_verdict'].includes(u.name)) throw new ToolError('Espere a resposta das outras chamadas antes de concluir.');
            let closed = false;
            await runTool(inTx, { task: t, agent, run, company, toolUseId: u.id }, u.name, u.input, version.tools, async (c, o: Out) => {
              if (typeof o === 'string') return void await rec(c, 'done', o);
              if ('wait' in o) { waiting = waiting === 'waiting_approval' || o.wait === 'approval' ? 'waiting_approval' : 'waiting_team'; return void await rec(c, 'waiting', null); }
              await rec(c, 'done', 'ok'); closed = true;
              if ('finish' in o) await complete(c, t, agent, o.finish); else await verdict(c, t, o.verdict);
            });
            if (closed) return;
            if (!['finish', 'submit_verdict'].includes(u.name)) await inTx((c) => event(c, t, 'tool', `Usou ${u.name}`));
          } catch (e) {
            if (!(e instanceof ToolError)) throw e;
            await inTx(async (c) => { await rec(c, 'error', e.message); await event(c, t, 'tool_error', `${u.name}: ${e.message}`); });
          }
        }
        if (waiting) {
          const parked = await inTx(async (c) => {
            await save(c);
            // reconfere dentro da trava: a equipe ou o dono podem ter respondido neste meio-tempo
            const open = waiting === 'waiting_team' ? await one(c, `select 1 from tasks where parent_id=$1 and kind='work' and not (status=any($2))`, [t.id, END]) : await one(c, `select 1 from tool_calls where run_id=$1 and status='waiting' and tool<>'wait_for_team'`, [run.id]);
            if (!open) return false;
            await settle(c, t, waiting!); await event(c, t, waiting!, waiting === 'waiting_team' ? 'Aguardando a equipe' : 'Aguardando sua aprovação'); return true;
          });
          if (parked) return; continue;
        }
        const done = await tn((c) => many(c, 'select tool_use_id,status,result from tool_calls where run_id=$1 and tool_use_id=any($2)', [run.id, uses.map((u) => u.id)]));
        msgs.push({ role: 'user', content: uses.map((u): Block => { const d = done.find((x) => x.tool_use_id === u.id)!; return { type: 'tool_result', tool_use_id: u.id, content: d.result || 'ok', is_error: d.status === 'error' }; }) });
        await inTx(save); continue;
      }
      // próxima chamada ao modelo
      if (run.steps >= agent.max_steps) return await inTx((c) => fail(c, t, `Limite de ${agent.max_steps} passos atingido`));
      if (Date.now() - started > agent.timeout_s * 1000) return await inTx((c) => fail(c, t, `Tempo máximo de ${agent.timeout_s}s de trabalho atingido`));
      // A tarefa não trava no limite: a Luna libera mais tokens até 3 vezes; só depois o agente é obrigado a fechar.
      if (t.tokens_used >= t.token_budget && t.extensions < 3) {
        const mais = Math.max(40000, Math.round(t.token_budget / (t.extensions + 1)));
        t.token_budget += mais; t.extensions++;
        await inTx(async (c) => { await c.query('update tasks set token_budget=$2,extensions=$3 where id=$1', [t.id, t.token_budget, t.extensions]); await event(c, t, 'tokens', `A Luna liberou mais ${mais.toLocaleString('pt-BR')} tokens para terminar (${t.extensions} de 3)`); });
      }
      const fecho = t.extensions >= 3 && t.tokens_used >= t.token_budget * 0.75;
      if (t.extensions >= 3 && t.tokens_used >= t.token_budget * 1.3) {
        if (t.kind === 'qa') return await inTx((c) => blockTask(c, t, 'tokens', `Limite de ${t.token_budget} tokens da revisão atingido`));
        const ultimo = [...msgs].reverse().find((m) => m.role === 'assistant')?.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
        return await inTx(async (c) => { await event(c, t, 'tokens', 'Entregue para a Luna continuar'); await complete(c, t, agent, { summary: 'Parte feita; a Luna precisa mandar continuar.', result: ultimo || 'O agente não escreveu um resultado antes do limite. O que ele salvou (leads, arquivos, propostas) continua guardado.', evidence: [], limitations: [`INCOMPLETA: parou no limite de ${t.token_budget} tokens. Continue de onde parou.`] }); });
      }
      const sys = systemPrompt({ name: agent.name, mission: agent.mission, prompt: version.prompt, slug: agent.slug }, { name: company.name, profile: company.profile, mode: company.mode, pricing_guide: company.pricing_guide }, new Date().toLocaleDateString('pt-BR', { timeZone: company.timezone, dateStyle: 'full' }));
      const tools = toolSpecs(fecho ? version.tools.filter((n: string) => ['finish', 'submit_verdict'].includes(n)) : version.tools, company.mode);
      const envio = compact(msgs);
      if (fecho) { const u = envio.at(-1)!; const aviso = { type: 'text' as const, text: 'Os tokens desta tarefa estão acabando. Conclua agora com finish: entregue o que já fez e liste em limitations exatamente o que falta, para a Luna mandar continuar.' }; if (u.role === 'user') envio[envio.length - 1] = { ...u, content: [...u.content, aviso] }; else envio.push({ role: 'user', content: [aviso] }); }
      const no = await inTx(async (c) => {
        // reserva sob trava: agentes em paralelo não estouram o limite juntos
        await c.query('select pg_advisory_xact_lock(hashtextextended($1,9))', [t.company_id]);
        const others = (await one(c, `select count(*) as n from tasks where status='working' and lease_until>now() and id<>$1`, [t.id]))!.n;
        const w = worstCase(sys, envio, tools); return overBudget(c, company, t, w * (1 + others));
      });
      if (no) return await inTx((c) => blockTask(c, t, 'budget', no));
      const r = await callModel(sys, envio, tools, signal);
      const usd = cost(r.model, r.usage); const used = r.usage.input + r.usage.output + r.usage.cacheWrite;
      if (run.last_stop === 'pause_turn' && last.role === 'assistant') last.content.push(...r.content); else msgs.push({ role: 'assistant', content: r.content.length ? r.content : [{ type: 'text', text: '(sem resposta)' }] });
      run.last_stop = r.stop; run.steps++; t.tokens_used += used; t.attempts = 0;
      // o gasto é registrado mesmo se a reserva da tarefa caiu
      await tn((c) => c.query(`insert into usage_records(company_id,task_id,agent_id,model,input_tokens,output_tokens,cache_read,cache_write,searches,cost_usd,latency_ms) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [t.company_id, t.id, t.agent_id, r.model, r.usage.input, r.usage.output, r.usage.cacheRead, r.usage.cacheWrite, r.usage.searches, usd, r.latency]));
      await inTx(async (c) => {
        await save(c); await c.query('update tasks set tokens_used=$2,attempts=0 where id=$1', [t.id, t.tokens_used]);
        const said = r.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ').trim(); if (said) await event(c, t, 'note', said);
        if (r.usage.searches) await event(c, t, 'tool', `Pesquisou na web (${r.usage.searches})`);
      });
      if (r.stop === 'refusal') return await inTx((c) => fail(c, t, 'A IA recusou esta tarefa'));
    }
  } catch (e) {
    const err = e as Error;
    if (e instanceof LostLease || signal.aborted) {
      // desligamento limpo ou parada geral: devolve já, sem esperar a reserva vencer
      await tn((c) => c.query(`update tasks set status='queued',lease_owner=null,lease_until=null where id=$1 and lease_owner=$2 and status='working'`, [t.id, worker])).catch(() => {});
      return;
    }
    log('error', 'erro na tarefa', { task: t.id, error: err.message });
    await inTx(async (c) => {
      if (e instanceof ConfigError) return blockTask(c, t, e.code, err.message);
      const n = t.attempts + 1; const max = (await one(c, 'select max_attempts from agents where id=$1', [t.agent_id]))!.max_attempts;
      if (n >= max) return fail(c, t, err.message);
      const wait = Math.max(e instanceof TransientError ? e.retryAfter : 0, Math.min(5 * 4 ** (n - 1), 900)) * Number(process.env.BACKOFF_SCALE ?? 1);
      await c.query(`update tasks set status='queued',attempts=$2,error=$3,run_after=now()+$4*interval '1 second',lease_owner=null,lease_until=null where id=$1`, [t.id, n, redact(err.message).slice(0, 2000), wait]);
      await event(c, t, 'retry', `Tenta de novo em ${Math.ceil(wait)}s: ${err.message}`);
    }).catch((x) => { if (!(x instanceof LostLease)) log('error', 'não foi possível registrar o erro', { task: t.id, error: x.message }); });
  } finally { clearInterval(beat); }
}
async function startRun(c: Db, t: Row): Promise<Row> {
  const v = await one(c, `select id from agent_versions where agent_id=$1 and status='active'`, [t.agent_id]);
  const deps = await many(c, 'select x.title,x.result from task_dependencies d join tasks x on x.id=d.depends_on where d.task_id=$1', [t.id]);
  let text = `Tarefa: ${t.title}\n\n${t.instructions}`;
  if (t.project_id) text += `\n\nproject_id: ${t.project_id}`;
  if (t.deadline) text += `\nPrazo: ${new Date(t.deadline).toISOString()}`;
  for (const d of deps) text += `\n\n<resultado_anterior tarefa=${JSON.stringify(d.title)}>\n${d.result?.result ?? ''}\n</resultado_anterior>`;
  return (await one(c, 'insert into agent_runs(company_id,task_id,agent_id,version_id,messages) values ($1,$2,$3,$4,$5) returning *', [t.company_id, t.id, t.agent_id, v!.id, JSON.stringify([{ role: 'user', content: [{ type: 'text', text }] }])]))!;
}
async function fail(c: Db, t: Row, msg: string) {
  await event(c, t, 'failed', msg); await settle(c, t, 'failed', { error: msg });
  if (t.kind === 'qa') return qaBroken(c, t, msg);
  if (!t.parent_id && t.source === 'owner') await notify(c, t.company_id, 'warn', 'Missão falhou', `${t.title}: ${msg}`, `/missoes?t=${t.id}`);
}
async function complete(c: Db, t: Row, agent: Row, result: Row) {
  if (result.vazio) { const { vazio: _, ...r } = result; await c.query('update tasks set result=$2 where id=$1', [t.id, JSON.stringify(r)]); return fail(c, t, `Terminou sem entregar nada: ${String(result.summary ?? '').slice(0, 300)}`); }
  if (t.needs_qa && agent.slug !== 'qa') {
    const qa = (await one(c, `select * from agents where slug='qa'`))!; const round = t.qa_rounds + 1;
    await settle(c, t, 'waiting_team', { result }); await c.query('update tasks set qa_rounds=$2 where id=$1', [t.id, round]);
    const q = await one(c, `insert into tasks(company_id,agent_id,parent_id,root_id,project_id,client_id,kind,source,title,instructions,priority,idempotency_key) values ($1,$2,$3,$4,$5,$6,'qa','engine',$7,$8,$9,$10) returning *`,
      [t.company_id, qa.id, t.id, t.root_id ?? t.id, t.project_id, t.client_id, `Revisar: ${t.title}`.slice(0, 140), `Revise a entrega de ${agent.name} e conclua com submit_verdict.\n\n<pedido_original>\n${t.instructions}\n</pedido_original>\n\n<entrega>\n${JSON.stringify(result)}\n</entrega>`, Math.max(1, t.priority - 1), `qa:${t.id}:${round}`]);
    await c.query('insert into delegations(company_id,from_agent,to_agent,task_id,reason) values ($1,$2,$3,$4,$5)', [t.company_id, t.agent_id, qa.id, q!.id, 'Revisão independente']);
    await event(c, t, 'qa', 'Entregou; aguarda revisão do QA'); await event(c, q!, 'created', `Recebeu para revisar: ${t.title}`); return;
  }
  await finishTask(c, t, result);
}
async function finishTask(c: Db, t: Row, result: Row) {
  await event(c, t, 'completed', result.summary ?? 'Concluída'); await settle(c, t, 'completed', { result });
  // Aviso só do que você pediu; turnos automáticos e rotinas aparecem em Missões sem tocar o sino.
  if (!t.parent_id && t.source === 'owner') await notify(c, t.company_id, 'info', 'Missão concluída', t.title, `/missoes?t=${t.id}`);
}
async function verdict(c: Db, q: Row, v: { approved: boolean; feedback: string }) {
  await event(c, q, 'completed', v.approved ? 'Aprovou a entrega' : 'Reprovou a entrega'); await settle(c, q, 'completed', { result: { summary: v.approved ? 'Aprovado' : 'Reprovado', result: v.feedback, approved: v.approved } });
  const t = await one(c, 'select * from tasks where id=$1 for update', [q.parent_id]); if (t?.status !== 'waiting_team') return;
  if (v.approved) return finishTask(c, t, { ...t.result, qa: { approved: true, feedback: v.feedback } });
  if (t.qa_rounds >= 3) return fail(c, t, `Reprovada pelo QA ${t.qa_rounds} vezes: ${v.feedback}`);
  const r = (await one(c, 'select * from agent_runs where task_id=$1', [t.id]))!; const uses = (r.messages as Msg[]).at(-1)!.content.filter((b) => b.type === 'tool_use');
  const done = await many(c, 'select tool_use_id,result from tool_calls where run_id=$1', [r.id]);
  r.messages.push({ role: 'user', content: uses.map((u) => ({ type: 'tool_result', tool_use_id: u.id, is_error: u.name === 'finish', content: u.name === 'finish' ? `O QA reprovou. Corrija e chame finish de novo:\n${v.feedback}` : done.find((d) => d.tool_use_id === u.id)?.result ?? 'Não executada' })) });
  await c.query('update agent_runs set messages=$2 where id=$1', [r.id, JSON.stringify(r.messages)]);
  await c.query(`update tasks set status='queued',run_after=now() where id=$1`, [t.id]); await event(c, t, 'qa_rejected', `QA pediu correção: ${v.feedback}`);
}
async function qaBroken(c: Db, q: Row, msg: string) {
  const t = await one(c, 'select * from tasks where id=$1 for update', [q.parent_id]);
  if (t?.status === 'waiting_team') await blockTask(c, t, 'qa', `A revisão não pôde ser feita: ${msg}`);
}

/** Entrega ao agente o desfecho de uma aprovação e o devolve à fila. */
export async function answer(c: Db, a: Row, status: 'done' | 'error', text: string) {
  await c.query('update tool_calls set status=$3,result=$4 where run_id=$1 and tool_use_id=$2', [a.run_id, a.tool_use_id, status, redact(text)]);
  const t = await one(c, 'select * from tasks where id=$1 for update', [a.task_id]); if (t?.status !== 'waiting_approval') return;
  if (await one(c, `select 1 from tool_calls where run_id=$1 and status='waiting' and tool<>'wait_for_team'`, [a.run_id])) return;
  await c.query(`update tasks set status='queued',run_after=now() where id=$1`, [t.id]); await event(c, t, 'queued', 'Recebeu a resposta da aprovação');
}
/** Executa no máximo uma ação aprovada. Parada geral, modo, pausa, validade e conteúdo são conferidos na hora. */
export async function runApproved(): Promise<boolean> {
  const k = await system((c) => one(c, `select a.id,a.company_id from approvals a join companies co on co.id=a.company_id join agents g on g.id=a.agent_id join tasks t on t.id=a.task_id left join projects p on p.id=t.project_id join integrations i on i.company_id=a.company_id and i.kind=a.integration
    where a.status='approved' and not co.kill_switch and (a.expires_at<now() or (co.mode='approved_execution' and g.status='active' and i.enabled and coalesce(p.status,'active')<>'paused'
      -- WhatsApp em horário de gente: primeira mensagem de segunda a sábado, das 9h às 19h; resposta a cliente das 7h às 22h. Fora disso, espera aprovada.
      and ($1 or a.action<>'send_whatsapp' or (extract(hour from now() at time zone co.timezone) between 7 and 21 and (exists (select 1 from approvals x where x.company_id=a.company_id and x.action='send_whatsapp' and x.target=a.target and x.status='executed')
        or (extract(hour from now() at time zone co.timezone) between 9 and 18 and extract(dow from now() at time zone co.timezone) between 1 and 6)))))) order by a.decided_at limit 1`, [process.env.ZAP_QUALQUER_HORA === '1']));
  if (!k) return false;
  const a = await tenant(k.company_id, async (c) => {
    const co = (await one(c, 'select * from companies for share'))!; const a = await one(c, `select * from approvals where id=$1 and status='approved' for update skip locked`, [k.id]);
    if (!a || co.kill_switch) return null;
    let no: string | null = null;
    if (new Date(a.expires_at) < new Date()) no = 'A aprovação venceu antes da execução';
    else if (!modeAllows(co.mode, 'external')) return null;
    else if (hashPayload(a.action, a.target, a.payload) !== a.payload_hash) no = 'O conteúdo mudou depois do pedido';
    else if (missingEnv(a.integration).length) no = `Falta configurar ${missingEnv(a.integration).join(', ')}`;
    else if (a.action.startsWith('send_')) no = await contactGuard(c, a.integration, a.target, a.id);
    if (no) { await c.query(`update approvals set status='failed',result=$2 where id=$1`, [a.id, no]); await audit(c, a.company_id, 'engine', 'external_refused', a.target, { approval: a.id, reason: no }); await answer(c, a, 'error', no); return null; }
    await c.query(`update approvals set status='executing',execution_started_at=now() where id=$1`, [a.id]); return a;
  });
  if (!a) return true;
  let status = 'executed', text: string;
  try { text = await execute(a.action, a.payload, a.id); } catch (e) { status = e instanceof ExternalError && e.uncertain ? 'uncertain' : 'failed'; text = redact((e as Error).message); }
  await tenant(a.company_id, async (c) => {
    if (!(await c.query(`update approvals set status=$2,result=$3,executed_at=now() where id=$1 and status='executing'`, [a.id, status, text])).rowCount) return;
    await audit(c, a.company_id, 'engine', `external_${status}`, a.target, { approval: a.id, action: a.action, result: text.slice(0, 300) });
    const t = (await one(c, 'select * from tasks where id=$1', [a.task_id]))!;
    await event(c, t, `external_${status}`, status === 'executed' ? `Executou ${a.action} em ${a.target}` : `${a.action} em ${a.target}: ${text}`);
    if (status === 'executed' && a.action.startsWith('send_') && a.payload?.proposal_id) await c.query(`update proposals set status='sent' where id=$1 and status in ('draft','approved')`, [a.payload.proposal_id]);
    if (status === 'executed' && a.action.startsWith('send_')) await c.query(`update leads set stage='contacted',updated_at=now() where stage in ('new','qualified') and id in (select lead_id from contacts where channel=$1 and address=$2)`, [a.integration, a.target]);
    if (status === 'uncertain') await notify(c, a.company_id, 'critical', 'Confira uma ação externa', `Não há certeza se ${a.action} em ${a.target} foi concluída. Ela não será repetida sozinha.`, '/aprovacoes');
    await answer(c, a, status === 'executed' ? 'done' : 'error', status === 'uncertain' ? `Resultado incerto. Não repita. Detalhe: ${text}` : text);
  });
  return true;
}

export const nextRun = (cron: string, tz: string, from = new Date()) => new Cron(cron, { timezone: tz }).nextRun(from);
export async function setAutopilot(c: Db, companyId: string, userId: string, i: { enabled: boolean; every_hours: number }) {
  const tz = (await one(c, 'select timezone from companies where id=$1', [companyId]))!.timezone; const cron = i.every_hours === 24 ? '0 8 * * *' : `0 */${i.every_hours} * * *`; const l = (await one(c, `select id from agents where slug='luna' and company_id=$1`, [companyId]))!;
  await c.query(`insert into schedules(company_id,agent_id,title,instructions,cron,is_autopilot,enabled,next_run,created_by) values ($1,$2,'Operação 24h',$3,$4,true,$5,now(),$6)
    on conflict (company_id) where is_autopilot do update set cron=excluded.cron,enabled=excluded.enabled,instructions=excluded.instructions,next_run=case when not schedules.enabled and excluded.enabled then now() else $7 end`,
    [companyId, l.id, AUTOPILOT, cron, i.enabled, userId, nextRun(cron, tz)]);
}
export const AUTOPILOT = 'Nada fica parado até cada lead ter um desfecho (aceitou, recusou ou não deu certo). Confira o funil acima, list_leads, list_proposals e Aprovações. Para cada situação, garanta que alguém está cuidando: lead sem WhatsApp válido, a Camila acha outro número ou descarta; lead com contato e sem mensagem, o Rafael puxa conversa; conversa aberta, o Rafael responde; dor confirmada, a Renata monta a proposta; aceite, coleta e passe o projeto ao proprietário. Envio que falhou: corrija a causa (número sem WhatsApp, outro contato ou outro lead). Se o funil tiver menos de 10 leads ativos, peça mais prospecção à Camila (só pequenas e médias empresas). Delegue com depends_on, espere o time e reporte só o que mudou. Se algo depende do proprietário, diga exatamente o quê (por exemplo, quantas aprovações estão esperando). Não invente tarefa para ocupar ninguém.';
/** Retrato do funil para a Luna não deixar nenhum lead parado. */
async function funil(c: Db) {
  const n = async (sql: string) => Number((await one(c, sql))!.n);
  const semContato = await n(`select count(*) n from leads l where stage in ('new','qualified') and not exists (select 1 from contacts ct where ct.lead_id=l.id and ct.channel='whatsapp')`);
  const semMensagem = await n(`select count(*) n from leads l where stage in ('new','qualified') and exists (select 1 from contacts ct where ct.lead_id=l.id and ct.channel='whatsapp') and not exists (select 1 from approvals a join contacts ct on ct.address=a.target and ct.lead_id=l.id where a.action='send_whatsapp' and a.status in ('pending','approved','executing','executed'))`);
  const aguardando = await n(`select count(*) n from leads where stage='contacted'`);
  const conversa = await n(`select count(*) n from leads where stage in ('replied','meeting')`);
  const pendentes = await n(`select count(*) n from approvals where status='pending'`);
  const falhas = await many(c, `select a.target,left(coalesce(a.result,''),160) as motivo from approvals a where a.status='failed' and a.decided_at>now()-interval '3 days' and a.action like 'send_%' order by a.decided_at desc limit 5`);
  return `Funil agora: ${semContato} lead(s) sem WhatsApp válido, ${semMensagem} com contato e sem primeira mensagem, ${aguardando} esperando resposta, ${conversa} em conversa, ${pendentes} aprovação(ões) esperando o proprietário.${falhas.length ? `\nEnvios que falharam: ${falhas.map((f) => `${f.target} (${f.motivo})`).join('; ')}` : ''}`;
}
/** Rotinas: agenda, vencimentos, prazos e desbloqueios automáticos. */
export async function maintenance() {
  for (const co of await system((c) => many(c, 'select * from companies'))) await tenant(co.id, async (c) => {
    if (!co.kill_switch) for (const s of await many(c, 'select * from schedules where enabled and next_run<=now() for update skip locked')) {
      const busy = await one(c, `select 1 from tasks where source='schedule' and idempotency_key like $1 and not (status=any($2))`, [`schedule:${s.id}:%`, END]);
      // se a rodada anterior ainda está aberta, pula esta em vez de empilhar; a Operação 24h só roda das 7h às 22h (de madrugada ninguém responde)
      const hora = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: co.timezone }).format(new Date()));
      if (!busy && !(s.is_autopilot && (hora < 7 || hora >= 22))) {
        const body = s.is_autopilot ? `Turno automático da Operação 24h.\n\nMetas do proprietário:\n${co.goals}\n${goalText(await goal(c))}\n\n${await funil(c)}\n\n${AUTOPILOT}` : s.instructions;
        const t = await one(c, `insert into tasks(company_id,agent_id,source,title,instructions,created_by,idempotency_key) values ($1,$2,'schedule',$3,$4,$5,$6) on conflict do nothing returning *`, [co.id, s.agent_id, s.title, body, s.created_by, `schedule:${s.id}:${new Date(s.next_run).toISOString()}`]);
        if (t) await event(c, t, 'created', `Aberta pela rotina "${s.title}"`);
      }
      await c.query('update schedules set last_run=now(),next_run=$2 where id=$1', [s.id, nextRun(s.cron, co.timezone)]);
    }
    for (const a of await many(c, `update approvals set status='expired' where status='pending' and expires_at<now() returning *`)) await answer(c, a, 'error', 'A aprovação venceu sem resposta do proprietário');
    for (const a of await many(c, `update approvals set status='uncertain',result='O motor parou durante a execução' where status='executing' and execution_started_at<now()-interval '3 minutes' returning *`)) {
      await notify(c, co.id, 'critical', 'Confira uma ação externa', `O motor parou durante ${a.action} em ${a.target}. Ela não será repetida sozinha.`, '/aprovacoes'); await answer(c, a, 'error', 'Resultado incerto: o motor parou durante a execução. Não repita.');
    }
    for (const t of await many(c, `update tasks set late_notified=true where deadline<now() and not late_notified and not (status=any($1)) returning *`, [END])) { await event(c, t, 'late', 'Passou do prazo'); await notify(c, co.id, 'warn', 'Tarefa atrasada', t.title, `/missoes?t=${t.root_id ?? t.id}`); }
    // saldo renovado ou chave de IA corrigida: volta sozinho
    for (const t of await many(c, `select * from tasks where status='blocked' and block_code='budget' limit 20`)) if (!await overBudget(c, co, t, 0.15)) { await c.query(`update tasks set status='queued',run_after=now() where id=$1`, [t.id]); await event(c, t, 'queued', 'Orçamento disponível de novo'); }
    await rollGoal(c, co.id); await billSubscriptions(c, co.id);
    for (const m of await many(c, `update meetings set reminded=true where status='scheduled' and not reminded and starts_at between now() and now()+interval '15 minutes' returning *`)) await notify(c, co.id, 'warn', 'Reunião em instantes', `${m.title}, ${new Date(m.starts_at).toLocaleTimeString('pt-BR', { timeZone: co.timezone, hour: '2-digit', minute: '2-digit' })}`, '/reunioes');
    await c.query('delete from memories where expires_at<now()');
  }).catch((e) => log('error', 'falha na rotina', { company: co.id, error: e.message }));
  for (const co of await system((c) => many(c, 'select * from companies where not locked'))) { const why = await system((c) => watch(c, co)).catch((e) => { log('error', 'falha no vigia', { error: e.message }); return null; }); if (why) await lockdown(co.id, 'vigia', why); }
  await system(async (c) => { await c.query(`delete from security_events where at<now()-interval '30 days'`); await c.query('delete from sessions where expires_at<now()'); await c.query(`delete from login_attempts where at<now()-interval '1 day'`); await c.query(`delete from worker_heartbeats where beat_at<now()-interval '1 day'`); });
}

/** Laço do motor. Roda até o sinal de parada e espera o trabalho em curso ser devolvido. */
export async function runWorker(stop: AbortSignal, opts: { concurrency?: number; tickMs?: number } = {}) {
  const id = randomUUID(); const max = opts.concurrency ?? Number(process.env.WORKER_CONCURRENCY ?? 4); const tick = opts.tickMs ?? 1000; const active = new Set<Promise<void>>();
  const beat = () => system((c) => c.query('insert into worker_heartbeats(worker_id,running,llm_ready) values ($1,$2,$3) on conflict (worker_id) do update set beat_at=now(),running=$2,llm_ready=$3', [id, active.size, llmReady()]));
  log('info', 'motor iniciado', { worker: id, ia: llmReady() });
  let first = true, lastM = 0, lastS = 0, mon: Promise<void> | null = null, al: Promise<void> | null = null, ext: Promise<unknown> | null = null;
  while (!stop.aborted) {
    try {
      await beat();
      if (first && llmReady()) await system((c) => c.query(`update tasks set status='queued',run_after=now(),error=null where status='blocked' and block_code='llm_config'`));
      first = false;
      if (Date.now() - lastM > Math.min(tick * 10, 10_000)) { lastM = Date.now(); await maintenance(); }
      if (Date.now() - lastS > 15_000 && !mon) { lastS = Date.now(); mon = monitor().finally(() => { mon = null; }); }
      al ??= sendAlerts().catch((e) => log('error', 'falha nos alertas', { error: e.message })).finally(() => { al = null; });
      ext ??= runApproved().catch((e) => log('error', 'falha ao executar aprovação', { error: e.message })).finally(() => { ext = null; });
      while (active.size < max && !stop.aborted) { const t = await claim(id); if (!t) break; const p: Promise<void> = processTask(t, id, stop).finally(() => active.delete(p)); active.add(p); }
    } catch (e) { log('error', 'falha no laço do motor', { error: (e as Error).message }); }
    await new Promise<void>((r) => { const h = setTimeout(r, tick); stop.addEventListener('abort', () => { clearTimeout(h); r(); }, { once: true }); });
  }
  await Promise.allSettled([...active, ext, mon, al]);
  await system((c) => c.query('delete from worker_heartbeats where worker_id=$1', [id])).catch(() => {});
  log('info', 'motor parado', { worker: id });
}

/** Turno na nuvem: um por vez, com hora para acabar. Para de começar passos em `softMs` e ainda espera a resposta em curso (a IA tem até LLM_TIMEOUT_MS). */
let acordado = 0;
/** Na nuvem grátis ninguém acorda a equipe sozinho: garante o despertador no n8n do proprietário (a cada 6 h confere). */
async function despertador() {
  if (!cloud() || Date.now() - acordado < 6 * 3600_000) return; acordado = Date.now();
  const url = wakeUrl(); if (!url) return;
  try {
    const ligar = !!(await system((c) => one(c, 'select 1 from schedules where is_autopilot and enabled')));
    const n8nOn = !!(await system((c) => one(c, `select 1 from integrations where kind='n8n' and enabled`)));
    if (n8nOn) log('info', await ensureN8nWake(url, ligar));
  } catch (e) { log('warn', 'despertador do n8n falhou', { error: (e as Error).message }); }
}
export async function runShift(opts: { softMs?: number; hardMs?: number; tickMs?: number } = {}): Promise<'ocupado' | 'feito'> {
  const soft = opts.softMs ?? 75_000, hard = opts.hardMs ?? 288_000, tick = opts.tickMs ?? 1500; const id = randomUUID(); const t0 = Date.now();
  const mine = await system((c) => one(c, `insert into worker_heartbeats as w (worker_id,running,llm_ready) values ('turno',0,$1) on conflict (worker_id) do update set started_at=clock_timestamp(),beat_at=now(),running=0,llm_ready=$1 where w.running<0 or w.beat_at<now()-interval '30 seconds' returning started_at::text as at`, [llmReady()]));
  if (!mine) return 'ocupado';
  const active = new Set<Promise<void>>(); const stop = new AbortController(), drain = new AbortController(); const max = Number(process.env.WORKER_CONCURRENCY ?? 4);
  const beat = (n: number) => system((c) => c.query(`update worker_heartbeats set beat_at=now(),running=$2,llm_ready=$3 where worker_id='turno' and started_at=$1::timestamptz`, [mine.at, n, llmReady()]));
  const hb = setInterval(() => { beat(active.size).catch((e) => log('warn', 'falha no sinal do turno', { error: e.message })); }, 8000); const ht = setTimeout(() => stop.abort(), hard);
  try {
    if (llmReady()) await system((c) => c.query(`update tasks set status='queued',run_after=now(),error=null where status='blocked' and block_code='llm_config'`));
    await despertador(); await maintenance(); const alerts = sendAlerts().catch((e) => log('error', 'falha nos alertas', { error: e.message }));
    while (Date.now() - t0 < soft) {
      const ran = await runApproved().catch((e) => { log('error', 'falha ao executar aprovação', { error: e.message }); return false; });
      while (active.size < max) { const t = await claim(id); if (!t) break; const p: Promise<void> = processTask(t, id, stop.signal, drain.signal).finally(() => active.delete(p)); active.add(p); }
      if (!active.size && !ran) break;
      if (active.size) await Promise.race([...active, new Promise((r) => setTimeout(r, tick))]);
    }
    drain.abort(); await Promise.allSettled([...active, alerts]);
  } finally { clearInterval(hb); clearTimeout(ht); await beat(-1).catch(() => {}); }
  return 'feito';
}
/** O motor está vivo? Na nuvem ele dorme entre turnos, e o despertador chama ao menos a cada 10 minutos. */
export const alive = () => cloud() ? `interval '14 minutes'` : `interval '20 seconds'`;
/** Sobrou trabalho que pode andar agora? Decide se o turno chama o próximo na hora. */
export const pending = () => system(async (c) => !!await one(c, `select 1 from tasks t join companies co on co.id=t.company_id join agents a on a.id=t.agent_id where not co.kill_switch and a.status='active'
  and ((t.status='queued' and t.run_after<=now()+interval '20 seconds') or (t.status='working' and t.lease_until<now())) and not exists (select 1 from task_dependencies d join tasks x on x.id=d.depends_on where d.task_id=t.id and x.status<>'completed')
  union all select 1 from approvals a join companies co on co.id=a.company_id where a.status='approved' and a.action<>'send_whatsapp' and not co.kill_switch limit 1`));
