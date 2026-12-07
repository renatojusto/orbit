import test from 'node:test';
import assert from 'node:assert/strict';
import { networkAccess } from '../lib/network-access.mjs';

test('acesso LAN é opcional e aceita somente host e origem exatos', () => {
  const local = networkAccess(4310);
  assert.equal(local.bind, '127.0.0.1');
  assert.equal(local.allowed('192.168.0.147:4310'), false);
  const lan = networkAccess(4310, '192.168.0.147');
  assert.equal(lan.bind, '0.0.0.0');
  for (const host of ['localhost:4310','127.0.0.1:4310','192.168.0.147:4310']) {
    assert.equal(lan.allowed(host), true);
    assert.equal(lan.allowed(host, `http://${host}`), true);
    assert.equal(lan.allowed(host, 'https://hostil.example'), false);
  }
  for (const host of ['hostil.example:4310','192.168.0.148:4310','192.168.0.147:80','user@192.168.0.147:4310','localhost:4310/path']) assert.equal(lan.allowed(host), false);
  assert.equal(lan.allowed('192.168.0.147:4310', 'http://localhost:4310'), false);
  assert.equal(lan.allowed('192.168.0.147:4310', undefined, '10.10.10.2'), false);
  assert.equal(lan.allowed('192.168.0.147:4310', undefined, '192.168.0.147'), true);
  assert.throws(() => networkAccess(4310, '8.8.8.8'));
  const secure=networkAccess(4310,'192.168.0.147','https://127.0.0.1:5443');
  assert.equal(secure.allowed('127.0.0.1:5443','https://127.0.0.1:5443','127.0.0.1',true),true);
  assert.equal(secure.allowed('192.168.0.147:5443',undefined,'192.168.0.147',true),true);
  assert.equal(secure.allowed('127.0.0.1:5443',undefined,'127.0.0.1',false),false);
});
