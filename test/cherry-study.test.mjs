import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parseSpecimenHash } from '../src/main.js';
import { cherryStages } from '../src/cherry-study.js';

const stages = ['germinating', 'leaf', 'bud', 'bloom', 'seed'];
const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('the gallery offers the named cherry study at its existing public bed link', () => {
  assert.match(page, /<a\b[^>]*href="#g003"[^>]*>[^<]*Conservatory Cherry/i);
});

test('legacy bed links open as before and the cherry opens in bloom', () => {
  for (const id of ['g001', 'g002', 'g004', 'g005', 'g006', 'g120']) {
    assert.deepEqual(parseSpecimenHash('#' + id), { id, stage: null });
  }
  assert.deepEqual(parseSpecimenHash('#g003'), { id: 'g003', stage: 'bloom' });
  for (const stage of stages) {
    assert.deepEqual(parseSpecimenHash('#g003/' + stage), { id: 'g003', stage });
  }
  for (const invalid of ['', '#main', '#g000', '#g002/bloom', '#g003/twig', '#g003/leaf/seed']) {
    assert.equal(parseSpecimenHash(invalid), null, invalid);
  }
});

test('each life stage supplies a distinct illustration and its own accessible field observation', () => {
  assert.deepEqual(cherryStages.map(stage => stage.id), stages);
  const assets = new Set();
  for (const stage of cherryStages) {
    assert.ok(stage.alt.length >= 35);
    assert.ok(stage.observation.length >= 35);
    assert.ok(existsSync(new URL('../' + stage.image, import.meta.url)), stage.image);
    assets.add(stage.image);
  }
  assert.equal(assets.size, stages.length);
});
