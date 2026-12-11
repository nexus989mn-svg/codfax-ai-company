import { randomBytes } from 'node:crypto';
import { many, one, type Db, type Row } from '../db/pool';
import { audit, notify } from './log';
import { pixCode } from './pix';
import { contractText } from './contract';
export async function makeContract(c: Db, companyId: string, proposalId: string) { const p = await one(c, 'select * from proposals where id=$1', [proposalId]); if (!p) return null; const l = (await one(c, 'select * from leads where id=$1', [p.lead_id]))!; const co = (await one(c, 'select * from companies'))!; return one(c, 'insert into contracts(company_id,lead_id,proposal_id,title,text) values ($1,$2,$3,$4,$5) returning *', [companyId, l.id, p.id, `Contrato: ${p.title}`, contractText(co, l, p)]); }
export async function createCharge(c: Db, companyId: string, i: { description: string; cents: number; lead_id?: string | null; proposal_id?: string | null; project_id?: string | null; subscription_id?: string | null; due?: string | null; by: string }) {
  const p = await one(c, 'select pix_key,pix_name,pix_city from companies'); if (!p?.pix_key) return null;
  const txid = `CDX${randomBytes(9).toString('hex').toUpperCase()}`;
  return one(c, 'insert into charges(company_id,lead_id,proposal_id,description,amount_cents,txid,pix_code,created_by,project_id,subscription_id,due) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict (subscription_id,due) do nothing returning *', [companyId, i.lead_id ?? null, i.proposal_id ?? null, i.description, i.cents, txid, pixCode({ key: p.pix_key, name: p.pix_name, city: p.pix_city, cents: i.cents, txid }), i.by, i.project_id ?? null, i.subscription_id ?? null, i.due ?? null]);
}
/** Única porta de entrada de receita vinda de cobrança. Repetir a confirmação não soma duas vezes. */
export async function confirmCharge(c: Db, ch: Row, actor: string) {
  const r = await one(c, `update charges set status='paid',paid_at=now(),confirmed_by=$2 where id=$1 and status='open' returning *`, [ch.id, actor]); if (!r) return false;
  await c.query(`insert into finance_entries(company_id,kind,description,amount_cents,occurred_on,charge_id) select $1,'receita',$2,$3,(now() at time zone timezone)::date,$4 from companies where id=$1`, [r.company_id, r.description, r.amount_cents, r.id]);
  if (r.lead_id) await c.query(`update leads set stage='won',updated_at=now() where id=$1`, [r.lead_id]);
  await audit(c, r.company_id, actor, 'charge_paid', r.txid, { amount_cents: r.amount_cents }); await notify(c, r.company_id, 'info', 'Pagamento recebido', `${r.description}: R$ ${(r.amount_cents / 100).toFixed(2).replace('.', ',')}`, '/financeiro'); return true;
}
/** Um projeto só é entregue revisado e pago; a confirmação do dono é o próprio clique. Devolve o que ainda falta. */
export async function deliveryGaps(c: Db, p: Row): Promise<string[]> {
  const gaps: string[] = [];
  if (!await one(c, 'select 1 from project_assets where project_id=$1', [p.id])) gaps.push('o projeto não tem arquivos');
  // a revisão precisa ser mais nova que a última alteração
  if (!await one(c, `select 1 from tasks t where t.project_id=$1 and t.status='completed' and (t.result->'qa'->>'approved')='true' and t.finished_at >= coalesce((select max(updated_at) from project_assets where project_id=$1),now())`, [p.id])) gaps.push('falta a aprovação do QA na versão atual');
  if (await one(c, `select 1 from tasks where project_id=$1 and status not in ('completed','failed','cancelled')`, [p.id])) gaps.push('há trabalho em andamento');
  if (p.client_id) { const r = (await one(c, `select count(*) filter (where status='paid') as paid,count(*) filter (where status='open') as open from charges where project_id=$1`, [p.id]))!; if (!r.paid) gaps.push('nenhum pagamento ligado a este projeto foi confirmado'); if (r.open) gaps.push('há cobrança em aberto'); }
  return gaps;
}
/** Abre a cobrança das mensalidades que vencem em até 5 dias. */
export async function billSubscriptions(c: Db, companyId: string) {
  for (const s of await many(c, `select * from subscriptions where active and next_due<=current_date+5 for update skip locked`)) {
    if (!(await one(c, 'select pix_key from companies'))?.pix_key) return void await notify(c, companyId, 'warn', 'Mensalidade sem cobrança', 'Cadastre a chave Pix para cobrar as mensalidades.', '/financeiro');
    await createCharge(c, companyId, { description: `${s.description} (${s.next_due.slice(5, 7)}/${s.next_due.slice(0, 4)})`, cents: s.amount_cents, lead_id: s.lead_id, subscription_id: s.id, due: s.next_due, by: 'engine' });
    await c.query(`update subscriptions set next_due=(next_due+interval '1 month')::date where id=$1`, [s.id]); await notify(c, companyId, 'info', 'Mensalidade gerada', s.description, '/financeiro');
  }
}
export const goal = (c: Db) => one(c, `select goal_cents as cents,goal_start as start,goal_end as "end",goal_repeat as repeat,goal_end-(now() at time zone timezone)::date+1 as days_left,(select coalesce(sum(amount_cents),0) from finance_entries where kind='receita' and realized and occurred_on between goal_start and least(goal_end,(now() at time zone timezone)::date)) as done from companies where goal_cents is not null`);
/** Meta que se repete: ao fim do prazo, presta contas e abre o período seguinte. */
export async function rollGoal(c: Db, companyId: string) {
  const g = await goal(c); if (!g?.repeat || g.days_left > 0) return; const total = (await one(c, `select coalesce(sum(amount_cents),0) as n from finance_entries where kind='receita' and realized and occurred_on between $1 and $2`, [g.start, g.end]))!.n; const r = (n: number) => `R$ ${(n / 100).toFixed(2).replace('.', ',')}`;
  await c.query(`update companies set goal_start=goal_start+(goal_end-goal_start+1)*k,goal_end=goal_end+(goal_end-goal_start+1)*k from (select ceil(((now() at time zone timezone)::date-goal_end)::numeric/(goal_end-goal_start+1))::int as k from companies where id=$1) x where id=$1`, [companyId]);
  await notify(c, companyId, 'info', 'Fechamento da meta', `De ${g.start} a ${g.end}: ${r(total)} recebidos de ${r(g.cents)}. Novo período aberto.`, '/financeiro');
}
export const goalText = (g?: Row) => g ? `Meta de receita: R$ ${(g.cents / 100).toFixed(2)} até ${g.end}. Recebido: R$ ${(g.done / 100).toFixed(2)}. Dias restantes, contando hoje: ${Math.max(0, g.days_left)}.` : '';
