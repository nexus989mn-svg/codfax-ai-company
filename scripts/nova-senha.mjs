// Esqueci a senha: só funciona neste computador, no usuário do Windows que instalou a CODFAX. Só o dono da empresa troca.
import pg from 'pg';
import path from 'node:path';
import readline from 'node:readline';
import { existsSync, readFileSync } from 'node:fs';
import { randomBytes, scryptSync } from 'node:crypto';
import { home } from './env.mjs';
process.title = 'CODFAX - nova senha'; const tty = process.stdin.isTTY;
const lines = tty ? null : readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const ask = (q, secret) => new Promise((ok) => {
  process.stdout.write(q); if (!tty) return lines.next().then((r) => ok(r.value ?? ''));
  let v = ''; process.stdin.setRawMode(true); process.stdin.setEncoding('utf8'); process.stdin.resume();
  const on = (s) => { if (s.startsWith('\x1b')) return; for (const ch of s) {
    if (ch === '\x03') { process.stdin.setRawMode(false); process.exit(1); }
    if (ch === '\r' || ch === '\n') { process.stdin.off('data', on); process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write('\n'); return ok(v); }
    if (ch === '\b' || ch === '\x7f') { if (v) { v = v.slice(0, -1); process.stdout.write('\b \b'); } } else if (ch >= ' ') { v += ch; process.stdout.write(secret ? '*' : ch); }
  } }; process.stdin.on('data', on);
});
const finish = async (m, code = 0) => { console.log(`\n${m}\n`); if (tty) await ask('Aperte Enter para fechar.'); process.exit(code); };
console.log('\nCODFAX - CRIAR UMA SENHA NOVA\n');
const pw = path.join(home, '.data', 'senha-do-banco'); if (!existsSync(pw)) await finish('A CODFAX ainda não foi aberta neste computador. Abra o ícone CODFAX primeiro.', 1);
const c = new pg.Client({ host: '127.0.0.1', port: Number(process.env.CODFAX_DB_PORT ?? 54329), user: 'codfax', password: readFileSync(pw, 'utf8'), database: 'codfax', connectionTimeoutMillis: 8000 }); c.on('error', () => {});
try { await c.connect(); } catch { await finish('A CODFAX está desligada. Abra o ícone CODFAX, espere a tela aparecer e tente de novo.', 1); }
try {
  await c.query('set search_path to codfax');
  const us = (await c.query(`select u.id,u.email,m.company_id from users u join memberships m on m.user_id=u.id where m.role='owner' order by m.created_at`)).rows; if (!us.length) await finish('Ainda não existe conta. Abra a CODFAX e crie a sua.', 1);
  let u = us[0]; if (us.length > 1) { us.forEach((x, i) => console.log(`${i + 1}. ${x.email}`)); u = us[Number(await ask('\nNúmero da conta: ')) - 1]; if (!u) await finish('Número inválido. Nada mudou.', 1); }
  console.log(`Seu e-mail de entrada é: ${u.email}\n\nEscolha uma senha com pelo menos 10 caracteres. Ela aparece como ****.\n`);
  let a; for (;;) { a = await ask('Senha nova: ', true); if (!a && !tty) await finish('Nada mudou.', 1); if (a.length < 10 || a.length > 200) { console.log('Precisa ter de 10 a 200 caracteres.\n'); continue; } if (a === await ask('Digite de novo: ', true)) break; console.log('As duas ficaram diferentes. Tente de novo.\n'); }
  const s = randomBytes(16); const h = `${s.toString('hex')}:${scryptSync(a, s, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex')}`; // igual a src/server/auth.ts
  await c.query('begin'); await c.query('update users set password_hash=$2 where id=$1', [u.id, h]); await c.query('delete from sessions where user_id=$1', [u.id]); await c.query('delete from login_attempts where key=$1', [u.email]);
  await c.query(`insert into audit_logs(company_id,actor,action) values ($1,$2,'password_reset_local')`, [u.company_id, `user:${u.email}`]); await c.query('commit');
  await finish(`Pronto, senha trocada. Entre com ${u.email} e a senha nova, no computador e no celular.`);
} catch (e) { await finish(`Não deu certo e nada mudou: ${e.message}`, 1); }
