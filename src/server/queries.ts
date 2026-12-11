import { cloud, many, one, tenant, type Db, type Row } from '../db/pool';
import { alive } from '../core/engine';
import { INTEGRATIONS, missingEnv } from '../core/integrations';
import { model } from '../core/llm';
import { TOOLS, grantable } from '../core/tools';
import { deliveryGaps, goal } from '../core/charges';
import { alertReady } from '../core/security';
import { keyStatus } from './keys';
import { HttpError, type Session } from './auth';

const OPEN = `('queued','working','waiting_team','waiting_approval','blocked')`;
const TASK = `t.id,t.title,t.status,t.kind,t.source,t.priority,t.parent_id,t.root_id,t.error,t.block_code,t.needs_qa,t.qa_rounds,t.tokens_used,t.token_budget,t.deadline,t.created_at,t.started_at,t.finished_at,a.name as agent_name,a.slug as agent_slug`;
const spent = (c: Db) => one(c, `select coalesce(sum(cost_usd) filter (where at >= date_trunc('day', now() at time zone co.timezone) at time zone co.timezone),0) as day, coalesce(sum(cost_usd),0) as month from companies co left join usage_records u on u.company_id=co.id and at >= date_trunc('month', now() at time zone co.timezone) at time zone co.timezone`);
type Q = (c: Db, s: Session, p: Record<string, string>) => Promise<unknown>;
const uuid = (v?: string) => { if (!v || !/^[\da-f-]{36}$/i.test(v)) throw new HttpError(400, 'Identificador inválido'); return v; };

export const QUERIES: Record<string, Q> = {
  /** Retrato do escritório. O estado de cada agente vem da fila; nada aqui é decorativo. */
  office: async (c, s) => {
    const worker = (await one(c, `select count(*) as n, bool_or(llm_ready) as llm from worker_heartbeats where beat_at>now()-${alive()}`))!;
    const agents = await many(c, `select a.id,a.slug,a.name,a.department,a.mission,a.status as switch,
        case when w.id is not null then 'working' when q.status is not null then q.status when r.id is not null then r.status else 'idle' end as state,
        coalesce(w.title,q.title,r.title) as task_title, coalesce(w.id,q.id,r.id) as task_id,
        (select message from task_events e where e.agent_id=a.id order by e.id desc limit 1) as last_event,
        (select count(*) from tasks t where t.agent_id=a.id and t.status='queued') as queued
      from agents a
      left join lateral (select id,title from tasks t where t.agent_id=a.id and t.status='working' and t.lease_until>now() limit 1) w on true
      left join lateral (select id,title,status from tasks t where t.agent_id=a.id and t.status in ('waiting_approval','blocked','waiting_team','queued') order by array_position(array['waiting_approval','blocked','waiting_team','queued'],t.status), t.created_at limit 1) q on true
      left join lateral (select id,title,status from tasks t where t.agent_id=a.id and t.status in ('completed','failed') and t.finished_at>now()-interval '2 minutes' order by finished_at desc limit 1) r on true
      where a.status<>'draft' order by a.position, a.created_at, a.id`);
    return {
      company: await one(c, 'select name,mode,kill_switch,goals<>\'\' as has_goals,profile<>\'\' as has_profile from companies'), me: { name: s.name, role: s.role, rank: s.rank },
      worker: { online: worker.n > 0, llm: !!worker.llm, cloud: cloud() }, agents, meetings: await many(c, `select title,starts_at from meetings where status='scheduled' and starts_at>now()-interval '1 hour' order by starts_at limit 5`),
      links: await many(c, `select f.slug as "from", g.slug as "to", t.status from delegations d join tasks t on t.id=d.task_id join agents f on f.id=d.from_agent join agents g on g.id=d.to_agent where t.status in ${OPEN}`),
      stats: { goal: await goal(c) ?? null, blocked: (await one(c, `select count(*) as n from tasks where status='blocked'`))!.n, spent: await spent(c), limits: await many(c, 'select period,limit_usd from budgets where agent_id is null'), done_today: (await one(c, `select count(*) as n from tasks, companies co where status='completed' and kind='work' and finished_at >= date_trunc('day', now() at time zone co.timezone) at time zone co.timezone`))!.n,
        open: (await one(c, `select count(*) as n from tasks where status in ${OPEN}`))!.n, leads: (await one(c, 'select count(*) as n from leads'))!.n, revenue: (await one(c, `select coalesce(sum(amount_cents),0) as n from finance_entries, companies co where kind='receita' and realized and occurred_on >= date_trunc('month', now() at time zone co.timezone)::date and occurred_on <= (now() at time zone co.timezone)::date`))!.n },
      approvals: (await one(c, `select count(*) as n from approvals where status='pending'`))!.n, unread: (await one(c, 'select count(*) as n from notifications where read_at is null'))!.n,
      autopilot: await one(c, 'select enabled,next_run,last_run from schedules where is_autopilot') ?? null,
      events: await many(c, 'select e.id,e.kind,e.message,e.at,e.task_id,a.name as agent,a.slug from task_events e join agents a on a.id=e.agent_id order by e.id desc limit 25'),
    };
  },
  agent: async (c, _s, p) => {
    const a = await one(c, 'select * from agents where id=$1', [uuid(p.id)]); if (!a) throw new HttpError(404, 'Agente não encontrado');
    return { ...a, versions: await many(c, 'select version,prompt,tools,status,notes,created_by,created_at from agent_versions where agent_id=$1 order by version desc limit 20', [a.id]),
      tasks: await many(c, `select ${TASK} from tasks t join agents a on a.id=t.agent_id where t.agent_id=$1 order by t.created_at desc limit 15`, [a.id]),
      events: await many(c, 'select id,kind,message,at from task_events where agent_id=$1 order by id desc limit 30', [a.id]),
      cost: await one(c, `select coalesce(sum(cost_usd),0) as month, coalesce(sum(cost_usd) filter (where at>now()-interval '24 hours'),0) as day, count(*) as calls from usage_records where agent_id=$1 and at>now()-interval '30 days'`, [a.id]), budgets: await many(c, 'select period,limit_usd from budgets where agent_id=$1', [a.id]) };
  },
  agents: async (c) => ({ agents: await many(c, `select a.*,v.version,v.tools,v.prompt,v.notes,v.created_by from agents a left join lateral (select * from agent_versions v where v.agent_id=a.id order by (status='active') desc, version desc limit 1) v on true order by a.status='draft' desc,a.position,a.created_at,a.id`), grantable: grantable(), classes: Object.fromEntries(Object.entries(TOOLS).map(([k, v]) => [k, v.cls])) }),
  tasks: (c, _s, p) => many(c, `select ${TASK},(select count(*) from tasks k where k.parent_id=t.id and k.kind='work') as children,(select count(*) from tasks k where k.parent_id=t.id and k.kind='work' and k.status='completed') as done from tasks t join agents a on a.id=t.agent_id where t.parent_id is null and ($1='todas' or ($1='abertas')=(t.status in ${OPEN})) order by t.created_at desc limit 60`, [p.filter ?? 'todas']),
  mission: async (c, _s, p) => {
    const root = await one(c, 'select coalesce(root_id,id) as id from tasks where id=$1', [uuid(p.id)]); if (!root) throw new HttpError(404, 'Missão não encontrada');
    return { tasks: await many(c, `select ${TASK},t.instructions,t.result,(select coalesce(sum(cost_usd),0) from usage_records u where u.task_id=t.id) as cost from tasks t join agents a on a.id=t.agent_id where t.id=$1 or t.root_id=$1 order by t.created_at`, [root.id]),
      events: await many(c, 'select e.id,e.task_id,e.kind,e.message,e.at,a.name as agent from task_events e join tasks t on t.id=e.task_id join agents a on a.id=e.agent_id where t.id=$1 or t.root_id=$1 order by e.id desc limit 200', [root.id]) };
  },
  approvals: (c) => many(c, `select p.*,a.name as agent_name,t.title as task_title,coalesce(t.root_id,t.id) as mission_id,u.name as decided_name from approvals p join agents a on a.id=p.agent_id join tasks t on t.id=p.task_id left join users u on u.id=p.decided_by order by (p.status='pending') desc,p.created_at desc limit 60`),
  business: async (c) => ({ contracts: await many(c, 'select k.*,l.name as lead_name from contracts k join leads l on l.id=k.lead_id order by k.created_at desc limit 60'), legal: await one(c, 'select legal_name,legal_doc,legal_address from companies'), leads: await many(c, `select l.*,(select json_agg(json_build_object('channel',k.channel,'address',k.address,'out',exists(select 1 from suppressions s where s.company_id=k.company_id and s.channel=k.channel and s.address=k.address))) from contacts k where k.lead_id=l.id) as contacts from leads l order by created_at desc limit 200`),
    proposals: await many(c, 'select p.*,l.name as lead_name from proposals p join leads l on l.id=p.lead_id order by created_at desc limit 100'), prices: await many(c, 'select * from price_items where active order by name'), content: await many(c, `select * from content_items where status<>'discarded' order by planned_for nulls last limit 100`),
    funnel: await one(c, `select (select count(*) from leads) as leads,(select count(*) from approvals where action like 'send_%' and status='executed') as sent,(select count(*) from leads where stage in ('replied','meeting','won')) as replies,(select count(*) from leads where stage in ('meeting','won')) as meetings,(select count(*) from proposals) as proposals,(select count(*) from leads where stage='won') as won`) }),
  projects: async (c) => { const projects = await many(c, `select p.*,k.name as client_name,(select json_agg(json_build_object('path',path,'version',version,'size',length(content),'at',updated_at) order by path) from project_assets where project_id=p.id) as files from projects p left join clients k on k.id=p.client_id order by p.created_at desc limit 100`); for (const p of projects) p.gaps = p.status === 'delivered' ? [] : await deliveryGaps(c, p); return { projects, clients: await many(c, 'select * from clients order by name') }; },
  memory: async (c, _s, p) => ({ items: await many(c, `select m.id,m.kind,m.content,m.confidence,m.client_id,m.created_at,m.updated_at,m.expires_at,k.name as client_name,a.name as agent_name,(select json_agg(json_build_object('kind',s.kind,'task_id',s.task_id,'at',s.at)) from memory_sources s where s.memory_id=m.id) as sources from memories m left join clients k on k.id=m.client_id left join agents a on a.id=m.agent_id where ($1='' or tsv @@ websearch_to_tsquery('portuguese',$1) or content ilike '%'||$1||'%') order by m.updated_at desc limit 100`, [p.q ?? '']), clients: await many(c, 'select id,name from clients order by name') }),
  meetings: async (c) => ({ items: await many(c, 'select m.*,l.name as lead_name from meetings m left join leads l on l.id=m.lead_id order by (m.status=\'scheduled\' and starts_at>now()-interval \'2 hours\') desc,abs(extract(epoch from starts_at-now())) limit 60'),
    // fala de cada agente na reunião da equipe: só fatos da fila e dos resultados dele
    talk: await many(c, `select a.id,a.slug,a.name,a.department,a.status as switch,(select json_build_object('title',title,'status',status,'error',error) from tasks t where t.agent_id=a.id and status not in ('completed','failed','cancelled') order by (status='working') desc,created_at limit 1) as now,(select json_build_object('title',title,'summary',result->>'summary','at',finished_at) from tasks t where t.agent_id=a.id and status='completed' and kind='work' order by finished_at desc limit 1) as last,(select count(*) from tasks t where t.agent_id=a.id and status='completed' and finished_at>now()-interval '24 hours') as day from agents a where a.status<>'draft' order by a.position,a.created_at,a.id`) }),
  finance: async (c) => ({ subscriptions: await many(c, 'select s.*,l.name as lead_name from subscriptions s left join leads l on l.id=s.lead_id order by active desc,next_due'), projects: await many(c, `select id,name from projects where status<>'delivered' order by created_at desc limit 50`), goal: await goal(c) ?? null, charges: await many(c, 'select id,description,amount_cents,txid,pix_code,status,paid_at,created_at from charges order by created_at desc limit 60'), pix: await one(c, `select pix_name as name,pix_city as city,case when pix_key is not null then left(pix_key,3)||'…'||right(pix_key,2) end as hint from companies`), webhook: !!process.env.PIX_WEBHOOK_SECRET, entries: await many(c, 'select * from finance_entries order by occurred_on desc,created_at desc limit 200'),
    months: await many(c, `select to_char(occurred_on,'YYYY-MM') as month,coalesce(sum(amount_cents) filter (where kind='receita' and realized),0) as receita,coalesce(sum(amount_cents) filter (where kind='despesa' and realized),0) as despesa,coalesce(sum(amount_cents) filter (where not realized and kind='receita'),0) as previsto from finance_entries group by 1 order by 1 desc limit 6`),
    ai: await many(c, `select a.name,sum(u.cost_usd) as usd,sum(u.input_tokens+u.output_tokens+u.cache_read+u.cache_write) as tokens,count(*) as calls from usage_records u join agents a on a.id=u.agent_id where at>now()-interval '30 days' group by 1 order by 2 desc`), spent: await spent(c), limits: await many(c, 'select period,limit_usd from budgets where agent_id is null') }),
  control: async (c, s) => ({ security: { word: !!(await one(c, `select panic_word<>'' as ok from companies`))!.ok, phone: s.rank >= 3 ? (await one(c, 'select alert_phone from companies'))!.alert_phone : null, ready: alertReady(), incidents: await many(c, 'select * from incidents order by (closed_at is null) desc,id desc limit 15'), alerts: await many(c, 'select id,text,at,sent_at,error from alerts order by id desc limit 8') }, computer: s.rank >= 3 ? await many(c, `select * from computer_status where at>now()-interval '5 minutes'`) : [], monitor: process.env.MONITOR_COMPUTER === '1' && !cloud(), company: await one(c, 'select id,name,timezone,mode,kill_switch,profile,goals from companies'), model: model(), autopilot: await one(c, 'select * from schedules where is_autopilot') ?? null,
    integrations: await Promise.all(INTEGRATIONS.map(async (i) => i)).then(async (l) => { const out: Row[] = []; for (const i of l) out.push({ ...i, missing: missingEnv(i.kind), enabled: (await one(c, 'select enabled from integrations where kind=$1', [i.kind]))?.enabled ?? false, health: await one(c, 'select * from integration_health where kind=$1 order by id desc limit 1', [i.kind]) ?? null }); return out; }),
    schedules: await many(c, 'select s.*,a.name as agent_name from schedules s join agents a on a.id=s.agent_id where not is_autopilot order by s.created_at'), agents: await many(c, `select id,slug,name from agents where status<>'draft' order by position,created_at,id`),
    budgets: await many(c, 'select b.*,a.name as agent_name from budgets b left join agents a on a.id=b.agent_id order by agent_id nulls first,period'), members: await many(c, 'select u.id,u.name,u.email,m.role from memberships m join users u on u.id=m.user_id order by m.created_at') }),
  audit: async (c, s) => { if (s.rank < 3) throw new HttpError(403, 'Seu acesso não permite ver a auditoria'); return many(c, 'select * from audit_logs order by id desc limit 200'); },
  notifications: (c) => many(c, 'select * from notifications order by id desc limit 50'),
};
export async function query(s: Session, name: string, p: Record<string, string>) {
  if (name === 'keys') return keyStatus(s);
  const q = Object.hasOwn(QUERIES, name) ? QUERIES[name]! : null; if (!q) throw new HttpError(404, 'Consulta desconhecida');
  return tenant(s.companyId, (c) => q(c, s, p));
}
