import type { Row } from '../db/pool';
const brl = (c: number) => `R$ ${(c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`; const F = (v: unknown, l: string) => (v ? String(v) : `[PREENCHER: ${l}]`);
/** Minuta de prestação de serviços. O texto é fixo e revisável; os agentes só escolhem a proposta. */
export function contractText(co: Row, lead: Row, p: Row) {
  const items = (p.items as Row[]).map((i) => `- ${i.qty} × ${i.name}: ${brl(i.price_cents * i.qty)}${i.monthly ? ' por mês' : ''}`).join('\n');
  return `# Contrato de prestação de serviços digitais

CONTRATADA: ${F(co.legal_name, 'nome ou razão social da contratada')}, CPF/CNPJ ${F(co.legal_doc, 'CPF ou CNPJ da contratada')}, com endereço em ${F(co.legal_address, 'endereço da contratada')}.

CONTRATANTE: ${lead.name}, CPF/CNPJ [PREENCHER: CPF ou CNPJ do cliente], com endereço em [PREENCHER: endereço do cliente], representada por [PREENCHER: nome e cargo].

## 1. Objeto
A CONTRATADA prestará os serviços da proposta "${p.title}", que integra este contrato:
${items}

## 2. Escopo
${p.scope}

O que não está descrito acima não está incluído e depende de novo orçamento aceito por escrito.

## 3. Preço e pagamento
O projeto custa ${brl(p.total_cents)}.${p.monthly_cents ? ` A mensalidade é de ${brl(p.monthly_cents)} e cobre apenas os itens mensais da cláusula 1.` : ''} O pagamento é feito por Pix, na chave informada pela CONTRATADA. Em atraso incidem multa de 2%, juros de 1% ao mês e correção monetária. Com mais de 10 dias de atraso, e após aviso, os serviços mensais podem ser suspensos até a regularização.

## 4. Custos por conta do CONTRATANTE
Hospedagem, domínio, licenças, mensagens, uso de inteligência artificial, agentes e demais serviços de terceiros são custos do CONTRATANTE, pagos diretamente ou por meio da mensalidade contratada.

## 5. Prazos, revisão e entrega
Os prazos contam do recebimento do pagamento inicial e de todo o material necessário. O CONTRATANTE tem 5 dias úteis para avaliar cada versão. A entrega definitiva, com arquivos e acessos, ocorre após a revisão interna, a confirmação da CONTRATADA e o pagamento das parcelas vencidas do projeto.

## 6. Obrigações do CONTRATANTE
a) Fornecer informações verdadeiras e conteúdo que tenha direito de usar. b) Guardar senhas e acessos em sigilo, usar verificação em duas etapas quando disponível e não compartilhar contas. c) Avisar imediatamente sobre suspeita de acesso indevido. d) Não alterar código, servidor ou integrações sem combinar com a CONTRATADA. e) Manter em dia os serviços de terceiros em seu nome.

## 7. Segurança e responsabilidade por incidentes
A CONTRATADA adota medidas de segurança compatíveis com o serviço, mas nenhum sistema é imune a ataques. A CONTRATADA não responde por incidente, perda ou indisponibilidade causados por: a) senha fraca, vazada ou compartilhada pelo CONTRATANTE ou sua equipe; b) mudança feita pelo CONTRATANTE ou por terceiros sem autorização da CONTRATADA; c) atualização ou correção recomendada por escrito e recusada; d) equipamento, rede ou conta do CONTRATANTE comprometidos; e) falha de serviços de terceiros; f) conteúdo ou ordem do CONTRATANTE contrários à lei. A recuperação nesses casos é cobrada à parte. O CONTRATANTE ressarcirá a CONTRATADA dos prejuízos que comprovadamente causar a ela ou a terceiros nessas situações.

## 8. Limite de responsabilidade
A responsabilidade da CONTRATADA limita-se aos danos diretos comprovados e ao total pago pelo CONTRATANTE nos 12 meses anteriores ao fato. Este limite não se aplica a dolo, culpa grave, nem aos casos em que a lei não permite limitar, inclusive direitos do consumidor e proteção de dados.

## 9. Resultados
A CONTRATADA se obriga a executar o serviço com técnica e diligência. Não há garantia de vendas, faturamento, posição em buscadores ou alcance.

## 10. Uso de inteligência artificial
O CONTRATANTE está ciente de que os serviços usam inteligência artificial com supervisão humana, e deve conferir informações sobre preços, leis, saúde e demais dados do seu negócio antes da publicação.

## 11. Dados pessoais
As partes cumprirão a Lei 13.709/2018 (LGPD). Quanto aos dados de clientes do CONTRATANTE, este é o controlador e a CONTRATADA é a operadora, tratando-os somente para executar este contrato. Incidentes serão comunicados entre as partes sem demora injustificada.

## 12. Propriedade intelectual
Com a quitação, o CONTRATANTE recebe os direitos de uso do resultado produzido para ele. Ferramentas, modelos, agentes e componentes reutilizáveis continuam da CONTRATADA. Imagens e bibliotecas de terceiros seguem suas próprias licenças.

## 13. Sigilo
Cada parte manterá em sigilo as informações não públicas da outra durante o contrato e por 2 anos após o fim.

## 14. Vigência e cancelamento
Vale da assinatura até a conclusão do projeto${p.monthly_cents ? ' e, na parte mensal, por prazo indeterminado' : ''}. Qualquer parte pode cancelar com aviso de 30 dias, pagando o trabalho já feito. O descumprimento não corrigido em 10 dias após aviso permite o cancelamento imediato. Ficam preservados os direitos de arrependimento previstos em lei.

## 15. Foro
Fica eleito o foro de ${F(co.pix_city, 'cidade e estado')}, salvo quando a lei garantir ao CONTRATANTE outro foro.

[PREENCHER: local e data]

CONTRATADA: ______________________________

CONTRATANTE: ______________________________`;
}
