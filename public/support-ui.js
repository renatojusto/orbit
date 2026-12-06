export function createSupportUI({ apiFetch, escape, icon, toast, user }) {
  let container;
  let customers = [];
  let query = '';
  let status = 'all';
  let alive = true;
  let busy = false;
  let selectedCustomer = null;
  const dialogs = new Set();
  const labels = { active: 'Vigente', expiring: 'Vence em até 30 dias', expired: 'Vencida', 'no-expiration': 'Sem vencimento' };
  const fmtDate = value => value ? value.split('-').reverse().join('/') : 'Não informado';

  async function request(path, data) {
    const response = await apiFetch('/api/support' + path, data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gestor-Request': '1' }, body: JSON.stringify(data) });
    const result = await response.json();
    if (!response.ok) { throw new Error(result.error || 'Não foi possível concluir a operação de suporte.'); }
    return result;
  }
  function dialog({ title, body, wide = false, drawer = false }) {
    const node = document.createElement('dialog');
    node.className = drawer ? 'drawer support-dialog' : `modal support-dialog${wide ? ' support-wide' : ''}`;
    const titleId = 'support-title-' + Math.random().toString(36).slice(2);
    node.setAttribute('aria-labelledby', titleId);
    node.innerHTML = `<div class="modal-heading"><span class="eyebrow">ÁREA DE SUPORTE</span><button class="icon-button" type="button" data-support-close aria-label="Fechar">×</button></div><h2 id="${titleId}">${escape(title)}</h2>${body}`;
    node.addEventListener('click', event => { if (event.target.closest('[data-support-close]')) { node.close(); } });
    node.addEventListener('close', () => { dialogs.delete(node); node.remove(); });
    dialogs.add(node); document.body.append(node); node.showModal(); return node;
  }
  function errorNode(form, message) {
    const node = form.querySelector('[data-support-error]'); if (node) { node.textContent = message; }
  }
  function formHandler(node, callback) {
    const form = node.querySelector('form');
    form.addEventListener('submit', async event => {
      event.preventDefault(); event.stopPropagation();
      const submit = form.querySelector('[type=submit]'); submit.disabled = true; errorNode(form, '');
      try { await callback(Object.fromEntries(new FormData(form)), form); }
      catch (error) { errorNode(form, error.message); }
      finally { if (submit.isConnected) { submit.disabled = false; } }
    });
    return form;
  }
  function customerForm(id) {
    const item = customers.find(item => item.id === id) || {};
    const owns = !id || item.ownerId === user.id;
    const node = dialog({ title: id ? 'Editar cliente.' : 'Cadastrar cliente.', body: `<form class="support-form"><label>Nome do cliente<input name="name" required maxlength="200" value="${escape(item.name || '')}" autofocus></label><div class="form-columns"><label>CNPJ / referência<input name="document" maxlength="40" value="${escape(item.document || '')}"></label><label>Contato principal<input name="contactName" maxlength="200" value="${escape(item.contactName || '')}"></label></div><div class="form-columns"><label>E-mail<input name="email" type="email" maxlength="200" value="${escape(item.email || '')}"></label><label>Telefone / WhatsApp<input name="phone" maxlength="80" value="${escape(item.phone || '')}"></label></div><label>Empresas vinculadas <small>uma por linha</small><textarea name="companies" rows="3">${escape((item.companies || []).join('\n'))}</textarea></label><label>Observações<textarea name="notes" rows="3" maxlength="20000">${escape(item.notes || '')}</textarea></label><label class="checkbox-label"><input name="shared" type="checkbox" ${item.shared ? 'checked' : ''} ${owns ? '' : 'disabled'}>Compartilhar cliente e licenças com os usuários do gestor</label>${owns ? '' : '<p class="form-note">Somente o proprietário pode alterar o compartilhamento.</p>'}<p data-support-error class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button secondary" data-support-close>Cancelar</button><button class="button primary" type="submit">Salvar cliente</button></div></form>` });
    formHandler(node, async data => {
      await request('/customers' + (id ? '/' + id : ''), { ...data, shared: owns ? data.shared === 'on' : item.shared });
      node.close(); await refresh(); toast('Cliente salvo.');
    });
  }
  async function licenseForm(customerId, id) {
    let item = { customerId, product: 'Genesis' };
    if (id) { item = await request('/licenses/' + id); }
    const node = dialog({ title: id ? 'Editar licença / LUT.' : 'Cadastrar licença / LUT.', wide: true, body: `<form class="support-form"><p class="support-form-intro">${escape(customers.find(customer => customer.id === customerId)?.name || 'Cliente')}</p><div class="form-columns"><label>Produto / sistema<input name="product" required maxlength="100" value="${escape(item.product || '')}"></label><label>Identificação da licença / LUT<input name="reference" maxlength="200" value="${escape(item.reference || '')}"></label></div><div class="form-columns"><label>Início da vigência<input name="startsOn" type="date" value="${item.startsOn || ''}"></label><label>Expira em<input name="expiresOn" type="date" value="${item.expiresOn || ''}"></label></div><div class="support-key-heading"><label>Chave / conteúdo da licença</label><button type="button" class="button text small" data-reveal-key>${item.licenseText ? 'Mostrar chave' : 'Informar chave'}</button></div><p class="form-note" data-key-note>${item.licenseText ? 'Chave salva. Ela não aparece na listagem de clientes.' : 'Opcional. A chave é guardada somente no suporte local.'}</p><textarea class="support-key" name="licenseText" rows="6" maxlength="60000" aria-label="Chave da licença" hidden>${escape(item.licenseText || '')}</textarea><label>Observações<textarea name="notes" rows="3" maxlength="20000">${escape(item.notes || '')}</textarea></label><p data-support-error class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button secondary" data-support-close>Cancelar</button><button class="button primary" type="submit">Salvar licença</button></div></form>` });
    node.querySelector('[data-reveal-key]').addEventListener('click', event => {
      const key = node.querySelector('[name=licenseText]'); key.hidden = !key.hidden;
      event.currentTarget.textContent = key.hidden ? 'Mostrar chave' : 'Ocultar chave';
      node.querySelector('[data-key-note]').hidden = !key.hidden;
      if (!key.hidden) { key.focus(); }
    });
    formHandler(node, async data => { await request('/licenses' + (id ? '/' + id : ''), { ...data, customerId }); node.close(); await refresh(); toast('Licença salva.'); });
  }
  function licenseRow(license, customerId) {
    return `<button class="support-license-row" data-support-license="${license.id}" data-customer-id="${customerId}"><div><strong>${escape(license.product)}</strong><span>${escape(license.reference || 'Sem identificação')} ${license.hasKey ? '· chave salva' : '· sem chave'}</span></div><div class="support-license-date"><time>${license.expiresOn ? fmtDate(license.expiresOn) : 'Sem vencimento'}</time><span class="support-status ${license.status}">${labels[license.status]}</span></div></button>`;
  }
  function openCustomer(id) {
    const item = customers.find(item => item.id === id); if (!item) { return; }
    selectedCustomer = id;
    const node = dialog({ title: item.name, drawer: true, body: `<div class="detail-meta"><span class="tag">${item.shared ? 'Compartilhado' : 'Privado'}</span>${item.document ? `<span class="tag">${escape(item.document)}</span>` : ''}</div><div class="support-contact-box"><h3>Contato</h3><p>${escape(item.contactName || 'Contato ainda não informado')}</p>${item.email ? `<p>${escape(item.email)}</p>` : ''}${item.phone ? `<p>${escape(item.phone)}</p>` : ''}</div>${item.companies.length ? `<section class="support-companies"><h3>Empresas vinculadas</h3><ul>${item.companies.map(company => `<li>${escape(company)}</li>`).join('')}</ul></section>` : ''}${item.notes ? `<p class="support-notes">${escape(item.notes)}</p>` : ''}<div class="detail-actions"><button class="button secondary" data-support-edit="${id}">Editar cliente</button><button class="button primary" data-support-new-license="${id}">${icon('plus')}Nova licença / LUT</button></div><section><div class="section-heading"><h2>Licenças / LUTs <small>${item.licenses.length}</small></h2></div>${item.licenses.length ? item.licenses.map(license => licenseRow(license, id)).join('') : '<p class="support-empty-small">Nenhuma licença cadastrada para este cliente.</p>'}</section>` });
    node.addEventListener('click', event => {
      const button = event.target.closest('button'); if (!button) { return; }
      if (button.dataset.supportEdit) { customerForm(id); }
      if (button.dataset.supportNewLicense) { void licenseForm(id).catch(error => toast(error.message, true)); }
      if (button.dataset.supportLicense) { void licenseForm(id, button.dataset.supportLicense).catch(error => toast(error.message, true)); }
    });
    node.addEventListener('close', () => { if (selectedCustomer === id) { selectedCustomer = null; } });
  }
  function renderList() {
    if (!alive || !container) { return; }
    const target = container.querySelector('[data-support-list]');
    const term = query.toLocaleLowerCase('pt-BR');
    const filtered = customers.filter(customer => {
      const searchable = [customer.name, customer.document, customer.contactName, customer.email, ...customer.companies, ...customer.licenses.map(license => license.reference + ' ' + license.product)].join(' ').toLocaleLowerCase('pt-BR');
      return (!term || searchable.includes(term)) && (status === 'all' || customer.licenses.some(license => license.status === status));
    });
    target.innerHTML = filtered.length ? `<div class="support-customers">${filtered.map(customer => `<article class="content-card support-customer"><button class="support-customer-title" data-support-customer="${customer.id}"><span class="support-customer-avatar">${escape(customer.name.slice(0, 1).toUpperCase())}</span><div><h3>${escape(customer.name)}</h3><span>${escape(customer.document || customer.contactName || 'Dados de suporte')}</span></div></button><div class="support-customer-contact"><span>${escape(customer.email || 'E-mail não informado')}</span><span>${escape(customer.phone || 'Telefone não informado')}</span></div><div class="support-customer-meta"><span>${customer.licenses.length} licença${customer.licenses.length === 1 ? '' : 's'} / LUT${customer.licenses.length === 1 ? '' : 's'}</span><span class="tag">${customer.shared ? 'Compartilhado' : 'Privado'}</span></div>${customer.licenses.length ? `<div class="support-customer-alerts">${customer.licenses.slice(0, 2).map(license => `<span class="support-status ${license.status}">${escape(license.product)} · ${license.expiresOn ? fmtDate(license.expiresOn) : 'Sem vencimento'}</span>`).join('')}</div>` : ''}<button class="button text small" data-support-customer="${customer.id}">Ver cliente e licenças</button></article>`).join('')}</div>` : `<div class="empty-state"><h3>${query || status !== 'all' ? 'Nenhum cliente encontrado.' : 'O suporte começa pelos seus clientes.'}</h3><p>${query || status !== 'all' ? 'Ajuste a busca ou o filtro de vencimento.' : 'Cadastre contatos e acompanhe as licenças/LUTs em um só lugar.'}</p></div>`;
  }
  function render() {
    const licenses = customers.flatMap(customer => customer.licenses);
    container.innerHTML = `<div class="page-heading"><div><span class="eyebrow">RELACIONAMENTO E CONTINUIDADE</span><h1>Área de Suporte.</h1><p>Clientes, contatos e licenças sempre à mão.</p></div><div class="heading-actions"><button class="button secondary" data-support-import>${icon('layers')}Importar HTML</button><button class="button primary" data-support-new>${icon('plus')}Novo cliente</button></div></div><section class="stats support-stats"><article class="stat"><div class="stat-top">Clientes</div><strong class="stat-value">${customers.length}</strong><p class="stat-detail">Privados ou compartilhados com o time</p></article><article class="stat"><div class="stat-top">Licenças / LUTs</div><strong class="stat-value">${licenses.length}</strong><p class="stat-detail">Todas as licenças cadastradas</p></article><article class="stat"><div class="stat-top">Vencem em 30 dias</div><strong class="stat-value support-warning">${licenses.filter(license => license.status === 'expiring').length}</strong><p class="stat-detail">Hora de preparar a renovação</p></article><article class="stat"><div class="stat-top">Vencidas</div><strong class="stat-value support-danger">${licenses.filter(license => license.status === 'expired').length}</strong><p class="stat-detail">Precisam da sua atenção</p></article></section><div class="support-toolbar"><div class="search">${icon('search')}<input data-support-search aria-label="Buscar clientes, contato ou licença" placeholder="Buscar cliente, empresa ou licença…" value="${escape(query)}"></div><label class="sr-only" for="support-status-filter">Filtrar vencimento</label><select id="support-status-filter" data-support-filter><option value="all">Todas as licenças</option>${Object.entries(labels).map(([value, label]) => `<option value="${value}" ${value === status ? 'selected' : ''}>${label}</option>`).join('')}</select></div><div data-support-list></div>`;
    renderList();
  }
  async function refresh() {
    const result = await request(''); if (!alive) { return; }
    customers = result.customers; render();
    if (selectedCustomer) {
      const previous = [...dialogs].find(node => node.classList.contains('drawer'));
      if (previous) { const id = selectedCustomer; previous.close(); openCustomer(id); }
    }
  }
  function importDialog() {
    const node = dialog({ title: 'Importar licenças do HTML.', wide: true, body: `<form class="support-import-form"><p class="support-form-intro">Escolha o arquivo no formato dos cards de suporte. A prévia mostra clientes e vencimentos; nenhuma chave é exibida nem gravada antes da confirmação.</p><label>Arquivo HTML<input name="file" type="file" accept=".html,.htm,text/html" required></label><label>Produto das licenças<input name="product" maxlength="100" value="Genesis" required></label><p data-support-error class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button secondary" data-support-close>Cancelar</button><button class="button primary" type="submit">Gerar prévia</button></div></form>` });
    formHandler(node, async (_, form) => {
      const file = form.querySelector('[name=file]').files[0];
      if (!file || file.size > 2 * 1024 * 1024) { throw new Error('Escolha um HTML de até 2 MB.'); }
      const product = form.querySelector('[name=product]').value.trim();
      const preview = await request('/import/preview', { html: await file.text() });
      node.close(); previewDialog(preview, product);
    });
  }
  function previewDialog(preview, product) {
    const valid = preview.records.filter(record => !record.error).length;
    const node = dialog({ title: 'Confira antes de importar.', wide: true, body: `<form class="support-preview-form"><p class="support-form-intro">${preview.records.length} registros encontrados · ${valid} prontos para importar. Produto: ${escape(product)}. Os novos clientes serão privados.</p><div class="support-preview-table"><table><thead><tr><th>Importar</th><th>Cliente</th><th>Validade</th><th>Empresas</th></tr></thead><tbody>${preview.records.map(record => `<tr><td><input type="checkbox" name="record" value="${record.index}" ${record.error ? 'disabled' : 'checked'} aria-label="Importar ${escape(record.name)}"></td><td>${escape(record.name)}${record.error ? `<small class="support-danger">${escape(record.error)}</small>` : `<small>${escape(record.reference)}</small>`}</td><td>${record.expiresOn ? fmtDate(record.expiresOn) : 'Sem vencimento'}</td><td>${record.companies}</td></tr>`).join('')}</tbody></table></div><label class="checkbox-label"><input name="confirm" type="checkbox" required>Conferi os registros selecionados e autorizo gravar os clientes e suas chaves no suporte local.</label><p class="form-note">Chaves não entram na memória das IAs, no GitHub nem no Azure. Registros idênticos já cadastrados são ignorados.</p><p data-support-error class="form-error" role="alert"></p><div class="modal-actions"><button type="button" class="button secondary" data-support-close>Cancelar</button><button class="button primary" type="submit" ${valid ? '' : 'disabled'}>Confirmar importação</button></div></form>` });
    formHandler(node, async (_, form) => {
      const indices = [...form.querySelectorAll('[name=record]:checked')].map(input => Number(input.value));
      if (!indices.length) { throw new Error('Selecione ao menos um registro válido.'); }
      const result = await request('/import/confirm', { previewId: preview.id, product, indices, confirm: form.querySelector('[name=confirm]').checked });
      node.close(); await refresh(); toast(`${result.imported} licença(s) importada(s); ${result.skipped} registro(s) ignorado(s).`);
    });
  }
  async function onClick(event) {
    const button = event.target.closest('button'); if (!button || busy) { return; }
    if (button.hasAttribute('data-support-new')) { customerForm(); }
    if (button.hasAttribute('data-support-import')) { importDialog(); }
    if (button.dataset.supportCustomer) { openCustomer(button.dataset.supportCustomer); }
  }
  function onInput(event) { if (event.target.hasAttribute('data-support-search')) { query = event.target.value; renderList(); } }
  function onChange(event) { if (event.target.hasAttribute('data-support-filter')) { status = event.target.value; renderList(); } }
  return {
    mount(target) {
      container = target; alive = true;
      container.addEventListener('click', onClick); container.addEventListener('input', onInput); container.addEventListener('change', onChange);
      container.innerHTML = '<div class="content-card"><p>Carregando a Área de Suporte…</p></div>';
      void refresh().catch(error => { if (alive) { container.innerHTML = `<div class="detail-info warning">${escape(error.message)}</div>`; } });
    },
    destroy() {
      alive = false;
      container?.removeEventListener('click', onClick); container?.removeEventListener('input', onInput); container?.removeEventListener('change', onChange);
      for (const node of dialogs) { node.close(); }
      dialogs.clear();
    }
  };
}
