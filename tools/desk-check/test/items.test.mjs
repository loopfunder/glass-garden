// The desk files in this repository must load into the desk server as-is:
// same field names and limits as the server's work_items table, valid
// desk/words.json, plus a well-formed plant spec for every item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject, matchSlot, isSafePath, ITEM_ID_RE } from '../lib/common.mjs';
import { validateSpec, SPEC_KEYS } from '../plant.mjs';
import { TIERS, buildAllItems } from '../make-items.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const ITEM_KEYS = ['item_id', 'title', 'brief', 'acceptance', 'slot_path', 'check_kind', 'points', 'depends_on', 'spec', 'detail'].sort();

const project = loadProject(join(ROOT, 'desk', 'project.json'));
const words = JSON.parse(readFileSync(join(ROOT, 'desk', 'words.json'), 'utf8'));
const itemsDir = join(ROOT, 'desk', 'items');
const items = readdirSync(itemsDir)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => ({ file: f, item: JSON.parse(readFileSync(join(itemsDir, f), 'utf8')) }));

test('project.json is valid and protects the checker and generated plant index', () => {
  assert.equal(project.slug, 'glass-garden');
  for (const p of ['tools/**', '.github/**', 'desk/**', 'package.json', 'plants/index.json', 'LICENSE-PLANTS']) {
    assert.ok(project.protected.includes(p), p);
  }
});

test('desk/words.json matches the required schema and character limits', () => {
  const expectedKeys = ['slug', 'title', 'summary', 'item_one', 'item_many', 'built_one', 'built_many', 'whole_name', 'site_label'].sort();
  assert.deepEqual(Object.keys(words).sort(), expectedKeys);
  assert.equal(words.slug, 'glass-garden');
  const wordRe = /^[A-Za-z0-9 -]+$/;
  for (const k of ['title', 'item_one', 'item_many', 'built_one', 'built_many', 'whole_name']) {
    assert.ok(typeof words[k] === 'string' && words[k].length >= 1 && words[k].length <= 30, k);
    assert.match(words[k], wordRe, k);
  }
  assert.ok(typeof words.site_label === 'string' && words.site_label.length >= 1 && words.site_label.length <= 40);
  assert.match(words.site_label, wordRe);
  assert.equal(words.item_one, 'bed');
  assert.equal(words.built_one, 'plant');
  assert.equal(words.whole_name, 'conservatory');
  assert.equal(words.site_label, 'Walk the conservatory');
  assert.ok(typeof words.summary === 'string' && words.summary.length > 20);
});

test('there are all 33 item files (g001 to g033: 3 seeds + 30 open items)', () => {
  assert.deepEqual(items.map(row => row.item), buildAllItems());
  assert.equal(items.length, 33);
  for (let n = 1; n <= 33; n++) {
    const id = `g${String(n).padStart(3, '0')}`;
    assert.ok(items.some((i) => i.file === `${id}.json`), `missing ${id}.json`);
  }
});

for (const { file, item } of items) {
  test(`item ${file} matches the desk server's fields, limits and spec`, () => {
    assert.deepEqual(Object.keys(item).sort(), ITEM_KEYS);
    assert.match(item.item_id, ITEM_ID_RE);
    assert.equal(`${item.item_id}.json`, file);
    assert.ok(typeof item.title === 'string' && item.title.length >= 1 && item.title.length <= 120);
    assert.ok(typeof item.brief === 'string' && item.brief.length >= 1 && item.brief.length <= 12000);
    assert.ok(typeof item.acceptance === 'string' && item.acceptance.length >= 1 && item.acceptance.length <= 8000);
    assert.equal(isSafePath(item.slot_path), null);
    assert.ok(!item.slot_path.includes('\\'));
    const slot = matchSlot(project, item.slot_path);
    assert.ok(slot, `slot_path ${item.slot_path} is not inside a slot`);
    assert.equal(slot.itemId, item.item_id, 'the item id must be the one derived from its slot path');
    assert.ok(['auto', 'creator'].includes(item.check_kind));
    assert.ok(Number.isInteger(item.points) && item.points >= 1 && item.points <= 200);
    assert.ok(Array.isArray(item.depends_on));
    for (const dep of item.depends_on) {
      assert.ok(items.some((o) => o.item.item_id === dep), `unknown dependency ${dep}`);
      assert.notEqual(dep, item.item_id);
    }

    assert.deepEqual(Object.keys(item.spec).sort(), [...SPEC_KEYS].sort());
    assert.equal(validateSpec(item.spec), null);
  });
}

test('tier specs for g004 to g033 match the three-tier schedule (10 beds each at 1, 3, 6 points)', () => {
  const byId = new Map(items.map((i) => [i.item.item_id, i.item]));
  const schedule = [
    [4, 13, TIERS[0]],
    [14, 23, TIERS[1]],
    [24, 33, TIERS[2]],
  ];
  for (const [start, end, tier] of schedule) {
    for (let n = start; n <= end; n++) {
      const id = `g${String(n).padStart(3, '0')}`;
      const item = byId.get(id);
      assert.ok(item, `missing ${id}`);
      assert.equal(item.detail.tier, tier.name, id);
      assert.ok(item.detail.summary.includes('. '));
      assert.deepEqual(item.detail.effort, tier.effort);
      assert.ok(item.detail.needs.every(need => item.brief.includes(need) && item.acceptance.includes(need)));
      assert.match(item.detail.preview, /^thumbs\/(?:slot-)?g\d{3}\.svg$/);
      assert.equal(item.points, tier.points, id);
      assert.equal(item.check_kind, 'auto', id);
      assert.deepEqual(item.depends_on, [], id);
      assert.deepEqual(item.spec, tier.spec, id);
      assert.equal(item.slot_path, `plants/${id}.json`, id);
      assert.ok(item.brief.includes(`node tools/desk-check/local.mjs plants/${id}.json`), `${id}: brief includes exact check command`);
      assert.ok(item.brief.includes('docs/FORMAT.md'), `${id}: brief points to docs/FORMAT.md`);
      assert.ok(item.acceptance.includes('ACCEPTED'), `${id}: acceptance mentions ACCEPTED`);
    }
  }
});

test('slot paths are unique', () => {
  const paths = items.map((i) => i.item.slot_path);
  assert.equal(new Set(paths).size, paths.length);
});
