import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { expandPlant, traceGeneration, buildAllGenerations, describeGeneration, PALETTE } from '../src/engine.js';
import { samples } from '../src/samples.js';
import { loadConservatory, validateIndexEntry } from '../src/main.js';

const root = new URL('../', import.meta.url);
const url = (path) => new URL(path, root);
const read = (path) => readFileSync(url(path), 'utf8');

test('every built-in sample expands cleanly across all generations and matches its stats', () => {
  assert.equal(samples.length, 3);
  for (const sample of samples) {
    assert.equal(validateIndexEntry(sample), true, sample.id);
    const frames = buildAllGenerations(sample);
    assert.equal(frames.length, sample.generations + 1);
    const fin = frames[sample.generations];
    assert.equal(fin.uniqueSegments, sample.unique_segments, sample.id);
    assert.equal(fin.branchPoints, sample.branch_points, sample.id);
    assert.equal(fin.tips, sample.tips, sample.id);
    assert.equal(fin.widthUnits, sample.width, sample.id);
    assert.equal(fin.heightUnits, sample.height, sample.id);
    const desc = describeGeneration(sample, fin);
    assert.ok(desc.includes(sample.title), sample.id);
    assert.ok(desc.includes(`generation ${sample.generations}`), sample.id);
  }
});

test('browser engine enforces symbol and bracket safety limits', () => {
  assert.throws(() => expandPlant({ axiom: 'F', rules: { F: 'FFFFFFFFFFFF' }, generations: 8 }), /budget/i);
  assert.throws(() => traceGeneration('F[+F', 25), /unbalanced/i);
  assert.throws(() => traceGeneration('F]', 25), /unbalanced/i);
  assert.equal(Object.keys(PALETTE).length, 20);
});

test('loadConservatory falls back cleanly on network, HTTP, JSON, duplicate or malformed entries', async () => {
  const valid = samples[0];
  for (const fetchFn of [
    async () => { throw new Error('offline'); },
    async () => ({ ok: false }),
    async () => ({ ok: true, json: async () => { throw new SyntaxError(); } }),
    async () => ({ ok: true, json: async () => ({ plants: [{ ...valid, id: 'bad' }] }) }),
    async () => ({ ok: true, json: async () => ({ plants: [valid, valid] }) }),
    async () => ({ ok: true, json: async () => ({ plants: [{ ...valid, colours: { stem: '#123', leaf: 'fern', blossom: 'rose' } }] }) }),
    async () => ({ ok: true, json: async () => ({ plants: [{ ...valid, angle: 999 }] }) }),
  ]) {
    const res = await loadConservatory(fetchFn);
    assert.equal(res.fallback, true);
    assert.equal(res.plants.length, 3);
  }
});

test('loadConservatory preserves untrusted display text and uses relative index URL', async () => {
  const entry = { ...samples[0], title: '<strong>Fern</strong>', author: '~ada' };
  let requested = null;
  const fetchFn = async (path) => {
    requested = path;
    return { ok: true, json: async () => ({ plants: [entry] }) };
  };
  const res = await loadConservatory(fetchFn);
  assert.equal(requested, './plants/index.json');
  assert.equal(res.fallback, false);
  assert.equal(res.plants.length, 1);
  assert.equal(res.plants[0].title, '<strong>Fern</strong>');
  assert.equal(res.plants[0].author, '~ada');
});

test('index.html has accessible structure, relative asset URLs, and help-build link', () => {
  const html = read('index.html');
  assert.equal([...html.matchAll(/<h1(?:\s|>)/gi)].length, 1);
  assert.match(html, /<html lang="en">/i);
  assert.match(html, /<title>Glass Garden<\/title>/);
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(html, /<link rel="stylesheet" href="\.\/src\/style\.css">/);
  assert.match(html, /<script type="module" src="\.\/src\/main\.js"><\/script>/);
  assert.match(html, /https:\/\/loopfunder\.com\/help-build\/glass-garden/);
  assert.match(html, /aria-describedby="bed-description"/);
  assert.match(html, /role="status" aria-live="polite"/);
});

test('style.css supports 375px viewports, 44px touch targets, reduced motion and focus-visible', () => {
  const css = read('src/style.css');
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /:focus-visible\b/);
  assert.match(css, /@media\s*\(max-width:\s*480px\)/);
});

test('site files contain no forbidden DOM insertion methods', () => {
  const forbidden = [
    ['inner', 'HTML'],
    ['outer', 'HTML'],
    ['insert', 'Adjacent', 'HTML'],
    ['document', '.', 'write'],
  ].map((p) => p.join('').toLowerCase());

  const files = [
    'index.html',
    ...readdirSync(url('src/'), { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile())
      .map((item) => new URL(`file://${item.parentPath}/${item.name}`)),
  ];
  for (const file of files) {
    if (!existsSync(url(file))) continue;
    const content = read(file).toLowerCase();
    for (const term of forbidden) {
      assert.equal(content.includes(term), false, `${file} contains forbidden ${term}`);
    }
  }
});

test('maximum-length plant text can wrap in a narrow gallery and specimen', () => {
  const css = read('src/style.css');
  for (const region of ['.bed-meta', '.specimen-header']) {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)];
    assert.ok(rules.some(([, selectors, body]) =>
      selectors.split(',').some((selector) => selector.trim() === region) &&
      /overflow-wrap:\s*anywhere/.test(body)), region);
  }
  assert.match(css, /@media\s*\(max-width:\s*480px\)\s*\{\s*\.bed-grid\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
});

test('a circular blossom is rendered once regardless of heading', () => {
  const frame = traceGeneration('FP[+P][-P]', 30);
  assert.equal(frame.blossoms.length, 1);
  assert.equal(traceGeneration('FL[+L][-L]', 30).leaves.length, 3);
});
