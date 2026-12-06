import test from 'node:test';
import assert from 'node:assert/strict';
import { assistantWidth, installAssistantResize } from '../public/assistant-resize.js';

function harness(saved = '450') {
  const listeners = new Map(); const attributes = new Map(); const savedValues = [];
  let width; let mobile = false;
  const add = target => ({ addEventListener(name, callback) { listeners.set(`${target}:${name}`, callback); } });
  const handle = { setAttribute: (name, value) => attributes.set(name, value), focus() {}, matches: () => true, closest: () => handle, setPointerCapture() {}, hasPointerCapture: () => false };
  const panel = { ...add('panel'), querySelector: () => handle };
  const document = { ...add('document'), querySelector: () => panel, documentElement: { style: { setProperty: (name, value) => { width = value; } } }, body: { classList: { add() {}, remove() {} } } };
  const window = { ...add('window'), innerWidth: 1600, matchMedia: () => ({ matches: !mobile }), MutationObserver: class { observe() {} } };
  installAssistantResize({ document, window, storage: { getItem: () => saved, setItem: (key, value) => savedValues.push(value) } });
  return { attributes, savedValues, window, get width() { return width; }, setMobile: value => { mobile = value; }, event(target, name, extra = {}) { listeners.get(`${target}:${name}`)?.({ target: handle, preventDefault() {}, ...extra }); } };
}

test('largura restaurada respeita limites e preserva espaço para o conteúdo', () => {
  assert.equal(assistantWidth('900', 1200), 600);
  assert.equal(assistantWidth('-10', 1600), 320);
  assert.equal(assistantWidth('inválida', 1600), 410);
  const h = harness(); assert.equal(h.width, '450px');
  h.window.innerWidth = 1200; h.event('window', 'resize');
  assert.equal(h.width, '450px'); assert.equal(h.attributes.get('aria-valuemax'), '600');
});

test('arrastar para esquerda aumenta e salva só ao terminar, inclusive cancelamento', () => {
  const h = harness();
  h.event('panel', 'pointerdown', { button: 0, pointerId: 1, clientX: 1150 });
  h.event('document', 'pointermove', { pointerId: 2, clientX: 700 }); assert.equal(h.width, '450px');
  h.event('document', 'pointermove', { pointerId: 1, clientX: 1050 }); assert.equal(h.width, '550px');
  assert.deepEqual(h.savedValues, []);
  h.event('document', 'pointercancel', { pointerId: 1 }); assert.deepEqual(h.savedValues, ['550']);
  h.event('document', 'pointermove', { pointerId: 1, clientX: 900 }); assert.equal(h.width, '550px');
});

test('teclado ajusta com limites e o mobile mantém seu layout próprio', () => {
  const h = harness();
  h.event('panel', 'keydown', { key: 'ArrowLeft', shiftKey: true }); assert.equal(h.width, '500px');
  h.event('panel', 'keydown', { key: 'Home' }); assert.equal(h.width, '320px');
  h.event('panel', 'keydown', { key: 'End' }); assert.equal(h.width, '720px');
  h.setMobile(true);
  h.event('panel', 'pointerdown', { button: 0, pointerId: 1, clientX: 1000 });
  h.event('document', 'pointermove', { pointerId: 1, clientX: 900 }); assert.equal(h.width, '720px');
});
