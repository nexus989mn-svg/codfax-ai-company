-- Limite por tokens (funciona mesmo com IA de preço zero) e respostas de clientes pelo WhatsApp.
set local search_path = codfax, public;
alter table budgets alter column limit_usd drop not null;
alter table budgets add column limit_tokens bigint check (limit_tokens >= 0);
update budgets set limit_tokens = case period when 'day' then 1500000 else 30000000 end where agent_id is null and limit_tokens is null;

create table inbound_messages (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references companies on delete cascade,
  lead_id uuid, channel text not null, address text not null, body text not null, external_id text,
  at timestamptz not null default now(), unique (company_id, channel, external_id)
);
create index on inbound_messages (company_id, address, at);
alter table inbound_messages enable row level security;
create policy tenant on inbound_messages to codfax_app using (company_id = current_company()) with check (company_id = current_company());
grant select, insert, update, delete on inbound_messages to codfax_app;
