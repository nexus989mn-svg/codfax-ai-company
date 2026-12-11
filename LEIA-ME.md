# CODFAX

Empresa digital operada por agentes de IA e coordenada pela Luna.

## Começar no seu computador (Windows)

1. Abra o **Instalar-CODFAX.exe**. Não precisa instalar mais nada.
2. Crie sua conta e descreva a empresa.
3. Em **Chaves**, coloque a chave da IA e toque em **Testar IA**.
4. Em **Negócios > Tabela de preços**, cadastre seus serviços. Sem preços não há proposta.

Depois, é só abrir pelo ícone CODFAX na Área de Trabalho. Uma versão nova se instala por cima: a pasta `dados` (empresa, banco e chaves) não é tocada, nem ao desinstalar.

Pelo código-fonte: Node.js 22 e `INICIAR.bat`, ou `./iniciar.sh`.

**Para trabalhar 24h**, a janela preta da CODFAX precisa ficar aberta (pode minimizar) e o computador ligado, sem suspender. Para não depender dele, veja "Servidor".

## Usar como aplicativo

- O ícone **CODFAX** liga a equipe e abre o escritório em janela própria.
- Ao abrir, a Operação 24h retoma sozinha se estiver ligada em Controle.
- **Luna no canto**: no escritório, toque no ícone de janelinha. Ela fica por cima dos outros programas enquanto o escritório estiver aberto, mesmo minimizado. Arraste para o canto que preferir.
- **Reunir a equipe**: diga ou escreva "Luna, reunir os agentes".

## Celular

Abra **Celular** no menu e siga os passos. O acesso passa pelo Tailscale, uma rede só dos seus aparelhos. Use `tailscale serve --bg 3000`, nunca `funnel`.

## Trocar a chave do n8n

1. No n8n, abra Settings > n8n API e apague a chave antiga.
2. Crie outra e copie.
3. Cole em Chaves e salve.
4. Em Controle > Integrações, toque em "Testar conexão" e depois em "Ligar".

Cada webhook recebe `x-codfax-timestamp` e `x-codfax-signature` (`sha256=` + HMAC-SHA256 de `timestamp.corpo`, com `N8N_WEBHOOK_SECRET`). Confira a assinatura no início do workflow e ignore `idempotency_key` repetida.

## Alertas no WhatsApp

Precisam da Evolution API com o WhatsApp conectado. Informe endereço, instância e chave em Chaves, e teste em Controle > Segurança.

## Emergência

- **Parar tudo**: pausa os agentes. Você continua dentro.
- **Sirene** ou a palavra de emergência dita ou escrita para a Luna: para os agentes, derruba todos os acessos, desliga integrações e tranca. Só a senha do proprietário destranca. Depois, religue os agentes e as integrações.
- A Luna só ouve depois que você toca no microfone.

## Dinheiro

- Receita só entra quando você confirma que o Pix caiu, ou por aviso assinado do banco.
- **Pix automático**: faça o n8n ou o seu provedor enviar `POST /api/pix` com `{"txid":"...","amount_cents":12345}`, assinado como acima, com `PIX_WEBHOOK_SECRET`. O endereço precisa estar acessível a quem envia.
- Projeto de cliente só é entregue com QA aprovado na versão atual, cobranças pagas e a sua confirmação.

## Cópia de segurança

Feche a CODFAX e copie a pasta `%LOCALAPPDATA%\CODFAX\dados` para um lugar seguro. Ela contém suas chaves.

## Servidor

`docker-compose.yml` sobe banco, site e motor. Crie o `.env` com `DB_PASSWORD` (só letras e números) e `SETUP_TOKEN` longos e rode `docker compose up -d --build`. Publique a porta 3000 só por HTTPS, com o proxy que já atende o n8n. A Vercel sozinha não serve para o motor, que precisa ficar ligado o tempo todo.

## Para desenvolvedores

Detalhes em `docs/ARQUITETURA.md`. Testes: `TEST_DATABASE_URL=postgres://.../codfax_test npm test` (apaga esse banco) e `CHROME_PATH=... npm run test:e2e` em uma cópia sem `.data`.

## Esqueci a senha

Com a CODFAX aberta no computador, abra **CODFAX - nova senha** no Menu Iniciar. Mostra o e-mail de entrada e cria uma senha nova. Derruba os acessos abertos; não apaga nada. Só funciona neste computador.

## Na Vercel (grátis, sem computador ligado)

Banco: Neon ou Supabase, ligado ao projeto pela própria Vercel (cria `DATABASE_URL` ou `POSTGRES_URL`). A CODFAX usa só o schema `codfax` e não toca no resto do banco.

1. Na Vercel, em Settings → Environment Variables, crie `SETUP_TOKEN` com pelo menos 16 caracteres. Ele é o código para abrir a empresa, trocar a senha esquecida e abrir as chaves guardadas. Se mudar, as chaves precisam ser colocadas de novo.
2. Publique. A migração roda junto com a publicação.
3. Abra o endereço, crie a conta com o código e coloque a chave da IA em **Chaves**.
4. **Despertador**: uma ordem sua já acorda a equipe, e ela emenda turnos até acabar o trabalho. Para a Operação 24h rodar sozinha, um agendador (n8n ou cron-job.org) precisa abrir, a cada 30 minutos, o endereço mostrado em **Chaves**. A Vercel ainda chama uma vez por dia.

Limites dos planos grátis: a Vercel Hobby é para uso pessoal; turnos de até 5 minutos; no Neon grátis, o banco dorme após 5 minutos parado e há cerca de 400 horas acordado por mês.
