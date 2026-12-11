// Sobe tudo no computador: banco próprio, site e motor 24h. Abrir de novo só traz a janela.
import EmbeddedPostgres from 'embedded-postgres';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, watchFile, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { app, ensureEnv, file, home, packed, readEnv, setEnv } from './env.mjs';
process.title = 'CODFAX'; process.chdir(app);
const port = Number(process.env.PORT ?? 3000), dbPort = Number(process.env.CODFAX_DB_PORT ?? 54329), host = process.env.CODFAX_HOST ?? '127.0.0.1', url = `http://localhost:${port}`, show = process.argv.includes('--abrir') || process.env.CODFAX_OPEN === '1';
const pause = async (m) => { console.error(`\n${m}`); if (show && process.stdin.isTTY) { console.error('Aperte Enter para fechar.'); await new Promise((ok) => process.stdin.once('data', ok)); } process.exit(1); };
function openWindow() {
  const run = (cmd, a) => { const k = spawn(cmd, a, { stdio: 'ignore', detached: true }); k.on('error', () => console.log(`Abra ${url} no navegador.`)); k.unref(); };
  if (process.platform !== 'win32') return run(process.platform === 'darwin' ? 'open' : 'xdg-open', [url]);
  const e = process.env; const b = [e['ProgramFiles(x86)'], e.ProgramFiles, e.LOCALAPPDATA].filter(Boolean).flatMap((d) => [path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')]).find((f) => existsSync(f));
  if (b) run(b, [`--app=${url}`]); else run('cmd', ['/c', 'start', '', url]);
}
const free = (p) => new Promise((ok) => { const s = net.createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true))).listen(p, '127.0.0.1'); });
if (!await free(port)) {
  const ours = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).then((j) => 'worker' in j, () => false);
  if (ours) { if (show) openWindow(); console.log('A CODFAX já está ligada.'); setTimeout(() => process.exit(0), 800); await new Promise(() => {}); }
  await pause(`A porta ${port} está sendo usada por outro programa. Feche-o e abra a CODFAX de novo.`);
}
if (!await free(dbPort)) await pause(`A porta ${dbPort} está em uso. A CODFAX pode estar fechando: espere um minuto e tente de novo.`);
if (process.platform === 'win32' && ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll'].some((f) => !existsSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', f)))) await pause('Falta um componente da Microsoft neste computador. Instale e abra a CODFAX de novo:\nhttps://aka.ms/vs/17/release/vc_redist.x64.exe');
ensureEnv(); const data = path.join(home, '.data'); mkdirSync(data, { recursive: true }); for (const k of ['N8N_WEBHOOK_SECRET', 'PIX_WEBHOOK_SECRET']) if (!readEnv()[k]) setEnv(k, randomBytes(32).toString('hex'));
const pw = path.join(data, 'senha-do-banco'); if (!existsSync(pw)) { writeFileSync(pw, randomBytes(24).toString('hex')); try { chmodSync(pw, 0o600); } catch { /* Windows */ } }
const password = readFileSync(pw, 'utf8'); const dir = path.join(data, 'pg'); let last = '';
const note = (m) => { last = String(m?.message ?? m ?? '').slice(-600) || last; };
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'codfax', password, port: dbPort, persistent: true, createPostgresUser: process.getuid?.() === 0, initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-c', 'listen_addresses=127.0.0.1'], onLog: note, onError: note });
try {
  if (!existsSync(path.join(dir, 'PG_VERSION'))) { console.log('Criando o banco da CODFAX…'); await pg.initialise(); }
  await pg.start(); const c = pg.getPgClient(); await c.connect(); if (!(await c.query(`select 1 from pg_database where datname='codfax'`)).rowCount) await c.query('create database codfax'); await c.end();
} catch (e) { await pause(`O banco não abriu: ${e?.message ?? e ?? ''} ${last}`); }
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'beforeExit']) process.removeAllListeners(s); // o banco só fecha depois do site e do motor
const env = () => ({ ...process.env, ...readEnv(), DATABASE_URL: `postgres://codfax:${password}@127.0.0.1:${dbPort}/codfax`, DATABASE_SSL: '', NODE_ENV: 'production', PORT: String(port), HOSTNAME: host, CODFAX_HOME: home, ...(host === '127.0.0.1' ? { CODFAX_LOCAL: '1' } : {}) });
const next = path.join('node_modules', 'next', 'dist', 'bin', 'next'); const CMD = packed ? { migrate: ['migrar.mjs'], web: ['server.js'], worker: ['motor.mjs'] } : { migrate: ['--import', 'tsx', 'src/db/migrate.ts'], web: [next, 'start', '-p', String(port), '-H', host], worker: ['--import', 'tsx', 'src/worker/main.ts'] };
let closing = false; const kids = new Set(); const end = (k) => new Promise((ok) => { k.once('exit', ok); k.kill('SIGTERM'); setTimeout(() => { k.kill('SIGKILL'); ok(); }, 10_000).unref(); });
const stop = async (code = 0) => { if (closing) return; closing = true; console.log('\nFechando com segurança…'); await Promise.all([...kids].map(end)); await pg.stop(); process.exit(code); };
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => stop());
const step = (a) => spawnSync(process.execPath, a, { stdio: 'inherit', env: env() }).status === 0;
if (!step(CMD.migrate)) await stop(1);
if (!packed && !existsSync('.next/BUILD_ID')) { console.log('Preparando o site (só na primeira vez, leva alguns minutos)…'); if (!step([next, 'build'])) await stop(1); }
let renew = false; const keep = (name, a, wait = 1000) => { const t0 = Date.now(); const k = spawn(process.execPath, a, { stdio: 'inherit', env: env() }); kids.add(k); k.on('exit', () => { kids.delete(k); if (closing) return; const w = renew ? 100 : Date.now() - t0 > 60_000 ? 1000 : Math.min(wait * 2, 30_000); if (!renew) console.log(`${name} parou. Religando em ${w / 1000}s.`); setTimeout(() => { if (!closing) keep(name, a, w); }, w); }); };
keep('O site', CMD.web); keep('O motor', CMD.worker);
// chave trocada na tela "Chaves": site e motor voltam com o valor novo
watchFile(file, { interval: 700 }, async (a, b) => { if (a.mtimeMs === b.mtimeMs || closing || renew) return; renew = true; console.log('Chaves atualizadas. Religando a equipe…'); await Promise.all([...kids].map(end)); setTimeout(() => { renew = false; }, 1500); });
console.log(`\nCODFAX ligada em ${url}\nEsta janela mantém a equipe trabalhando: pode minimizar, mas não feche.\n`);
if (show) (async () => { for (let i = 0; i < 90 && !closing; i++) { if (await fetch(`http://127.0.0.1:${port}/entrar`).then((r) => r.ok, () => false)) return openWindow(); await new Promise((r) => setTimeout(r, 1000)); } })();
