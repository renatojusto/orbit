import { randomBytes, createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { isIP } from 'node:net';

const digest = text => createHash('sha256').update(text).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const names = { google: 'Google', microsoft: 'Microsoft' };
const guid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const cookie = req => req.headers.cookie?.split(';').map(x => x.trim()).find(x => x.startsWith('orbit_social='))?.slice(13) || '';
export function validateSocialClaims(claims, provider, config, nonce, now = Date.now()) {
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(config.clientId) || audiences.length > 1 && claims.azp !== config.clientId || claims.nonce !== nonce || !Number.isFinite(claims.exp) || claims.exp * 1000 < now - 60000 || !Number.isFinite(claims.iat) || claims.iat * 1000 > now + 60000 || claims.nbf && claims.nbf * 1000 > now + 60000 || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) throw Error('Identidade inválida ou expirada.');
  if (provider === 'google') {
    if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss)) throw Error('Emissor inválido.');
    return 'https://accounts.google.com';
  }
  if (!guid.test(claims.tid || '') || claims.iss !== `https://login.microsoftonline.com/${claims.tid}/v2.0` || guid.test(config.tenant || '') && claims.tid.toLowerCase() !== config.tenant.toLowerCase()) throw Error('Emissor inválido.');
  return claims.iss;
}

export class SocialAuth {
  constructor(accounts, directory, { port = 4310, callbackOrigin = `http://localhost:${port}`, fetchImpl = fetch, now = Date.now } = {}) {
    Object.assign(this, { accounts, db: accounts.db, port, callbackOrigin, fetch: fetchImpl, now }); this.path = join(directory, 'social-login.json'); this.config = {}; this.keys = new Map();
    try { this.config = JSON.parse(readFileSync(this.path, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw Error('Configuração de login social inválida.'); }
    this.db.exec(`CREATE TABLE IF NOT EXISTS social_identities(provider TEXT NOT NULL,issuer TEXT NOT NULL,subject TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),label TEXT NOT NULL,PRIMARY KEY(provider,issuer,subject),UNIQUE(user_id,provider));
      CREATE TABLE IF NOT EXISTS social_flows(state_hash TEXT PRIMARY KEY,provider TEXT NOT NULL,binding_hash TEXT NOT NULL,verifier TEXT NOT NULL,nonce TEXT NOT NULL,origin TEXT NOT NULL,redirect_uri TEXT NOT NULL,user_id TEXT,session_hash TEXT,expires INTEGER NOT NULL);`);
    this.db.prepare('DELETE FROM social_flows WHERE expires<?').run(this.now());
  }
  status(user) {
    const linked = user ? this.db.prepare('SELECT provider,label FROM social_identities WHERE user_id=?').all(user.id) : [];
    return { canConfigure: Boolean(user?.admin), providers: Object.entries(names).map(([id, name]) => ({ id, name, configured: Boolean(this.config[id]?.clientId), linked: linked.find(x => x.provider === id)?.label || null,
      ...(user?.admin ? { clientId: this.config[id]?.clientId || '', tenant: this.config[id]?.tenant || 'common', secretConfigured: Boolean(this.config[id]?.clientSecret), callback: this.config[id]?.redirectUri || `${this.callbackOrigin}/api/auth/social/${id}/callback` } : {}) })) };
  }
  configure(user, provider, input, allowedOrigins) {
    if (!user?.admin || !names[provider]) throw Error('Somente o administrador pode configurar o login social.');
    const clientId = String(input.clientId || '').trim(), previous = this.config[provider];
    if (provider === 'google' ? !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId) : !guid.test(clientId)) throw Error('Informe o ID do aplicativo fornecido pelo provedor.');
    const clientSecret = input.clientSecret ? String(input.clientSecret).trim() : previous?.clientId === clientId ? previous.clientSecret : '';
    if (clientSecret?.length > 512 || provider === 'google' && !clientSecret) throw Error('Informe a chave secreta do aplicativo Google.');
    const tenant = String(input.tenant || 'common').trim();
    if (!['common','organizations','consumers'].includes(tenant) && !guid.test(tenant)) throw Error('Tenant Microsoft inválido.');
    const redirectUri = String(input.callback || `${this.callbackOrigin}/api/auth/social/${provider}/callback`);
    const url = new URL(redirectUri);
    const loopback = ['localhost','127.0.0.1'].includes(url.hostname);
    if (provider === 'google' && isIP(url.hostname) && !loopback) throw Error('Para Google no celular, use um domínio HTTPS; IP privado não é aceito como retorno.');
    if (provider === 'microsoft' && url.protocol === 'https:' && !clientSecret) throw Error('Para retorno HTTPS, cadastre um aplicativo Web Microsoft e informe o segredo.');
    if ((!loopback && url.protocol !== 'https:') || !allowedOrigins.includes(url.origin) || url.pathname !== `/api/auth/social/${provider}/callback` || url.search || url.hash || url.username || url.password) throw Error('Use uma URL de retorno do Orbit: localhost ou um endereço HTTPS configurado neste servidor.');
    const next = { ...this.config, [provider]: { clientId, clientSecret: clientSecret || '', tenant, redirectUri } };
    writeFileSync(this.path + '.tmp', JSON.stringify(next), { mode: 0o600 }); renameSync(this.path + '.tmp', this.path); this.config = next; this.keys.delete(provider);
    this.db.prepare('DELETE FROM social_flows WHERE provider=?').run(provider);
    return this.status(user);
  }
  endpoints(provider, config) {
    const base = `https://login.microsoftonline.com/${config.tenant || 'common'}`;
    return provider === 'google' ? { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', keys: 'https://www.googleapis.com/oauth2/v3/certs' } : { authorize: base + '/oauth2/v2.0/authorize', token: base + '/oauth2/v2.0/token', keys: base + '/discovery/v2.0/keys' };
  }
  begin(provider, req, origin, intent) {
    const config = this.config[provider]; if (!names[provider] || !config?.clientId) throw Error('Configure este provedor em Configurações → Minha conta primeiro.');
    const user = this.accounts.current(req);
    if (!['login','link'].includes(intent) || intent === 'link' && !user) throw Error('Entre na conta Orbit que deseja vincular.');
    // HTTP origins are restricted to the computer itself, never private LAN IPs.
    if (!['localhost','127.0.0.1'].includes(new URL(origin).hostname) && !origin.startsWith('https:')) throw Error('Abra o Orbit no computador em localhost ou use o endereço HTTPS configurado para login social.');
    this.db.prepare('DELETE FROM social_flows WHERE expires<?').run(this.now());
    if (this.db.prepare('SELECT count(*) AS n FROM social_flows').get().n >= 200) throw Error('Muitas tentativas de login. Aguarde alguns minutos.');
    const state = secret(), binding = secret(), verifier = secret(), nonce = secret();
    this.db.prepare('DELETE FROM social_flows WHERE expires<? OR binding_hash=?').run(this.now(), digest(cookie(req)));
    this.db.prepare('INSERT INTO social_flows VALUES (?,?,?,?,?,?,?,?,?,?)').run(digest(state),provider,digest(binding),verifier,nonce,origin,config.redirectUri,intent === 'link' ? user.id : null,intent === 'link' ? digest(this.accounts.tokenFromRequest(req)) : null,this.now()+600000);
    const authorize = new URL(this.endpoints(provider,config).authorize);
    for (const [key,value] of Object.entries({ client_id: config.clientId, redirect_uri: config.redirectUri, response_type: 'code', response_mode: 'query', scope: 'openid profile email', state, nonce, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'), prompt: 'select_account' })) authorize.searchParams.set(key,value);
    return { url: authorize.href, cookie: `orbit_social=${binding}; HttpOnly; SameSite=Lax; Path=/api/auth/social; Max-Age=600${origin.startsWith('https:') ? '; Secure' : ''}` };
  }
  async json(url, options = {}) {
    const response = await this.fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error('O provedor recusou a autenticação. Confira a configuração do aplicativo.');
    return response.json();
  }
  async identity(provider, config, token, nonce) {
    if (typeof token !== 'string' || token.length > 20000) throw Error('Identidade inválida.');
    const parts = token.split('.'); if (parts.length !== 3) throw Error('Identidade inválida.');
    const header = JSON.parse(Buffer.from(parts[0],'base64url')); const claims = JSON.parse(Buffer.from(parts[1],'base64url'));
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length > 200 || header.crit) throw Error('Assinatura inválida.');
    let cached = this.keys.get(provider);
    if (!cached || cached.expires < this.now() || !cached.keys.some(key=>key.kid === header.kid)) {
      const jwks = await this.json(this.endpoints(provider,config).keys);
      if (!Array.isArray(jwks.keys)) throw Error('Chaves do provedor indisponíveis.');
      cached = { keys: jwks.keys, expires: this.now()+3600000 }; this.keys.set(provider,cached);
    }
    const key = cached.keys.find(key=>key.kid === header.kid && key.kty === 'RSA' && (!key.use || key.use === 'sig') && (!key.alg || key.alg === 'RS256'));
    if (!key || !verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),createPublicKey({key,format:'jwk'}),Buffer.from(parts[2],'base64url'))) throw Error('Assinatura inválida.');
    const issuer = validateSocialClaims(claims,provider,config,nonce,this.now());
    return { issuer, subject: claims.sub, label: String(claims.email || claims.preferred_username || claims.name || names[provider]).slice(0,200) };
  }
  async callback(provider, req, url, origin) {
    const state = url.searchParams.get('state') || '';
    const flow = this.db.prepare('SELECT * FROM social_flows WHERE state_hash=? AND expires>?').get(digest(state),this.now());
    if (!flow || flow.provider !== provider) throw Error('Login expirado. Inicie novamente no Orbit.');
    // A localhost callback can safely return to the originating loopback browser host.
    if (origin !== flow.origin) return { relay: flow.origin + url.pathname + url.search };
    if (digest(cookie(req)) !== flow.binding_hash) throw Error('Este login pertence a outro navegador. Inicie novamente.');
    this.db.prepare('DELETE FROM social_flows WHERE state_hash=?').run(digest(state));
    if (url.searchParams.has('error') || !url.searchParams.get('code')) throw Error('Login cancelado ou recusado pelo provedor.');
    const config = this.config[provider];
    const params = new URLSearchParams({ grant_type:'authorization_code', client_id: config.clientId, redirect_uri:flow.redirect_uri, code:url.searchParams.get('code'), code_verifier:flow.verifier });
    if (config.clientSecret) params.set('client_secret',config.clientSecret);
    const tokens = await this.json(this.endpoints(provider,config).token,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:params.toString()});
    const identity = await this.identity(provider,config,tokens.id_token,flow.nonce);
    if (this.config[provider] !== config) throw Error('A configuração mudou. Inicie o login novamente.');
    const existing = this.db.prepare('SELECT user_id FROM social_identities WHERE provider=? AND issuer=? AND subject=?').get(provider,identity.issuer,identity.subject);
    let user;
    if (flow.user_id) {
      if (!this.db.prepare('SELECT 1 FROM sessions WHERE token_hash=? AND user_id=? AND expires_at>?').get(flow.session_hash,flow.user_id,this.now())) throw Error('A sessão Orbit expirou. Entre novamente antes de vincular.');
      if (existing && existing.user_id !== flow.user_id) throw Error('Esta identidade já pertence a outra conta Orbit.');
      const linked = this.db.prepare('SELECT subject,issuer FROM social_identities WHERE user_id=? AND provider=?').get(flow.user_id,provider);
      if (linked && (linked.subject !== identity.subject || linked.issuer !== identity.issuer)) throw Error('Sua conta já tem outra identidade deste provedor vinculada.');
      this.db.prepare('INSERT OR IGNORE INTO social_identities VALUES (?,?,?,?,?)').run(provider,identity.issuer,identity.subject,flow.user_id,identity.label);
      user = this.accounts.safeUser(this.db.prepare('SELECT * FROM users WHERE id=?').get(flow.user_id));
    } else {
      if (!existing) throw Error('Esta identidade ainda não está vinculada. Entre na sua conta Orbit existente e vincule em Minha conta.');
      user = this.accounts.safeUser(this.db.prepare('SELECT * FROM users WHERE id=?').get(existing.user_id));
    }
    if (!user) throw Error('Conta Orbit indisponível.');
    return { token: this.accounts.session(user), location: flow.origin + '/?social=' + (flow.user_id ? 'linked' : 'login') };
  }
}
