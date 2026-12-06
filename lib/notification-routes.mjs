export async function handleNotifications({ req, res, url, input = {}, user, send, service }) {
  if (!url.pathname.startsWith('/api/notifications')) { return false; }
  if (!user) { send(res, 401, { error: 'Entre no gestor para configurar notificações.' }); return true; }
  if (req.method === 'GET' && url.pathname === '/api/notifications') { send(res, 200, service.status(user)); return true; }
  if (req.method === 'POST') {
    if (url.pathname === '/api/notifications/bot' && !user.admin) { send(res, 403, { error: 'Somente um administrador pode configurar o bot do Orbit.' }); return true; }
    const actions = {
      '/api/notifications/bot': () => service.configureBot(user, input),
      '/api/notifications/bot/check': () => service.checkBot(user),
      '/api/notifications/preferences': () => service.savePreferences(user, input),
      '/api/notifications/test': () => service.test(user),
      '/api/notifications/link/start': () => service.beginLink(user),
      '/api/notifications/link/check': () => service.checkLink(user)
    };
    if (actions[url.pathname]) { send(res, 200, await actions[url.pathname]()); return true; }
  }
  send(res, 404, { error: 'Ação de notificação não encontrada.' }); return true;
}
