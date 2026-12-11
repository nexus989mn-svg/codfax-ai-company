-- Nuvem: chaves cifradas e despertador dos turnos. No computador estas tabelas ficam vazias.
set local search_path = codfax, public;
create table app_keys (name text primary key, value bytea not null, updated_at timestamptz not null default now());
create table clock (id boolean primary key default true check (id), url text not null, secret text not null, called_at timestamptz);
alter table app_keys enable row level security;
alter table clock enable row level security;
-- nenhuma permissão para codfax_app: agentes e telas nunca leem estas tabelas

/* Só acorda o site quando há trabalho, ou a cada 10 minutos para as rotinas. Assim o plano grátis rende. */
create function wake() returns boolean language plpgsql set search_path = codfax, public as $$
declare k clock; begin
  select * into k from clock; if not found then return false; end if;
  if exists (select 1 from worker_heartbeats where worker_id='turno' and running>=0 and beat_at>now()-interval '30 seconds') then return false; end if;
  if not (k.called_at is null or k.called_at<now()-interval '10 minutes'
    or exists (select 1 from tasks t join companies co on co.id=t.company_id join agents a on a.id=t.agent_id left join projects p on p.id=t.project_id where not co.kill_switch and a.status='active' and coalesce(p.status,'active')<>'paused'
      and ((t.status='queued' and t.run_after<=now()) or (t.status='working' and t.lease_until<now())) and not exists (select 1 from task_dependencies d join tasks x on x.id=d.depends_on where d.task_id=t.id and x.status<>'completed'))
    or exists (select 1 from schedules s join companies co on co.id=s.company_id where s.enabled and s.next_run<=now() and not co.kill_switch)
    or exists (select 1 from approvals a join companies co on co.id=a.company_id join integrations i on i.company_id=a.company_id and i.kind=a.integration where a.status='approved' and not co.kill_switch and i.enabled and co.mode='approved_execution')
  ) then return false; end if;
  update clock set called_at=now();
  execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := $2, timeout_milliseconds := 20000)' using k.url, jsonb_build_object('content-type','application/json','authorization','Bearer '||k.secret);
  return true;
end $$;
revoke all on function wake() from public;
