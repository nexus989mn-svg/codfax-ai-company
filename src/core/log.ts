import { limpo } from './texto';
import { one, type Db, type Row } from '../db/pool';
const SECRET = /(sk-ant-[\w-]+|ghp_\w+|github_pat_\w+|eyJ[\w-]{10,}\.[\w-]+\.?[\w-]*|Bearer\s+[\w.-]+|re_\w{10,})/g;
export function redact(s: string) {
  let out = s.replace(SECRET, '[oculto]');
  for (const k of ['ANTHROPIC_API_KEY', 'N8N_API_KEY', 'N8N_WEBHOOK_SECRET', 'GITHUB_TOKEN', 'VERCEL_TOKEN', 'RESEND_API_KEY', 'WHATSAPP_TOKEN', 'EVOLUTION_API_KEY', 'EXECUTOR_TOKEN', 'OPENAI_API_KEY', 'SETUP_TOKEN', 'PIX_WEBHOOK_SECRET', 'DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_PASSWORD', 'VOICE_TOKEN']) {
    const v = process.env[k]; if (v && v.length > 5) out = out.split(v).join('[oculto]');
  }
  return out;
}
export function log(level: 'info' | 'warn' | 'error', msg: string, data: Record<string, unknown> = {}) {
  console[level === 'info' ? 'log' : level](redact(JSON.stringify({ at: new Date().toISOString(), level, msg, ...data })));
}
export const audit = (c: Db, companyId: string, actor: string, action: string, target = '', detail: unknown = {}) =>
  c.query('insert into audit_logs(company_id,actor,action,target,detail) values ($1,$2,$3,$4,$5)', [companyId, actor, action, target, redact(JSON.stringify(detail))]);
export const event = (c: Db, t: Row, kind: string, message: string, data: unknown = {}) =>
  c.query('insert into task_events(company_id,task_id,agent_id,kind,message,data) values ($1,$2,$3,$4,$5,$6)', [t.company_id, t.id, t.agent_id, kind, limpo(redact(message)).slice(0, 1000), redact(JSON.stringify(data))]);
export async function notify(c: Db, companyId: string, level: 'info' | 'warn' | 'critical', title: string, body = '', link: string | null = null) {
  title = limpo(title); body = limpo(body);
  // mesma notificação não lida não se repete
  if (await one(c, 'select 1 from notifications where company_id=$1 and title=$2 and body=$3 and read_at is null', [companyId, title, body])) return;
  await c.query('insert into notifications(company_id,level,title,body,link) values ($1,$2,$3,$4,$5)', [companyId, level, title, redact(body).slice(0, 1000), link]);
}
