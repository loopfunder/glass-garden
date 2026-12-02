// The plant list credits the commit that added each file as it exists now. A
// plant can be removed by the desk and later added again by someone else; the
// credit must follow the most recent addition, not the first one ever.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addedBy, authorFrom, buildPlantsIndex, plantAdditions } from '../tools/registry/build-plants-index.mjs';

const hasGit = spawnSync('git', ['--version']).status === 0;

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), 'registry-git-'));
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'plants'), { recursive: true });
  const git = (email, name, date, ...args) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: repo,
      env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).toString();
  git('t@example.invalid', 't', '2026-01-01T00:00:00Z', 'init', '-q', '-b', 'main', '--template=');
  return { root, repo, git };
}

const ALICE = '11+alice@users.noreply.github.com';
const BOB = '22+bob@users.noreply.github.com';
const DESK = '363262555+loopfunder-desk[bot]@users.noreply.github.com';

test('buildPlantsIndex populates every required field and skips broken or non-branching plants without crashing', () => {
  const good = {
    id: 'g001',
    title: 'Meadow Yarrow',
    author_note: 'Twin leafy sprays.',
    axiom: 'F',
    rules: { F: 'FF[+FFL][-FFL]F[+FP]F' },
    angle: 28,
    generations: 2,
    colours: { stem: 'olive', leaf: 'fern', blossom: 'marigold' },
  };
  const noNote = {
    id: 'g002',
    title: 'Bluebell Sprig',
    axiom: 'X',
    rules: { X: 'F[-FXL][+FXP]FX', F: 'FF' },
    angle: 28,
    generations: 3,
    colours: { stem: 'bamboo', leaf: 'jade', blossom: 'sky' },
  };
  const singleStem = {
    id: 'g003',
    title: 'Stick',
    axiom: 'F',
    rules: { F: 'FF' },
    angle: 25,
    generations: 2,
    colours: { stem: 'bark', leaf: 'fern', blossom: 'rose' },
  };

  const { index, skipped } = buildPlantsIndex([
    { file: 'g002.json', text: JSON.stringify(noNote), email: BOB, name: 'Bob', message: 'g002 (#2)', spec: { bed_width: 32, bed_height: 32 } },
    { file: 'g001.json', text: JSON.stringify(good), email: ALICE, name: 'Alice', message: 'g001 (#1)', spec: { bed_width: 32, bed_height: 32 } },
    { file: 'g003.json', text: JSON.stringify(singleStem), email: ALICE, name: 'Alice', message: 'g003 (#3)' },
    { file: 'g004.json', text: '{not json', email: ALICE, name: 'Alice', message: 'g004 (#4)' },
  ]);

  assert.equal(index.version, 1);
  assert.equal(index.generated_by, 'tools/registry/build-plants-index.mjs');
  assert.equal(index.plants.length, 2);
  assert.equal(index.plants[0].id, 'g001');
  assert.equal(index.plants[0].author, 'alice');
  assert.equal(index.plants[0].author_note, 'Twin leafy sprays.');
  assert.equal(index.plants[0].unique_segments, 81);
  assert.equal(index.plants[0].branch_points, 20);
  assert.equal(index.plants[1].id, 'g002');
  assert.equal(index.plants[1].author, 'bob');
  assert.equal(index.plants[1].author_note, '');
  assert.equal(index.plants[1].unique_segments, 76);
  assert.equal(skipped.length, 2);
  assert.deepEqual(skipped.map((s) => s.file).sort(), ['g003.json', 'g004.json']);
});

test('authorFrom honours Builder: ~name only from the desk App', () => {
  assert.equal(authorFrom({ email: DESK, name: 'loopfunder-desk[bot]', message: 'g004 (#1)\n\nBuilder: ~carol' }), '~carol');
  assert.equal(authorFrom({ email: ALICE, name: 'Alice', message: 'g004 (#1)\n\nBuilder: ~carol' }), 'alice');
});

test('real git: a plant removed by the desk and added again is credited to the newest adder', { skip: !hasGit && 'git not installed' }, () => {
  const { root, repo, git } = makeRepo();
  try {
    const commit = (email, name, date, msg) => (git(email, name, date, 'add', '-A'), git(email, name, date, 'commit', '-q', '-m', msg));
    writeFileSync(join(repo, 'plants', 'g004.json'), '{"id":"g004","v":1}');
    commit(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'g004 (#1)');
    assert.equal(authorFrom(addedBy('g004.json', repo)), 'alice');

    const firstPublication = plantAdditions(repo).get('g004.json');
    assert.ok(firstPublication > 0);

    rmSync(join(repo, 'plants', 'g004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-03-01T00:00:00Z', 'Remove g004 (#2)');
    writeFileSync(join(repo, 'plants', 'g004.json'), '{"id":"g004","v":2}');
    commit(BOB, 'Bob', '2026-01-15T00:00:00Z', 'g004 (#3)');
    const replacement = addedBy('g004.json', repo);
    assert.equal(authorFrom(replacement), 'bob');
    assert.equal(replacement.commit, git(BOB, 'Bob', '2026-01-15T00:00:00Z', 'rev-parse', 'HEAD').trim());
    assert.ok(plantAdditions(repo).get('g004.json') > firstPublication, 'use the newer publication even with a backdated author clock');

    rmSync(join(repo, 'plants', 'g004.json'));
    commit(DESK, 'loopfunder-desk[bot]', '2026-04-01T00:00:00Z', 'Remove g004 (#4)');
    writeFileSync(join(repo, 'plants', 'g004.json'), '{"id":"g004","v":3}');
    commit(DESK, 'loopfunder-desk[bot]', '2026-05-01T00:00:00Z', 'g004 (#5)\n\nBuilder: ~carol');
    assert.equal(authorFrom(addedBy('g004.json', repo)), '~carol');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('real git: a plant never removed keeps its only adder, and a missing file gives no author', { skip: !hasGit && 'git not installed' }, () => {
  const { root, repo, git } = makeRepo();
  try {
    writeFileSync(join(repo, 'plants', 'g004.json'), '{}');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'add', '-A');
    git(ALICE, 'Alice', '2026-02-01T00:00:00Z', 'commit', '-q', '-m', 'g004 (#1)');
    writeFileSync(join(repo, 'plants', 'g004.json'), '{"edited":true}');
    git(BOB, 'Bob', '2026-03-01T00:00:00Z', 'commit', '-q', '-am', 'edit g004');
    assert.equal(authorFrom(addedBy('g004.json', repo)), 'alice', 'an edit is not an addition');
    assert.deepEqual(addedBy('g099.json', repo), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
