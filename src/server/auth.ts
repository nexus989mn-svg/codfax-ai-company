import { createHash, randomBytes, scrypt as _s, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { cloud, one, system, type Row } from '../db/pool';
import { code, codeOk, ensureClock, storeKeys } from './vault';
import { audit } from '../core/log';
import { seedCompany } from '../core/catalog';
import { alert, securityEvent } from '../core/security';
import { setAutopilot } from '../core/engine';
import { normalizeKey } from '../core/pix';

const scrypt = promisify(_s) as (p: string, s: Buffer, n: number, o: object) => Promise<Buffer>;
const OPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export async function hashPassword(p: string) { const s = randomBytes(16); return `${s.toString('hex')}:${(await scrypt(p, s, 32, OPT)).toString('hex')}`; }
async function verify(p: string, h: string) { const [s, k] = h.split(':'); return timingSafeEqual(await scrypt(p, Buffer.from(s!, 'hex'), 32, OPT), Buffer.from(k!, 'hex')); }
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const DUMMY = `${'00'.repeat(16)}:${'00'.repeat(32)}`;
export const COOKIE = 'codfax_session';
export class HttpError extends Error { constructor(public status: number, m: string) { super(m); } }
export interface Session { userId: string; companyId: string; role: string; rank: number; name: string; email: string }

async function open(userId: string, companyId: string) {
  const token = randomBytes(32).toString('base64url');
  await system((c) => c.query(`insert into sessions(token_hash,user_id,company_id,expires_at) values ($1,$2,$3,now()+interval '14 days')`, [sha(token), userId, companyId]));
  return token;
}
export const needsSetup = () => system(async (c) => !await one(c, 'select 1 from users limit 1'));
export async function setup(i: { company: string; profile: string; name: string; email: string; password: string; token?: string; goal_cents?: number; goal_days?: number; daily_usd?: number; autopilot?: boolean; from?: string }) {
  const need = process.env.SETUP_TOKEN;
  if (!need && process.env.CODFAX_LOCAL !== '1') throw new HttpError(403, 'Defina SETUP_TOKEN no servidor para criar a primeira conta');
  if (cloud() && !code()) throw new HttpError(403, 'O código de instalação (SETUP_TOKEN) precisa ter pelo menos 16 caracteres. Troque na Vercel e publique de novo.');
  if (cloud()) await throttle('codigo', i.from ?? '');
  if (need && sha(i.token ?? '') !== sha(need)) throw new HttpError(403, 'Código de instalação incorreto');
  const pw = await hashPassword(i.password);
  const r = await system(async (c) => {
    await c.query('select pg_advisory_xact_lock(727002)');
    if (await one(c, 'select 1 from users limit 1')) throw new HttpError(409, 'O sistema já foi configurado');
    return createCompany(c as never, i, pw);
  });
  await ensureClock(); if (cloud() && !process.env.N8N_WEBHOOK_SECRET) await storeKeys({ N8N_WEBHOOK_SECRET: randomBytes(32).toString('hex') });
  return open(r.userId, r.companyId);
}
/** Limite por endereço, antes de qualquer conta pesada. */
async function throttle(kind: string, from: string) { const n = await system(async (c) => { await c.query('insert into login_attempts(key) values ($1)', [`${kind}@${from}`]); return (await one(c, `select count(*) as n from login_attempts where key=$1 and at>now()-interval '15 minutes'`, [`${kind}@${from}`]))!.n; }); if (n > (kind === 'codigo' ? 6 : 20)) throw new HttpError(429, 'Muitas tentativas. Espere 15 minutos.'); }
/** Esqueci a senha, na nuvem: vale o código de instalação, que só o dono tem. Derruba os acessos abertos. */
export async function recover(i: { email: string; token: string; password: string; from?: string }) {
  if (!cloud()) throw new HttpError(404, 'No computador, use "CODFAX - nova senha" no Menu Iniciar'); await throttle('codigo', i.from ?? '');
  const key = i.email.toLowerCase(); const u = codeOk(i.token) ? await system((c) => one(c, `select u.id,m.company_id from users u join memberships m on m.user_id=u.id where u.email=$1 and m.role='owner' limit 1`, [key])) : null;
  if (!u) { await system((c) => securityEvent(c, null, 'login_failed', 'recuperação')); throw new HttpError(401, 'E-mail ou código incorretos'); }
  const h = await hashPassword(i.password);
  await system(async (c) => { await c.query('update users set password_hash=$2 where id=$1', [u.id, h]); await c.query('delete from sessions where user_id=$1', [u.id]); await c.query('delete from login_attempts where key like $1', [`${key}%`]); await audit(c, u.company_id, `user:${key}`, 'password_reset_code'); await alert(c, u.company_id, 'CODFAX: a senha do proprietário foi trocada com o código de instalação.'); });
}
export async function createCompany(c: Parameters<typeof seedCompany>[0], i: { company: string; profile?: string; name: string; email: string; goal_cents?: number; goal_days?: number; daily_usd?: number; autopilot?: boolean }, pw: string) {
  const co = (await one(c, 'insert into companies(name,profile) values ($1,$2) returning id', [i.company, i.profile ?? '']))!;
  const phone = normalizeKey(process.env.ALERT_PHONE ?? '', 'telefone')?.slice(1) ?? null; if (phone) await c.query('update companies set alert_phone=$2 where id=$1', [co.id, phone]);
  if (i.goal_cents) await c.query(`update companies set goal_cents=$2,goal_repeat=true,goal_start=(now() at time zone timezone)::date,goal_end=(now() at time zone timezone)::date+$3::int-1 where id=$1`, [co.id, i.goal_cents, i.goal_days ?? 7]);
  const u = (await one(c, 'insert into users(email,name,password_hash) values ($1,$2,$3) returning id', [i.email.toLowerCase(), i.name, pw]))!;
  await c.query(`insert into memberships(company_id,user_id,role) values ($1,$2,'owner')`, [co.id, u.id]);
  await seedCompany(c, co.id);
  if (process.env.PIX_KEY && i.goal_cents) { const k = normalizeKey(process.env.PIX_KEY, process.env.PIX_TYPE || 'aleatoria'); if (k && process.env.PIX_NAME && process.env.PIX_CITY) await c.query('update companies set pix_key=$2,pix_name=$3,pix_city=$4 where id=$1', [co.id, k, process.env.PIX_NAME, process.env.PIX_CITY]); }
  if (i.daily_usd !== undefined) await c.query(`update budgets set limit_usd=case period when 'day' then $2::numeric else $2::numeric*31 end where company_id=$1`, [co.id, i.daily_usd]);
  if (i.autopilot) { await c.query(`update companies set mode='approved_execution',goals='Conseguir clientes reais com dor comprovada, fechar projetos pagos e mensalidades, e cuidar bem de quem já comprou.' where id=$1`, [co.id]); await setAutopilot(c, co.id, u.id, { enabled: true, every_hours: 1 }); } await audit(c, co.id, `user:${i.email}`, 'company_created', i.company);
  return { companyId: co.id as string, userId: u.id as string };
}
export async function login(email: string, password: string, unlock = false, from = '') {
  if (cloud()) await throttle('ip', from);
  const mail = email.toLowerCase(); const key = cloud() ? `${mail}|${from}` : mail; // na nuvem, quem erra de fora não tranca o dono
  const tries = await system(async (c) => { await c.query('insert into login_attempts(key) values ($1)', [key]); return (await one(c, `select count(*) as n from login_attempts where key=$1 and at>now()-interval '15 minutes'`, [key]))!.n; });
  if (tries > 8) await system((c) => securityEvent(c, null, 'login_failed', 'bloqueado por excesso')); if (tries > 8) throw new HttpError(429, 'Muitas tentativas. Espere 15 minutos.');
  const u = await system((c) => one(c, 'select u.id,u.password_hash,m.company_id,m.role,co.locked from users u join memberships m on m.user_id=u.id join companies co on co.id=m.company_id where u.email=$1 order by m.created_at limit 1', [mail]));
  const ok = await verify(password, u?.password_hash ?? DUMMY); // mesmo tempo para e-mail inexistente
  if (!u || !ok) await system((c) => securityEvent(c, u?.company_id ?? null, 'login_failed')); if (!u || !ok) throw new HttpError(401, 'E-mail ou senha incorretos');
  if (u.locked) {
    if (u.role !== 'owner') throw new HttpError(403, 'O sistema está travado. Só o proprietário pode destravar.'); if (!unlock) throw new HttpError(423, 'O sistema está travado por segurança.');
    await system(async (c) => { await c.query('update companies set locked=false,unlocked_at=now() where id=$1', [u.company_id]); await audit(c, u.company_id, `user:${mail}`, 'unlock'); await alert(c, u.company_id, 'CODFAX destravada pelo proprietário. Os agentes seguem parados até você religar.'); });
  }
  await system(async (c) => { await c.query('delete from login_attempts where key=$1', [key]); await audit(c, u.company_id, `user:${mail}`, 'login'); });
  if (u.role === 'owner') await ensureClock(); // endereço pode ter mudado
  return open(u.id, u.company_id);
}
export async function session(token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  const r = await system((c) => one<Row>(c, `select s.user_id,s.company_id,m.role,r.rank,u.name,u.email from sessions s join memberships m on m.user_id=s.user_id and m.company_id=s.company_id join roles r on r.slug=m.role join users u on u.id=s.user_id join companies co on co.id=s.company_id and not co.locked where token_hash=$1 and expires_at>now()`, [sha(token)]));
  return r ? { userId: r.user_id, companyId: r.company_id, role: r.role, rank: r.rank, name: r.name, email: r.email } : null;
}
export const logout = (token: string) => system((c) => c.query('delete from sessions where token_hash=$1', [sha(token)]));
