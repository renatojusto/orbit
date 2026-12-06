# Pedidos e validações

Implementação e validação externa são acompanhadas separadamente. Testes com dados temporários não comprovam uma execução real de provedor ou uma publicação remota.

## Pedidos acompanhados

| Pedido | Situação atual | Validação ou evolução pendente |
| --- | --- | --- |
| Começar simples com tela de demandas e aprovações | Board, cards, atividade e aprovações locais | Homologar demanda real completa |
| Git separado do Jextor | Repositório próprio; agentes usam worktree do projeto | Publicar remoto somente quando solicitado |
| PO, líder técnico, desenvolvedor, review, QA e deploy | Seis perfis especializados e fluxo sequencial | Executar seis papéis reais; deploy é checklist |
| Backlog Jextor no GitHub com sync | Conector Issues, consulta real e publicação explícita | Comentários, Projects e PRs fora da versão atual |
| Criar projetos e escolher conector | Catálogo privado/compartilhado, GitHub ou Azure | Homologar instalação nova para outro time |
| Genesis no Azure e checkout próprio | Configuração `zapsoftwares/Genesis`, `C:\Projetos\Fontes\Genesis` | MFA e permissão real Work Items pendentes; Boards não validado |
| Instalar/login Azure pelo terminal | Diagnóstico, instalação oficial autorizada e login | Concluir interação; CLI já instalada |
| IA geral com contexto e conversa nos cards | Coordenadora e especializações; board/card e memória | Validar respostas reais e contexto em uso |
| Poderes gerenciais pela conversa | Ações reais, delegação a especialistas, retorno ao chat, gestão do backlog e aprovações solicitadas | Delegação Codex→PO validada em repositório temporário; parecer foi preliminar por bloqueio de leitura do ambiente. Homologar no projeto real |
| Chat lateral com robô Orbit IA | Painel persistente/recolhível, contexto e rascunhos separados, adaptação mobile | Testes de comportamento passaram; homologação visual no navegador pendente |
| GPT/Codex e Claude conectados | Conversa via Codex CLI ou Claude Code CLI | Claude não validado; workflow dos seis papéis usa Codex |
| Memória persistente | ai-memory, notas, resultados aprovados e namespaces por projeto | Reinício e isolamento na configuração final de múltiplos projetos |
| Dados no OneDrive com data | Diretório local no OneDrive e backup datado | Backup parcial; restauração completa pendente; sincronização não garante ausência de perda |
| Login próprio, tarefas privadas, pastas compartilhadas | Autenticação e controle no backend | Homologar navegação com duas contas |
| Tarefas separadas com projeto opcional | Data, prioridade, importante, conclusão, pasta e vínculo | Conferir uso cotidiano |
| Criar rápido como To Do | Título com Enter e detalhes opcionais | Homologar foco/teclado no navegador |
| Editar rápido em linha e clean | Título em linha, Enter/blur salva, Escape cancela; detalhes em modal | Conferir interação durante atualização da lista |
| Labels e filtro por cliente | Labels múltiplas e filtro como `Cliente: ACME` | Validar organização real do time |
| Labels coloridas como To Do | Cores estáveis por nome, lista compacta e contraste validado | Homologar visual no navegador |
| Notificações de tarefas por Telegram | Serviço, tela de configuração, pareamento privado, resumo diário e avisos dos agentes | Configurar bot no servidor, parear chat e ativar; envio real ainda não validado |
| Suporte: clientes, contatos e LUTs | Cadastro, empresas vinculadas, licenças, datas, busca e filtros | Homologar com dados fictícios |
| Aproveitar HTML de suporte | Parser, prévia, seleção, confirmação e deduplicação | 67 cards/91 empresas validados; importação real não feita |
| Cores Zap sem logo | Paleta azul petróleo/ciano e marca Orbit | Revisão visual final |
| Dots e WSL se necessários | Opcionais; runtime nativo Windows | Dots não implementado |
| Conferir pedidos não esquecidos | Pedidos e limites rastreados aqui | Atualizar após homologações |

## Verificações realizadas

A suíte global atual passou com 90 testes. Inclui ações gerenciais e gates, consulta especializada sem alterar aprovação, retorno do parecer ao chat, painel lateral e rascunhos isolados, labels e contraste, notificações Telegram com transporte simulado e configuração pelo wizard, diagnóstico Azure com token limitado à organização e paginação, além das regressões anteriores. Respostas antigas são descartadas pela interface quando usuário, projeto ou elemento de destino mudam.

Os nove testes específicos de suporte passaram: CRUD, privacidade inclusive entre administradores, colaboração compartilhada, restrições do dono, datas, tamanho de chave, parser sem executar script, prévia sem gravação, confirmação, seleção, repetição idempotente e rotas. A verificação de sintaxe passou nos 40 arquivos JavaScript.

O teste manual `node scripts/smoke-management.mjs --run-real-models` fez duas chamadas reais Codex em um repositório temporário: coordenadora delegou ao PO e o parecer chegou à mesma conversa sem mudar a etapa. A avaliação foi preliminar: o PO reportou bloqueio de leitura do checkout pelo ambiente. O teste não alterou Jextor/Genesis e não equivale à homologação completa do workflow real. As rotas da prévia, módulos e estilos retornaram HTTP 200 após reiniciar.

O HTML de referência foi analisado sem executar scripts, imprimir chaves ou importar dados reais. Foram encontrados 67 cards e 91 empresas vinculadas, todos os cards com referência e validade.

A integração de suporte foi revisada: login vem antes das rotas, gravações exigem header próprio e gate de mutação, listagem/prévia omitem chaves e detalhes conferem acesso ao cliente. O módulo de interface é desmontado ao sair da tela. Endpoints globais, incluindo suporte, não dependem de um projeto válido selecionado.

## Limites relevantes

Compartilhamento significa todos os usuários desta instalação, sem grupos por pessoa. A privacidade da API não protege contra leitura direta por quem possui acesso aos arquivos Windows/OneDrive. Licenças ficam em texto no SQLite. O histórico não é auditoria imutável.

O backup administrativo inclui SQLite, catálogo e estados dos contextos carregados; não equivale a backup integral dos projetos, memória e worktrees. Use uma instância por diretório e valide restauração. Ainda não existe teto financeiro aplicado, merge ou deploy automático, nem execução completa comprovada dos seis agentes.

Execute `npm run check` e `npm test` após novas mudanças. Homologação de navegador, MFA Azure, resposta real de cada provedor, fluxo supervisionado dos seis agentes e restauração permanecem verificações separadas.

