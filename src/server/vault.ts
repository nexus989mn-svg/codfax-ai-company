import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { cloud, many, one, system } from '../db/pool';
import { log } from '../core/log';
/* Nuvem: as chaves ficam cifradas no banco. O segredo que abre (SETUP_TOKEN) fica só na Vercel, então o banco sozinho não revela nada. */
export const CODE_MIN = 16;
export const code = () => { const v = process.env.SETUP_TOKEN ?? ''; return v.length >= CODE_MIN ? v : null; };
export const codeOk = (v: string) => { const c = code(); const h = (s: string) => createHash('sha256').update(s).digest(); return !!c && timingSafeEqual(h(v), h(c)); };
let master: { of: string; key: Buffer } | null = null;
const key = () => { const c = code(); if (!c) throw new Error('SETUP_TOKEN ausente ou curto'); if (master?.of !== c) master = { of: c, key: scryptSync(c, 'codfax-chaves-v1', 32) }; return master.key; };
export function seal(name: string, v: string) { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key(), iv); c.setAAD(Buffer.from(name)); const b = Buffer.concat([c.update(v, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]); }
export function unseal(name: string, b: Buffer) { const d = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12)); d.setAAD(Buffer.from(name)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }
const DEFAULTS: Record<string, string> = { LLM_PROVIDER: 'openai', OPENAI_CHAT_URL: 'https://intelligent-ai-router.lovable.app/api/public/v1/chat/completions', OPENAI_MODEL: 'nexus-auto', VOICE_URL: 'https://intelligent-ai-router.lovable.app/api/public/v1/audio/speech', VOICE_LUNA: '7197b571-8d1f-48c2-b79f-a7d19eef5590', VOICE_DIANA: '663b730b-71c8-4026-a450-88812905ea37' };
const own = new Map<string, boolean>(); let at = 0, broken = false;
// As integrações configuradas no painel são a fonte oficial. Evita que valores antigos
// de ambiente apontem para outra instância ou outro Executor.
const PANEL_PRIORITY_KEYS = new Set(['EVOLUTION_API_BASE', 'EVOLUTION_INSTANCE', 'EVOLUTION_API_KEY', 'EXECUTOR_LEADS_URL', 'EXECUTOR_TOKEN']);
export const vaultBroken = () => broken;
/** Traz as chaves para o processo. O que foi definido direto na Vercel sempre vence. */
export async function loadKeys(force = false) {
  if (!cloud() || !code() || (!force && Date.now() - at < 30_000)) return; at = Date.now();
  const rows = await system((c) => many(c, 'select name,value from app_keys')); const v: Record<string, string> = { ...DEFAULTS }; broken = false;
  for (const r of rows) try { v[r.name] = unseal(r.name, r.value); } catch { broken = true; log('error', 'chave guardada não abre: o código mudou', { chave: r.name }); }
  for (const k of new Set([...own.keys(), ...Object.keys(v)])) { if (!own.has(k)) own.set(k, process.env[k] === undefined || process.env[k] === ''); if (v[k] && (own.get(k) || PANEL_PRIORITY_KEYS.has(k))) process.env[k] = v[k]; else if (own.get(k) && !v[k]) delete process.env[k]; }
}
export async function storeKeys(v: Record<string, string>) { await system(async (c) => { for (const [k, x] of Object.entries(v)) await c.query('insert into app_keys(name,value) values ($1,$2) on conflict (name) do update set value=$2,updated_at=now()', [k, seal(k, x)]); }); await loadKeys(true); }

/** Liga o despertador: o Postgres do Supabase chama /api/turno. O segredo da chamada nasce e vive no banco. */
export async function ensureClock() {
  if (!cloud()) return false; const host = process.env.VERCEL_PROJECT_PRODUCTION_URL; const url = process.env.CODFAX_URL || (host && `https://${host}`); if (!url) return false;
  return system(async (c) => {
    await c.query(`insert into clock(url,secret) values ($1,$2) on conflict (id) do update set url=$1`, [`${url}/api/turno`, randomBytes(32).toString('base64url')]);
    if (!await one(c, `select 1 from pg_available_extensions where name='pg_cron'`)) return false;
    await c.query('create extension if not exists pg_cron'); await c.query('create extension if not exists pg_net');
    await c.query(`select cron.schedule('codfax-turno','* * * * *','select codfax.wake()')`); await c.query(`select cron.schedule('codfax-limpeza','17 4 * * *',$$delete from cron.job_run_details where end_time<now()-interval '2 days'$$)`); return true;
  }).catch((e) => { log('error', 'despertador não ligou', { error: e.message }); return false; });
}
const same = (a: string, b: string) => { const h = (s: string) => createHash('sha256').update(s).digest(); return timingSafeEqual(h(a), h(b)); };
/** Chave do endereço do despertador, derivada do código de instalação: some se o código mudar. */
export const wakeKey = () => { const c = code(); return c ? createHmac('sha256', c).update('codfax-turno').digest('base64url').slice(0, 32) : null; };
export const zapKey = () => { const c = code(); return c ? createHmac('sha256', c).update('codfax-whatsapp').digest('base64url').slice(0, 32) : null; };
const host = () => process.env.CODFAX_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
export const zapUrl = () => { const h = host(), k = zapKey(); return h && k ? `${h}/api/whatsapp?k=${k}` : null; };
export const wakeUrl = () => { const host = process.env.CODFAX_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`); const k = wakeKey(); return host && k ? `${host}/api/turno?k=${k}` : null; };
/** Aceita o despertador do banco (Supabase), o cron da Vercel (CRON_SECRET) ou o endereço com chave (n8n, cron-job.org). */
export async function clockOk(header: string | null, key: string | null) {
  const k = wakeKey(); if (k && key && same(key, k)) return true;
  if (process.env.CRON_SECRET && header && same(header, `Bearer ${process.env.CRON_SECRET}`)) return true;
  const r = header ? await system((c) => one(c, 'select secret from clock')) : null; return !!r && same(header!, `Bearer ${r.secret}`);
}
/** Chama o próximo turno sem esperar por ele. */
export async function nudge() { const u = wakeUrl(); if (!cloud() || !u) return; await fetch(u, { method: 'POST', signal: AbortSignal.timeout(4000) }).catch(() => {}); }
