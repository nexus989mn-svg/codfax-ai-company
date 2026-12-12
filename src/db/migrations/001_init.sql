-- CODFAX: tudo vive no schema "codfax", fora do "public" exposto pelo Supabase.
create schema if not exists codfax;
set local search_path = codfax, public;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'codfax_app') then
    create role codfax_app nologin;
  end if;
  execute format('grant codfax_app to %I', current_user);
end $$;

create function current_company() returns uuid language sql stable as
$$ select nullif(current_setting('app.company_id', true), '')::uuid $$;

create table companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  timezone text not null default 'America/Sao_Paulo',
  mode text not null default 'prepare' check (mode in ('observe','research','prepare','approved_execution','safe')),
  kill_switch boolean not null default false,
  profile text not null default '',   -- o que a empresa faz, escrito pelo dono
  goals text not null default '',     -- metas usadas pela Operação 24h
  goal_cents bigint check (goal_cents > 0), goal_start date, goal_end date, goal_repeat boolean not null default false, check (goal_cents is null or goal_end >= goal_start),
  pix_key text, pix_name text, pix_city text,
  legal_name text, legal_doc text, legal_address text,
  locked boolean not null default false, lock_reason text, locked_at timestamptz, unlocked_at timestamptz, panic_word text not null default 'clover', alert_phone text,
  created_at timestamptz not null default now()
);
create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  name text not null,
  password_hash text not null,
  created_at timestamptz not null default now()
);
create table roles (slug text primary key, rank int not null, name text not null);
insert into roles values ('viewer',1,'Leitura'),('operator',2,'Operação'),('admin',3,'Administração'),('owner',4,'Proprietário');
create table memberships (
  company_id uuid not null references companies on delete cascade,
  user_id uuid not null references users on delete cascade,
  role text not null references roles,
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);
create table sessions (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  company_id uuid not null references companies on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table login_attempts (key text not null, at timestamptz not null default now());
create index on login_attempts (key, at);
create table worker_heartbeats (
  worker_id text primary key, started_at timestamptz not null default now(),
  beat_at timestamptz not null default now(), running int not null default 0, llm_ready boolean not null default false
);

create table agents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9-]{2,40}$'),
  name text not null, department text not null, mission text not null,
  status text not null default 'active' check (status in ('active','paused','draft')),
  is_system boolean not null default false, position int not null default 100,
  timeout_s int not null default 900 check (timeout_s between 30 and 7200),
  max_attempts int not null default 4 check (max_attempts between 1 and 10),
  max_steps int not null default 30 check (max_steps between 1 and 100),
  created_at timestamptz not null default now(),
  unique (company_id, slug), unique (company_id, id)
);
create table agent_versions (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, agent_id uuid not null,
  version int not null, prompt text not null, tools text[] not null,
  status text not null default 'draft' check (status in ('draft','active','retired')),
  notes text not null default '', created_by text not null,
  created_at timestamptz not null default now(),
  foreign key (company_id, agent_id) references agents (company_id, id) on delete cascade,
  unique (agent_id, version)
);
create unique index on agent_versions (agent_id) where status = 'active';

create table clients (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  name text not null, notes text not null default '', created_at timestamptz not null default now(),
  unique (company_id, id)
);
create table projects (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  client_id uuid, name text not null, kind text not null default 'site',
  brief text not null default '', status text not null default 'active' check (status in ('active','paused','delivered')),
  created_at timestamptz not null default now(),
  foreign key (company_id, client_id) references clients (company_id, id),
  unique (company_id, id)
);
create table tasks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  agent_id uuid not null, parent_id uuid, root_id uuid, project_id uuid, client_id uuid,
  kind text not null default 'work' check (kind in ('work','qa')),
  source text not null check (source in ('owner','agent','schedule','engine')),
  title text not null, instructions text not null,
  priority int not null default 3 check (priority between 1 and 5),
  status text not null default 'queued' check (status in
    ('queued','working','waiting_team','waiting_approval','blocked','failed','completed','cancelled')),
  needs_qa boolean not null default false, qa_rounds int not null default 0,
  token_budget int not null default 200000 check (token_budget > 0), tokens_used int not null default 0,
  attempts int not null default 0, run_after timestamptz not null default now(),
  deadline timestamptz, late_notified boolean not null default false,
  lease_owner text, lease_until timestamptz,
  idempotency_key text not null, result jsonb, error text, block_code text,
  created_by uuid references users,
  created_at timestamptz not null default now(), started_at timestamptz, finished_at timestamptz,
  foreign key (company_id, agent_id) references agents (company_id, id),
  foreign key (company_id, parent_id) references tasks (company_id, id),
  foreign key (company_id, project_id) references projects (company_id, id),
  foreign key (company_id, client_id) references clients (company_id, id),
  unique (company_id, id), unique (company_id, idempotency_key)
);
create index on tasks (status, run_after);
create index on tasks (company_id, created_at desc);
create index on tasks (parent_id);
create table task_dependencies (
  company_id uuid not null, task_id uuid not null, depends_on uuid not null,
  primary key (task_id, depends_on), check (task_id <> depends_on),
  foreign key (company_id, task_id) references tasks (company_id, id) on delete cascade,
  foreign key (company_id, depends_on) references tasks (company_id, id) on delete cascade
);
create table delegations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, from_agent uuid not null, to_agent uuid not null, task_id uuid not null,
  reason text not null default '', created_at timestamptz not null default now(),
  foreign key (company_id, from_agent) references agents (company_id, id),
  foreign key (company_id, to_agent) references agents (company_id, id),
  foreign key (company_id, task_id) references tasks (company_id, id) on delete cascade
);
create index on delegations (company_id, created_at desc);
create table task_events (
  id bigint generated always as identity primary key,
  company_id uuid not null, task_id uuid not null, agent_id uuid not null,
  kind text not null, message text not null, data jsonb not null default '{}',
  at timestamptz not null default now(),
  foreign key (company_id, task_id) references tasks (company_id, id) on delete cascade,
  foreign key (company_id, agent_id) references agents (company_id, id)
);
create index on task_events (company_id, id desc);
create index on task_events (task_id, id);
create table agent_runs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, task_id uuid not null unique, agent_id uuid not null,
  version_id uuid not null references agent_versions,
  messages jsonb not null default '[]', last_stop text, steps int not null default 0, nudges int not null default 0,
  active_ms bigint not null default 0,
  status text not null default 'running' check (status in ('running','done')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  foreign key (company_id, task_id) references tasks (company_id, id) on delete cascade
);
create table tool_calls (
  run_id uuid not null references agent_runs on delete cascade, tool_use_id text not null,
  company_id uuid not null, task_id uuid not null, tool text not null, input jsonb not null,
  status text not null check (status in ('done','error','waiting')), result text,
  at timestamptz not null default now(), primary key (run_id, tool_use_id)
);
create index on tool_calls (task_id, at);
create table approvals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, task_id uuid not null, run_id uuid not null references agent_runs on delete cascade,
  tool_use_id text not null, agent_id uuid not null,
  integration text not null, action text not null, target text not null,
  payload jsonb not null, payload_hash text not null, cost_note text not null, rollback text not null,
  status text not null default 'pending' check (status in
    ('pending','approved','rejected','expired','executing','executed','failed','uncertain')),
  expires_at timestamptz not null, decided_by uuid references users, decided_at timestamptz, note text,
  execution_started_at timestamptz, executed_at timestamptz, result text,
  created_at timestamptz not null default now(),
  foreign key (company_id, task_id) references tasks (company_id, id) on delete cascade,
  foreign key (company_id, agent_id) references agents (company_id, id),
  unique (run_id, tool_use_id)
);
create index on approvals (company_id, status);
create table audit_logs (
  id bigint generated always as identity primary key, company_id uuid not null references companies on delete cascade,
  actor text not null, action text not null, target text not null default '', detail jsonb not null default '{}',
  at timestamptz not null default now()
);
create index on audit_logs (company_id, id desc);

create table page_captures (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null, task_id uuid not null, url text not null, title text not null default '',
  content text not null, fetched_at timestamptz not null default now(),
  foreign key (company_id, task_id) references tasks (company_id, id) on delete cascade, unique (company_id, id)
);
create table memories (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  client_id uuid, project_id uuid, conversation_id uuid, agent_id uuid,
  kind text not null check (kind in ('objetivo','contexto','resumo','pedido_real','decisao','restricao','observacao')),
  content text not null check (length(content) between 1 and 8000),
  confidence numeric(3,2) not null default 0.7 check (confidence between 0 and 1),
  expires_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  tsv tsvector generated always as (to_tsvector('portuguese', content)) stored,
  foreign key (company_id, client_id) references clients (company_id, id),
  foreign key (company_id, project_id) references projects (company_id, id),
  foreign key (company_id, agent_id) references agents (company_id, id), unique (company_id, id)
);
create index on memories using gin (tsv);
create table memory_sources (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, memory_id uuid not null,
  kind text not null check (kind in ('task','page','owner')), task_id uuid, url text, at timestamptz not null default now(),
  foreign key (company_id, memory_id) references memories (company_id, id) on delete cascade
);

create table leads (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies on delete cascade,
  name text not null, website text, segment text not null default '', city text not null default '',
  source_url text not null, evidence text not null, gap text not null default '', capture_id uuid,
  evidence_at timestamptz not null default now(),
  confidence numeric(3,2) not null default 0.5 check (confidence between 0 and 1),
  fit_score int check (fit_score between 0 and 100), fit_reason text not null default '',
  stage text not null default 'new' check (stage in ('new','qualified','disqualified','contacted','replied','meeting','won','lost')),
  client_id uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  foreign key (company_id, capture_id) references page_captures (company_id, id),
  foreign key (company_id, client_id) references clients (company_id, id),
  unique (company_id, id)
);
create unique index on leads (company_id, lower(name), lower(city));
create table contacts (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, lead_id uuid not null,
  name text not null default '', channel text not null check (channel in ('email','whatsapp','phone','form','social')),
  address text not null, source_url text not null, created_at timestamptz not null default now(),
  foreign key (company_id, lead_id) references leads (company_id, id) on delete cascade,
  unique (company_id, channel, address)
);
create table suppressions (
  company_id uuid not null references companies on delete cascade, channel text not null, address text not null,
  reason text not null default 'opt-out', at timestamptz not null default now(), primary key (company_id, channel, address)
);
create table opportunities (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, lead_id uuid not null,
  title text not null, value_cents bigint check (value_cents >= 0),
  stage text not null default 'open' check (stage in ('open','proposal','won','lost')),
  created_at timestamptz not null default now(), closed_at timestamptz,
  foreign key (company_id, lead_id) references leads (company_id, id) on delete cascade, unique (company_id, id)
);
create table price_items (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references companies on delete cascade,
  code text not null, name text not null, description text not null default '', price_cents bigint not null check (price_cents >= 0), monthly boolean not null default false,
  active boolean not null default true, unique (company_id, code)
);
create table proposals (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, lead_id uuid not null, opportunity_id uuid,
  title text not null, scope text not null, items jsonb not null, total_cents bigint not null check (total_cents >= 0), monthly_cents bigint not null default 0 check (monthly_cents >= 0),
  status text not null default 'draft' check (status in ('draft','approved','sent','accepted','rejected')),
  valid_until date, created_at timestamptz not null default now(),
  foreign key (company_id, lead_id) references leads (company_id, id) on delete cascade,
  foreign key (company_id, opportunity_id) references opportunities (company_id, id)
);
create table content_items (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references companies on delete cascade, task_id uuid,
  channel text not null, title text not null, body text not null, planned_for date,
  status text not null default 'draft' check (status in ('draft','approved','published','discarded')), created_at timestamptz not null default now()
);
create table project_assets (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, project_id uuid not null,
  path text not null check (path ~ '^[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,150}$' and path !~ '\.\.'),
  content text not null check (length(content) <= 6000000), encoding text not null default 'utf8' check (encoding in ('utf8','base64')), credit text, version int not null default 1, task_id uuid,
  updated_at timestamptz not null default now(),
  foreign key (company_id, project_id) references projects (company_id, id) on delete cascade, unique (project_id, path)
);
create table project_asset_versions (
  company_id uuid not null, project_id uuid not null, path text not null, version int not null, content text not null,
  task_id uuid, at timestamptz not null default now(), primary key (project_id, path, version),
  foreign key (company_id, project_id) references projects (company_id, id) on delete cascade
);
create table preview_links (
  token_hash text primary key, company_id uuid not null, project_id uuid not null, expires_at timestamptz not null,
  foreign key (company_id, project_id) references projects (company_id, id) on delete cascade
);
create table subscriptions (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references companies on delete cascade, lead_id uuid, proposal_id uuid unique references proposals on delete set null,
  description text not null, amount_cents bigint not null check (amount_cents > 0), next_due date not null, active boolean not null default true, created_at timestamptz not null default now(),
  foreign key (company_id, lead_id) references leads (company_id, id), unique (company_id, id)
);
create table meetings (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references companies on delete cascade, lead_id uuid, title text not null, agenda text not null default '', notes text not null default '',
  starts_at timestamptz not null, minutes int not null default 30 check (minutes between 10 and 480), place text not null default '', status text not null default 'scheduled' check (status in ('scheduled','done','cancelled')),
  reminded boolean not null default false, created_by text not null, created_at timestamptz not null default now(), foreign key (company_id, lead_id) references leads (company_id, id)
);
create table charges (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references companies on delete cascade, lead_id uuid, proposal_id uuid references proposals on delete set null, project_id uuid, subscription_id uuid, due date,
  description text not null, amount_cents bigint not null check (amount_cents > 0), txid text not null unique, pix_code text not null,
  status text not null default 'open' check (status in ('open','paid','cancelled')), created_by text not null, confirmed_by text, paid_at timestamptz, created_at timestamptz not null default now(),
  foreign key (company_id, lead_id) references leads (company_id, id), foreign key (company_id, project_id) references projects (company_id, id), foreign key (company_id, subscription_id) references subscriptions (company_id, id),
  unique (company_id, id), unique (subscription_id, due)
);
create table contracts (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references companies on delete cascade, lead_id uuid not null, proposal_id uuid references proposals on delete set null, title text not null, text text not null,
  status text not null default 'draft' check (status in ('draft','reviewed','sent','signed','cancelled')), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  foreign key (company_id, lead_id) references leads (company_id, id) on delete cascade
);
create table security_events (id bigint generated always as identity primary key, company_id uuid references companies on delete cascade, kind text not null, detail text not null default '', at timestamptz not null default now());
create index on security_events (kind, at);
create table incidents (id bigint generated always as identity primary key, company_id uuid not null references companies on delete cascade, kind text not null, text text not null, opened_at timestamptz not null default now(), closed_at timestamptz);
create unique index on incidents (company_id, kind) where closed_at is null;
create table alerts (id bigint generated always as identity primary key, company_id uuid not null references companies on delete cascade, text text not null, at timestamptz not null default now(), sent_at timestamptz, attempts int not null default 0, next_try timestamptz not null default now(), error text);
create table computer_status (host text primary key, data jsonb not null, at timestamptz not null default now());
create table finance_entries (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references companies on delete cascade,
  kind text not null check (kind in ('receita','despesa')), description text not null, amount_cents bigint not null check (amount_cents > 0),
  occurred_on date not null, realized boolean not null default true, created_by uuid references users, charge_id uuid unique, created_at timestamptz not null default now(),
  foreign key (company_id, charge_id) references charges (company_id, id)
);
create table integrations (
  company_id uuid not null references companies on delete cascade, kind text not null,
  enabled boolean not null default false, updated_at timestamptz not null default now(), primary key (company_id, kind)
);
create table integration_health (
  id bigint generated always as identity primary key, company_id uuid not null references companies on delete cascade, kind text not null,
  reachable boolean not null, authenticated boolean not null, detail text not null, latency_ms int, at timestamptz not null default now()
);
create index on integration_health (company_id, kind, id desc);
create table schedules (
  id uuid primary key default gen_random_uuid(), company_id uuid not null, agent_id uuid not null,
  title text not null, instructions text not null, cron text not null, is_autopilot boolean not null default false,
  enabled boolean not null default true, next_run timestamptz not null, last_run timestamptz,
  created_by uuid references users, created_at timestamptz not null default now(),
  foreign key (company_id, agent_id) references agents (company_id, id)
);
create unique index on schedules (company_id) where is_autopilot;
create table usage_records (
  id bigint generated always as identity primary key, company_id uuid not null, task_id uuid not null, agent_id uuid not null,
  model text not null, input_tokens int not null, output_tokens int not null, cache_read int not null default 0, cache_write int not null default 0,
  searches int not null default 0, cost_usd numeric(12,6) not null, latency_ms int not null, at timestamptz not null default now(),
  foreign key (company_id, task_id) references tasks (company_id, id) on delete cascade
);
create index on usage_records (company_id, at);
create table budgets (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references companies on delete cascade, agent_id uuid,
  period text not null check (period in ('day','month')), limit_usd numeric(10,2) not null check (limit_usd >= 0),
  foreign key (company_id, agent_id) references agents (company_id, id)
);
create unique index on budgets (company_id, coalesce(agent_id, '00000000-0000-0000-0000-000000000000'::uuid), period);
create table notifications (
  id bigint generated always as identity primary key, company_id uuid not null references companies on delete cascade,
  level text not null check (level in ('info','warn','critical')), title text not null, body text not null default '',
  link text, read_at timestamptz, at timestamptz not null default now()
);
create index on notifications (company_id, id desc);

-- RLS: toda tabela com company_id só enxerga a empresa da transação.
grant usage on schema codfax to codfax_app;
grant execute on function current_company() to codfax_app;
do $$ declare t text; begin
  for t in select table_name from information_schema.columns where table_schema='codfax' and column_name='company_id' and table_name not in ('sessions') loop
    execute format('alter table codfax.%I enable row level security', t);
    execute format('create policy tenant on codfax.%I to codfax_app using (company_id = codfax.current_company()) with check (company_id = codfax.current_company())', t);
    execute format('grant select, insert, update, delete on codfax.%I to codfax_app', t);
  end loop;
end $$;
-- trilhas são somente de acréscimo
revoke update, delete on audit_logs, task_events, usage_records, project_asset_versions from codfax_app;
alter table companies enable row level security;
create policy tenant on companies to codfax_app using (id = current_company()) with check (id = current_company());
grant select, update on companies to codfax_app;
alter table users enable row level security;
create policy tenant on users to codfax_app using (exists (select 1 from memberships m where m.user_id = users.id and m.company_id = current_company()));
grant select (id, email, name, created_at) on users to codfax_app;
grant select on roles, worker_heartbeats, computer_status to codfax_app;
grant usage on all sequences in schema codfax to codfax_app;
