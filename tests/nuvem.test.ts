import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { company, order, q, q1, reset } from './support/env';
import { calls, done, modelServer, tool } from './support/model-server';
import { closePool, pool } from '../src/db/pool';
import { pending, runShift } from '../src/core/engine';
import { act } from '../src/server/actions';
import { query } from '../src/server/queries';
import { login, recover, session, setup, type Session } from '../src/server/auth';
import { clockOk, wakeUrl, ensureClock, loadKeys, seal, unseal } from '../src/server/vault';

let llm: Awaited<ReturnType<typeof modelServer>>; let s: Session; let n = 0; const keep = { ...process.env }; const CODE = 'codigo-longo-de-teste-123';
const wake = async () => (await pool().query('select codfax.wake() as w')).rows[0].w as boolean;
beforeAll(async () => {
  await reset(); Object.assign(process.env, { CODFAX_CLOUD: '1', DATABASE_SSL: 'false', SETUP_TOKEN: CODE, CODFAX_URL: 'https://codfax.exemplo.app' }); llm = await modelServer(() => done('ok')); process.env.LLM_BASE_URL = llm.url; process.env.LLM_PROVIDER = 'anthropic';
  // faz o papel da extensão pg_net
  await pool().query(`drop schema if exists net cascade; create schema net; create table net.calls(url text,headers jsonb); create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ insert into net.calls values (url,headers) returning 1::bigint $$`);
});
beforeEach(async () => { await pool().query(`delete from codfax.login_attempts; delete from codfax.worker_heartbeats; update codfax.tasks set status='cancelled' where status not in ('completed','failed','cancelled'); delete from net.calls`); s = await company(`Nuvem${++n}`); });
afterAll(async () => { await pool().query('drop schema if exists net cascade'); await llm.close(); await closePool(); for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep); });

describe('Turnos', () => {
  it('trabalha em equipe, encerra sozinho e fica marcado como vivo', async () => {
    llm.brain = ({ agent, turn, last }) => agent !== 'Luna' ? done('números', 'PARTE-DA-EQUIPE') : turn === 0 ? calls(tool('delegate_task', { agent: 'finance', title: 'N', instructions: 'x' })) : turn === 1 ? calls(tool('wait_for_team', {})) : done('fim', JSON.stringify(last.content));
    const id = await order(s, 'Faça'); const t0 = Date.now(); expect(await runShift({ tickMs: 50 })).toBe('feito'); expect(Date.now() - t0).toBeLessThan(15_000);
    const t = await q1(s, `select * from tasks where id='${id}'`); expect(t.status).toBe('completed'); expect(t.result.result).toContain('PARTE-DA-EQUIPE');
    expect(await pending()).toBe(false); await order(s, 'outra'); expect(await pending()).toBe(true);
    const o = await query(s, 'office', {}) as any; expect(o.worker).toMatchObject({ online: true, cloud: true }); // eslint-disable-line @typescript-eslint/no-explicit-any
  });
  it('para no limite, não perde o que já fez e o próximo turno continua', async () => {
    let calls_ = 0; llm.brain = ({ turn }) => { calls_++; return turn < 4 ? { ...calls(tool('company_status', {})), delay: 250 } : done('terminei'); };
    const id = await order(s, 'Longa'); await runShift({ softMs: 400, tickMs: 50 }); const a = await q1(s, `select status,attempts from tasks where id='${id}'`); expect(a).toMatchObject({ status: 'queued', attempts: 0 }); const before = calls_; expect(before).toBeGreaterThan(0); expect(before).toBeLessThan(5);
    expect((await q1(s, 'select count(*)::int as n from usage_records')).n).toBe(before);
    while ((await q1(s, `select status from tasks where id='${id}'`)).status !== 'completed' && calls_ < 20) await runShift({ softMs: 400, tickMs: 50 });
    expect(calls_).toBe(5); // nenhuma chamada paga duas vezes
  });
  it('só um turno por vez, e assume se o anterior morreu', async () => {
    llm.brain = () => ({ ...done('ok'), delay: 500 }); await order(s, 'x'); const r = await Promise.all([runShift({ tickMs: 50 }), runShift({ tickMs: 50 })]); expect(r.sort()).toEqual(['feito', 'ocupado']);
    await pool().query(`update codfax.worker_heartbeats set running=2,beat_at=now()-interval '2 minutes'`); expect(await runShift({ tickMs: 50 })).toBe('feito');
  });
  it('resposta da IA que estoura o tempo conta como tentativa', async () => {
    process.env.LLM_TIMEOUT_MS = '200'; llm.brain = () => ({ ...done('tarde'), delay: 800 }); const id = await order(s, 'x'); await runShift({ tickMs: 50, softMs: 600 }); delete process.env.LLM_TIMEOUT_MS;
    expect((await q1(s, `select attempts from tasks where id='${id}'`)).attempts).toBeGreaterThan(0);
  });
});
describe('Despertador', () => {
  it('só chama quando há trabalho ou a cada 10 minutos, com o segredo certo', async () => {
    await ensureClock(); expect(await wake()).toBe(true); expect(await wake()).toBe(false);
    await order(s, 'x'); expect(await wake()).toBe(true); const c = (await pool().query('select * from net.calls')).rows.at(-1); expect(c.url).toBe('https://codfax.exemplo.app/api/turno'); expect(await clockOk(c.headers.authorization, null)).toBe(true); expect(await clockOk('Bearer errado', null)).toBe(false); expect(await clockOk(null, null)).toBe(false); expect(await clockOk(null, 'errada')).toBe(false); expect(await clockOk(null, new URL(wakeUrl()!).searchParams.get('k'))).toBe(true); process.env.CRON_SECRET = 'segredo-cron-da-vercel'; expect(await clockOk('Bearer segredo-cron-da-vercel', null)).toBe(true); delete process.env.CRON_SECRET;
    await act(s, 'kill_switch', { on: true }); expect(await wake()).toBe(false); await act(s, 'kill_switch', { on: false }); expect(await wake()).toBe(true);
    await pool().query(`insert into codfax.worker_heartbeats(worker_id,running) values ('turno',1)`); expect(await wake()).toBe(false);
  });
  it('agentes e telas não leem chaves nem o segredo', async () => { for (const t of ['app_keys', 'clock']) await expect(q(s, `select * from ${t}`)).rejects.toThrow(/permission denied/); await expect(q(s, 'select wake()')).rejects.toThrow(/permission denied/); });
});
describe('Chaves e acesso na nuvem', () => {
  it('guarda cifrado, devolve só ao processo e o que está na Vercel vence', async () => {
    process.env.GITHUB_TOKEN = 'definido-na-vercel'; await act(s, 'save_keys', { GITHUB_TOKEN: 'da-tela', EXECUTOR_TOKEN: 'segredo-do-github-xyz', N8N_BASE_URL: 'https://n8n.exemplo.com' }); const raw = (await pool().query(`select value from codfax.app_keys where name='EXECUTOR_TOKEN'`)).rows[0].value as Buffer; expect(raw.toString('latin1')).not.toContain('segredo-do-github');
    expect(process.env.GITHUB_TOKEN).toBe('definido-na-vercel'); expect(process.env.EXECUTOR_TOKEN).toBe('segredo-do-github-xyz'); expect(JSON.stringify(await query(s, 'keys', {}))).not.toContain('segredo-do-github');
    expect(() => unseal('VERCEL_TOKEN', seal('EXECUTOR_TOKEN', 'a'))).toThrow(); process.env.SETUP_TOKEN = 'outro-codigo-bem-longo-9'; expect(() => unseal('EXECUTOR_TOKEN', raw)).toThrow(); await loadKeys(true); expect(process.env.EXECUTOR_TOKEN).toBeUndefined(); expect((await query(s, 'keys', {}) as { broken: boolean }).broken).toBe(true); process.env.SETUP_TOKEN = CODE; await loadKeys(true); expect(process.env.EXECUTOR_TOKEN).toBe('segredo-do-github-xyz');
  });
  it('esqueci a senha exige o código, derruba acessos e tem limite', async () => {
    const mail = (await pool().query('select email from codfax.users where id=$1', [s.userId])).rows[0].email as string;
    await expect(recover({ email: mail, token: 'errado', password: 'senha-nova-123', from: '1.1.1.1' })).rejects.toThrow('incorretos'); await recover({ email: mail, token: CODE, password: 'senha-nova-123', from: '1.1.1.1' });
    const t = await login(mail, 'senha-nova-123', false, '1.1.1.1'); expect((await session(t))?.userId).toBe(s.userId); await recover({ email: mail, token: CODE, password: 'senha-nova-456', from: '1.1.1.1' }); expect(await session(t)).toBeNull();
    for (let i = 0; i < 6; i++) await recover({ email: mail, token: 'x', password: 'senha-nova-123', from: '2.2.2.2' }).catch(() => {}); await expect(recover({ email: mail, token: CODE, password: 'senha-nova-123', from: '2.2.2.2' })).rejects.toThrow('Muitas tentativas');
  });
  it('quem erra senha de fora não tranca o dono nem trava a empresa', async () => {
    const mail = (await pool().query('select email from codfax.users where id=$1', [s.userId])).rows[0].email as string; await recover({ email: mail, token: CODE, password: 'senha-nova-123', from: '9.9.9.9' });
    for (let k = 0; k < 4; k++) for (let i = 0; i < 9; i++) await login(mail, 'errada', false, `6.6.6.${k}`).catch(() => {}); await runShift({ tickMs: 50 });
    expect(await session(await login(mail, 'senha-nova-123', false, '7.7.7.7'))).toBeTruthy(); expect((await q1(s, 'select locked from companies')).locked).toBe(false);
  });
  it('a primeira conta exige código longo', async () => { const i = { company: 'X', profile: '', name: 'X', email: 'x@x.co', password: 'senha-nova-123', from: '3.3.3.3' }; await expect(setup({ ...i, token: 'errado' })).rejects.toThrow('incorreto'); process.env.SETUP_TOKEN = 'curto'; await expect(setup({ ...i, token: 'curto' })).rejects.toThrow('16'); process.env.SETUP_TOKEN = CODE; });
});
