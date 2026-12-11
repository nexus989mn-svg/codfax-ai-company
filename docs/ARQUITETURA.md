# Arquitetura

Proprietário → Luna → fila no Postgres → agente → ferramenta permitida → QA → aprovação → execução → auditoria.

- `app/`, `src/ui/`: Next.js. A interface consulta o servidor; o escritório 3D desenha só esse retorno.
- `src/server/`: login, permissões, ações e consultas. Toda mudança passa por `actions.ts`.
- `src/core/engine.ts`: motor. Reserva com prazo, conversa salva a cada passo, ferramenta e registro na mesma transação.
- `src/core/tools.ts`: ferramentas, com classe (leitura, pesquisa, preparo, externa) conferida pelo modo atual.
- `src/core/security.ts`: trava, vigia e alertas. `charges.ts`/`pix.ts`: cobranças. `contract.ts`: minuta.
- `src/db/migrations/`: schema `codfax`, com RLS por empresa no papel `codfax_app`.

## Garantias e limites

- Efeito interno acontece uma vez, mesmo com queda. Efeito externo com resposta incerta não se repete: pede conferência.
- Aprovação vale 72h e só para o conteúdo exato (hash).
- O orçamento reserva o pior caso antes de cada chamada de IA. Pesquisas na web entram depois de feitas.
- Código criado pelos agentes roda só na prévia do navegador, isolada e sem rede. Não há execução no servidor.
- O contrato da API do Brasil Lead Hunter não foi confirmado: o envio é `{segment, city, state, limit}` com Bearer.
- O usuário do banco em `DATABASE_URL` precisa poder criar papéis e ignorar RLS (padrão no Supabase e no Neon). Use um banco novo.
- Um atacante com acesso à tela de login pode provocar a trava automática. Não exponha o site sem HTTPS e proteção na borda.

## Créditos

A Luna foi esculpida por `tools/build-luna.py` sobre a malha base do MakeHuman (CC0). Fonte Archivo (OFL).
