import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../public/task-ui.css', import.meta.url), 'utf8');
const start = source.indexOf('function renderPersonalList() {');
const end = source.indexOf('function inlinePersonalEdit(id)', start);
assert.ok(start >= 0 && end > start);

function render(tasks, overrides = {}) {
  const output = { innerHTML: '' };
  const context = {
    personalData: { tasks }, showCompleted: false, onlyImportant: false,
    labelFilter: '', personalFilter: 'all', state: { projects: [] },
    priority: { normal: 'Normal', high: 'Alta prioridade', low: 'Baixa prioridade' },
    escape: value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]),
    icon: () => '', document: { querySelector: () => output }, ...overrides
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end) + '\nrenderPersonalList();', context);
  return output.innerHTML;
}
const task = (id, labels, extra = {}) => ({ id, title: id, labels, priority: 'normal', status: 'open', ...extra });
const colors = html => [...html.matchAll(/label-color-(\d+)" title="([^"]*)"/g)].map(match => ({ color: Number(match[1]), label: match[2] }));

test('cores da label são estáveis entre tarefas, ordem e filtro', () => {
  const tasks = [task('A', ['Cliente: ACME', 'Financeiro']), task('B', ['Financeiro', 'Cliente: ACME'])];
  const first = colors(render(tasks));
  const reordered = colors(render([...tasks].reverse()));
  const filtered = colors(render(tasks, { labelFilter: 'cliente: acme' }));
  for (const chip of [...reordered, ...filtered]) {
    assert.equal(chip.color, first.find(item => item.label === chip.label).color);
  }
  assert.ok(new Set(first.map(item => item.color)).size > 1, 'Labels de exemplo usam cores distintas.');
  assert.equal(first.length, 4);
});

test('normalização da cor ignora maiúsculas, espaço e variantes Unicode', () => {
  const chips = colors(render([task('A', ['Suporte', ' SUPORTE ', 'Ｃｌｉｅｎｔｅ', 'Cliente'])]));
  assert.equal(chips[0].color, chips[1].color);
  assert.equal(chips[2].color, chips[3].color);
});

test('filtros e texto seguro permanecem funcionando na lista colorida', () => {
  const html = render([
    task('Visível', ['<Cliente "A">'], { folderId: 'pasta', important: true, priority: 'high' }),
    task('Concluída', ['<Cliente "A">'], { folderId: 'pasta', important: true, status: 'done' }),
    task('Outra pasta', ['<Cliente "A">'], { folderId: 'outra', important: true }),
    task('Outra label', ['Cliente B'], { folderId: 'pasta', important: true }),
    task('Sem estrela', ['<Cliente "A">'], { folderId: 'pasta' })
  ], { personalFilter: 'pasta', onlyImportant: true, labelFilter: '<cliente "a">' });
  assert.equal((html.match(/data-personal-row=/g) || []).length, 1);
  assert.match(html, /Alta prioridade/);
  assert.match(html, /title="&lt;Cliente &quot;A&quot;&gt;"/);
  assert.doesNotMatch(html, /<Cliente/);
  assert.match(html, /data-personal-edit="Visível"/);
  assert.match(html, /data-personal-details="Visível"/);
});

test('todas as cores têm contraste WCAG AA para texto pequeno', () => {
  const luminance = hex => {
    const rgb = hex.match(/[\da-f]{2}/g).map(value => parseInt(value, 16) / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
  };
  const palette = [...styles.matchAll(/\.task-label\.label-color-(\d+)\s*\{ --label-bg: #(\w{6}); --label-fg: #(\w{6});/g)];
  assert.equal(palette.length, 12);
  for (const [, id, background, foreground] of palette) {
    const contrast = (luminance(background) + .05) / (luminance(foreground) + .05);
    assert.ok(contrast >= 4.5, `Cor ${id}: contraste ${contrast.toFixed(2)} abaixo de 4,5.`);
  }
});
