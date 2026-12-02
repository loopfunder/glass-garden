import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildPlantsIndex } from '../tools/registry/registry-format.mjs';
import { collectionOrder } from '../src/main.js';
import { makeReplay } from '../src/garden-replay.js';

test('only the recorded plant bytes qualify for the early gallery, including in a reopened bed', () => {
  const text = readFileSync(new URL('../plants/g001.json', import.meta.url), 'utf8');
  const manifest = { g001: { sha256: createHash('sha256').update(text).digest('hex') } };
  function provenance(text) {
    return buildPlantsIndex([{ file: 'g001.json', text, publication_order: 17 }], manifest).index.plants[0];
  }
  assert.equal(provenance(text).floor, 'early');
  assert.equal(provenance(text + '\n').floor, 'current');
  assert.equal(provenance(text).publication_order, 17);
});

test('floor, tier, then most recent publication determine the visitor order without reordering the replay source', () => {
  const p = (id, floor, tier, publication_order) => ({ id, floor, tier, publication_order });
  const plants = [
    p('g001','early','showcase',1), p('g028','current','showcase',4),
    p('g007','current','starter',10), p('g025','current','showcase',8),
    p('g020','current','standard',7), p('g014','current','standard',7),
  ];
  const ids = rows => rows.map(r => r.id);
  const original = ids(plants);
  assert.deepEqual(ids(collectionOrder(plants)), ['g025','g028','g014','g020','g007','g001']);
  assert.deepEqual(ids(plants), original);
});

test('when desk dates are unavailable, replay reveals additions in published order', () => {
  const plants = [
    { id: 'g007', publication_order: 7 }, { id: 'g025', publication_order: 6 },
    { id: 'g028', publication_order: 5 },
  ];
  const replay = makeReplay(plants, null);
  assert.deepEqual(replay.frame(1).plants.map(p => p.id), ['g028']);
  assert.deepEqual(replay.frame(2).plants.map(p => p.id), ['g028','g025']);
});
