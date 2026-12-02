import test from 'node:test';
import { readFileSync } from 'node:fs';
import { GardenLive } from '../src/garden-live.js';
import { makeReplay } from '../src/garden-replay.js';
import assert from 'node:assert/strict';
import { loadConservatory } from '../src/main.js';

test('a failed index refresh preserves the last published world, including an empty garden', async () => {
  const previous = await loadConservatory(async () => ({
    ok: true,
    json: async () => ({ plants: [], open: [] }),
  }));
  const after = await loadConservatory(async () => {
    throw Error('offline');
  }, previous);
  assert.ok(after === previous, 'a transient outage must not replace the published world with seeds');
});

const fixture = (name) =>
  JSON.parse(readFileSync(new URL('./fixtures/live/' + name + '.json', import.meta.url)));
const page = (seq, id, kind, state) => ({
  cursor: String(seq),
  now: '2026-12-01T19:00:00Z',
  live: state ? [{ item_id: id, state, handle: '~ada', since: '2026-12-01T18:59:00Z' }] : [],
  events: [{ seq, item_id: id, kind, handle: '~ada', at: '2026-12-01T19:00:00Z' }],
});

test('the latest lease snapshot, publication and withdrawal control the real bed', async () => {
  const live = new GardenLive();
  const fern = { id: 'g007', title: 'Fern', author: '~ada' };
  live.publish({ plants: [], open: [] });
  live.apply(page(1, 'g007', 'claimed', 'claimed'));
  assert.equal(live.marker('g007').handle, '~ada');
  for (const [i, state] of ['submitted', 'checked', 'agreeing'].entries()) {
    live.apply({ ...page(i + 2, 'g007', 'submitted', state) });
    assert.equal(live.marker('g007').state, state);
  }
  live.apply(page(5, 'g007', 'accepted'));
  assert.equal(live.marker('g007').state, 'accepted');
  assert.deepEqual(live.plants(), []);
  live.publish({ plants: [fern], open: [] });
  assert.deepEqual(live.plants(), [fern]);
  live.apply(page(6, 'g007', 'removed'));
  assert.deepEqual(live.plants(), []);
  live.apply(page(5, 'g007', 'accepted'));
  assert.deepEqual(live.plants(), []);
  for (const [seq, kind] of [[8, 'released'], [10, 'rejected']]) {
    live.apply(page(seq - 1, 'g008', 'claimed', 'claimed'));
    live.apply(page(seq, 'g008', kind));
    assert.equal(live.marker('g008'), null);
  }
});

test('the recorded initial activity credits the replacement in g004', async () => {
  const live = new GardenLive();
  live.publish({ plants: [{ id: 'g004', author: '~sol-seed-d' }], open: [] });
  live.apply(fixture('activity'));
  assert.equal(live.plants().length, 1);
  assert.equal(live.latest.get('g004').handle, '~sol-seed-d');
});

test('replay orders undated seeds and replacements and leaves removed plants out', async () => {
  const plants = ['g001', 'g004', 'g005', 'g006'].map((id) => ({ id }));
  const history = fixture('timeline');
  history.items.reverse();
  const replay = makeReplay(plants, history);
  assert.equal(replay.length, 4);
  assert.equal(replay.duration, 1000);
  assert.deepEqual(replay.frame(0).plants, []);
  assert.deepEqual(replay.frame(1).plants, [plants[0]]);
  assert.deepEqual(replay.frame(2).plants, [plants[0], plants[1]]);
  for (let i = 0; i <= 4; i++) assert.deepEqual(replay.frame(i).outlines, []);
  assert.ok(Array.from({ length: 4 }, (_, i) => replay.frame(i + 1).last.row).every((row) => !row.removed_at));
  assert.deepEqual(replay.frame(4).plants, plants);
  assert.deepEqual(makeReplay(plants, null).frame(4).plants, plants);
});

test('one count line separates founding plants from contributors and takes open and ticket numbers only from the desk', async () => {
  const { countLine, readBoard, readBoardWithRetry } = await import('../src/garden-live.js');
  const plants = ['g001', 'g002', 'g003', 'g004', 'g025'].map((id) => ({ id }));
  const reply = { project: { slug: 'glass-garden' }, items: [
    { item_id: 'g004', state: 'merged' }, { item_id: 'g025', state: 'merged' }, { item_id: 'g028', state: 'merged' },
    { item_id: 'g008', state: 'open' }, { item_id: 'g009', state: 'open' }, { item_id: 'g010', state: 'taken' }] };
  const board = readBoard(reply);
  assert.equal(countLine(plants, board), '6 plants built: 3 founding, 3 by contributors · 2 open of 6 tickets');
  assert.equal(countLine(plants, null), '5 plants built: 3 founding, 2 by contributors');
  assert.doesNotMatch(countLine(plants, null), /open|ticket/);
  assert.throws(() => readBoard({ project: { slug: 'crate-yard' }, items: [] }));
  let calls = 0;
  const retried = await readBoardWithRetry(3, async () => {}, async () => { if (++calls < 3) throw Error('429'); return reply; });
  assert.equal(retried.size, 6);
  assert.equal(await readBoardWithRetry(2, async () => {}, async () => { throw Error('429'); }), null);
});

test('a delayed acceptance unlocks the replacement after its new artwork is already published', async () => {
  const live = new GardenLive();
  const old = { id: 'g007', title: 'Old fern', author: '~lin' },
    next = { ...old, title: 'New fern', author: '~ada' };
  live.publish({ plants: [old], open: [] });
  live.apply(page(1, 'g007', 'removed'));
  live.publish({ plants: [next], open: [] });
  live.apply(page(2, 'g007', 'accepted'));
  assert.deepEqual(live.plants(), [next]);
});

test('unchanged published plants retain their frames when another bed is updated', async () => {
  const index = JSON.parse(readFileSync(new URL('../plants/g001.json', import.meta.url)));
  const p = { ...index, bed_width: 32, bed_height: 32 };
  const read = (plants) => async () => ({ ok: true, json: async () => ({ plants }) });
  const first = await loadConservatory(read([p]));
  const second = await loadConservatory(read([p, { ...p, id: 'g002' }]), first);
  assert.ok(!first.fallback && !second.fallback);
  assert.ok(second.plants[0] === first.plants[0], 'the active growth study must keep its generation');
});

test('a removal and replacement in one activity batch converge in either publication order', () => {
  const original = { id: 'g004', title: 'Previous plant', author: '~lin' };
  const replacement = { ...original, title: 'Replacement plant', author: '~ada' };
  const removed = page(2, 'g004', 'removed').events[0];
  const batch = page(3, 'g004', 'accepted');
  batch.events.unshift(removed);
  for (const indexFirst of [true, false]) {
    const garden = new GardenLive();
    garden.publish({ plants: [original], open: [] });
    garden.apply(page(1, 'g004', 'accepted'));
    if (indexFirst) garden.publish({ plants: [replacement], open: [] });
    garden.apply(batch);
    if (!indexFirst) {
      assert.deepEqual(garden.plants(), []);
      garden.publish({ plants: [replacement], open: [] });
    }
    assert.deepEqual(garden.plants(), [replacement]);
    assert.ok(garden.observed.has(replacement.id), 'the replacement must use its own published drawing');
  }
});
