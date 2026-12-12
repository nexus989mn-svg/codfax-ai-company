import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { company, order, q, q1, reset, status, until, worker } from './support/env';
import { calls, done, modelServer, tool, type Brain } from './support/model-server';
import { closePool, pool, tenant } from '../src/db/pool';
import { act } from '../src/server/actions';
import { query } from '../src/server/queries';
import { login, session, type Session } from '../src/server/auth';
import { fetchPage, isPublicIp, toText } from '../src/core/web';
import { contactGuard } from '../src/core/tools';
import { compact } from '../src/core/engine';
import { checkSite } from '../src/core/site-check';

let llm: Awaited<ReturnType<typeof modelServer>>; let s: Session; let w: ReturnType<typeof worker> | null = null; let n = 0;
let hook: http.Server; let hits: { url: string; body: string; headers: http.IncomingHttpHeaders }[] = []; let hookMode: 'ok' | '500' | '401' = 'ok';
const brain = (b: Brain) => { llm.brain = b; };
beforeAll(async () => {
  await reset(); llm = await modelServer(() => done('ok')); process.env.LLM_BASE_URL = llm.url;
  hook = http.createServer(async (rq, rs) => { let b = ''; for await (const d of rq) b += d; hits.push({ url: rq.url!, body: b, headers: rq.headers });
    const code = rq.url!.startsWith('/webhook') && hookMode === '500' ? 500 : rq.url!.startsWith('/api') && hookMode === '401' ? 401 : 200;
    rs.writeHead(code, { 'content-type': 'application/json' }); rs.end(JSON.stringify(rq.url!.startsWith('/api') ? { data: [] } : { recebido: true, id: 'x1' })); });
  await new Promise<void>((ok) => hook.listen(0, '127.0.0.1', ok)); const u = `http://127.0.0.1:${(hook.address() as AddressInfo).port}`;
  Object.assign(process.env, { N8N_BASE_URL: u, N8N_API_KEY: 'k-n8n-teste', N8N_WEBHOOK_SECRET: 'segredo-hmac', RESEND_API_URL: u, RESEND_API_KEY: 'k-email-teste', EMAIL_FROM: 'a@b.co' });
});
beforeEach(async () => { await pool().query('delete from codfax.security_events'); hits = []; hookMode = 'ok'; s = await company(`Emp${++n}`); });
afterEach(async () => { await w?.stop(); w = null; await pool().query(`update codfax.tasks set status='cancelled' where status not in ('completed','failed','cancelled')`); });
afterAll(async () => { await llm.close(); hook.close(); await closePool(); });

const n8nBrain: Brain = ({ agent, turn, last }) => agent === 'Sofia'
  ? (turn === 0 ? calls(tool('n8n_run_workflow', { webhook_path: 'teste', purpose: 'validar', data: { oi: 1 } })) : done('retorno', JSON.stringify(last.content)))
  : turn === 0 ? calls(tool('delegate_task', { agent: 'marketing', title: 'Publicar', instructions: 'Acione o workflow' })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('fim', JSON.stringify(last.content));
const external = async () => { await act(s, 'set_mode', { mode: 'approved_execution' }); for (const kind of ['n8n', 'email']) await act(s, 'toggle_integration', { kind, enabled: true }); };
const pending = () => until(async () => (await q(s, `select * from approvals where status='pending'`))[0]);

describe('LUNA', () => {
  it('cria, delega com dependência, acompanha, passa pelo QA, consolida e deixa trilha', async () => {
    let qa = 0;
    brain(({ agent, turn, messages, first, last }) => {
      if (agent === 'Luna') {
        if (turn === 0) return calls(tool('delegate_task', { agent: 'finance', title: 'Números', instructions: 'Analise' }));
        if (turn === 1) return calls(tool('delegate_task', { agent: 'marketing', title: 'Plano', instructions: 'Planeje', needs_qa: true, depends_on: [/Tarefa ([\da-f-]{36})/.exec(last.content[0].content)![1]] }));
        return turn === 2 ? calls(tool('wait_for_team', {})) : done('Consolidado', JSON.stringify(last.content));
      }
      if (agent === 'Gustavo') return done('Sem lançamentos', 'RESULTADO-FINANCEIRO');
      if (agent === 'Diana') return calls(tool('submit_verdict', { approved: ++qa > 1, feedback: qa > 1 ? 'Bom' : 'Falta a data' }));
      expect(first).toContain('RESULTADO-FINANCEIRO');
      return done(messages.length > 1 ? 'v2 com data' : 'v1');
    });
    w = worker(); const id = await order(s, 'Faça um plano'); const t = await status(s, id, 'completed', 'failed');
    expect(t.status).toBe('completed'); expect(t.result.result).toContain('v2 com data'); expect(qa).toBe(2);
    const kinds = (await q(s, 'select kind from task_events order by id')).map((e) => e.kind);
    for (const k of ['created', 'working', 'delegated', 'waiting_team', 'qa', 'qa_rejected', 'completed']) expect(kinds).toContain(k);
    expect(await q(s, 'select * from delegations')).toHaveLength(4);
    expect((await q1(s, 'select sum(cost_usd) as n from usage_records')).n).toBeGreaterThan(0);
  });
  it('não conclui com tarefas em aberto nem aceita agente inexistente', async () => {
    brain(({ agent, turn, last }) => agent !== 'Luna' ? { ...done('ok'), delay: 300 } : turn === 0 ? calls(tool('delegate_task', { agent: 'fantasma', title: 'x', instructions: 'x' })) : turn === 1 ? (expect(last.content[0].is_error).toBe(true), calls(tool('delegate_task', { agent: 'finance', title: 'x', instructions: 'x' })))
      : turn === 2 ? done('cedo demais') : turn === 3 ? (expect(last.content[0].content).toContain('em andamento'), calls(tool('wait_for_team', {}))) : done('agora sim'));
    w = worker(); expect((await status(s, await order(s, 'x'), 'completed', 'failed')).result.summary).toBe('agora sim');
  });
  it('missão de vendas sem nada feito não aparece como concluída', async () => {
    brain(({ agent, turn }) => agent !== 'Luna' ? done('Não encontrei clientes') : turn === 0 ? calls(tool('delegate_task', { agent: 'growth-scout', title: 'Achar clientes', instructions: 'Ache' })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('Equipe trabalhou'));
    w = worker(); const t = await status(s, await order(s, 'Ache clientes'), 'completed', 'failed');
    expect(t.status).toBe('failed'); expect(t.error).toContain('sem entregar nada');
    const camila = await q1(s, `select t.* from tasks t join agents a on a.id=t.agent_id where a.slug='growth-scout'`); expect(camila.status).toBe('failed');
    expect((await q(s, `select 1 from tool_calls where tool='finish' and status='error'`)).length).toBeGreaterThanOrEqual(2);
  });
  it('o mesmo pedido falado de novo em outra hora segue a missão aberta', async () => {
    const a: any = await act(s, 'command', { text: 'Procura clientes barbearia em Campinas e manda mensagem', request_id: crypto.randomUUID() }); // eslint-disable-line @typescript-eslint/no-explicit-any
    const b: any = await act(s, 'command', { text: 'Luna, procurar clientes de barbearias em Campinas e mandar mensagem', request_id: crypto.randomUUID() }); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(b.id).toBe(a.id); expect(b.repetida).toBe(true); expect(await q(s, 'select 1 from tasks')).toHaveLength(1);
    const c: any = await act(s, 'command', { text: 'Quanto gastamos de token hoje?', request_id: crypto.randomUUID() }); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(c.id).not.toBe(a.id); expect((await q1(s, 'select instructions from tasks where id=$1', [c.id])).instructions).toContain('conversa_recente');
  });
  it('equipe completa com habilidades, guia de valores preenchido e revisão pela Renata', async () => {
    const slugs = (await q(s, 'select slug from agents')).map((a) => a.slug);
    for (const k of ['growth-scout-2', 'sdr-2', 'web-cinematic', 'web-dev', 'systems-dev']) expect(slugs).toContain(k);
    const caio = await q1(s, `select v.prompt from agent_versions v join agents a on a.id=v.agent_id where a.slug='web-cinematic' and v.status='active'`); expect(caio.prompt).toContain('GSAP');
    const neg: any = await query(s, 'business', {}); expect(neg.pricing_guide).toContain('Landing page'); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await q1(s, 'select goals from companies')).goals).not.toBe('');
    await act(s, 'ask_pricing_review', {}); expect((await q1(s, `select a.slug from tasks t join agents a on a.id=t.agent_id where t.title='Revisar o guia de valores'`)).slug).toBe('sales');
    await q(s, `update tasks set status='cancelled' where title='Revisar o guia de valores'`);
  });
  it('a mesma ordem enviada duas vezes vira uma missão só', async () => {
    const request_id = crypto.randomUUID(); const [a, b] = await Promise.all([act(s, 'command', { text: 'x', request_id }), act(s, 'command', { text: 'x', request_id })]);
    expect(a).toEqual(b); expect(await q(s, 'select 1 from tasks')).toHaveLength(1);
  });
});

describe('durabilidade', () => {
  it('sobrevive a kill -9 no meio da tarefa e retoma sem repetir efeitos', async () => {
    let slow = true;
    brain(({ turn }) => turn === 0 ? calls(tool('memory_save', { kind: 'decisao', content: 'fato único', confidence: 1 })) : slow ? { ...done('antes'), delay: 60_000 } : done('retomada'));
    const run = () => spawn(process.execPath, ['--import', 'tsx', 'src/worker/main.ts'], { env: { ...process.env, LEASE_SECONDS: '3' }, stdio: 'ignore' });
    const p1 = run(); const id = await order(s, 'lembrar'); await until(async () => (await q1(s, 'select steps from agent_runs where task_id=$1', [id]).catch(() => null))?.steps === 1 && (await q(s, 'select 1 from memories')).length);
    await new Promise((r) => setTimeout(r, 500)); p1.kill('SIGKILL'); expect((await q1(s, 'select status from tasks where id=$1', [id])).status).toBe('working');
    slow = false; const p2 = run();
    try { const t = await status(s, id, 'completed', 'failed'); expect(t.result.summary).toBe('retomada'); } finally { p2.kill('SIGTERM'); await new Promise((r) => p2.once('exit', r)); }
    expect(await q(s, 'select 1 from memories')).toHaveLength(1);
    expect((await q(s, `select message from task_events where kind='working'`)).map((e) => e.message)).toEqual(['Começou a trabalhar', 'Retomou a tarefa (tentativa 2)']);
  });
  it('tenta de novo em erro passageiro e falha ao esgotar', async () => {
    let k = 0; brain(() => ++k < 3 ? { content: [], status: 529 } : done('ok')); w = worker();
    await status(s, await order(s, 'a'), 'completed'); expect(k).toBe(3);
    brain(() => ({ content: [], status: 500 })); expect((await status(s, await order(s, 'b'), 'failed')).error).toContain('500');
  });
  it('dois motores não executam a mesma tarefa duas vezes', async () => {
    brain(() => ({ ...done('ok'), delay: 30 })); const before = llm.requests; const w2 = worker(); w = worker();
    const ids = await Promise.all(Array.from({ length: 8 }, (_, i) => order(s, `t${i}`))); for (const i of ids) await status(s, i, 'completed'); await w2.stop(); expect(llm.requests - before).toBe(8);
  });
  it('resultados antigos de ferramentas vão encurtados para o modelo, os recentes inteiros', () => {
    const big = 'x'.repeat(5000); const r = (id: string) => ({ role: 'user' as const, content: [{ type: 'tool_result' as const, tool_use_id: id, content: big }] }); const a = { role: 'assistant' as const, content: [{ type: 'text' as const, text: 'ok' }] };
    const out = compact([{ role: 'user', content: [{ type: 'text', text: 'tarefa' }] }, a, r('1'), a, r('2'), a, r('3'), a, r('4')]);
    const sizes = out.filter((m) => m.content[0]!.type === 'tool_result').map((m) => String((m.content[0] as unknown as { content: string }).content).length);
    expect(sizes[0]).toBeLessThan(900); expect(sizes[1]).toBeLessThan(900); expect(sizes[2]).toBe(5000); expect(sizes[3]).toBe(5000);
  });
  it('no limite a Luna libera mais tokens; esgotadas as liberações o agente fecha e marca o que falta', async () => {
    let soFinish = false;
    brain(({ turn, tools }) => { if (tools.every((x: { name: string }) => x.name === 'finish')) { soFinish = true; return done('parcial'); } return turn < 200 ? calls(tool('list_team', {})) : done('x'); });
    const id = await order(s, 'pesquisa longa'); await q(s, 'update tasks set token_budget=2000, extensions=2 where id=$1', [id]); w = worker();
    await status(s, id, 'completed'); expect(soFinish).toBe(true);
    expect((await q(s, `select 1 from task_events where task_id=$1 and message like 'A Luna liberou%'`, [id])).length).toBe(1);
  });
  it('limite de tokens para a equipe mesmo com IA de preço zero', async () => {
    await act(s, 'set_budget', { period: 'day', limit_tokens: 1000, limit_usd: null }); brain(({ turn }) => turn === 0 ? calls(tool('list_team', {})) : done('ok')); w = worker();
    const id = await order(s, 'x'); expect((await status(s, id, 'blocked')).error).toContain('tokens');
    const ctl: any = await query(s, 'control', {}); expect(ctl.porAgente.length).toBeGreaterThan(0); expect(ctl.calls.length).toBeGreaterThan(0); // eslint-disable-line @typescript-eslint/no-explicit-any
    await act(s, 'set_budget', { period: 'day', limit_tokens: 1500000, limit_usd: 5 });
  });
  it('sem chave de IA a tarefa bloqueia com explicação e volta quando a chave chega', async () => {
    const k = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
    try { w = worker(); const id = await order(s, 'x'); expect((await status(s, id, 'blocked')).error).toContain('ANTHROPIC_API_KEY'); await w.stop(); process.env.ANTHROPIC_API_KEY = k; brain(() => done('voltou')); w = worker(); await status(s, id, 'completed'); } finally { process.env.ANTHROPIC_API_KEY = k; }
  });
});

describe('controle humano', () => {
  it('efeito externo só acontece após aprovação, com assinatura e retorno validado', async () => {
    await external(); brain(n8nBrain); w = worker(); const id = await order(s, 'publique'); const a = await pending();
    await new Promise((r) => setTimeout(r, 300)); expect(hits).toHaveLength(0);
    await act(s, 'decide_approval', { id: a.id, approve: true, hash: a.payload_hash }); const t = await status(s, id, 'completed', 'failed');
    expect(hits).toHaveLength(1); const h = hits[0]!; expect(h.headers['x-codfax-signature']).toBe(`sha256=${createHmac('sha256', 'segredo-hmac').update(`${h.headers['x-codfax-timestamp']}.${h.body}`).digest('hex')}`);
    expect(JSON.parse(h.body)).toEqual({ idempotency_key: a.id, data: { oi: 1 } }); expect(t.result.result).toContain('recebido');
  });
  it('recusa e conteúdo adulterado não executam', async () => {
    await external(); brain(n8nBrain); w = worker(); let id = await order(s, 'a'); let a = await pending();
    await expect(act(s, 'decide_approval', { id: a.id, approve: true, hash: 'outro' })).rejects.toThrow('mudou'); await act(s, 'decide_approval', { id: a.id, approve: false, hash: a.payload_hash, note: 'hoje não' }); expect((await status(s, id, 'completed')).result.result).toContain('hoje não');
    id = await order(s, 'b'); a = await pending(); await q(s, `update approvals set payload='{"webhook_path":"outro"}' where id=$1`, [a.id]); await act(s, 'decide_approval', { id: a.id, approve: true, hash: a.payload_hash }); await status(s, id, 'completed'); expect(hits).toHaveLength(0);
  });
  it('parada geral interrompe a IA em curso e segura ações já aprovadas', async () => {
    await external(); brain(n8nBrain); w = worker(); const id = await order(s, 'a'); const a = await pending();
    await act(s, 'kill_switch', { on: true }); await act(s, 'decide_approval', { id: a.id, approve: true, hash: a.payload_hash }); const other = await order(s, 'b'); await new Promise((r) => setTimeout(r, 500));
    expect(hits).toHaveLength(0); expect((await q1(s, 'select status from tasks where id=$1', [other])).status).toBe('queued');
    await act(s, 'set_mode', { mode: 'safe' }); await act(s, 'kill_switch', { on: false }); await new Promise((r) => setTimeout(r, 400)); expect(hits).toHaveLength(0);
    await act(s, 'set_mode', { mode: 'approved_execution' }); await status(s, id, 'completed'); expect(hits).toHaveLength(1);
    brain(() => ({ ...done('lenta'), delay: 60_000 })); const c = await order(s, 'c'); await status(s, c, 'working'); await act(s, 'kill_switch', { on: true }); await status(s, c, 'queued');
  });
  it('resultado incerto não é repetido e avisa o dono', async () => {
    await external(); hookMode = '500'; brain(n8nBrain); w = worker(); const id = await order(s, 'a'); const a = await pending(); await act(s, 'decide_approval', { id: a.id, approve: true, hash: a.payload_hash });
    expect((await status(s, id, 'completed')).result.result).toContain('Não repita'); expect(hits).toHaveLength(1); expect((await q1(s, 'select status from approvals')).status).toBe('uncertain'); expect(await q(s, `select 1 from notifications where level='critical'`)).toHaveLength(1);
  });
  it('agente não usa ferramenta fora do escopo nem fora do modo', async () => {
    brain(({ turn, last, tools }) => { expect(tools.map((t) => t.name)).not.toContain('send_email'); return turn === 0 ? calls(tool('send_email', { to: 'a@b.co', subject: 'x', body: 'x' })) : done('fim', last.content[0].content); });
    w = worker(); expect((await status(s, await order(s, 'x'), 'completed')).result.result).toContain('não está no seu escopo'); expect(await q(s, `select 1 from audit_logs where action='tool_denied'`)).toHaveLength(1);
    await act(s, 'set_mode', { mode: 'observe' }); brain(({ turn, last }) => turn === 0 ? calls(tool('memory_save', { kind: 'decisao', content: 'x', confidence: 1 })) : done('fim', last.content[0].content)); expect((await status(s, await order(s, 'y'), 'completed')).result.result).toContain('observe');
  });
  it('orçamento bloqueia antes de gastar e libera quando há saldo', async () => {
    await act(s, 'set_budget', { period: 'day', limit_usd: 0.01 }); const before = llm.requests; brain(() => done('ok')); w = worker(); const id = await order(s, 'x');
    expect((await status(s, id, 'blocked')).error).toContain('Orçamento diário'); expect(llm.requests).toBe(before); await act(s, 'set_budget', { period: 'day', limit_usd: 5 }); await status(s, id, 'completed');
  });
  it('cancelar encerra a árvore inteira', async () => {
    brain(({ agent, turn }) => agent !== 'Luna' ? { ...done('x'), delay: 60_000 } : turn === 0 ? calls(tool('delegate_task', { agent: 'finance', title: 'x', instructions: 'x' })) : calls(tool('wait_for_team', {})));
    w = worker(); const id = await order(s, 'x'); await status(s, id, 'waiting_team'); await act(s, 'cancel_task', { id }); expect((await q(s, 'select distinct status from tasks')).map((x) => x.status)).toEqual(['cancelled']);
  });
  it('opt-out vale até o momento do envio', async () => {
    await external(); const l = await q1(s, `insert into leads(company_id,name,source_url,evidence) values ($1,'L','https://x.co','e') returning id`, [s.companyId]); await q(s, `insert into contacts(company_id,lead_id,channel,address,source_url) values ($1,$2,'email','c@x.co','https://x.co')`, [s.companyId, l.id]);
    brain(({ agent, turn, last }) => agent === 'Rafael' ? (turn === 0 ? calls(tool('send_email', { to: 'c@x.co', subject: 'Oi', body: 'Olá' })) : done('r', last.content[0].content)) : turn === 0 ? calls(tool('delegate_task', { agent: 'sdr', title: 'x', instructions: 'x' })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('f', last.content[0].content));
    w = worker(); const id = await order(s, 'x'); const a = await pending(); expect(a.payload.body).toContain('SAIR'); await act(s, 'opt_out', { channel: 'email', address: 'c@x.co' }); await act(s, 'decide_approval', { id: a.id, approve: true, hash: a.payload_hash });
    expect((await status(s, id, 'completed')).result.result).toContain('não receber'); expect(hits).toHaveLength(0);
  });
  it('primeira mensagem do Rafael não oferece nem aponta defeito', async () => {
    await external(); Object.assign(process.env, { EVOLUTION_API_BASE: process.env.N8N_BASE_URL, EVOLUTION_API_KEY: 'evo', EVOLUTION_INSTANCE: 'Executor de Leads V4' }); await act(s, 'toggle_integration', { kind: 'whatsapp', enabled: true }); const l = await q1(s, `insert into leads(company_id,name,source_url,evidence) values ($1,'B','https://b.co','e') returning id`, [s.companyId]); await q(s, `insert into contacts(company_id,lead_id,channel,address,source_url) values ($1,$2,'whatsapp','5511977776666','https://b.co')`, [s.companyId, l.id]);
    const erros: string[] = [];
    brain(({ agent, turn, last }) => { if (agent !== 'Rafael') return turn === 0 ? calls(tool('delegate_task', { agent: 'sdr', title: 'x', instructions: 'x' })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('f');
      if (turn > 0) erros.push(String(last.content[0].content));
      return turn === 0 ? calls(tool('send_whatsapp', { to: '5511977776666', body: 'Oi! Vi que vocês não têm site. Fazemos sites e automação.' })) : turn === 1 ? calls(tool('send_whatsapp', { to: '5511977776666', body: 'Vi que no site de vocês os preços não aparecem, isso confunde.' })) : turn === 2 ? calls(tool('send_whatsapp', { to: '5511977776666', body: 'Na home de vocês o preço mensal não aparece. Isso pode gerar desistências. Como é o processo atual?' })) : turn === 3 ? calls(tool('send_whatsapp', { to: '120363025@g.us', body: 'Oi pessoal' })) : turn === 4 ? calls(tool('send_whatsapp', { to: '5511977776666', body: 'Prezado, tudo bem? Como vocês marcam os clientes?' })) : turn === 5 ? calls(tool('send_whatsapp', { to: '5511977776666', body: 'Oi, tudo bem? Aqui é o Rafael. Como vocês fazem hoje pra marcar horário, é pelo WhatsApp mesmo?' })) : done('r'); });
    w = worker(); await order(s, 'x'); const a = await pending(); expect(a.payload.body).toContain('Como vocês fazem');
    expect(erros[0]).toContain('não pode falar'); expect(erros[1]).toMatch(/não pode falar|Não aponte defeito/); expect(erros[2]).toMatch(/defeito|não pode falar/); expect(erros[3]).toMatch(/Grupo|inválid/); expect(erros[4]).toContain('central de atendimento'); expect(a.payload.body).not.toContain('SAIR');
    await act(s, 'decide_approval', { id: a.id, approve: false, hash: a.payload_hash }); await act(s, 'toggle_integration', { kind: 'whatsapp', enabled: false }); for (const v of ['EVOLUTION_API_BASE', 'EVOLUTION_API_KEY', 'EVOLUTION_INSTANCE']) delete process.env[v];
  });
  it('sem resposta espera 7 dias; depois que o cliente responde a conversa segue', async () => {
    const l = await q1(s, `insert into leads(company_id,name,source_url,evidence) values ($1,'Z','https://z.co','e') returning id`, [s.companyId]);
    await q(s, `insert into contacts(company_id,lead_id,channel,address,source_url) values ($1,$2,'whatsapp','5511988887777','https://z.co')`, [s.companyId, l.id]);
    const t = await q1(s, `insert into tasks(company_id,agent_id,source,title,instructions,created_by,idempotency_key) values ($1,(select id from agents where slug='sdr'),'owner','x','x',null,'z1') returning id`, [s.companyId]);
    const r = await q1(s, `insert into agent_runs(company_id,task_id,agent_id,version_id) select $1,$2,t.agent_id,v.id from tasks t join agent_versions v on v.agent_id=t.agent_id and v.status='active' where t.id=$2 returning id`, [s.companyId, t.id]);
    await q(s, `insert into approvals(company_id,task_id,run_id,tool_use_id,agent_id,integration,action,target,payload,payload_hash,cost_note,rollback,status,expires_at,executed_at) select $1,$2,$3,'u',agent_id,'whatsapp','send_whatsapp','5511988887777','{}','h','-','-','executed',now()+interval '1 day',now()-interval '1 hour' from tasks where id=$2`, [s.companyId, t.id, r.id]);
    expect(await tenant(s.companyId, (c) => contactGuard(c, 'whatsapp', '5511988887777'))).toContain('7 dias');
    await q(s, `insert into inbound_messages(company_id,lead_id,channel,address,body) values ($1,$2,'whatsapp','5511988887777','Tenho interesse')`, [s.companyId, l.id]);
    expect(await tenant(s.companyId, (c) => contactGuard(c, 'whatsapp', '5511988887777'))).toBeNull();
  });
});

describe('isolamento e acesso', () => {
  it('RLS separa empresas em leitura, escrita, alteração e exclusão em todas as tabelas', async () => {
    const b = await company(`Outra${n}`); await act(s, 'save_memory', { kind: 'decisao', content: 'segredo da primeira' }); const id = await order(s, 'privado');
    expect(await q(b, 'select * from memories')).toHaveLength(0); expect((await q(b, 'select * from companies'))).toHaveLength(1);
    await expect(query(b, 'mission', { id })).rejects.toThrow('não encontrada'); await expect(act(b, 'cancel_task', { id })).rejects.toThrow();
    await expect(q(b, `insert into memories(company_id,kind,content) values ($1,'decisao','x')`, [s.companyId])).rejects.toThrow(/row-level security/);
    expect((await tenant(b.companyId, (c) => c.query(`update memories set content='x'`))).rowCount).toBe(0); expect((await tenant(b.companyId, (c) => c.query('delete from memories'))).rowCount).toBe(0);
    for (const { table_name: t } of (await pool().query(`select table_name from information_schema.columns where table_schema='codfax' and column_name='company_id' and table_name<>'sessions'`)).rows) expect((await q(b, `select 1 from ${t} where company_id=$1`, [s.companyId])).length, t).toBe(0);
    await expect(q(b, 'select password_hash from users')).rejects.toThrow(/permission denied/); await expect(q(b, 'select * from sessions')).rejects.toThrow(/permission denied/); await expect(q(b, 'delete from audit_logs')).rejects.toThrow(/permission denied/);
  });
  it('memória de um cliente não aparece na tarefa de outro', async () => {
    const [a, b] = [await act(s, 'save_client', { name: 'A' }), await act(s, 'save_client', { name: 'B' })] as { id: string }[]; await act(s, 'save_memory', { kind: 'contexto', content: 'cliente A vende café', client_id: a!.id }); await act(s, 'save_memory', { kind: 'contexto', content: 'nossa empresa atende café e bares' });
    brain(({ turn, last }) => turn === 0 ? calls(tool('memory_search', { query: 'café' })) : done('r', last.content[0].content)); w = worker();
    const rb = (await status(s, await order(s, 'x', { client_id: b!.id }), 'completed')).result.result; expect(rb).toContain('bares'); expect(rb).not.toContain('vende café'); expect((await status(s, await order(s, 'x', { client_id: a!.id }), 'completed')).result.result).toContain('vende café');
  });
  it('papéis limitam ações e login bloqueia força bruta', async () => {
    const v = { ...s, role: 'viewer', rank: 1 }; await expect(act(v, 'command', { text: 'x', request_id: crypto.randomUUID() })).rejects.toThrow('não permite'); await expect(act({ ...s, rank: 2 }, 'decide_approval', {})).rejects.toThrow('não permite');
    const tok = await login(s.email, 'senha-segura-1'); expect((await session(tok))?.companyId).toBe(s.companyId); expect(await session('falso')).toBeNull();
    for (let i = 0; i < 8; i++) await expect(login(s.email, 'errada')).rejects.toThrow('incorretos'); await expect(login(s.email, 'senha-segura-1')).rejects.toThrow('Muitas');
  });
});

describe('produção', () => {
  it('lead exige trecho literal de página aberta; proposta traz o valor e a conta da Vendas', async () => {
    let cap = '';
    brain(({ agent, turn, last, first }) => { if (agent === 'Luna') return turn === 0 ? calls(tool('delegate_task', { agent: 'growth-scout', title: 'x', instructions: cap })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('f', last.content[0].content);
      const c = /[\da-f-]{36}/.exec(first)?.[0] ?? crypto.randomUUID(); return turn === 0 ? calls(tool('save_lead', { name: 'Inventada', segment: 'x', city: 'x', capture_id: c, evidence: 'trecho que não existe', gap: 'x', confidence: 1 })) : done('r', last.content[0].content); });
    w = worker(); cap = 'sem captura'; expect((await status(s, await order(s, 'x'), 'completed', 'failed')).status).toBe('failed'); expect(await q(s, `select 1 from tool_calls where tool='save_lead' and status='error' and result like '%não é de uma página aberta%'`)).toHaveLength(1); expect(await q(s, 'select 1 from leads')).toHaveLength(0);
    const l = await q1(s, `insert into leads(company_id,name,source_url,evidence,stage) values ($1,'L','https://x.co','e','meeting') returning id`, [s.companyId]); await act(s, 'save_price', { code: 'site', name: 'Site', price_cents: 150000 });
    brain(({ agent, turn, last }) => agent === 'Renata' ? (turn === 0 ? calls(tool('create_proposal', { lead_id: l.id, title: 'P', scope: 'E', items: [{ name: 'Site', price_reais: 1500, qty: 1 }] })) : turn === 1 ? (expect(last.content[0].is_error).toBe(true), calls(tool('create_proposal', { lead_id: l.id, title: 'P', scope: 'E', pricing_reason: '20 horas de R$ 150', items: [{ name: 'Site', price_reais: 1500, qty: 2 }, { name: 'Hospedagem', price_reais: 90, monthly: true }] }))) : done('ok')) : turn === 0 ? calls(tool('delegate_task', { agent: 'sales', title: 'x', instructions: 'x' })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('ok'));
    await status(s, await order(s, 'y'), 'completed'); const pr = await q1(s, 'select total_cents,monthly_cents,scope from proposals'); expect(pr.total_cents).toBe(300000); expect(pr.monthly_cents).toBe(9000); expect(pr.scope).toContain('20 horas');
  });
  it('estúdio grava arquivos versionados e recusa segredos', async () => {
    const p = await act(s, 'save_project', { name: 'Site', kind: 'site' }) as { id: string };
    brain(({ agent, turn, last }) => agent === 'Valentina' ? [calls(tool('write_file', { project_id: p.id, path: 'index.html', content: '<p>1' })), calls(tool('write_file', { project_id: p.id, path: 'index.html', content: '<p>2' }), tool('write_file', { project_id: p.id, path: 'a.js', content: 'ghp_abc' }), tool('write_file', { project_id: p.id, path: '../x', content: 'x' })), calls(tool('read_file', { project_id: p.id, path: 'index.html' }))][turn] ?? done('r', last.content[0].content) : turn === 0 ? calls(tool('delegate_task', { agent: 'landing-studio', title: 'x', instructions: 'x', project_id: p.id })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('f', last.content[0].content));
    w = worker(); expect((await status(s, await order(s, 'x'), 'completed')).result.result).toContain('<p>2'); expect((await q(s, 'select path,version from project_assets'))).toEqual([{ path: 'index.html', version: 2 }]); expect(await q(s, 'select 1 from project_asset_versions')).toHaveLength(2);
  });
  it('só depois do aceite o briefing junta o que o cliente pediu e as imagens dele; a Luna passa o projeto ao dono', async () => {
    const l = await q1(s, `insert into leads(company_id,name,source_url,evidence,stage) values ($1,'Barbearia B','https://b.co','e','new') returning id`, [s.companyId]);
    await q(s, `insert into inbound_files(company_id,lead_id,mime,data) values ($1,$2,'image/png','iVBORw0KGgo=')`, [s.companyId, l.id]);
    const brief = { lead_id: l.id, name: 'Landing da Barbearia B', kind: 'landing_page', brief: 'Quer uma landing page com agendamento pelo WhatsApp, fotos do salão e lista de serviços.', pending: ['preços dos cortes'] };
    let pid = '';
    brain(({ agent, turn, last }) => agent === 'Rafael' ? (turn < 2 ? calls(tool('save_brief', brief)) : done('r', last.content[0].content))
      : turn === 0 ? calls(tool('delegate_task', { agent: 'sdr', title: 'x', instructions: 'x' })) : turn === 1 ? calls(tool('wait_for_team', {})) : turn === 2 ? calls(tool('handoff_project', { project_id: (pid = pid || 'x'), note: 'Produzir a landing' })) : done('f', last.content[0].content));
    w = worker(); const first = await order(s, 'briefing'); await status(s, first, 'completed', 'failed');
    expect(await q(s, 'select 1 from projects where lead_id=$1', [l.id])).toHaveLength(0); // sem aceite da proposta, sem coleta
    await q(s, `update leads set stage='replied' where id=$1`, [l.id]); await q(s, `insert into proposals(company_id,lead_id,title,scope,items,total_cents,status) values ($1,$2,'Landing','x','[]',180000,'accepted')`, [s.companyId, l.id]);
    const id = await order(s, 'briefing de novo'); await until(async () => (await q(s, 'select id from projects where lead_id=$1', [l.id]))[0]);
    const p = await q1(s, 'select id,kind,pending from projects where lead_id=$1', [l.id]); pid = p.id; expect(p.kind).toBe('landing_page'); expect(p.pending).toContain('preços');
    await status(s, id, 'completed'); expect((await q(s, 'select path from project_assets where project_id=$1', [p.id]))[0]!.path).toMatch(/^referencias\/.+\.png$/);
    expect((await q1(s, 'select handoff_at from projects where id=$1', [p.id])).handoff_at).toBeTruthy(); expect(await q(s, `select 1 from notifications where title like 'Projeto para você%'`)).toHaveLength(1);
  });
  it('colegas se ajudam: o Rafael pergunta o valor à Renata e recebe a resposta para o cliente', async () => {
    brain(({ agent, turn, last }) => agent === 'Rafael' ? (turn === 0 ? calls(tool('ask_colleague', { agent: 'sales', question: 'Cliente perguntou quanto fica a landing com agendamento' })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('r', last.content[0].content))
      : agent === 'Renata' ? done('Implantação R$ 1.800 e mensalidade R$ 120') : turn === 0 ? calls(tool('delegate_task', { agent: 'sdr', title: 'x', instructions: 'x' })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('f', last.content[0].content));
    w = worker(); const id = await order(s, 'responda o cliente'); await status(s, id, 'completed', 'failed');
    expect(JSON.stringify(await q(s, `select result from tasks where title='Pergunta de Rafael'`))).toContain('Implantação');
  });
  it('aprovação que falhou pode ser tentada de novo, com o número corrigido', async () => {
    const t = await q1(s, `insert into tasks(company_id,agent_id,source,title,instructions,idempotency_key) values ($1,(select id from agents where slug='sdr'),'owner','x','x','rt1') returning id`, [s.companyId]);
    const r = await q1(s, `insert into agent_runs(company_id,task_id,agent_id,version_id) select $1,$2,t.agent_id,v.id from tasks t join agent_versions v on v.agent_id=t.agent_id and v.status='active' where t.id=$2 returning id`, [s.companyId, t.id]);
    const a = await q1(s, `insert into approvals(company_id,task_id,run_id,tool_use_id,agent_id,integration,action,target,payload,payload_hash,cost_note,rollback,status,expires_at,result) select $1,$2,$3,'u',agent_id,'whatsapp','send_whatsapp','554198877665','{"to":"554198877665","body":"oi"}','h','-','-','failed',now()+interval '1 day','HTTP 400' from tasks where id=$2 returning id`, [s.companyId, t.id, r.id]);
    await act(s, 'retry_approval', { id: a.id });
    const b = await q1(s, 'select status,target,payload from approvals where id=$1', [a.id]); expect(b.status).toBe('approved'); expect(b.target).toBe('5541998877665'); expect(b.payload.to).toBe('5541998877665');
    await expect(act(s, 'retry_approval', { id: a.id })).rejects.toThrow(); await q(s, `delete from approvals where id=$1`, [a.id]); await q(s, `update tasks set status='cancelled' where id=$1`, [t.id]);
  });
  it('aceite do cliente só vale para proposta que saiu com aprovação do dono', async () => {
    const l = await q1(s, `insert into leads(company_id,name,source_url,evidence,stage) values ($1,'Clínica C','https://c.co','e','replied') returning id`, [s.companyId]);
    const p = await q1(s, `insert into proposals(company_id,lead_id,title,scope,items,total_cents) values ($1,$2,'Agenda','x','[]',200000) returning id`, [s.companyId, l.id]);
    brain(({ agent, turn, last }) => agent === 'Rafael' ? (turn === 0 ? calls(tool('record_client_decision', { proposal_id: p.id, accepted: true, note: 'Fechado' })) : done('r', last.content[0].content))
      : turn === 0 ? calls(tool('delegate_task', { agent: 'sdr', title: 'x', instructions: 'x' })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('f', last.content[0].content));
    w = worker(); await status(s, await order(s, 'a'), 'completed', 'failed'); expect((await q1(s, 'select status from proposals where id=$1', [p.id])).status).toBe('draft');
    await q(s, `update proposals set status='sent' where id=$1`, [p.id]); await status(s, await order(s, 'b'), 'completed');
    expect((await q1(s, 'select status from proposals where id=$1', [p.id])).status).toBe('accepted'); expect(await q(s, `select 1 from notifications where title like '%aceitou a proposta'`)).toHaveLength(1);
  });
  it('agente novo nasce rascunho, só roda depois que o dono ativa', async () => {
    brain(({ agent, turn }) => agent === 'Lucas' ? (turn === 0 ? calls(tool('create_agent_draft', { slug: 'suporte', name: 'Suporte', department: 'Suporte', mission: 'Ajudar', prompt: 'Ajude', tools: ['delegate_task'], notes: 'x' })) : turn === 1 ? calls(tool('create_agent_draft', { slug: 'suporte', name: 'Suporte', department: 'Suporte', mission: 'Ajudar', prompt: 'Ajude', tools: ['memory_search'], notes: 'x' })) : done('ok')) : agent === 'Suporte' ? done('atendi') : turn === 0 ? calls(tool('delegate_task', { agent: 'agent-builder', title: 'x', instructions: 'x' })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('ok'));
    w = worker(); await status(s, await order(s, 'x'), 'completed'); const a = await q1(s, `select * from agents where slug='suporte'`); expect(a.status).toBe('draft'); await act(s, 'activate_draft', { id: a.id });
    brain(({ agent, turn, last }) => agent === 'Suporte' ? done('atendi') : turn === 0 ? calls(tool('delegate_task', { agent: 'suporte', title: 'x', instructions: 'x' })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('f', last.content[0].content)); expect((await status(s, await order(s, 'y'), 'completed')).result.result).toContain('atendi');
  });
  it('Operação 24h abre turnos sozinha, sem empilhar, e para quando desligada', async () => {
    await expect(act(s, 'set_autopilot', { enabled: true, every_hours: 1, goals: '' })).rejects.toThrow('meta'); brain(({ first }) => { expect(first).toContain('conseguir 3 clientes'); return done('turno feito'); }); await act(s, 'set_autopilot', { enabled: true, every_hours: 1, goals: 'conseguir 3 clientes' }); w = worker();
    await until(async () => (await q(s, `select 1 from tasks where source='schedule' and status='completed'`)).length === 1); await q(s, 'update schedules set next_run=now()'); await until(async () => (await q(s, `select 1 from tasks where source='schedule' and status='completed'`)).length === 2);
    await act(s, 'set_autopilot', { enabled: false, every_hours: 1, goals: 'x' }); await q(s, 'update schedules set next_run=now()'); await new Promise((r) => setTimeout(r, 900)); expect(await q(s, 'select 1 from tasks')).toHaveLength(2);
  });
  it('n8n: no ar não é o mesmo que autenticado', async () => { hookMode = '401'; expect(await act(s, 'check_integration', { kind: 'n8n' })).toMatchObject({ reachable: true, authenticated: false }); hookMode = 'ok'; expect(await act(s, 'check_integration', { kind: 'n8n' })).toMatchObject({ authenticated: true }); expect(JSON.stringify(await q(s, 'select * from integration_health'))).not.toContain('k-n8n'); });
});

describe('meta e Pix', () => {
  it('gera BR Code válido e confere CRC', async () => {
    const { crc16, normalizeKey, pixCode } = await import('../src/core/pix'); expect(crc16('123456789')).toBe('29B1'); const k = pixCode({ key: '123e4567-e12b-12d1-a456-426655440000', name: 'Fulano de Tal', city: 'BRASILIA', cents: 1050, txid: 'ABC1' });
    const read = (s: string) => { const o: Record<string, string> = {}; for (let i = 0; i < s.length;) { const n = +s.slice(i + 2, i + 4); o[s.slice(i, i + 2)] = s.slice(i + 4, i + 4 + n); i += 4 + n; } return o; }; const o = read(k);
    expect(o).toMatchObject({ '00': '01', '52': '0000', '53': '986', '54': '10.50', '58': 'BR', '59': 'Fulano de Tal', '60': 'BRASILIA' }); expect(read(o['26']!)).toEqual({ '00': 'br.gov.bcb.pix', '01': '123e4567-e12b-12d1-a456-426655440000' }); expect(o['63']).toBe(crc16(k.slice(0, -4)));
    expect(normalizeKey('(11) 98888-7777', 'telefone')).toBe('+5511988887777'); expect(normalizeKey('111.111.111-11', 'cpf')).toBeNull(); expect(normalizeKey('529.982.247-25', 'cpf')).toBe('52998224725');
  });
  it('só proposta aceita vira cobrança; receita entra uma vez e move a meta', async () => {
    await act(s, 'set_goal', { cents: 1000000, start: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), days: 7 }); await act(s, 'save_pix', { type: 'email', key: 'Pix@Codfax.co', name: 'CODFAX', city: 'São Paulo' }); expect(JSON.stringify(await q(s, 'select * from audit_logs'))).not.toContain('odfax.co"');
    const l = await q1(s, `insert into leads(company_id,name,source_url,evidence) values ($1,'L','https://x.co','e') returning id`, [s.companyId]); const p = await q1(s, `insert into proposals(company_id,lead_id,title,scope,items,total_cents) values ($1,$2,'Site','x','[]',300000) returning id`, [s.companyId, l.id]);
    brain(({ agent, turn, last }) => agent === 'Renata' ? (turn === 0 ? calls(tool('create_charge', { proposal_id: p.id, percent: 50 })) : done('r', last.content[0].content)) : turn === 0 ? calls(tool('delegate_task', { agent: 'sales', title: 'x', instructions: 'x' })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('f', last.content[0].content)); w = worker();
    expect((await status(s, await order(s, 'cobre'), 'completed', 'failed')).status).toBe('failed'); expect(await q(s, `select 1 from tool_calls where tool='create_charge' and status='error' and result like '%ainda não foi marcada%'`)).toHaveLength(1); await act(s, 'set_proposal_status', { id: p.id, status: 'accepted' }); expect((await status(s, await order(s, 'cobre'), 'completed')).result.result).toContain('br.gov.bcb.pix');
    const c = await q1(s, 'select * from charges'); expect(c.amount_cents).toBe(150000); const r = await Promise.allSettled([act(s, 'confirm_charge', { id: c.id }), act(s, 'confirm_charge', { id: c.id })]); expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((await query(s, 'office', {}) as any).stats.goal).toMatchObject({ done: 150000, cents: 1000000, days_left: 7 }); // eslint-disable-line @typescript-eslint/no-explicit-any
  });
  it('projeto de cliente só é entregue revisado, pago e confirmado pelo dono', async () => {
    const k = await act(s, 'save_client', { name: 'K' }) as { id: string }; const p = await act(s, 'save_project', { name: 'Site', kind: 'site', client_id: k.id }) as { id: string }; await act(s, 'save_pix', { type: 'email', key: 'a@b.co', name: 'C', city: 'SP' });
    const deliver = (x = s) => act(x, 'set_project_status', { id: p.id, status: 'delivered' }); await expect(deliver()).rejects.toThrow('QA'); await act(s, 'create_charge', { description: 'Site', cents: 100, project_id: p.id });
    brain(({ agent, turn }) => agent === 'Valentina' ? (turn === 0 ? calls(tool('write_file', { project_id: p.id, path: 'index.html', content: '<p>1' })) : done('ok')) : agent === 'Diana' ? calls(tool('submit_verdict', { approved: true, feedback: 'ok' })) : turn === 0 ? calls(tool('delegate_task', { agent: 'landing-studio', title: 'x', instructions: 'x', project_id: p.id, needs_qa: true })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('ok'));
    w = worker(); await status(s, await order(s, 'x', { client_id: k.id }), 'completed'); await expect(deliver()).rejects.toThrow('pagamento'); await act(s, 'confirm_charge', { id: (await q1(s, 'select id from charges')).id }); await expect(deliver({ ...s, rank: 3 })).rejects.toThrow('proprietário');
    await q(s, 'update project_assets set updated_at=now()'); await expect(deliver()).rejects.toThrow('versão atual'); await q(s, `update project_assets set updated_at=now()-interval '1 hour'`); await deliver();
  });
  it('proposta aceita com item mensal cria mensalidade e cobra sem duplicar', async () => {
    await act(s, 'save_pix', { type: 'email', key: 'a@b.co', name: 'C', city: 'SP' }); await act(s, 'save_subscription', { description: 'Hospedagem', cents: 9900, next_due: new Date().toISOString().slice(0, 10) }); w = worker(); await until(async () => (await q(s, 'select 1 from charges')).length === 1); await new Promise((r) => setTimeout(r, 1000)); expect(await q(s, 'select 1 from charges')).toHaveLength(1);
    const l = await q1(s, `insert into leads(company_id,name,source_url,evidence) values ($1,'L','https://x.co','e') returning id`, [s.companyId]); const p = await q1(s, `insert into proposals(company_id,lead_id,title,scope,items,total_cents,monthly_cents) values ($1,$2,'Site','x','[]',1,5000) returning id`, [s.companyId, l.id]); for (let i = 0; i < 2; i++) await act(s, 'set_proposal_status', { id: p.id, status: 'accepted' }); expect(await q(s, 'select 1 from subscriptions where amount_cents=5000')).toHaveLength(1);
  });
  it('meta semanal fecha e abre a próxima sozinha', async () => {
    const d = (k: number) => new Date(Date.now() - k * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); await act(s, 'set_goal', { cents: 1000000, start: d(16), days: 7, repeat: true }); await act(s, 'save_entry', { kind: 'receita', description: 'x', amount_cents: 5000, occurred_on: d(12), realized: true });
    w = worker(); const g = await until(async () => { const x = (await query(s, 'finance', {}) as any).goal; return x.days_left > 0 && x; }); expect(g).toMatchObject({ start: d(2), end: d(-4), days_left: 5, done: 0 }); expect((await q1(s, `select body from notifications where title='Fechamento da meta'`)).body).toContain('R$ 50,00 recebidos'); // eslint-disable-line @typescript-eslint/no-explicit-any
  });
  it('aviso de pagamento exige assinatura, valor exato e não duplica', async () => {
    const { POST } = await import('../app/api/pix/route'); await act(s, 'save_pix', { type: 'email', key: 'a@b.co', name: 'C', city: 'SP' }); await act(s, 'create_charge', { description: 'x', cents: 5000 }); const c = await q1(s, 'select * from charges'); const secret = process.env.PIX_WEBHOOK_SECRET = 'segredo-do-webhook-com-32-letras';
    const send = (amount_cents: number, key = secret, at = Date.now()) => { const b = JSON.stringify({ txid: c.txid, amount_cents }); const ts = String(Math.floor(at / 1000)); return POST(new Request('http://x/api/pix', { method: 'POST', body: b, headers: { 'x-codfax-timestamp': ts, 'x-codfax-signature': `sha256=${createHmac('sha256', key).update(`${ts}.${b}`).digest('hex')}` } })).then((r) => r.status); };
    expect([await send(5000, 'errada'), await send(5000, secret, Date.now() - 1e6), await send(1), await send(5000), await send(5000)]).toEqual([401, 401, 409, 200, 200]); expect(await q(s, 'select 1 from finance_entries')).toHaveLength(1);
  });
  it('monitor lê o computador real e a Luna consulta', async () => { process.env.MONITOR_COMPUTER = '1'; try { const { monitor } = await import('../src/core/monitor'); await monitor(); brain(({ turn, last }) => turn === 0 ? calls(tool('computer_status', {})) : done('r', last.content[0].content)); w = worker(); const r = (await status(s, await order(s, 'como está o pc?'), 'completed')).result.result; expect(r).toContain('disk_free_gb'); expect(r).toContain('programs'); } finally { delete process.env.MONITOR_COMPUTER; } });
});

describe('segurança', () => {
  it('palavra de emergência trava tudo sem usar IA; só o dono destrava', async () => {
    await external(); brain(n8nBrain); w = worker(); await order(s, 'x'); const a = await pending(); const tok = await login(s.email, 'senha-segura-1'); const before = llm.requests;
    expect(await act(s, 'command', { text: 'Luna, CLÔVER agora', request_id: crypto.randomUUID() })).toEqual({ locked: true }); expect(llm.requests).toBe(before); expect(await session(tok)).toBeNull();
    expect(await q1(s, 'select locked,kill_switch from companies')).toEqual({ locked: true, kill_switch: true }); expect((await q1(s, 'select status from approvals where id=$1', [a.id])).status).toBe('expired'); expect(await q(s, 'select 1 from integrations where enabled')).toHaveLength(0);
    await expect(login(s.email, 'senha-segura-1')).rejects.toThrow('travado'); expect(await session(await login(s.email, 'senha-segura-1', true))).not.toBeNull(); expect((await q1(s, 'select kill_switch from companies')).kill_switch).toBe(true); expect(hits).toHaveLength(0);
  });
  it('vigia alerta, avisa quando normaliza e trava em ataque', async () => {
    const { sendAlerts, watch } = await import('../src/core/security'); const { system } = await import('../src/db/pool'); await act(s, 'set_security', { word: '', phone: '(11) 90000-0000' }); const look = () => system((c) => watch(c, { id: s.companyId })); const put = (k: number) => pool().query(`insert into codfax.security_events(company_id,kind) select $1,'login_failed' from generate_series(1,$2::int)`, [s.companyId, k]);
    await pool().query('delete from codfax.security_events'); expect(await look()).toBeNull(); expect(await q(s, 'select 1 from incidents')).toHaveLength(0); await put(5); expect(await look()).toBeNull(); await look(); expect(await q(s, 'select 1 from incidents')).toHaveLength(1); await pool().query('delete from codfax.security_events'); await look();
    expect((await q(s, 'select text from alerts order by id')).map((x) => x.text.slice(0, 19))).toEqual(['CODFAX, alerta: Vár', 'CODFAX, normalizado']);
    Object.assign(process.env, { EVOLUTION_API_BASE: process.env.N8N_BASE_URL, EVOLUTION_API_KEY: 'evo', EVOLUTION_INSTANCE: 'Executor de Leads V4' }); try { await sendAlerts(); } finally { for (const v of ['EVOLUTION_API_BASE', 'EVOLUTION_API_KEY', 'EVOLUTION_INSTANCE']) delete process.env[v]; } expect(hits.filter((h) => h.url === '/message/sendText/Executor%20de%20Leads%20V4').map((h) => JSON.parse(h.body).number)).toContain('5511900000000');
    await put(25); w = worker(); await until(async () => (await q1(s, 'select locked from companies')).locked); await pool().query('delete from codfax.security_events');
  });
  it('contrato sai da proposta, não é enviado incompleto e assinado não muda', async () => {
    const l = await q1(s, `insert into leads(company_id,name,source_url,evidence) values ($1,'Cliente X','https://x.co','e') returning id`, [s.companyId]); const p = await q1(s, `insert into proposals(company_id,lead_id,title,scope,items,total_cents,monthly_cents) values ($1,$2,'Site','Uma página','[{"qty":1,"name":"Site","price_cents":150000}]',150000,9900) returning id`, [s.companyId, l.id]);
    await act(s, 'create_contract', { id: p.id }); const k = await q1(s, 'select * from contracts'); for (const x of ['Cliente X', '1.500,00', '99,00', 'senha fraca', 'culpa grave']) expect(k.text).toContain(x); await expect(act(s, 'save_contract', { id: k.id, text: k.text, status: 'sent' })).rejects.toThrow('PREENCHER');
    const text = k.text.replace(/\[PREENCHER[^\]]*\]/g, 'ok'); await act(s, 'save_contract', { id: k.id, text, status: 'signed' }); await expect(act(s, 'save_contract', { id: k.id, text: `${text} x`, status: 'signed' })).rejects.toThrow('assinado');
  });
});

describe('outros provedores', () => {
  it('IA compatível com chat/completions executa ferramentas e exige preço', async () => {
    let k = 0; const seen: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    const srv = http.createServer(async (rq, rs) => { let b = ''; for await (const d of rq) b += d; seen.push(JSON.parse(b)); k++; rs.setHeader('content-type', 'application/json'); rs.end(JSON.stringify({ choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: `c${k}`, type: 'function', function: k === 1 ? { name: 'memory_save', arguments: '{"kind":"decisao","content":"via nexus","confidence":1}' } : { name: 'finish', arguments: '{"summary":"ok","result":"ok"}' } }] } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })); });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok)); Object.assign(process.env, { LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'k', OPENAI_CHAT_URL: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1/chat/completions` });
    try { w = worker(); const id = await order(s, 'x'); expect((await status(s, id, 'blocked')).error).toContain('MODEL_PRICE_USD'); process.env.MODEL_PRICE_USD = '1,1,1,1'; await act(s, 'retry_task', { id }); await status(s, id, 'completed'); expect(await q(s, 'select 1 from memories')).toHaveLength(1); expect(seen[1].messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1' }); }
    finally { await w?.stop(); w = null; for (const v of ['LLM_PROVIDER', 'OPENAI_API_KEY', 'OPENAI_CHAT_URL', 'MODEL_PRICE_USD']) delete process.env[v]; srv.close(); }
  });
  it('Evolution envia o texto aprovado', async () => {
    const { execute } = await import('../src/core/integrations'); Object.assign(process.env, { EVOLUTION_API_BASE: process.env.N8N_BASE_URL, EVOLUTION_API_KEY: 'evo', EVOLUTION_INSTANCE: 'Executor de Leads V4' });
    try { await execute('send_whatsapp', { to: '5511999990000', body: 'Olá' }, 'id'); const h = hits.find((x) => x.url.startsWith('/message/sendText/')); expect(h).toMatchObject({ url: '/message/sendText/Executor%20de%20Leads%20V4', body: '{"number":"5511999990000","text":"Olá"}' }); expect(h!.headers.apikey).toBe('evo'); } finally { for (const v of ['EVOLUTION_API_BASE', 'EVOLUTION_API_KEY', 'EVOLUTION_INSTANCE']) delete process.env[v]; }
  });
});

describe('reunião por voz', () => {
  it('abre só com a frase inteira; ordem de verdade continua ordem', async () => {
    const { opens } = await import('../src/core/intent'); for (const t of ['abre o escritório reúne o povo pra reunião', 'chama todo mundo pra reunião', 'Luna, reunir os agentes', 'reúne a equipe', 'Reúna todos os agentes agora, por favor', 'chama o time', 'reunião da equipe', 'Luna, junta o pessoal aqui']) expect(opens(t), t).toBe('team'); for (const t of ['abre o escritório', 'Luna, abre o local deles', 'mostra o painel']) expect(opens(t), t).toBe('office');
    for (const t of ['reúna os agentes para criar um site', 'marque uma reunião com o cliente João', 'como estamos hoje?', 'chame o cliente', 'abre um projeto novo']) expect(opens(t), t).toBeNull(); expect(await act(s, 'command', { text: 'Luna, reunir os agentes', request_id: crypto.randomUUID() })).toEqual({ open: 'team' }); expect(await q(s, 'select 1 from tasks')).toHaveLength(0);
  });
});

describe('web', () => {
  it('barra rede interna', async () => { for (const ip of ['127.0.0.1', '10.1.1.1', '169.254.169.254', '192.168.0.1', '::1', 'fd00::1', '::ffff:127.0.0.1']) expect(isPublicIp(ip), ip).toBe(false); expect(isPublicIp('8.8.8.8')).toBe(true); for (const u of ['http://127.0.0.1/', 'http://localhost/', 'http://[::1]/', 'file:///etc/passwd', 'http://2130706433/']) await expect(fetchPage(u), u).rejects.toThrow(); });
  it('extrai texto e verifica site', () => { expect(toText('<script>x</script><p>Ol&aacute; A&amp;B</p><a href="mailto:a@b.co">Fale</a>')).toContain('Fale (mailto:a@b.co)'); expect(checkSite([{ path: 'index.html', content: '<!doctype html><html lang="pt"><head><title>a</title><meta name="viewport" content="x"><meta name="description" content="x"></head><body><main><h1>a</h1><a href="b.html">b</a></main></body></html>' }])).toEqual(['index.html: arquivo ausente: b.html']); });
});
