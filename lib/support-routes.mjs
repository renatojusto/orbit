export async function handleSupport({ req, res, url, input = {}, user, support, send }) {
  const path = url.pathname;
  if (!path.startsWith('/api/support')) { return false; }
  if (req.method === 'GET' && path === '/api/support') {
    send(res, 200, { customers: support.list(user) }); return true;
  }
  const licenseDetail = path.match(/^\/api\/support\/licenses\/([\w-]+)$/);
  if (req.method === 'GET' && licenseDetail) {
    send(res, 200, support.license(user, licenseDetail[1])); return true;
  }
  if (req.method === 'POST') {
    const customer = path.match(/^\/api\/support\/customers(?:\/([\w-]+))?$/);
    if (customer) { send(res, 200, support.saveCustomer(user, input, customer[1] || null)); return true; }
    const license = path.match(/^\/api\/support\/licenses(?:\/([\w-]+))?$/);
    if (license) { send(res, 200, support.saveLicense(user, input, license[1] || null)); return true; }
    if (path === '/api/support/import/preview') { send(res, 200, support.preview(user, input.html)); return true; }
    if (path === '/api/support/import/confirm') { send(res, 200, support.import(user, input)); return true; }
  }
  send(res, 404, { error: 'Operação de suporte não encontrada.' }); return true;
}
