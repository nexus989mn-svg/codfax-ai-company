import { createCompany, hashPassword, type Session } from '../../src/server/auth';
import { migrate } from '../../src/db/migrate';
import { many, one, pool, system, tenant, type Row } from '../../src/db/pool';
import { runWorker } from '../../src/core/engine';
import { act } from '../../src/server/actions';
import { randomUUID } from 'node:crypto';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://codfax_owner@127.0.0.1:55432/codfax_test';
if (!/test/.test(process.env.DATABASE_URL)) throw new Error('Os testes apagam o banco: use um banco com "test" no nome');
process.env.ANTHROPIC_API_KEY = 'chave-de-teste'; process.env.ZAP_QUALQUER_HORA = '1'; process.env.BACKOFF_SCALE = '0.01'; delete process.env.ANTHROPIC_MODEL;
export async function reset() { await pool().query('drop schema if exists codfax cascade'); await migrate(); }
export async function company(name: string): Promise<Session> {
  const email = `${name.toLowerCase()}@teste.local`; const pw = await hashPassword('senha-segura-1');
  const r = await system((c) => createCompany(c, { company: name, name, email }, pw));
  return { ...r, role: 'owner', rank: 4, name, email };
}
export const order = async (s: Session, text: string, extra: Row = {}) => (await act(s, 'command', { text, request_id: randomUUID(), ...extra }) as Row).id as string;
export const q = (s: Session, sql: string, p: unknown[] = []) => tenant(s.companyId, (c) => many(c, sql, p));
export const q1 = async (s: Session, sql: string, p: unknown[] = []) => (await tenant(s.companyId, (c) => one(c, sql, p)))!;
export function worker() { const ac = new AbortController(); const p = runWorker(ac.signal, { tickMs: 40 }); return { stop: async () => { ac.abort(); await p; } }; }
export async function until<T>(fn: () => Promise<T | undefined | false | null>, ms = 15_000): Promise<T> {
  const end = Date.now() + ms; for (;;) { const r = await fn(); if (r) return r; if (Date.now() > end) throw new Error('tempo esgotado esperando condição'); await new Promise((x) => setTimeout(x, 40)); }
}
export const status = (s: Session, id: string, ...want: string[]) => until(async () => { const t = await q1(s, 'select * from tasks where id=$1', [id]); return want.includes(t.status) && t; });
