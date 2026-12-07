import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Accounts } from '../lib/accounts.mjs';
import { SocialAuth } from '../lib/social-auth.mjs';

const keys=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...keys.publicKey.export({format:'jwk'}),kid:'test-key',alg:'RS256',use:'sig'};
async function fixture(t,provider='google') {
  const dir=await mkdtemp(join(tmpdir(),'orbit-social-')); const accounts=new Accounts(dir);
  const user=accounts.createUser({username:'alice',displayName:'Alice',password:'teste-alice-123'},true);
  const other=accounts.createUser({username:'bruno',displayName:'Bruno',password:'teste-bruno-123'});
  const session=accounts.session(user); let claimsOverride={}, subject='external-user', tamper=false; const calls=[];
  const clientId=provider==='google'?'test-client.apps.googleusercontent.com':'11111111-1111-4111-8111-111111111111';
  const social=new SocialAuth(accounts,dir,{fetchImpl:async (url,options)=>{
    calls.push({url,options});
    if(url.endsWith('certs')||url.endsWith('keys'))return {ok:true,json:async()=>({keys:[jwk]})};
    const flow=lastFlow;
    const payload={iss:provider==='google'?'https://accounts.google.com':'https://login.microsoftonline.com/22222222-2222-4222-8222-222222222222/v2.0',tid:'22222222-2222-4222-8222-222222222222',sub:subject,aud:clientId,nonce:flow.nonce,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+300,email:'same-email@example.invalid',...claimsOverride};
    const raw=Buffer.from(JSON.stringify({alg:'RS256',kid:'test-key'})).toString('base64url')+'.'+Buffer.from(JSON.stringify(payload)).toString('base64url');
    return {ok:true,json:async()=>({id_token:raw+'.'+(tamper?Buffer.from('wrong'):sign('RSA-SHA256',Buffer.from(raw),keys.privateKey)).toString('base64url')})};
  }});
  social.configure(user,provider,{clientId,clientSecret:provider==='google'?'synthetic-client-secret':'',tenant:'common'},['http://localhost:4310','http://127.0.0.1:4310']);
  let lastFlow;
  function begin(intent='link', token=session) {
    const req={headers:{cookie:token?'orbit_session='+token:''}};
    const started=social.begin(provider,req,'http://127.0.0.1:4310',intent);
    const state=new URL(started.url).searchParams.get('state');
    lastFlow=accounts.db.prepare('SELECT * FROM social_flows ORDER BY rowid DESC LIMIT 1').get();
    return {started,req:{headers:{cookie:started.cookie.split(';')[0]}},url:new URL(`http://127.0.0.1:4310/api/auth/social/${provider}/callback?state=${state}&code=synthetic-code`)};
  }
  const finish=f=>social.callback(provider,f.req,f.url,'http://127.0.0.1:4310');
  t.after(async()=>{accounts.close();await rm(dir,{recursive:true,force:true});});
  return {accounts,user,other,session,social,begin,finish,calls,provider,setClaims:v=>{claimsOverride=v;},setSubject:v=>{subject=v;},tamper:()=>{tamper=true;}};
}

for(const provider of ['google','microsoft'])test(`${provider}: vincula à conta atual, PKCE, nonce, assinatura real e login sem senha local`,async t=>{
  const f=await fixture(t,provider);const flow=f.begin();const auth=new URL(flow.started.url);
  assert.equal(auth.searchParams.get('code_challenge_method'),'S256');assert.ok(auth.searchParams.get('nonce'));
  const linked=await f.finish(flow);assert.ok(linked.location.endsWith('social=linked'));
  await assert.rejects(f.finish(flow),/expirado/);
  const login=await f.finish(f.begin('login',''));
  assert.equal(f.accounts.current({headers:{cookie:'orbit_session='+login.token}}).id,f.user.id);
  assert.equal(f.social.status(f.user).providers.find(p=>p.id===provider).linked,'same-email@example.invalid');
  const tokenCall=f.calls.find(c=>c.options?.method==='POST');assert.ok(new URLSearchParams(tokenCall.options.body).get('code_verifier'));
  assert.ok(!JSON.stringify(f.social.status(f.user)).includes('synthetic-client-secret'));
});

test('e-mail igual não vincula anonimamente nem permite tomar identidade de outra conta',async t=>{
  const f=await fixture(t);await assert.rejects(f.finish(f.begin('login','')),/ainda não está vinculada/);
  await f.finish(f.begin());const otherSession=f.accounts.session(f.other);
  await assert.rejects(f.finish(f.begin('link',otherSession)),/outra conta Orbit/);
});

test('nonce, audiência, emissor, expiração e assinatura inválidos não criam vínculo',async t=>{
  const f=await fixture(t);
  for(const claims of [{nonce:'wrong'},{aud:'other-client'},{iss:'https://hostil.example'},{exp:1}]){
    f.setClaims(claims);await assert.rejects(f.finish(f.begin()));
  }
  f.setClaims({});f.tamper();await assert.rejects(f.finish(f.begin()),/Assinatura/);
  assert.equal(f.accounts.db.prepare('SELECT count(*) AS n FROM social_identities').get().n,0);
});

test('state, cookie do navegador e sessão local são necessários para vincular',async t=>{
  const f=await fixture(t);const flow=f.begin();
  await assert.rejects(f.social.callback('google',{headers:{}},flow.url,'http://127.0.0.1:4310'),/outro navegador/);
  f.accounts.logout({headers:{cookie:'orbit_session='+f.session}});
  await assert.rejects(f.finish(flow),/sessão Orbit expirou/);
  assert.throws(()=>f.begin('link',''),/Entre na conta/);
});

test('callback localhost retorna ao host de origem sem trocar código antes do cookie',async t=>{
  const f=await fixture(t);const flow=f.begin();
  const relay=await f.social.callback('google',{headers:{}},flow.url,'http://localhost:4310');
  assert.ok(relay.relay.startsWith('http://127.0.0.1:4310/api/auth/social/google/callback?'));
  assert.equal(f.calls.length,0);await f.finish(flow);
});

test('configuração é administrativa, segredo não retorna e HTTP LAN não inicia login',async t=>{
  const f=await fixture(t);
  assert.throws(()=>f.social.configure(f.other,'google',{},[]));
  assert.throws(()=>f.social.configure(f.user,'google',{clientId:'test.apps.googleusercontent.com',clientSecret:'secret',callback:'http://hostil.example/api/auth/social/google/callback'},[]));
  assert.throws(()=>f.social.begin('google',{headers:{}},'http://192.168.0.147:4310','login'),/HTTPS/);
  assert.ok(!JSON.stringify(f.social.status(null)).includes('clientId'));
});
