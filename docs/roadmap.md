# Evolução do Orbit

## Base disponível

Projetos com GitHub ou Azure, login próprio, tarefas privadas e pastas compartilhadas, labels e edição em linha, suporte a clientes e LUTs, importação HTML confirmada, conversas gerais e por card, memória por projeto e seis perfis especializados já têm implementação. O Git do gestor é separado do Jextor; o diretório de dados atual está no OneDrive.

O [checklist](checklist.md) distingue implementação de validação real. A existência de um conector ou botão não comprova autenticação externa concluída.

## Próximas validações

1. Concluir login/MFA Azure e validar Work Items em `zapsoftwares/Genesis`. Conferir consulta, importação e conflitos antes de autorizar publicação real. A CLI já está instalada; reinstalar não resolve permissões do Boards.
2. Validar respostas Codex na conversa geral e no card, com isolamento entre usuários e projetos. Validar instalação, autenticação e resposta do Claude separadamente.
3. Executar uma demanda pequena pelas seis especializações, revisando aprovações, diff, interrupção e retomada manual. Deploy continua checklist, sem publicar em produção.
4. Homologar tarefas no navegador: Enter para criar, título em linha, Enter/blur para salvar, Escape para cancelar, labels, filtros e privacidade com duas contas.
5. Homologar suporte com dados fictícios: clientes, contatos, empresas, licenças, chave oculta, vencimentos e importação selecionada confirmada. Importar o arquivo real continua uma ação explícita do usuário.
6. Reiniciar e conferir tarefas, suporte, conversas e memória isolada entre projetos. Testar restauração antes de considerar o backup completo.

## Persistência e entrega a outro time

- Ampliar backup para todos os projetos, memória/wiki e artefatos necessários; implementar restauração validada. O backup atual é parcial.
- Definir retenção e proteção das chaves de licença; hoje não há criptografia própria no SQLite.
- Preparar instalação e migração para outro time, preservando perfis, diretório de dados e autenticação de cada ferramenta. Validar em instalação limpa.
- Para uso simultâneo em múltiplas máquinas, definir um servidor de dados adequado antes de compartilhar SQLite pelo OneDrive.

## Execução e integrações futuras

- Runner de testes com permissões separadas do revisor, retomada de sessões e limite de consumo aplicado.
- Preparação de PR e deploy com aprovação, preservando gates pelo commit revisado.
- Expandir comentários, labels de fluxo, GitHub Projects e campos Azure conforme necessidade. Manter uma fonte principal por projeto, sem espelhamento GitHub↔Azure implícito.
- Avaliar Dots para uma responsabilidade concreta. Não há integração ativa.
- Evoluir hooks/MCP da memória apenas quando úteis, mantendo captura restrita ao projeto.
