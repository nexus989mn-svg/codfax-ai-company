-- Tarefa nova começa com 80 mil tokens; perto do limite o agente conclui em vez de travar.
set local search_path = codfax, public;
alter table tasks alter column token_budget set default 80000;
alter table tasks add column if not exists extensions int not null default 0;
-- tarefas que travaram por tokens voltam para a fila e concluem com o que já têm
update tasks set status='queued', error=null, block_code=null, run_after=now(), finished_at=null where status='blocked' and block_code='tokens';
