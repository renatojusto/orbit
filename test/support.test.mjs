import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Accounts } from '../lib/accounts.mjs';
import { Support, parseSupportHtml, licenseStatus } from '../lib/support.mjs';
import { handleSupport } from '../lib/support-routes.mjs';

function scenario(callback) {
  const directory = mkdtempSync(join(tmpdir(), 'orbit-support-'));
  const accounts = new Accounts(directory);
  try {
    const alice = accounts.createUser({ username: 'alice', displayName: 'Alice', password: 'teste-alice-123' }, true);
    const bruno = accounts.createUser({ username: 'bruno', displayName: 'Bruno', password: 'teste-bruno-123' });
    const support = new Support(accounts);
    return callback({ directory, accounts, support, alice, bruno });
  } finally { accounts.close(); rmSync(directory, { recursive: true, force: true }); }
}
const html = (name = 'Cliente de teste', expiry = '10/12/2026', key = 'CHAVE-SINTETICA-SEM-VALOR') => `<html><script>throw new Error('não executar')</script><section class="card"><h2>${name}</h2><div class="meta">License ID: LUT-123 • Validade: ${expiry} • Grupo: TESTE</div><ul class="companies"><li>Empresa A</li><li>Empresa B</li></ul><textarea>${key}</textarea></section></html>`;

test('suporte cadastra contato, empresas e licença sem expor chave na lista', () => scenario(({ support, alice }) => {
  const customer = support.saveCustomer(alice, { name: 'Cliente exemplo', document: 'REFERENCIA', contactName: 'Contato', email: 'contato@example.test', phone: '0000', companies: 'Empresa A\nEmpresa B' });
  const license = support.saveLicense(alice, { customerId: customer.id, product: 'Genesis', reference: 'LUT-123', startsOn: '2026-01-01', expiresOn: '2026-12-10', licenseText: 'CHAVE-SINTETICA' });
  const list = support.list(alice);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].companies, ['Empresa A', 'Empresa B']);
  assert.equal(list[0].contactName, 'Contato');
  assert.equal(list[0].licenses[0].hasKey, true);
  assert.equal(list[0].licenses[0].licenseText, undefined);
  assert.ok(!JSON.stringify(list).includes('CHAVE-SINTETICA'));
  assert.equal(support.license(alice, license.id).licenseText, 'CHAVE-SINTETICA');
}));

test('clientes privados e licenças não podem ser lidos ou editados por outro usuário', () => scenario(({ support, alice, bruno }) => {
  const customer = support.saveCustomer(bruno, { name: 'Privado do Bruno' });
  const license = support.saveLicense(bruno, { customerId: customer.id, product: 'Genesis', licenseText: 'PRIVADA' });
  assert.equal(support.list(alice).length, 0);
  assert.throws(() => support.customer(alice, customer.id), /não encontrado/);
  assert.throws(() => support.license(alice, license.id), /não encontrado/);
  assert.throws(() => support.saveLicense(alice, { product: 'Outro' }, license.id), /não encontrado/);
  assert.throws(() => support.saveCustomer(alice, { name: 'Alterado' }, customer.id), /não encontrado/);
}));

test('compartilhar permite colaboração, sem trocar proprietário nem transferir licença indevidamente', () => scenario(({ support, alice, bruno }) => {
  const customer = support.saveCustomer(alice, { name: 'Compartilhado', shared: true });
  const other = support.saveCustomer(bruno, { name: 'Só Bruno' });
  const license = support.saveLicense(alice, { customerId: customer.id, product: 'Genesis', licenseText: 'COMPARTILHADA' });
  assert.equal(support.list(bruno).length, 2);
  assert.equal(support.license(bruno, license.id).licenseText, 'COMPARTILHADA');
  assert.throws(() => support.saveCustomer(bruno, { shared: false }, customer.id), /proprietário/);
  assert.throws(() => support.saveLicense(bruno, { customerId: other.id }, license.id), /proprietário/);
  support.saveLicense(bruno, { notes: 'Contato realizado' }, license.id);
  assert.equal(support.license(alice, license.id).notes, 'Contato realizado');
  support.saveCustomer(alice, { shared: false }, customer.id);
  assert.throws(() => support.license(bruno, license.id));
}));

test('vencimento considera a data final inclusiva e a janela de 30 dias', () => {
  assert.equal(licenseStatus('2026-12-05', '2026-12-06'), 'expired');
  assert.equal(licenseStatus('2026-12-06', '2026-12-06'), 'expiring');
  assert.equal(licenseStatus('2027-01-05', '2026-12-06'), 'expiring');
  assert.equal(licenseStatus('2027-01-06', '2026-12-06'), 'active');
  assert.equal(licenseStatus(null, '2026-12-06'), 'no-expiration');
});

test('datas e tamanho da chave são validados sem truncar licença silenciosamente', () => scenario(({ support, alice }) => {
  const customer = support.saveCustomer(alice, { name: 'Cliente' });
  assert.throws(() => support.saveLicense(alice, { customerId: customer.id, product: 'Genesis', expiresOn: '2026-02-31' }), /Data/);
  assert.throws(() => support.saveLicense(alice, { customerId: customer.id, product: 'Genesis', startsOn: '2026-12-20', expiresOn: '2026-12-10' }), /vencimento/);
  assert.throws(() => support.saveLicense(alice, { customerId: customer.id, product: 'Genesis', licenseText: 'x'.repeat(60001) }), /60 mil/);
  assert.equal(support.list(alice)[0].licenses.length, 0);
}));

test('parser do HTML extrai estrutura sem executar scripts e sinaliza data inválida', () => {
  const records = parseSupportHtml(html('Cliente &amp; Filhos'));
  assert.equal(records.length, 1);
  assert.equal(records[0].name, 'Cliente & Filhos');
  assert.equal(records[0].reference, 'LUT-123');
  assert.equal(records[0].expiresOn, '2026-12-10');
  assert.deepEqual(records[0].companies, ['Empresa A', 'Empresa B']);
  assert.equal(records[0].licenseText, 'CHAVE-SINTETICA-SEM-VALOR');
  assert.equal(parseSupportHtml(html('Cliente', '31/02/2026'))[0].error, 'Validade inválida.');
  assert.throws(() => parseSupportHtml('<h1>Outro formato</h1>'), /cards/);
});

test('prévia não grava dados nem revela chaves e só o dono pode confirmar', () => scenario(({ support, alice, bruno }) => {
  const preview = support.preview(alice, html());
  assert.equal(support.list(alice).length, 0);
  assert.ok(!JSON.stringify(preview).includes('CHAVE-SINTETICA'));
  assert.equal(preview.records[0].hasKey, true);
  assert.throws(() => support.import(bruno, { previewId: preview.id, confirm: true }), /prévia/);
  assert.throws(() => support.import(alice, { previewId: preview.id, confirm: false }), /confirme/);
  assert.throws(() => support.import(alice, { previewId: preview.id, confirm: true, indices: [200] }), /Selecione/);
  assert.equal(support.list(alice).length, 0);
  const result = support.import(alice, { previewId: preview.id, confirm: true, indices: [0], product: 'Genesis' });
  assert.equal(result.imported, 1);
  assert.equal(support.list(alice).length, 1);
  assert.equal(support.list(bruno).length, 0);
}));

test('reimportação ignora registro idêntico e seleção importa somente cards escolhidos', () => scenario(({ support, alice }) => {
  const first = support.preview(alice, html());
  support.import(alice, { previewId: first.id, confirm: true });
  const second = support.preview(alice, html());
  assert.deepEqual(support.import(alice, { previewId: second.id, confirm: true }), { imported: 0, skipped: 1 });
  const selection = support.preview(alice, html('Cliente B') + html('Cliente C'));
  support.import(alice, { previewId: selection.id, confirm: true, indices: [1] });
  assert.deepEqual(support.list(alice).map(item => item.name).sort(), ['Cliente C', 'Cliente de teste']);
}));

test('rotas expõem lista sem chave e detalhe com escopo de usuário', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orbit-support-routes-'));
  const accounts = new Accounts(directory);
  try {
    const user = accounts.createUser({ username: 'teste', displayName: 'Teste', password: 'senha-sintetica-123' });
    const support = new Support(accounts);
    let response;
    const send = (_, code, data) => { response = { code, data }; };
    await handleSupport({ req: { method: 'POST' }, res: {}, url: new URL('http://localhost/api/support/customers'), input: { name: 'Cliente' }, user, support, send });
    assert.equal(response.code, 200);
    assert.equal(response.data.name, 'Cliente');
    await handleSupport({ req: { method: 'GET' }, res: {}, url: new URL('http://localhost/api/support'), user, support, send });
    assert.equal(response.data.customers.length, 1);
    assert.equal(await handleSupport({ req: { method: 'GET' }, url: new URL('http://localhost/api/other'), user, support, send }), false);
  } finally { accounts.close(); rmSync(directory, { recursive: true, force: true }); }
});
