export function createNotificationsUI({ apiFetch, escape, toast }) {
  let container; let alive = false; let busy = false; let state; let command = ''; let expiresAt = ''; let created = false; let errorMessage = ''; let timer;
  const labels = { never: 'Nenhum envio realizado', linked: 'Chat vinculado', accepted: 'Mensagem aceita pelo Telegram', unknown: 'Resultado desconhecido; não repetimos automaticamente', rejected: 'Recusada pelo Telegram', 'already-attempted': 'Já tentado neste período', disabled: 'Notificações desativadas' };
  async function request(path = '', input) {
    const response = await apiFetch('/api/notifications' + path, input === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gestor-Request': '1' }, body: JSON.stringify(input) });
    const result = await response.json();
    if (!response.ok) { throw new Error(result.error || 'Não foi possível configurar as notificações.'); }
    return result;
  }
  function render() {
    if (!alive) { return; }
    const pref = state.preferences; const bot = state.bot; const ready = state.configured; const linked = Boolean(pref.chatId);
    const badge = (done, waiting) => `<span class="notifications-badge ${done ? 'is-done' : ''}">${done ? 'Concluído' : waiting}</span>`;
    container.innerHTML = `<section class="notifications-page"><div class="page-heading"><span class="eyebrow">ORBIT + TELEGRAM</span><h1>Conectar meu Telegram</h1><p>Faça a configuração uma vez. Depois, escolha quando receber os avisos das suas tarefas.</p></div>
      <div class="notifications-intro">O <strong>bot</strong> é o contato do Orbit no Telegram. O administrador conecta esse bot ao Orbit; cada pessoa vincula a própria conversa, sem compartilhar o seu Telegram com o time.</div>
      <div class="notifications-wizard">
        <section class="content-card notifications-step"><div class="notifications-step-heading"><span class="notifications-number">1</span><h2>Criar um bot no Telegram</h2>${badge(ready || created, 'Comece aqui')}</div>
          <p>Abra o <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather oficial</a>, toque em <strong>Iniciar</strong> e envie o comando abaixo.</p><div class="notifications-copy-row"><code>/newbot</code><button class="button secondary" data-notify="copy-newbot">Copiar /newbot</button></div>
          <p>Ele vai pedir um nome (ex.: <strong>Orbit da equipe</strong>) e um nome de usuário único terminado em <strong>bot</strong> (ex.: <strong>orbit_suaempresa_bot</strong>). Ao terminar, ele entrega um <strong>token</strong>: a chave que você vai colar na etapa 2.</p>
          <p class="form-note">Use um bot exclusivo para o Orbit. Não mande o token em chats, cards ou ao assistente.</p>${!ready ? '<button class="button secondary" data-notify="created">Já criei meu bot</button>' : '<p class="form-note">Já existe um bot configurado. Você pode seguir para a etapa 3.</p>'}</section>
        <section class="content-card notifications-step"><div class="notifications-step-heading"><span class="notifications-number">2</span><h2>Configurar o bot no Orbit</h2>${badge(ready && Boolean(bot), ready ? 'Verifique o bot' : 'Aguardando token')}</div>
          ${ready ? `<p>Bot ${bot ? `<strong>@${escape(bot.username)}</strong>` : 'configurado'} · ${state.configurationSource === 'environment' ? 'Gerenciado pelo ambiente do servidor' : 'Configuração salva na pasta de dados'}.</p>` : '<p>Copie o token da mensagem do BotFather e cole aqui. O Orbit verifica a chave e conecta o bot sem reiniciar.</p>'}
          ${state.canConfigure && state.configurationSource !== 'environment' ? `<form data-notifications-bot-form><label>Token do BotFather<input name="token" type="password" autocomplete="off" spellcheck="false" required maxlength="256" placeholder="Cole aqui a chave enviada pelo BotFather"></label><button class="button primary" type="submit" ${busy ? 'disabled' : ''}>${ready ? 'Validar e atualizar token' : 'Salvar e conectar bot'}</button></form><p class="form-note">A chave fica guardada na pasta de dados do Orbit, sem criptografia própria, e é excluída do Git e do pacote de distribuição. Essa pasta pode estar no OneDrive. O Orbit não devolve a chave à tela. Com chats vinculados, só é possível atualizar a chave do mesmo bot.</p>` : state.configurationSource === 'environment' ? '<p class="form-note">ORBIT_TELEGRAM_BOT_TOKEN está ativo. Para mudar a chave, o administrador altera essa variável no servidor; o formulário fica desabilitado para evitar salvar uma chave que não seria usada.</p>' : '<p class="form-note">Somente o administrador do Orbit pode salvar o token. Peça a ele para concluir esta etapa; depois volte à sua conta para vincular o seu Telegram.</p>'}
          ${ready ? `<button class="button secondary" data-notify="verify" ${busy ? 'disabled' : ''}>Verificar bot e mostrar contato</button>` : ''}</section>
        <section class="content-card notifications-step"><div class="notifications-step-heading"><span class="notifications-number">3</span><h2>Vincular meu Telegram</h2>${badge(linked, ready ? 'Sua conversa privada' : 'Conclua a etapa 2')}</div>
          ${linked ? '<p>Seu Telegram está vinculado à sua conta do Orbit. Para conversar com a Orbit IA, envie <code>/projetos</code> ao bot e escolha com <code>/projeto 1</code>. Depois escreva normalmente. Use <code>/status</code>, <code>/tarefas</code> ou <code>/ajuda</code>.</p><p class="form-note">A conversa usa a coordenadora e o provedor do projeto e aparece no chat lateral. Pedidos podem acionar agentes e alterar o board com os mesmos acessos da sua conta. O Orbit precisa estar em execução. Os avisos da etapa 4 são opcionais e independentes das respostas às suas mensagens.</p>' : '<p>Gere um código pessoal, abra a conversa privada com o bot e envie o comando completo. Depois volte aqui e confira o vínculo.</p>'}
          ${bot ? `<p><a class="button secondary" href="${escape(bot.url)}" target="_blank" rel="noreferrer">Abrir @${escape(bot.username)} no Telegram</a></p>` : ready ? '<p class="form-note">Clique em Verificar bot na etapa 2 para mostrar o contato certo. Você também pode abrir o bot pelo nome escolhido no BotFather.</p>' : ''}
          <div class="notifications-actions"><button class="button ${linked ? 'secondary' : 'primary'}" data-notify="link" ${!ready || busy ? 'disabled' : ''}>${linked ? 'Gerar novo vínculo' : command ? 'Gerar outro código' : 'Gerar meu código'}</button></div>
          ${command ? `<label>Envie este comando completo ao bot<textarea readonly rows="2" class="notifications-command" data-link-command>${escape(command)}</textarea></label><div class="notifications-actions"><button class="button secondary" data-notify="copy-link">Copiar comando</button><button class="button primary" data-notify="check" ${busy ? 'disabled' : ''}>Já enviei: conferir vínculo</button></div><p class="form-note" data-link-expiration></p><p class="form-note">O código é pessoal e de uso único. Se não conseguir copiar, selecione o texto acima e copie manualmente. Gerar outro código invalida o anterior.</p>` : ''}
          <details><summary>Enviei o comando, mas não vinculou</summary><p>Envie na conversa privada com o bot da etapa 2, nunca no BotFather nem em grupo. Copie também a parte que começa com orbit_. Se passaram dez minutos, gere outro código. O bot deve ser exclusivo: outro aplicativo usando webhook ou consultando mensagens pode impedir o vínculo.</p></details></section>
        <section class="content-card notifications-step"><div class="notifications-step-heading"><span class="notifications-number">4</span><h2>Testar e ativar avisos</h2>${badge(pref.enabled, linked ? 'Escolha suas preferências' : 'Conclua a etapa 3')}</div>
          <p>Primeiro, envie um teste para conferir o destino. Depois marque a autorização e salve o horário do resumo.</p><button class="button secondary" data-notify="test" ${!linked || !ready || busy ? 'disabled' : ''}>Enviar uma mensagem de teste para mim</button><p class="form-note">Esse botão envia uma mensagem real, mesmo com os avisos desativados. Uma tentativa por minuto.</p>
          <form data-notifications-form><label class="checkbox-label"><input name="enabled" type="checkbox" ${pref.enabled ? 'checked' : ''} ${!linked || !ready ? 'disabled' : ''}>Quero receber notificações no Telegram</label><label>Horário do resumo<input name="time" type="time" required value="${escape(pref.time)}"></label><p class="form-note">Fuso de São Paulo. Um resumo por dia de tarefas atrasadas e para hoje, enquanto o servidor Orbit estiver em execução. Inclui tarefas compartilhadas visíveis a você.</p><button class="button primary" type="submit" ${busy ? 'disabled' : ''}>Salvar preferências</button></form>
          <p class="notifications-status" role="status">Último estado: ${escape(labels[state.status.last] || state.status.last)}${state.status.at ? ` · ${escape(new Date(state.status.at).toLocaleString('pt-BR'))}` : ''}</p><p class="form-note">Os avisos contêm contagens e estado, sem notas, títulos, licenças ou resultados das IAs. Aceitação pelo Telegram não confirma leitura. Desmarque a autorização e salve para parar os avisos.</p></section>
      </div><p class="form-error" role="alert">${escape(errorMessage)}</p></section>`;
    updateExpiration();
  }
  function updateExpiration() {
    if (!alive || !command) { return; }
    const expired = Date.now() >= Date.parse(expiresAt); const node = container.querySelector('[data-link-expiration]');
    if (node) { node.textContent = expired ? 'Código expirado. Gere outro código para continuar.' : `Válido até ${new Date(expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} (dez minutos após gerar).`; }
    const check = container.querySelector('[data-notify="check"]'); if (check) { check.disabled = busy || expired; }
  }
  async function execute(action) {
    if (busy) { return; } busy = true; errorMessage = ''; render();
    try {
      const result = await action(); if (!alive) { return; }
      if (result?.command) { command = result.command; expiresAt = result.expiresAt; }
      if (result?.linked) { command = ''; toast('Seu Telegram foi vinculado. Continue na etapa 4.'); }
      if (result?.message) { toast(result.message); }
      if (result?.status && typeof result.status === 'string') { toast(labels[result.status] || result.status, ['unknown', 'rejected'].includes(result.status)); }
      state = await request();
    } catch (error) { if (alive) { errorMessage = error.message; toast(error.message, true); } }
    finally { busy = false; render(); }
  }
  async function copy(value) {
    try { await navigator.clipboard.writeText(value); toast('Comando copiado. Cole na conversa do Telegram.'); }
    catch { const field = container.querySelector('[data-link-command]'); if (value === command && field) { field.focus(); field.select(); } toast(`Selecione e copie manualmente: ${value}`, true); }
  }
  function click(event) {
    const button = event.target.closest('[data-notify]'); if (!button) { return; } event.preventDefault(); event.stopPropagation();
    const action = button.dataset.notify;
    if (action === 'copy-newbot' || action === 'copy-link') { void copy(action === 'copy-link' ? command : '/newbot'); return; }
    if (action === 'created') { created = true; render(); container.querySelector('[name="token"]')?.focus(); return; }
    const paths = { link: '/link/start', check: '/link/check', test: '/test', verify: '/bot/check' };
    if (paths[action]) { void execute(() => request(paths[action], {})); }
  }
  function submit(event) {
    const botForm = event.target.matches('[data-notifications-bot-form]'); if (!botForm && !event.target.matches('[data-notifications-form]')) { return; }
    event.preventDefault(); event.stopPropagation(); const data = new FormData(event.target);
    if (botForm) { const token = data.get('token'); event.target.reset(); void execute(() => request('/bot', { token })); }
    else { void execute(() => request('/preferences', { enabled: data.get('enabled') === 'on', time: data.get('time'), timezone: 'America/Sao_Paulo' })); }
  }
  return {
    async mount(target) { container = target; alive = true; container.innerHTML = '<p>Carregando conexão Telegram…</p>'; container.addEventListener('click', click); container.addEventListener('submit', submit); timer = setInterval(updateExpiration, 1000); try { state = await request(); render(); } catch (error) { if (alive) { container.textContent = error.message; } } },
    destroy() { alive = false; clearInterval(timer); container?.removeEventListener('click', click); container?.removeEventListener('submit', submit); command = ''; expiresAt = ''; }
  };
}
