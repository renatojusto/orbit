# Orbit — Gestor de IA

Aplicação local para acompanhar demandas, aprovar etapas, conversar com IA, organizar tarefas e atender clientes. O repositório do gestor é independente do Jextor. O visual usa as cores Zap `#2b6276` e `#50a2b6`, sem logotipo.

Para acessar na rede local, configure `ORBIT_LAN_ADDRESS` ou `lanAddress` em `<pasta de dados>/network.json` com o IPv4 privado do computador e reinicie. O padrão continua exclusivo em localhost. Libere TCP 4310 no Firewall somente para a interface privada e a sub-rede usada. Abra `http://IP:4310` no celular na mesma rede e entre com a conta do gestor. A interface mantém a validação de host/origem e autenticação. Se o DHCP mudar o IP, atualize a configuração e a regra. O acesso usa HTTP na rede local; não encaminhe essa porta no roteador para a internet.

Nos detalhes de cada demanda, o proprietário pode marcar **Seguir sugestões da IA coordenadora**. A opção começa desativada, vale apenas para o card e adota recomendações classificadas como reversíveis dentro do escopo existente. A escolha e sua autoria ficam no histórico. Custos, permissões, publicação, ações irreversíveis e mudanças materiais de escopo continuam pedindo decisão humana. O modo manual continua manual. Ativar em um card com decisão pendente solicita uma nova avaliação da coordenadora.

## Executar e entrar

Requer Node.js 22.13 ou superior, com SQLite nativo. Não há dependências de produção para instalar. Para usar o ZIP no Windows, veja [instalação e atualização](docs/instalacao.md) e abra `Iniciar-Orbit.cmd` após extrair.

```powershell
npm start
```

Abra <http://127.0.0.1:4310>. No primeiro acesso, crie seu usuário e senha de pelo menos dez caracteres. Esse usuário será administrador. Não existe senha padrão. Em Configurações, o administrador cadastra outras pessoas. O login do gestor é separado de GitHub, Azure e provedores de IA.

O servidor escuta apenas em loopback. Use `npm run dev` para reiniciar o backend durante desenvolvimento; atualize a aba após mudar a interface. Uma prévia iniciada em sandbox de rede pode estar inacessível ao navegador do Windows.

## Projetos e conectores

Em Projetos, informe nome, checkout local e conector: GitHub Issues ou Azure DevOps. Projetos têm estado, configuração, demandas e namespace de memória próprios. Podem ser privados ou compartilhados com todos os usuários desta instalação.

Uma instalação nova começa sem projetos. Cadastre seu primeiro projeto com o repositório ou organização/projeto e checkout da sua equipe. Ao atualizar uma instalação existente, o estado legado é preservado e migrado; seus dados não são incluídos na distribuição.

Para GitHub, execute `gh auth login` na conta do Windows que inicia o servidor. Confira a conexão e sincronize issues. O conector importa abertas e fechadas, exclui PRs e preserva a identidade remota. Sincroniza manualmente e a cada minuto enquanto o time está ocioso. Publicar título/descrição ou criar uma issue exige ação explícita. Conflitos precisam de revisão. Fechamento remoto encerra a demanda local.

O conector Azure exige autenticação e permissão de Work Items da sua organização/projeto; o login pode exigir MFA. Listar organização/projetos não comprova acesso ao Boards. Em Configurações, administradores consultam diagnóstico, iniciam login e podem autorizar instalação oficial da Azure CLI pelo terminal. Uma CLI existente é reutilizada. A autenticação aceita `AZURE_DEVOPS_EXT_PAT` no ambiente do servidor, Azure CLI ou credenciais Git existentes; não pede token em campo do navegador.

Cada projeto tem uma fonte principal. Não existe espelhamento automático GitHub↔Azure. Prioridade, etapas de agentes e aprovações são locais. Comentários, GitHub Projects, labels de fluxo remotas, PRs e merge não são sincronizados nesta versão.

## Time especializado

| Perfil | Domínio | Entrega |
| --- | --- | --- |
| [PO](agents/po.md) | Produto e negócio | Escopo e critérios de aceite |
| [Líder técnico](agents/lead.md) | Arquitetura e contratos | Plano e verificações |
| [Desenvolvedor](agents/developer.md) | Java/Spring, Angular e PostgreSQL | Implementação, testes e commit local |
| [Code Review](agents/review.md) | Correção, arquitetura e segurança | Achados com evidências |
| [QA](agents/qa.md) | Comportamento e testes | Matriz de aceite e resultados |
| [Deploy](agents/deploy.md) | Entrega e operação | Checklist e rollback |

Uma execução por vez. No modo coordenadora, a IA avalia os resultados, consulta especialistas, solicita correções e encaminha a próxima etapa. Decisões humanas aparecem como uma pergunta curta com opções; impedimentos técnicos permanecem bloqueios. O modo manual mantém a aprovação humana por etapa. Pausar impede novas execuções; interromper encerra a atual. Reiniciar preserva worktrees e a fila de coordenação; execuções em andamento ficam interrompidas.

O fluxo usa subagentes em processos Codex CLI independentes e autenticados, preservando o harness nativo. Desenvolvedor e QA usam `workspace-write` no worktree da demanda; QA pode criar infraestrutura temporária de testes, mas alterações no código ou no commit bloqueiam seu resultado. Os demais papéis e consultas usam `read-only`. Permissões seguem `approval_policy="on-request"` com revisão automática. Aprovações verificam commit e alterações locais. Worktrees compartilham o Git do projeto e não isolam código hostil. Push, PR, merge e produção não são automáticos.

Em **Meu time**, configure linguagem, tecnologias, contexto do projeto e as instruções de cada especialista. Os padrões podem ser restaurados por perfil. Instruções e skills existentes no repositório são reutilizadas conforme relevância. Para desenvolver o próprio Orbit, use um checkout separado da instalação em execução; aplicar uma nova versão é uma entrega separada.

## IA do projeto e dos cards

O painel lateral Orbit IA acompanha a navegação pelo board, tarefas e suporte. Pode ser recolhido e reaberto pelo botão com o robô; em telas menores funciona como uma sobreposição. Arraste sua borda para ajustar a largura, que é lembrada neste navegador. O botão de conversa no card abre o mesmo painel com aquela demanda selecionada. Rascunhos são separados por projeto, card e especialização e limpos no logout.

Converse com a IA coordenadora ou escolha uma especialização no painel. O contexto reúne projeto, até 80 demandas com IDs e posição, card escolhido, resultados aprovados, consultas recentes e memória disponível. O histórico é privado por usuário, projeto, card e especialização.

A coordenadora executa ações gerenciais solicitadas na conversa: consultar especialistas, iniciar a etapa atual, criar/refinar demandas, priorizar, sincronizar, pausar/retomar, interromper execução, registrar memória, solicitar ajustes, aprovar etapas e publicar demandas. Aprovação e publicação exigem pedido do usuário; resultados de agentes não autorizam essas ações. Cada ação revalida acesso ao projeto, preserva os gates do fluxo e registra a identidade do solicitante. As especializações escolhidas diretamente no seletor permanecem consultivas; gestão fica com a coordenadora.

Exemplo: “Acione o PO para avaliar a complexidade da primeira demanda” delega uma consulta real em leitura, e o parecer chega à mesma conversa. A consulta não muda estágio ou aprovação; a execução de implementação segue a etapa atual. O processo do chat continua em leitura e suas ações passam pelo serviço gerencial, sem acesso gerencial a shell, permissões, push, merge ou produção. Na aprovação por chat, a próxima etapa é liberada; peça sua execução para iniciá-la.

Escolha o provedor em Configurações > Provedor de IA: OpenAI via Codex CLI ou Anthropic via Claude Code CLI, instalado e autenticado no servidor. Não há chave de API compartilhada no navegador. Claude está implementado como opção, mas ainda não teve execução real validada nesta instalação. As conversas e execuções podem consumir franquia/créditos. US$ 50/mês é uma referência; não existe teto financeiro aplicado.

## Minhas tarefas

Área separada do backlog, com vínculo opcional ao projeto. Digite o título e pressione Enter para criar. Clique no título para editar na própria linha: Enter ou saída do campo salva; Escape cancela. Detalhes ficam em modal, com anotações, data, prioridade, pasta, projeto e labels.

Há estrela de importante, conclusão e filtros por pasta, label e importância. Labels como `Cliente: ACME` organizam por cliente. As cores das labels são suaves e consistentes pelo nome, com contraste acessível. A lista segue o estilo compacto do To Do. Tarefas privadas só são retornadas ao dono, inclusive quando outro usuário é administrador. Pastas compartilhadas permitem colaboração entre todos os usuários desta instalação.

## Notificações de tarefas

Em Notificações, siga as quatro etapas: criar um bot no BotFather, configurar o token no Orbit, vincular seu Telegram por código e testar/ativar os avisos. O administrador cola o token na etapa 2; a configuração é validada e salva na pasta de dados, sem reiniciar. Esse arquivo contém a chave sem criptografia própria e é excluído do Git e do pacote. `ORBIT_TELEGRAM_BOT_TOKEN` continua como alternativa opcional com prioridade sobre o arquivo. Cada usuário vincula o próprio chat privado, escolhe o horário do resumo de tarefas e autoriza avisos das execuções que solicitou. O servidor precisa estar em execução. Nenhum bot ou destinatário real foi configurado nesta entrega. Veja [configuração e limites](docs/notifications.md).

## Área de Suporte

Cadastre clientes, documento, contato principal, e-mail, telefone, observações e empresas vinculadas. Cada cliente reúne licenças/LUTs com produto, referência, início, expiração, chave e observações. Busca, contadores e filtros identificam vencidas, vencimento em até 30 dias, vigentes e sem vencimento. A expiração ainda é válida no próprio dia, pelo calendário de São Paulo.

Clientes são privados por padrão. Compartilhar libera seus dados e licenças para colaboração de todos os usuários do gestor; somente o dono altera o compartilhamento. Chaves são omitidas da listagem. O detalhe autorizado permite exibição explícita. As chaves ficam no SQLite local, sem criptografia própria; permissões de arquivos, OneDrive e backups devem preservar o acesso.

O importador aceita HTML no formato dos cards de suporte. Escolha o arquivo, gere a prévia, selecione registros e confirme a gravação. A prévia não exibe chaves nem grava clientes; expira em 30 minutos ou no reinício. Registros idênticos de referência, validade e chave não são duplicados. Novos clientes importados são privados. O arquivo de referência foi analisado: 67 cards e 91 empresas vinculadas, sem importação automática de dados reais. Chaves não entram automaticamente na memória ou nos conectores de backlog.

## Dados, OneDrive e backup

O padrão é `.local` nesta pasta, atualmente no OneDrive escolhido pelo usuário. `orbit.sqlite` reúne contas, sessões, tarefas, conversas e suporte. `projects.json` contém o catálogo. O Jextor preserva `state.json` legado; novos projetos usam `projects/<id>/state.json`. Resultados, worktrees, chats e memória têm subpastas próprias. `.local` é ignorada no Git.

Use um único servidor por diretório e não abra a mesma base em máquinas diferentes simultaneamente. OneDrive sincroniza arquivos, mas não garante ausência de perda nem transforma SQLite em banco de rede. A privacidade da API não impede leitura por quem possui acesso direto aos arquivos Windows/OneDrive.

Administradores podem gerar backup com data em Configurações. Inclui cópia consistente do SQLite, catálogo e estados dos contextos carregados naquela execução. É parcial: não inclui wiki/memória, estados ainda não carregados, resultados e worktrees. Restauração completa permanece pendente. O backup contém dados de todos os usuários e requer acesso restrito.

Para escolher outro destino:

```powershell
$env:GESTOR_DATA_DIR = Join-Path $env:LOCALAPPDATA 'Orbit\data'
npm start
```

## Memória persistente por projeto

`scripts/install-memory.ps1` instala ai-memory 3.7.3 somente no projeto, verificando SHA-256 da release. Não altera PATH, hooks ou serviços globais. Em Memória, clique em Ativar ai-memory. O serviço usa loopback na porta 49375 e autenticação gerada pelo próprio binário. A base padrão é `.local/memory`; `GESTOR_MEMORY_DATA_DIR` permite outro destino explícito.

Cada projeto consulta seu namespace. Os agentes recebem até seis páginas relevantes/recentes. Resultados aprovados são registrados automaticamente; decisões e regras podem ser guardadas pela tela. A wiki tem histórico Git próprio. Não há captura global de transcrições nem provedor LLM adicional configurado. Memória é contexto, sem substituir autorização. Evite credenciais e dados sensíveis nas notas: a redação automática de padrões conhecidos não remove todos os segredos possíveis.

Para copiar tudo consistentemente, pare gestor e ai-memory antes de copiar os diretórios, ou use o backup próprio do ai-memory para a base. O runtime atual é nativo Windows; WSL pode ser adotado com configuração adequada de caminhos. Dots permanece opcional e não está integrado.

## Verificação

```powershell
npm run check
npm test
```

Os testes usam dados temporários, sem executar modelos ou alterar backlog remoto. Autenticação externa, respostas reais, fluxo completo do time e restauração exigem validações próprias. Veja [pedidos e pendências](docs/checklist.md) e [roadmap](docs/roadmap.md).


O desenvolvedor recebe os diretórios Git common e do worktree como raízes de escrita explícitas para concluir commits locais. A permissão não libera push, merge, alterações em outras demandas ou remoção dos gates de revisão e QA.

Para trocar sua senha, abra **Configurações → Minha conta → Alterar senha**. Informe a senha atual, a nova senha (10–200 caracteres) e sua confirmação. A operação vale somente para sua conta, funciona sem projeto selecionado e encerra suas outras sessões; o navegador atual continua conectado. A senha é armazenada com scrypt e salt novo, sem registro no histórico de atividades ou conversas.
