-- Missões que apareciam como "concluídas" sem nada feito de verdade passam a aparecer como não concluídas.
set local search_path = codfax, public;
with recursive arv as (
  select id as raiz, id from tasks where parent_id is null and status='completed' and kind='work' and finished_at > now() - interval '30 days'

  union all
  select arv.raiz, t.id from tasks t join arv on t.parent_id=arv.id
), vazias as (
  select raiz from arv group by raiz
  having count(*) filter (where exists (select 1 from tasks t join agents a on a.id=t.agent_id where t.id=arv.id and t.id<>arv.raiz and a.slug in ('growth-scout','growth-scout-2','sdr','sdr-2','sales'))) > 0
  and
  count(*) filter (where exists (select 1 from tool_calls k where k.task_id=arv.id and k.status in ('done','waiting') and k.tool in
    ('save_lead','save_contact','qualify_lead','send_email','send_whatsapp','create_proposal','save_brief','handoff_project','create_project','write_file','add_image','schedule_meeting','create_contract','create_charge','record_client_decision','n8n_create_workflow','github_publish_project','plan_content'))) = 0
)
update tasks set status='failed', error='Terminou sem entregar nada (nenhum lead, contato, mensagem, proposta ou arquivo).'
where id in (select raiz from vazias);
