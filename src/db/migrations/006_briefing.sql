-- Projetos nascem do briefing coletado na conversa; a arte é do proprietário.
set local search_path = codfax, public;
alter table projects add column if not exists lead_id uuid;
alter table projects add column if not exists handoff_at timestamptz;
alter table projects add column if not exists pending text not null default '';
create table inbound_files (
  id uuid primary key default gen_random_uuid(), company_id uuid not null references companies on delete cascade,
  lead_id uuid not null, inbound_id uuid, mime text not null, data text not null check (length(data) <= 6000000),
  copied boolean not null default false, at timestamptz not null default now()
);
create index on inbound_files (company_id, lead_id);
alter table inbound_files enable row level security;
create policy tenant on inbound_files to codfax_app using (company_id = current_company()) with check (company_id = current_company());
grant select, insert, update, delete on inbound_files to codfax_app;
-- preço é estimado por trabalho; a tabela sai de cena
update price_items set active = false;
update agents set department='Escopo de sites', mission='Transformar o briefing em escopo claro de site, landing page ou sistema para o proprietário produzir.' where slug='landing-studio' and is_system;
