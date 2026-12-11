import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { closePool, pool } from './pool';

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
  } finally { c.release(); }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) migrate().then(closePool, (e) => { console.error(e.message); process.exit(1); });
