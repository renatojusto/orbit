# Telegram: notificações e Orbit IA

Notificações são um serviço do Orbit, sem agente de mensagens ou geração livre por IA. Por padrão, ficam desativadas. O usuário escolhe seu chat privado, horário do resumo e autoriza os avisos.

A conversa com a **Orbit IA** usa o mesmo bot e vínculo. Envie `/projetos`, selecione com `/projeto 1` (número da lista, nome exato ou ID) e converse normalmente. `/status` mostra o board, `/tarefas` lista até 30 tarefas pessoais abertas visíveis à sua conta e `/ajuda` mostra os comandos. Pedidos em texto passam pelo mesmo ChatService, provedor, memória, histórico privado e contrato gerencial da interface; podem criar demandas, chamar agentes e executar as ações já oferecidas pela coordenadora. O chat lateral mostra a conversa. Criar tarefas pessoais pela conversa ainda não faz parte desse contrato.

As respostas a pedidos explícitos independem da autorização para avisos automáticos. Diferentemente dos avisos, consultas e respostas do chat podem conter títulos e dados do projeto solicitado e são transmitidas ao seu chat privado do Telegram. O servidor precisa estar ligado. Não há suporte a grupos, arquivos, áudios ou comandos de shell.

O Orbit consulta mensagens a cada 2,5 segundos, usando o mesmo cursor persistente do pareamento. A fila SQLite confirma cada update uma única vez, revalida a conta e o acesso ao projeto e apaga o texto da fila ao concluir. O histórico da conversa continua no banco do gestor. Mensagens com mais de dez minutos não iniciam ações. Se o processo for interrompido durante uma execução, o comando não é repetido automaticamente: confira o board antes de enviar novamente. Um único servidor deve consultar esse bot; outro webhook ou consumidor de getUpdates interfere no funcionamento.

## Configurar

Na tela **Notificações**, siga as quatro etapas:

1. **Criar bot:** abra o [@BotFather oficial](https://t.me/BotFather), toque em Iniciar e envie `/newbot`. Escolha um nome para o contato e um nome de usuário único terminado em `bot`. O BotFather responde com um token, a chave de acesso do bot. Use um bot exclusivo para o Orbit.
2. **Configurar no Orbit:** entre com uma conta administradora e cole o token no campo protegido da etapa 2. Clique em **Salvar e conectar bot**. O Orbit valida a chave por `getMe`, mostra o contato correto e passa a usá-la imediatamente, sem reiniciar. O token não é devolvido à interface. Nunca envie a chave em chats, cards ou ao assistente.
3. **Vincular meu Telegram:** cada pessoa entra na própria conta do Orbit, gera seu código, abre o contato mostrado na tela e envia o comando completo `/start orbit_...` na conversa privada com esse bot. Volte ao Orbit e clique em **Já enviei: conferir vínculo**. O código é pessoal, expira em dez minutos e só pode ser usado uma vez; seu hash fica no SQLite. Gerar outro invalida o anterior. Os botões de copiar oferecem seleção manual quando o navegador não permite acesso à área de transferência. Um chat não pode pertencer a duas contas do gestor.
4. **Testar e ativar:** clique em **Enviar uma mensagem de teste para mim**. Esse botão envia uma mensagem real solicitada por você, mesmo com o resumo desativado; há uma tentativa por minuto. Escolha o horário, marque a autorização e salve as preferências. Para desativar, desmarque a autorização e salve novamente.

O token salvo pela interface fica em `telegram-bot.json`, na pasta de dados do Orbit (por padrão, `.local/`). A escrita usa arquivo temporário e renomeação. É armazenamento em texto claro, sem criptografia própria: o Orbit solicita modo `0600` onde suportado; no Windows, o acesso depende das permissões da pasta. A pasta pode estar no OneDrive. `.local/` é ignorada pelo Git e a configuração não integra o pacote de distribuição. Proteja também cópias e compartilhamentos dessa pasta. Com chats vinculados, é permitida a rotação da chave do **mesmo bot**, validada pelo ID retornado pelo Telegram; a troca para outro bot é recusada para preservar os destinatários.

Como alternativa administrada, `ORBIT_TELEGRAM_BOT_TOKEN` continua disponível e tem prioridade sobre o arquivo. Nesse modo, a tela permite verificar o bot, mas recusa salvar outra chave para evitar uma configuração que não seria usada. Alterações dessa variável exigem reiniciar o processo. **Verificar bot e mostrar contato** usa apenas `getMe`, sem enviar mensagens.

O vínculo usa `getUpdates`, sem configurar webhook. Processa todos os códigos válidos do lote, inclusive de outros usuários, antes de persistir o cursor e avançar a fila. Cada consulta percorre até cinco páginas de cem eventos; outra consulta retoma do cursor salvo se houver mais. Use um bot exclusivo: webhook ou polling de outro aplicativo pode impedir que o código apareça. O Orbit não precisa abrir uma porta pública para enviar avisos ou consultar esse vínculo.

## Avisos

O resumo reúne quantidades de tarefas pendentes atrasadas e para hoje, usando a mesma regra de visibilidade de Minhas tarefas, incluindo pastas compartilhadas. Não inclui tarefas privadas de outro usuário. Horário padrão: 09:00, fuso `America/Sao_Paulo`; pode ser alterado. Se o gestor estiver fechado, não envia. Quando iniciado depois do horário, tenta o resumo daquele dia; não recupera dias anteriores. Se não houver tarefas elegíveis, não envia resumo.

Execuções concluídas, interrompidas ou que precisam de atenção/aprovação podem gerar aviso apenas ao usuário que solicitou a execução, desde que ele tenha ativado as notificações. Os avisos contêm contagens e estado, sem títulos, anotações, resultados, logs, chaves ou dados de suporte.

SQLite persiste preferências e um registro por evento antes da chamada externa. O resumo tem no máximo uma tentativa por usuário/dia e cada run tem uma tentativa. Timeout ou interrupção pode ocorrer depois da aceitação; o resultado fica desconhecido e não há repetição automática. Uma resposta de sucesso da Bot API indica aceitação, sem garantir que a pessoa leu. Um teste posterior é uma nova mensagem explícita, não repetição silenciosa.

## Integração

`Notifications(accounts, {env, fetchImpl, now})` oferece `status(user)`, `savePreferences(user,input)`, `beginLink(user)`, `checkLink(user)`, `test(user)`, `tick()` e `notifyRun(user,context,run)`. O servidor chama tick periodicamente e passa o solicitante autenticado persistido em `run.requestedBy` ao concluir uma execução. Rotas globais não dependem do projeto selecionado; POST exige os mesmos gates de autenticação e origem usados nas demais mutações do Orbit.

`handleNotifications({req,res,url,input,user,send,service})` atende GET `/api/notifications` e POST `/api/notifications/preferences`, `/test`, `/link/start`, `/link/check`, `/bot` e `/bot/check`. `/bot` exige administrador e chama `configureBot(user,input)`; `/bot/check` chama `checkBot(user)` sem enviar mensagem. O status inclui origem da configuração, permissão de configurar e identidade pública do bot. `createNotificationsUI` monta a tela sem dependências. Tokens não são retornados nem erros do provedor são repassados ao usuário.

Os testes usam SQLite temporário e transporte mockado, sem token ou destinatário reais. Validar envio real depende da configuração do bot e de uma ação explícita do próprio usuário.

Fontes oficiais: [BotFather e recursos de bots](https://core.telegram.org/bots/features#botfather), [sendMessage](https://core.telegram.org/bots/api#sendmessage) e [getUpdates](https://core.telegram.org/bots/api#getupdates).
