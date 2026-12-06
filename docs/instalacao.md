# Instalar o Orbit no Windows

Esta distribuição é um pacote de código portátil. **Requer Node.js 22.13 ou superior com SQLite nativo previamente instalado.** O ZIP não contém Node.js, Git, Codex, Claude, Azure CLI, ai-memory, contas ou credenciais. Não é um instalador do Windows e não cria serviços ou atalhos globais.

1. Instale um runtime Node.js compatível e confira `node --version` no terminal.
2. Extraia o ZIP em uma pasta gravável sua. Para sincronizar dados pelo OneDrive, escolha uma pasta dentro do seu OneDrive. Não execute diretamente de dentro do ZIP ou de uma pasta compartilhada com escrita simultânea.
3. Abra `Iniciar-Orbit.cmd`. Mantenha a janela aberta e acesse <http://127.0.0.1:4310>. Também pode executar `npm start` na pasta extraída; não precisa de `npm install` nesta versão.
4. Crie seu usuário e senha no primeiro acesso. Não há login padrão. O primeiro usuário é administrador e pode cadastrar outras pessoas.
5. Em Projetos, crie seu projeto com checkout local e conector GitHub ou Azure. Uma instalação nova começa sem projetos; não inclui dados de clientes, backlog, contas ou caminhos pessoais do ambiente original.

Para encerrar, pressione Ctrl+C no terminal. Fechar o Orbit interrompe execução e notificações; ele não roda como serviço em segundo plano. Servidor e navegador devem estar na mesma máquina. Não foi preparado para exposição pública/multiusuário pela internet.

## Ferramentas opcionais

- GitHub: instale Git e GitHub CLI, autentique com `gh auth login` e teste o conector.
- Azure: configure organização/projeto e autenticação própria em Configurações. Instalação de CLI exige ação autorizada; login pode exigir MFA e permissão de Work Items. Não é uma conexão pré-autenticada.
- IA: instale/autentique Codex CLI para o fluxo de agentes. A conversa também oferece Claude Code CLI, que requer instalação/autenticação própria e validação real. Franquias e custos dos provedores são externos ao pacote.
- Telegram: siga as quatro etapas em [Notificações](notifications.md): criar bot, configurar token, vincular chat e testar/ativar. O administrador pode colar o token na etapa 2 do Orbit, com validação e gravação em `.local/telegram-bot.json`, sem reiniciar. Esse arquivo privado não entra no Git ou pacote e não tem criptografia própria. A variável `ORBIT_TELEGRAM_BOT_TOKEN` é uma alternativa opcional prioritária. Cada usuário vincula seu chat privado e autoriza seus avisos. Nenhuma notificação é ativada na distribuição.
- Memória: execute `scripts/install-memory.ps1` no PowerShell e ative ai-memory na tela. O script baixa a versão fixada e verifica SHA-256; o binário não é embutido no ZIP. Nenhuma memória ou transcrição do ambiente original é incluída.

## Dados e atualização

Os dados novos ficam em `.local` ao lado do código, incluindo SQLite e memória. É possível definir `GESTOR_DATA_DIR` e `GESTOR_MEMORY_DATA_DIR` antes de iniciar para escolher destinos permanentes. OneDrive é sincronização, sem garantia absoluta contra perda; use um único servidor por diretório.

Antes de atualizar, pare o Orbit e ai-memory e copie toda a pasta de dados e a wiki da memória para backup. O backup da interface ainda é parcial. Extraia a nova versão separadamente, configure o mesmo destino de dados e valide. Não sobrescreva `.local` com arquivos de outra pessoa nem coloque dados reais no Git. Restauração completa ainda exige validação supervisionada.

## Conferir integridade e gerar uma distribuição

Compare o SHA-256 do ZIP com `SHA256SUMS.txt` recebido pelo mesmo canal confiável da versão:

```powershell
Get-FileHash .\orbit-0.1.0.zip -Algorithm SHA256
```

Dentro do pacote, `MANIFEST.sha256` lista hashes dos arquivos fonte. Isso detecta mudanças acidentais; não é assinatura digital de autoria.

Na árvore fonte:

```powershell
npm run package
npm run package:verify
npm run package:tgz
```

`output/packages` recebe ZIP, checksums e, opcionalmente, o `.tgz` do npm. A whitelist literal de `package.json` controla cada arquivo incluído; `.local`, `.git`, bancos, logs, tokens e arquivos de ambiente ficam fora. O verificador extrai em diretório temporário, confere lista/hashes e executa sintaxe e testes, incluindo primeiro acesso/API com dados temporários. Não chama modelos nem publica backlog remoto.

Distribuído sob a licença MIT, escolhida pelo titular; preserve o arquivo LICENSE ao redistribuir. Ferramentas externas e contas dos provedores mantêm seus próprios termos e licenças.
