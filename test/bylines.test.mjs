import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contributorName } from '../src/garden-live.js';
import { loadConservatory } from '../src/main.js';
import { makeReplay } from '../src/garden-replay.js';
import { buildPlantsIndex } from '../tools/registry/registry-format.mjs';

const file = 'g001.json';
const text = readFileSync(new URL('../plants/' + file, import.meta.url), 'utf8');
const record = {
  commit: '76210775b3e29c560e5cbb2273ee72db1d11d519',
  name: 'msanchezgrice',
};
const project = r => buildPlantsIndex([{ ...r, file, text }]).index.plants[0];

test('the recorded adding revision corroborates the founder without changing the stored author', () => {
  assert.equal(project(record).author, 'msanchezgrice');
  assert.equal(project(record).github_login, 'msanchezgrice');
  assert.equal(project({ ...record, commit:'0'.repeat(40) }).github_login, undefined);
  assert.equal(project({ ...record, email:'', name:'Different' }).github_login, undefined);
  assert.equal(project({ name:'msanchezgrice' }).github_login, undefined);
});

test('only corroborated GitHub credits gain @, while safe names and desk handles retain their spelling', () => {
  for (const [name, verified, expected] of [
    ['Ada','ada','@Ada'], ['Ada',undefined,'Ada'], ['Ada','eve','Ada'],
    ['@Ada','ada','@Ada'], ['@Ada',undefined,'Ada'], ['~Blue-Fern','ada','~Blue-Fern'],
    ['unknown','unknown',''], [null,'ada',''], ['bad/name','bad/name',''],
    ['some_name','some_name','some_name'], ['conservatory',undefined,'conservatory'],
  ]) assert.equal(contributorName(name, verified), expected);
});

test('replay distinguishes a public accepted login from an unverified index-only author', () => {
  const plants = [{id:'g001', author:'Ada'}, {id:'g002', author:'Lin', github_login:'lin'},
    {id:'g003', author:'maker'}];
  const replay = makeReplay(plants, {items:[
    {item_id:'g003',handle:'~Old-Fern',accepted_at:'2026-01-01',removed_at:'2026-01-02'},
    {item_id:'g003',handle:'maker',accepted_at:'2026-01-03'},
  ]});
  assert.equal(replay.length, 3);
  assert.deepEqual(Array.from({length:3},(_,i)=>replay.frame(i+1).last.byline),
    ['Ada','@Lin','@maker']);
  for (let i = 0; i <= 3; i++) assert.deepEqual(replay.frame(i).outlines, []);
  assert.equal(replay.frame(3).acceptedHandles.get('g003'), 'maker');
  assert.equal(makeReplay(plants,null).frame(3).last.byline,'maker');
});

test('a fresh outage keeps the saved artwork and leaves attribution unrecorded', async () => {
  const index = await loadConservatory(async () => ({ ok: false }));
  assert.equal(index.fallback, true);
  assert.equal(index.plants.length, 3);
  for (const plant of index.plants) {
    assert.ok(plant.frames.length);
    assert.equal(plant.author, 'unknown');
  }
  assert.equal(makeReplay(index.plants, null).frame(1).last.byline, '');
});
