import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { closePool, pool } from './pool';
import { AGENTS } from '../core/catalog';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
export async function migrate() {
  const c = await pool().connect();
  try {
    await c.query('create schema if not exists codfax; create table if not exists codfax.schema_migrations (name text primary key, at timestamptz not null default now())');
    for (const f of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) {
      await c.query('begin');
      try {
        // trava por transação: funciona também atrás do pooler do Supabase
        await c.query('select pg_advisory_xact_lock(727001)'); if ((await c.query('select 1 from codfax.schema_migrations where name=$1', [f])).rowCount) { await c.query('commit'); continue; }
        await c.query(await readFile(path.join(dir, f), 'utf8'));
        await c.query('insert into codfax.schema_migrations(name) values ($1)', [f]);
        await c.query('commit');
        console.log('migração aplicada:', f);
      } catch (e) { await c.query('rollback'); throw e; }
    }
    await syncAgents(c);
  } finally { c.release(); }
}
/** Leva as instruções novas aos agentes do sistema. Agente que o proprietário editou fica como está. */
async function syncAgents(c: import('pg').PoolClient) {
  await c.query('begin');
  try {
    await c.query('select pg_advisory_xact_lock(727002)');
    for (const a of AGENTS) {
      const rows = (await c.query(`select v.id,v.agent_id,v.company_id,v.prompt,v.tools from codfax.agent_versions v join codfax.agents g on g.id=v.agent_id where g.slug=$1 and g.is_system and v.status='active' and v.created_by='sistema'`, [a.slug])).rows;
      for (const v of rows) {
        if (v.prompt === a.prompt && [...v.tools].sort().join() === [...a.tools].sort().join()) continue;
        await c.query(`update codfax.agent_versions set status='retired' where id=$1`, [v.id]);
        await c.query(`insert into codfax.agent_versions(company_id,agent_id,version,prompt,tools,status,notes,created_by) values ($1,$2,(select max(version)+1 from codfax.agent_versions where agent_id=$2),$3,$4,'active','Treinamento atualizado','sistema')`, [v.company_id, v.agent_id, a.prompt, a.tools]);
        console.log('agente atualizado:', a.name);
      }
    }
    await c.query('commit');
  } catch (e) { await c.query('rollback'); throw e; }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) migrate().then(closePool, (e) => { console.error(e.message); process.exit(1); });
