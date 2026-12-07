# Entregas automáticas

O módulo `lib/delivery.mjs` executa integração Git após os agentes e seus gates. Ele preserva o harness Codex/Claude e não publica uma nova instalação do Orbit. Habilite `settings.autoIntegrate = true` somente no projeto autorizado; o padrão é desabilitado. `settings.targetBranch` usa `main` quando omitido.

```js
const result = await integrateTask({
  settings: context.store.state.settings,
  task,
  runs: context.store.state.runs,
  installationPath: root,
  persist: () => context.store.save(),
  verify: async ({ targetPath, mergedSha }) => {
    // Execute check e testes do projeto em targetPath. Lance erro se falharem.
  }
});
```

Ligue a chamada ao estado `ready`, depois de persistir a aprovação do deploy. A demanda precisa ter os últimos resultados de developer, review, QA e deploy concluídos, `pass`, `approvedAt` e `headSha` iguais ao HEAD atual da sua branch `codex/task-*`. Resultados de consulta não são gates. O checkout alvo e o worktree precisam estar limpos, na branch esperada e compartilhar os metadados Git do projeto. A instalação precisa ser independente; um clone separado em `.local/checkouts` dentro dela é permitido. Não use o checkout em execução como alvo.

`origin` precisa corresponder exatamente a `settings.repository` do GitHub. Para Azure são obrigatórios `azureOrganization`, `azureProject` e `azureRepository`, pois o nome do projeto sozinho não identifica um repositório. URLs diferentes para fetch e push, múltiplas URLs ou hosts desconhecidos são recusados. A branch alvo local precisa coincidir com a remota antes do merge; commits locais alheios não são enviados automaticamente.

O módulo faz fetch, merge do SHA aprovado e validação pós-merge por `verify`. Esse callback é obrigatório e deve lançar erro ou retornar `false` quando não puder comprovar sucesso. Os hooks Git e a configuração de assinatura são preservados. Após o callback, o commit e a limpeza do checkout são conferidos novamente. Só então é enviado o SHA integrado para a branch alvo, sem force push, sem apagar branches ou worktrees. Conflitos abortam apenas o merge identificado como próprio.

`task.delivery` registra intenção antes de efeitos externos e resultado após eles, incluindo `sourceSha`, `baseSha`, `mergedSha`, `validatedSha`, `remoteSha` e os gates. `persist` precisa salvar duravelmente esse objeto e rejeitar em caso de falha. Após falha de armazenamento, recarregue o estado persistido antes de retomar. A recuperação reconhece o merge já criado para evitar duplicação. Há exclusão mútua por repositório dentro do processo; use uma única instância do servidor para o mesmo checkout.

`pushed` confirma entrega; `push_uncertain` indica ausência de confirmação e deve ser retomado para consultar o remoto antes de reenviar. `push_failed` registra uma recusa explícita do remoto. `validation_failed` preserva o merge local e impede nova tentativa automática; uma ação explícita deve chamar com `retryValidation: true` após corrigir o impedimento. Falhas anteriores ao push geram erro para o chamador registrar no card. Não marque a demanda como entregue apenas porque está `ready`; confira `result.status === 'pushed'`.

Os testes `node --test test/delivery.test.mjs` usam exclusivamente repositórios temporários e remotos bare locais. Somente a leitura da identidade remota é injetada, mantendo fetch, merge e push Git reais nesses repositórios de teste.
