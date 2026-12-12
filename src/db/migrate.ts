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
    // Agente novo do sistema entra também nas empresas que já existem.
    for (const [i, a] of AGENTS.entries()) {
      for (const co of (await c.query(`select id from codfax.companies co where not exists (select 1 from codfax.agents g where g.company_id=co.id and g.slug=$1)`, [a.slug])).rows) {
        const g = (await c.query(`insert into codfax.agents(company_id,slug,name,department,mission,is_system,max_steps,position) values ($1,$2,$3,$4,$5,true,30,$6) returning id`, [co.id, a.slug, a.name, a.department, a.mission, i])).rows[0];
        await c.query(`insert into codfax.agent_versions(company_id,agent_id,version,prompt,tools,status,notes,created_by) values ($1,$2,1,$3,$4,'active','Versão inicial','sistema')`, [co.id, g.id, a.prompt, a.tools]);
        console.log('agente novo:', a.name);
      }
    }
    for (const a of AGENTS) {
      await c.query(`update codfax.agents set mission=$2,department=$3 where slug=$1 and is_system and mission<>$2`, [a.slug, a.mission, a.department]);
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
