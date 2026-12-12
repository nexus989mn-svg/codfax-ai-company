import pg from 'pg';

// bigint e numeric chegam como texto por padrão; aqui todos cabem em number.
pg.types.setTypeParser(20, Number);
pg.types.setTypeParser(1700, Number);
pg.types.setTypeParser(1082, (v) => v); // date puro, sem fuso

export type Db = pg.PoolClient;
/** Sem processo ligado direto: o motor trabalha em turnos. */
export const cloud = () => process.env.VERCEL === '1' || process.env.CODFAX_CLOUD === '1';
const g = globalThis as unknown as { __codfaxPool?: pg.Pool };

export function pool(): pg.Pool {
  if (!g.__codfaxPool) {
    // a ligação Vercel + Supabase cria POSTGRES_URL sozinha; os parâmetros dela brigam com o TLS daqui
    const raw = process.env.DATABASE_URL || process.env.POSTGRES_URL; const url = cloud() ? raw?.split('?')[0] : raw;
    if (!url) throw new Error('DATABASE_URL não configurada');
    g.__codfaxPool = new pg.Pool({
      connectionString: url, max: Number(process.env.DB_POOL_MAX ?? (cloud() ? 4 : 8)), ...(cloud() ? { idleTimeoutMillis: 5000, connectionTimeoutMillis: 15_000 } : {}),
      // sem o certificado do Supabase a conexão é cifrada e a senha nunca trafega (SCRAM); com DATABASE_CA_CERT também confere a identidade
      ssl: process.env.DATABASE_SSL === 'true' || (cloud() && process.env.DATABASE_SSL !== 'false') ? { rejectUnauthorized: !/supabase\.(com|co)/.test(url ?? '') || !!process.env.DATABASE_CA_CERT, ca: process.env.DATABASE_CA_CERT } : undefined,
    });
    // sem isto, uma queda do banco no meio de uma consulta derruba o processo inteiro
    g.__codfaxPool.on('connect', (c) => { c.on('error', () => {}); });
    g.__codfaxPool.on('error', (e) => console.error(JSON.stringify({ level: 'error', msg: 'conexão ociosa com o banco caiu', error: e.message })));
  }
  return g.__codfaxPool;
}
export async function closePool() { await g.__codfaxPool?.end(); g.__codfaxPool = undefined; }

async function tx<T>(setup: (c: Db) => Promise<unknown>, fn: (c: Db) => Promise<T>): Promise<T> {
  let c = await pool().connect();
  let broken = false;
  // na nuvem o processo congela entre pedidos e a conexão guardada pode ter caído
  if (cloud()) try { await c.query('select 1'); } catch { c.release(true); c = await pool().connect(); }
  try {
    await c.query('begin');
    await setup(c);
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => { broken = true; });
    throw e;
  } finally { c.release(broken); }
}
/** Transação presa a uma empresa: o Postgres aplica RLS com o papel codfax_app. */
export const tenant = <T>(companyId: string, fn: (c: Db) => Promise<T>) =>
  tx((c) => c.query(`select set_config('search_path','codfax,public',true), set_config('app.company_id',$1,true), set_config('role','codfax_app',true)`, [companyId]), fn);
/** Transação do sistema (login, reserva da fila). Nunca recebe entrada de agente. */
export const system = <T>(fn: (c: Db) => Promise<T>) =>
  tx((c) => c.query(`select set_config('search_path','codfax,public',true)`), fn);

export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export const many = async <T = Row>(c: Db, sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows as T[];
export const one = async <T = Row>(c: Db, sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0] as T | undefined;
