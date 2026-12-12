-- Guia de valores da Renata no lugar da tabela de preços: faixas de referência, não preço fixo.
set local search_path = codfax, public;
alter table companies add column if not exists pricing_guide text not null default '';
update companies set pricing_guide = $guia$GUIA DE VALORES (referência inicial; a Renata revisa e ajusta. O valor final sempre depende do que o cliente precisa.)

COMO ESTIMAR
- Implantação = horas de trabalho x hora (R$ 80 a R$ 150, conforme porte do cliente e complexidade) + custos de terceiros.
- Mensalidade = hospedagem, domínio, manutenção, n8n, API do WhatsApp e IA, mais uma margem pelo acompanhamento.
- Cliente pequeno (MEI, salão, barbearia, autônomo) fica perto do piso; empresa com equipe e mais volume fica perto do teto.

FAIXAS DE REFERÊNCIA
- Landing page (1 página, WhatsApp, formulário): implantação R$ 800 a R$ 2.000. Mensalidade R$ 60 a R$ 120 (hospedagem, domínio e ajustes pequenos).
- Site cinematográfico (movimento, narrativa no scroll, vídeo ou 3D leve): implantação R$ 3.000 a R$ 9.000. Mensalidade R$ 120 a R$ 250.
- Site institucional (até 5 páginas): implantação R$ 1.500 a R$ 4.500. Mensalidade R$ 80 a R$ 180.
- Automação de atendimento no WhatsApp (respostas, triagem, envio para o atendente): implantação R$ 1.200 a R$ 3.500. Mensalidade R$ 150 a R$ 450, conforme volume de conversas e uso de IA.
- Sistema de agendamento (agenda online, lembretes no WhatsApp): implantação R$ 1.500 a R$ 4.000. Mensalidade R$ 120 a R$ 300.
- Sistema sob medida: a partir de R$ 5.000, sempre por escopo e horas. Mensalidade conforme hospedagem e suporte.

CONDIÇÕES COMERCIAIS (jogada de marketing honesta, nunca promoção falsa)
- Pacote: site + automação juntos saem mais em conta do que separados (até 15% a menos na implantação).
- Bônus incluso: primeiro mês de mensalidade sem custo, ou ajuste de textos incluso, em vez de baixar o preço.
- À vista: até 10% de desconto na implantação. Parcelado: em até 3 vezes sem acréscimo.
- Plano anual: mensalidade com 1 mês grátis no ano.
- Condição de lançamento só quando for verdade (por exemplo, para os primeiros clientes de um segmento), com data de fim real.
- Nunca: urgência falsa, preço riscado inventado, desconto que a margem não paga, promessa de resultado.$guia$
where pricing_guide = '';
update companies set goals = 'Manter o funil cheio: pelo menos 10 pequenas e médias empresas novas com dor comprovada e WhatsApp válido por dia útil.
Todo lead com contato recebe a primeira mensagem no mesmo dia.
Toda resposta de cliente é respondida em até 1 hora, das 7h às 22h.
Cliente com dor confirmada recebe proposta em até 24 horas.
Fechar ao menos 2 projetos por semana.' where goals = '';

update companies set profile = 'A CODFAX resolve problemas de pequenas e médias empresas brasileiras com tecnologia, do começo ao fim: vende, desenvolve e entrega. Faz site cinematográfico (movimento e narrativa que prendem o visitante), site institucional, landing page de conversão, automação de atendimento no WhatsApp com n8n, sistema de agendamento com lembrete no WhatsApp e sistemas sob medida (painel, cadastro, pedidos, estoque simples), além de qualquer processo do negócio que dê para automatizar. Cada trabalho é pensado para a dor que o próprio cliente contou, com implantação e mensalidade explicadas de forma simples. A equipe conversa como gente: escuta primeiro, não empurra serviço, não promete o que não pode cumprir. O proprietário revisa cada projeto antes de publicar.'
where profile like 'A CODFAX resolve problemas de pequenas e médias empresas brasileiras com tecnologia: sites, landing pages%' or profile = '';

-- Empresa criada daqui em diante já nasce com o guia e as metas.
alter table companies alter column pricing_guide set default $guia$GUIA DE VALORES (referência inicial; a Renata revisa e ajusta. O valor final sempre depende do que o cliente precisa.)

COMO ESTIMAR
- Implantação = horas de trabalho x hora (R$ 80 a R$ 150, conforme porte do cliente e complexidade) + custos de terceiros.
- Mensalidade = hospedagem, domínio, manutenção, n8n, API do WhatsApp e IA, mais uma margem pelo acompanhamento.
- Cliente pequeno (MEI, salão, barbearia, autônomo) fica perto do piso; empresa com equipe e mais volume fica perto do teto.

FAIXAS DE REFERÊNCIA
- Landing page (1 página, WhatsApp, formulário): implantação R$ 800 a R$ 2.000. Mensalidade R$ 60 a R$ 120 (hospedagem, domínio e ajustes pequenos).
- Site cinematográfico (movimento, narrativa no scroll, vídeo ou 3D leve): implantação R$ 3.000 a R$ 9.000. Mensalidade R$ 120 a R$ 250.
- Site institucional (até 5 páginas): implantação R$ 1.500 a R$ 4.500. Mensalidade R$ 80 a R$ 180.
- Automação de atendimento no WhatsApp (respostas, triagem, envio para o atendente): implantação R$ 1.200 a R$ 3.500. Mensalidade R$ 150 a R$ 450, conforme volume de conversas e uso de IA.
- Sistema de agendamento (agenda online, lembretes no WhatsApp): implantação R$ 1.500 a R$ 4.000. Mensalidade R$ 120 a R$ 300.
- Sistema sob medida: a partir de R$ 5.000, sempre por escopo e horas. Mensalidade conforme hospedagem e suporte.

CONDIÇÕES COMERCIAIS (jogada de marketing honesta, nunca promoção falsa)
- Pacote: site + automação juntos saem mais em conta do que separados (até 15% a menos na implantação).
- Bônus incluso: primeiro mês de mensalidade sem custo, ou ajuste de textos incluso, em vez de baixar o preço.
- À vista: até 10% de desconto na implantação. Parcelado: em até 3 vezes sem acréscimo.
- Plano anual: mensalidade com 1 mês grátis no ano.
- Condição de lançamento só quando for verdade (por exemplo, para os primeiros clientes de um segmento), com data de fim real.
- Nunca: urgência falsa, preço riscado inventado, desconto que a margem não paga, promessa de resultado.$guia$;
alter table companies alter column goals set default 'Manter o funil cheio: pelo menos 10 pequenas e médias empresas novas com dor comprovada e WhatsApp válido por dia útil.
Todo lead com contato recebe a primeira mensagem no mesmo dia.
Toda resposta de cliente é respondida em até 1 hora, das 7h às 22h.
Cliente com dor confirmada recebe proposta em até 24 horas.
Fechar ao menos 2 projetos por semana.';
