-- A empresa já nasce descrita e com rotinas que mantêm o funil andando. O proprietário pode editar ou desligar.
set local search_path = codfax, public;
update companies set profile = 'A CODFAX resolve problemas de pequenas e médias empresas brasileiras com tecnologia: sites, landing pages, automação de atendimento no WhatsApp, sistemas de agendamento e sistemas sob medida. Cada trabalho é pensado para a dor que o próprio cliente contou, com implantação e mensalidade explicadas de forma simples. A equipe conversa como gente: escuta primeiro, não empurra serviço, não promete o que não pode cumprir. A arte e o desenvolvimento são feitos pelo proprietário; automações de WhatsApp a equipe monta no n8n.'
  where profile = '';
insert into schedules(company_id,agent_id,title,instructions,cron,next_run)
select co.id, a.id, r.title, r.instr, r.cron, now() + interval '5 minutes'
from companies co
join (values
  ('growth-scout','Prospecção do dia','Encontre 5 pequenas ou médias empresas novas com pista de dor e WhatsApp comercial confirmado. Nada de empresa grande ou conhecida nacionalmente. Salve cada uma assim que confirmar.','0 9 * * 1-5'),
  ('sdr','Primeiro contato e retomadas','Puxe conversa com cada lead qualificado que ainda não recebeu mensagem. Retome, uma única vez, quem não respondeu há mais de 7 dias. Siga as suas etapas de venda.','0 10 * * 1-5'),
  ('sdr','Conversas da tarde','Revise as conversas abertas: responda quem respondeu e leve adiante quem está em proposta, objeção ou coleta.','0 15 * * 1-5'),
  ('success','Cuidar de quem comprou','Confira os clientes com projeto em andamento ou entregue: o que falta eles mandarem, o que precisa de aviso e quem pode precisar de algo novo.','0 11 * * 1'),
  ('finance','Resumo financeiro da semana','Monte o resumo da semana: recebido, a receber, mensalidades e custo de IA, com a margem.','0 18 * * 5')
) as r(slug,title,instr,cron) on true
join agents a on a.company_id = co.id and a.slug = r.slug and a.status = 'active'
where not exists (select 1 from schedules s where s.company_id = co.id and not s.is_autopilot);
