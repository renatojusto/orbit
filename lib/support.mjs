import { randomUUID } from 'node:crypto';
import { plainDescription } from './azure.mjs';

function date(value) {
  if (!value) { return null; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(new Date(value).valueOf()) || new Date(value).toISOString().slice(0, 10) !== value) { throw new Error('Data da licença inválida.'); }
  return value;
}
function text(value, max = 200) { return String(value || '').trim().slice(0, max); }
function decode(value) {
  return String(value).replace(/&#(x[0-9a-f]+|\d+);/gi, (_, number) => { const n = number[0].toLowerCase() === 'x' ? parseInt(number.slice(1), 16) : Number(number); return n <= 0x10ffff ? String.fromCodePoint(n) : ''; }).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}
export function licenseStatus(expiresOn, today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())) {
  if (!expiresOn) { return 'no-expiration'; }
  if (expiresOn < today) { return 'expired'; }
  const limit = new Date(today + 'T00:00:00Z'); limit.setUTCDate(limit.getUTCDate() + 30);
  return expiresOn <= limit.toISOString().slice(0, 10) ? 'expiring' : 'active';
}
export function parseSupportHtml(html) {
  if (typeof html !== 'string' || Buffer.byteLength(html) > 2 * 1024 * 1024) { throw new Error('Use um HTML de até 2 MB.'); }
  const records = [];
  for (const match of html.matchAll(/<section\b[^>]*class=["'][^"']*\bcard\b[^"']*["'][^>]*>([\s\S]*?)<\/section>/gi)) {
    const card = match[1];
    const name = decode(plainDescription(card.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)?.[1] || ''));
    const metadata = decode(plainDescription(card.match(/<div[^>]*class=["']meta["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || ''));
    const rawDate = metadata.match(/Validade\s*:\s*(\d{2})\/(\d{2})\/(\d{4})/i);
    const expiresOn = rawDate ? `${rawDate[3]}-${rawDate[2]}-${rawDate[1]}` : null;
    const reference = metadata.match(/License ID\s*:\s*([^•|\n]+)/i)?.[1]?.trim() || '';
    const licenseText = decode(card.match(/<textarea\b[^>]*>([\s\S]*?)<\/textarea>/i)?.[1] || '').trim();
    const companies = [...card.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map(item => decode(plainDescription(item[1])));
    let error = '';
    try { date(expiresOn); } catch { error = 'Validade inválida.'; }
    if (!name || !licenseText) { error = 'Registro sem cliente ou chave.'; }
    records.push({ name: text(name), reference: text(reference), expiresOn, licenseText, companies, error });
  }
  if (!records.length) { throw new Error('Não foram encontrados cards de licença no formato do HTML de referência.'); }
  return records;
}
export class Support {
  constructor(accounts) {
    this.db = accounts.db; this.previews = new Map();
    this.db.exec(`CREATE TABLE IF NOT EXISTS support_customers(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, document TEXT NOT NULL, contact_name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, notes TEXT NOT NULL, companies_json TEXT NOT NULL DEFAULT '[]', shared INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS support_licenses(id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES support_customers(id), product TEXT NOT NULL, reference TEXT NOT NULL, starts_on TEXT, expires_on TEXT, license_text TEXT NOT NULL, notes TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS support_customer_owner ON support_customers(owner_id);
      CREATE INDEX IF NOT EXISTS support_license_expiration ON support_licenses(expires_on);`);
  }
  customer(user, id) {
    const customer = this.db.prepare('SELECT id,owner_id AS ownerId,name,document,contact_name AS contactName,email,phone,notes,companies_json AS companiesJson,shared FROM support_customers WHERE id=? AND (owner_id=? OR shared=1)').get(id, user.id);
    if (!customer) { throw new Error('Cliente não encontrado.'); }
    const { companiesJson, ...value } = customer;
    return { ...value, companies: JSON.parse(companiesJson), shared: Boolean(value.shared) };
  }
  list(user) {
    const ids = this.db.prepare('SELECT id FROM support_customers WHERE owner_id=? OR shared=1 ORDER BY name').all(user.id);
    return ids.map(item => ({ ...this.customer(user, item.id), licenses: this.db.prepare('SELECT id,customer_id AS customerId,product,reference,starts_on AS startsOn,expires_on AS expiresOn,notes,length(license_text)>0 AS hasKey FROM support_licenses WHERE customer_id=? ORDER BY expires_on IS NULL,expires_on').all(item.id).map(license => ({ ...license, hasKey: Boolean(license.hasKey), status: licenseStatus(license.expiresOn) })) }));
  }
  saveCustomer(user, input, id = null) {
    const previous = id ? this.customer(user, id) : null;
    const value = { ...previous, ...input };
    const name = text(value.name); if (!name) { throw new Error('Informe o nome do cliente.'); }
    if (previous && previous.ownerId !== user.id && Boolean(value.shared) !== previous.shared) { throw new Error('Somente o proprietário pode alterar o compartilhamento.'); }
    const companies = (Array.isArray(value.companies) ? value.companies : String(value.companies || '').split('\n')).map(company => text(company)).filter(Boolean).slice(0, 100);
    const customerId = id || randomUUID(); const at = new Date().toISOString();
    if (id) { this.db.prepare('UPDATE support_customers SET name=?,document=?,contact_name=?,email=?,phone=?,notes=?,companies_json=?,shared=?,updated_at=? WHERE id=?').run(name, text(value.document, 40), text(value.contactName), text(value.email), text(value.phone, 80), text(value.notes, 20000), JSON.stringify(companies), value.shared ? 1 : 0, at, id); }
    else { this.db.prepare('INSERT INTO support_customers VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(customerId, user.id, name, text(value.document, 40), text(value.contactName), text(value.email), text(value.phone, 80), text(value.notes, 20000), JSON.stringify(companies), value.shared ? 1 : 0, at, at); }
    return this.customer(user, customerId);
  }
  saveLicense(user, input, id = null) {
    let previous = null;
    if (id) {
      previous = this.db.prepare('SELECT id,customer_id AS customerId,product,reference,starts_on AS startsOn,expires_on AS expiresOn,license_text AS licenseText,notes FROM support_licenses WHERE id=?').get(id);
      if (!previous) { throw new Error('Licença não encontrada.'); }
      const originalCustomer = this.customer(user, previous.customerId);
      if (input.customerId && input.customerId !== previous.customerId && originalCustomer.ownerId !== user.id) { throw new Error('Somente o proprietário pode transferir a licença para outro cliente.'); }
    }
    const value = { ...previous, ...input }; this.customer(user, value.customerId);
    const product = text(value.product, 100); if (!product) { throw new Error('Informe o produto/sistema da licença.'); }
    const startsOn = date(value.startsOn); const expiresOn = date(value.expiresOn);
    if (String(value.licenseText || '').length > 60000) { throw new Error('A chave da licença deve ter até 60 mil caracteres.'); }
    if (startsOn && expiresOn && expiresOn < startsOn) { throw new Error('O vencimento deve ser posterior ao início.'); }
    const licenseId = id || randomUUID(); const at = new Date().toISOString();
    if (id) { this.db.prepare('UPDATE support_licenses SET customer_id=?,product=?,reference=?,starts_on=?,expires_on=?,license_text=?,notes=?,updated_at=? WHERE id=?').run(value.customerId, product, text(value.reference), startsOn, expiresOn, text(value.licenseText, 60000), text(value.notes, 20000), at, id); }
    else { this.db.prepare('INSERT INTO support_licenses VALUES (?,?,?,?,?,?,?,?,?,?)').run(licenseId, value.customerId, product, text(value.reference), startsOn, expiresOn, text(value.licenseText, 60000), text(value.notes, 20000), at, at); }
    return { id: licenseId };
  }
  license(user, id) {
    const item = this.db.prepare('SELECT id,customer_id AS customerId,product,reference,starts_on AS startsOn,expires_on AS expiresOn,license_text AS licenseText,notes FROM support_licenses WHERE id=?').get(id);
    if (!item) { throw new Error('Licença não encontrada.'); }
    this.customer(user, item.customerId); return item;
  }
  preview(user, html) {
    const records = parseSupportHtml(html); const id = randomUUID();
    this.previews.set(user.id, { id, records, at: Date.now() });
    return { id, records: records.map((record, index) => ({ index, name: record.name, reference: record.reference, expiresOn: record.expiresOn, companies: record.companies.length, hasKey: Boolean(record.licenseText), error: record.error })) };
  }
  import(user, input) {
    const preview = this.previews.get(user.id);
    if (!preview || preview.id !== input.previewId || Date.now() - preview.at > 30 * 60000 || input.confirm !== true) { throw new Error('Gere e confirme uma prévia recente antes de importar.'); }
    let imported = 0; let skipped = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const indices = input.indices === undefined ? preview.records.map((_, index) => index) : input.indices;
      if (!Array.isArray(indices) || !indices.length || indices.some(index => !Number.isInteger(index) || index < 0 || index >= preview.records.length)) { throw new Error('Selecione os registros válidos que deseja importar.'); }
      for (const index of new Set(indices)) {
        const record = preview.records[index];
        if (record.error) { skipped++; continue; }
        const previous = this.db.prepare('SELECT id FROM support_customers WHERE owner_id=? AND lower(name)=lower(?)').get(user.id, record.name);
        if (previous && this.db.prepare('SELECT 1 FROM support_licenses WHERE customer_id=? AND reference=? AND expires_on IS ? AND license_text=?').get(previous.id, record.reference, record.expiresOn, record.licenseText)) { skipped++; continue; }
        const customer = previous || this.saveCustomer(user, { name: record.name, companies: record.companies, shared: false });
        this.saveLicense(user, { customerId: customer.id, product: text(input.product || 'Genesis', 100), reference: record.reference, expiresOn: record.expiresOn, licenseText: record.licenseText }); imported++;
      }
      this.db.exec('COMMIT'); this.previews.delete(user.id); return { imported, skipped };
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
}
