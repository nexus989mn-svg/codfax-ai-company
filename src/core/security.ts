import { cloud, many, one, system, type Db, type Row } from '../db/pool';
import { audit, event, log, notify } from './log';
import { llmReady } from './llm';
import { loadKeys } from '../server/vault';

/** Pânico: para tudo, derruba acessos e tranca. Só o proprietário destranca, com a senha. */
export async function lockdown(companyId: string, actor: string, reason: string) {
  await system(async (c) => {
    const co = await one(c, 'update companies set locked=true,kill_switch=true,lock_reason=$2,locked_at=now() where id=$1 and not locked returning id', [companyId, reason]); if (!co) return;
    await c.query('delete from sessions where company_id=$1', [companyId]); await c.query('delete from preview_links where company_id=$1', [companyId]); await c.query('update integrations set enabled=false where company_id=$1', [companyId]);
    // o que já estava aprovado perde a validade: depois de uma invasão, tudo precisa ser visto de novo
    for (const a of await many(c, `update approvals set status='expired',note='Sistema travado' where company_id=$1 and status in ('pending','approved') returning *`, [companyId])) {
      await c.query(`update tool_calls set status='error',result='O sistema foi travado e o pedido perdeu a validade' where run_id=$1 and tool_use_id=$2`, [a.run_id, a.tool_use_id]);
      const t = await one(c, `update tasks set status='queued',run_after=now() where id=$1 and status='waiting_approval' returning *`, [a.task_id]); if (t) await event(c, t, 'queued', 'Sistema travado: o pedido de aprovação perdeu a validade');
    }
    await audit(c, companyId, actor, 'lockdown', reason); await notify(c, companyId, 'critical', 'Sistema travado', reason, '/controle'); await alert(c, companyId, `CODFAX TRAVADA. ${reason} Agentes parados, acessos derrubados e integrações desligadas. Para destravar, entre com a senha do proprietário.`);
  });
}
export const heardPanicWord = (text: string, word: string | null) => { const n = (s: string) => ` ${s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `; return !!word?.trim() && n(text).includes(n(word)); };
export const securityEvent = (c: Db, companyId: string | null, kind: string, detail = '') => c.query('insert into security_events(company_id,kind,detail) values ($1,$2,$3)', [companyId, kind, detail.slice(0, 300)]);

/* Alertas ao proprietário: texto fixo do sistema, para o número cadastrado por ele. Nenhum agente escreve aqui. */
export const alert = (c: Db, companyId: string, text: string) => c.query('insert into alerts(company_id,text) select $1,$2 where exists (select 1 from companies where id=$1 and alert_phone is not null)', [companyId, text.slice(0, 900)]);
export const alertReady = () => !!(process.env.EVOLUTION_API_BASE && process.env.EVOLUTION_API_KEY && process.env.EVOLUTION_INSTANCE);
export async function sendAlerts() {
  await loadKeys(true);
  if (!alertReady()) return;
  for (const a of await system((c) => many(c, `update alerts a set attempts=attempts+1,next_try=now()+(attempts+1)*interval '1 minute' from companies co where co.id=a.company_id and co.alert_phone is not null and a.id in (select id from alerts where sent_at is null and attempts<6 and next_try<=now() and at>now()-interval '1 day' order by id limit 5 for update skip locked) returning a.id,a.text,a.at,co.alert_phone`))) {
    try {
      const r = await fetch(`${process.env.EVOLUTION_API_BASE!.replace(/\/$/, '')}/message/sendText/${encodeURIComponent(process.env.EVOLUTION_INSTANCE!)}`, { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { apikey: process.env.EVOLUTION_API_KEY!, 'content-type': 'application/json' }, body: JSON.stringify({ number: a.alert_phone, text: a.text }) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`); await system((c) => c.query('update alerts set sent_at=now(),error=null where id=$1', [a.id]));
    } catch (e) { await system((c) => c.query('update alerts set error=$2 where id=$1', [a.id, (e as Error).message.slice(0, 200)])); log('warn', 'alerta não enviado', { error: (e as Error).message }); }
  }
}

/** Vigia: abre um incidente quando algo foge do normal, avisa, e avisa de novo quando normaliza. */
export async function watch(c: Db, co: Row) {
  const n = async (sql: string) => (await one(c, sql, [co.id]))!.n as number;
  const logins = await n(`select count(*) as n from security_events where (company_id=$1 or company_id is null) and kind='login_failed' and at>greatest(now()-interval '15 minutes',(select coalesce(unlocked_at,'-infinity') from companies where id=$1))`);
  const denied = await n(`select count(*) as n from audit_logs where company_id=$1 and action='tool_denied' and at>greatest(now()-interval '1 hour',(select coalesce(unlocked_at,'-infinity') from companies where id=$1))`);
  const forged = await n(`select count(*) as n from security_events where (company_id=$1 or company_id is null) and kind='bad_signature' and at>now()-interval '15 minutes'`);
  const stuck = await n(`select count(*) as n from tasks where company_id=$1 and status='blocked' and block_code='llm_config'`); const fails = await n(`select count(*) as n from tasks where company_id=$1 and status='failed' and finished_at>now()-interval '1 hour'`);
  const pc = process.env.MONITOR_COMPUTER === '1' ? await one(c, `select max((data->>'disk')::int) as disk from computer_status where at>now()-interval '5 minutes'`) : null;
  const checks: [string, boolean, string][] = [
    ['logins', logins >= 5, 'Várias tentativas de senha errada.'], ['escopo', denied >= 3, 'Um agente tentou usar ferramentas fora da permissão dele. As tentativas foram barradas.'], ['assinatura', forged >= 3, 'Avisos de pagamento com assinatura falsa. Foram recusados.'],
    ['ia', stuck > 0 || !llmReady(), 'Os agentes estão sem acesso à IA. Confira a chave e o saldo.'], ['falhas', fails >= 5, 'Muitas tarefas falharam na última hora.'], ['disco', (pc?.disk ?? 0) >= 92, 'O disco do computador está quase cheio.'] ];
  for (const [kind, on, text] of checks) {
    const open = await one(c, 'select id from incidents where company_id=$1 and kind=$2 and closed_at is null', [co.id, kind]);
    if (on && !open) { await c.query('insert into incidents(company_id,kind,text) values ($1,$2,$3)', [co.id, kind, text]); await notify(c, co.id, 'critical', 'Algo fora do normal', text, '/controle'); await alert(c, co.id, `CODFAX, alerta: ${text}`); }
    if (!on && open) { await c.query('update incidents set closed_at=now() where id=$1', [open.id]); await notify(c, co.id, 'info', 'Voltou ao normal', text, '/controle'); await alert(c, co.id, `CODFAX, normalizado: ${text}`); }
  }
  // na internet aberta, qualquer um poderia errar senhas de propósito para parar a empresa: lá o login só limita e avisa
  return logins >= 25 && !cloud() ? 'Ataque de senhas em andamento.' : denied >= 10 ? 'Um agente insistiu em sair do próprio escopo.' : null;
}
