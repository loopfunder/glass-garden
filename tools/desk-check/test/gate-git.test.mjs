// End-to-end gate runs against real git repositories built in a temp folder,
// the way CI uses it: a merge commit whose first parent is base, a name-status
// listing written to a file, and the gate CLI reading the repository as data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = join(dirname(fileURLToPath(import.meta.url)), '..', 'gate.mjs');
const PLANT = join(dirname(fileURLToPath(import.meta.url)), '..', 'plant.mjs');
const FINAL = join(dirname(fileURLToPath(import.meta.url)), '..', 'final.mjs');

const hasGit = spawnSync('git', ['--version']).status === 0;

const project = {
  slug: 'test-project',
  check_name: 'desk-check',
  slots: [{ pattern: '^plants/(?<item>g[0-9]{3})\\.json$', item_id: '{item}', max_bytes: 4096 }],
  protected: ['tools/**', '.github/**', 'desk/**', 'package.json'],
};

const BASE_PLANT = {
  id: 'g001',
  title: 'Base herb',
  axiom: 'F',
  rules: { F: 'FF[+FFL][-FFL]F[+FP]F' },
  angle: 28,
  generations: 2,
  colours: { stem: 'olive', leaf: 'fern', blossom: 'marigold' },
};

const GOOD_PLANT = {
  id: 'g004',
  title: 'Bluebell Sprig',
  axiom: 'X',
  rules: { X: 'F[-FXL][+FXP]FX', F: 'FF' },
  angle: 28,
  generations: 3,
  colours: { stem: 'bamboo', leaf: 'jade', blossom: 'sky' },
};

const G004_ITEM = {
  item_id: 'g004',
  spec: {
    bed_width: 32,
    bed_height: 32,
    min_height: 10,
    min_width: 6,
    min_segments: 20,
    min_branch_points: 3,
    min_tips: 5,
    min_generations: 2,
    min_rules: 1,
    min_accents: 4,
  },
};

function makeRepo(prChange, proj = project) {
  const root = mkdtempSync(join(tmpdir(), 'desk-gate-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const env = {
    ...process.env,
    HOME: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.invalid',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.invalid',
  };
  const git = (...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  git('init', '-q', '-b', 'main', '--template=');
  mkdirSync(join(repo, 'plants'));
  writeFileSync(join(repo, 'plants', 'g001.json'), JSON.stringify(BASE_PLANT));
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'pr');
  prChange(repo, git);
  git('add', '-A');
  git('commit', '-q', '-m', 'pr');
  git('checkout', '-q', '--detach', 'main');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'pr');
  const scratch = join(root, 'scratch');
  mkdirSync(scratch);
  writeFileSync(join(scratch, 'name-status.z'), execFileSync('git', ['diff', '--name-status', '-z', '--no-renames', 'HEAD^1', 'HEAD'], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] }));
  writeFileSync(join(root, 'project.json'), JSON.stringify(proj));
  return { root, repo, scratch };
}

function runGate({ root, repo, scratch }, title, facts = {}) {
  return spawnSync(process.execPath, [GATE, '--repo', join(repo, '.git'), '--name-status', join(scratch, 'name-status.z'), '--project', join(root, 'project.json'), '--out', scratch], {
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR ?? tmpdir(), HOME: root, ...(title === undefined ? {} : { PR_TITLE: title }), ...facts },
    encoding: 'utf8',
  });
}

function runRest({ root, scratch }, gateStatus, { existing, specs } = {}) {
  const opts = { env: { PATH: process.env.PATH }, encoding: 'utf8' };
  const basePlants = join(root, 'base-plants');
  const baseSpecs = join(root, 'base-specs');
  mkdirSync(basePlants, { recursive: true });
  mkdirSync(baseSpecs, { recursive: true });
  for (const [name, text] of Object.entries(existing ?? { 'g001.json': JSON.stringify(BASE_PLANT) })) {
    writeFileSync(join(basePlants, name), text);
  }
  for (const [name, text] of Object.entries(specs ?? { 'g004.json': JSON.stringify(G004_ITEM) })) {
    writeFileSync(join(baseSpecs, name), text);
  }
  const plant =
    gateStatus === 0
      ? spawnSync(process.execPath, [PLANT, '--gate', join(scratch, 'gate.json'), '--existing', basePlants, '--specs', baseSpecs, '--out', scratch], opts)
      : null;
  const final = spawnSync(process.execPath, [FINAL, '--out', scratch, '--stage', 'plant'], opts);
  return { plant, final };
}

test('real git: a single added plant passes gate and is extracted as data', { skip: !hasGit && 'git not installed' }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'plants', 'g004.json'), '{"id":"g004"}'));
  try {
    const r = runGate(ctx, 'g004');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^GATE OK: plants\/g004\.json -> g004/m);
    assert.equal(readFileSync(join(ctx.scratch, 'submission.json'), 'utf8'), '{"id":"g004"}');
    const gate = JSON.parse(readFileSync(join(ctx.scratch, 'gate.json'), 'utf8'));
    assert.equal(gate.item_id, 'g004');
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: a symlink in the slot is rejected', { skip: !hasGit && 'git not installed' }, () => {
  const ctx = makeRepo((repo) => symlinkSync('/etc/passwd', join(repo, 'plants', 'g004.json')));
  try {
    const r = runGate(ctx, 'g004');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*regular file/m);
    assert.equal(existsSync(join(ctx.scratch, 'submission.json')), false);
    const v = JSON.parse(readFileSync(join(ctx.scratch, 'verdict.json'), 'utf8'));
    assert.equal(v.accepted, false);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: modifying an existing plant is rejected', { skip: !hasGit && 'git not installed' }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'plants', 'g001.json'), '{"id":"g001","x":1}'));
  try {
    const r = runGate(ctx, 'g001');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*must be added/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: a file name with a command substitution is rejected and nothing runs', { skip: !hasGit && 'git not installed' }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'plants', '$(touch PWNED).json'), '{}'));
  try {
    const r = runGate(ctx, 'g004');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*path/m);
    assert.equal(existsSync(join(ctx.root, 'PWNED')), false);
    assert.equal(existsSync(join(ctx.scratch, 'PWNED')), false);
    assert.equal(r.stdout.trim().split('\n').filter((l) => l.startsWith('REJECTED')).length, 1);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: two files are rejected', { skip: !hasGit && 'git not installed' }, () => {
  const ctx = makeRepo((repo) => {
    writeFileSync(join(repo, 'plants', 'g004.json'), '{}');
    writeFileSync(join(repo, 'package.json'), '{}');
  });
  try {
    const r = runGate(ctx, 'g004');
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: .*exactly one file/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('gate CLI fails closed when the title is missing', { skip: !hasGit && 'git not installed' }, () => {
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'plants', 'g004.json'), '{}'));
  try {
    const r = runGate(ctx, undefined);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout, /^REJECTED: /m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

// Removals by the desk.
const DESK_BOT_ID = '363262555';
const withBot = { ...project, desk_bot_id: Number(DESK_BOT_ID) };
const deskEnv = () => ({ PR_AUTHOR_ID: DESK_BOT_ID, PR_HEAD_REPO: 'loopfunder/glass-garden', PR_BASE_REPO: 'loopfunder/glass-garden', PR_HEAD_REF: 'desk/remove-g001-0a1b2c3d' });
const removeG001 = (repo) => rmSync(join(repo, 'plants', 'g001.json'));

test('real git: a removal by the desk is accepted end to end (gate, plant step, verdict)', { skip: !hasGit && 'git not installed' }, () => {
  const ctx = makeRepo(removeG001, withBot);
  try {
    const r = runGate(ctx, 'remove g001', deskEnv());
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^GATE OK: removal of plants\/g001\.json -> g001$/m);
    const gate = JSON.parse(readFileSync(join(ctx.scratch, 'gate.json'), 'utf8'));
    assert.equal(gate.kind, 'remove');
    assert.equal(gate.path, 'plants/g001.json');
    assert.equal(gate.item_id, 'g001');
    assert.equal(gate.file, undefined, 'nothing is extracted for a removal');
    assert.equal(existsSync(join(ctx.scratch, 'submission.json')), false);
    const { plant, final } = runRest(ctx, r.status);
    assert.equal(plant.status, 0, plant.stdout + plant.stderr);
    assert.match(plant.stdout, /^ACCEPTED: removal of plants\/g001\.json by the desk$/m);
    const v = JSON.parse(readFileSync(join(ctx.scratch, 'verdict.json'), 'utf8'));
    assert.deepEqual([v.stage, v.accepted, v.kind], ['plant', true, 'remove']);
    assert.equal(final.status, 0, final.stdout + final.stderr);
    assert.match(final.stdout, /^ACCEPTED: g001$/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('real git: a removal fails the check when any one condition fails', { skip: !hasGit && 'git not installed' }, () => {
  const cases = [
    ['wrong author id', withBot, { PR_AUTHOR_ID: '1' }, /author/],
    ['missing desk_bot_id', project, {}, /desk_bot_id/],
    ['a fork as head', withBot, { PR_HEAD_REPO: 'mallory/glass-garden' }, /head repository/],
    ['a branch not starting with desk/remove-', withBot, { PR_HEAD_REF: 'remove-g001' }, /branch/],
    ['facts missing from env', withBot, { PR_AUTHOR_ID: undefined, PR_HEAD_REPO: undefined, PR_BASE_REPO: undefined, PR_HEAD_REF: undefined }, /author/],
    ['a malformed author id', withBot, { PR_AUTHOR_ID: `${DESK_BOT_ID}\n::error::forged` }, /author/],
    ['a malformed branch', withBot, { PR_HEAD_REF: 'desk/remove-$(touch PWNED)' }, /branch/],
  ];
  for (const [name, proj, override, reason] of cases) {
    const ctx = makeRepo(removeG001, proj);
    try {
      const env = { ...deskEnv(), ...override };
      for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
      const r = runGate(ctx, 'g001', env);
      assert.notEqual(r.status, 0, name);
      assert.match(r.stdout, reason, name);
      assert.equal(r.stdout.trim().split('\n').filter((l) => l.startsWith('REJECTED')).length, 1, name);
      assert.ok(!/^::/m.test(r.stdout), `${name}: no workflow command can be started from the output`);
      assert.equal(existsSync(join(ctx.scratch, 'gate.json')), false, name);
      assert.equal(existsSync(join(ctx.root, 'PWNED')), false);
      const { final } = runRest(ctx, r.status);
      assert.notEqual(final.status, 0, name);
      assert.match(final.stdout, /^REJECTED: /m);
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  }
});

test('real git: two deleted files, a deleted non-slot file, and a delete plus an add are rejected', { skip: !hasGit && 'git not installed' }, () => {
  const cases = [
    ['two deleted files', (repo) => (writeFileSync(join(repo, 'plants', 'g004.json'), '{}'), null), (repo) => (rmSync(join(repo, 'plants', 'g001.json')), rmSync(join(repo, 'plants', 'g004.json'))), /exactly one file/],
    ['a deleted file outside a slot', (repo) => writeFileSync(join(repo, 'NOTES.md'), 'x'), (repo) => rmSync(join(repo, 'NOTES.md')), /not a slot/],
    ['a delete plus an add', null, (repo) => (rmSync(join(repo, 'plants', 'g001.json')), writeFileSync(join(repo, 'plants', 'g004.json'), '{}')), /exactly one file/],
  ];
  for (const [name, extraBase, change, reason] of cases) {
    const ctx = makeRepo((repo, git) => {
      if (extraBase) {
        extraBase(repo);
        git('add', '-A');
        git('commit', '-q', '-m', 'more base');
        git('checkout', '-q', 'main');
        git('merge', '-q', '--ff-only', 'pr');
        git('checkout', '-q', 'pr');
      }
      change(repo);
    }, withBot);
    try {
      const r = runGate(ctx, 'g001', deskEnv());
      assert.notEqual(r.status, 0, name);
      assert.match(r.stdout, reason, name);
      const { final } = runRest(ctx, r.status);
      assert.notEqual(final.status, 0, name);
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  }
});

test('real git: an ordinary added plant passes end to end (gate, plant check, final)', { skip: !hasGit && 'git not installed' }, () => {
  const text = JSON.stringify(GOOD_PLANT);
  for (const facts of [{}, deskEnv(), { PR_AUTHOR_ID: 'junk', PR_HEAD_REPO: 'mallory/fork', PR_BASE_REPO: '', PR_HEAD_REF: 'main' }]) {
    const ctx = makeRepo((repo) => writeFileSync(join(repo, 'plants', 'g004.json'), text), withBot);
    try {
      const r = runGate(ctx, 'g004', facts);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /^GATE OK: plants\/g004\.json -> g004/m);
      assert.equal(JSON.parse(readFileSync(join(ctx.scratch, 'gate.json'), 'utf8')).kind, 'add');
      const rest = runRest(ctx, r.status);
      assert.equal(rest.plant.status, 0, rest.plant.stdout + rest.plant.stderr);
      assert.match(rest.plant.stdout, /^ACCEPTED: g004 \(12\.6 x 14, 3 gen, 76 segments, 13 forks, 27 tips, 26 accents\)$/m);
      assert.equal(rest.final.status, 0, rest.final.stdout + rest.final.stderr);
      assert.match(rest.final.stdout, /^ACCEPTED: g004$/m);
      const bad = runGate(ctx, 'g005', facts);
      assert.notEqual(bad.status, 0);
      assert.match(bad.stdout, /title/);
    } finally {
      rmSync(ctx.root, { recursive: true, force: true });
    }
  }
});

test('real git: a mirrored/renamed copy of a merged plant passes the gate but fails the check', { skip: !hasGit && 'git not installed' }, () => {
  const copy = {
    id: 'g004',
    title: 'My totally original herb',
    axiom: 'G',
    rules: { G: 'GG[-GGL][+GGL]G[-GP]G' },
    angle: 28,
    generations: 2,
    colours: { stem: 'bark', leaf: 'sage', blossom: 'rose' },
  };
  const ctx = makeRepo((repo) => writeFileSync(join(repo, 'plants', 'g004.json'), JSON.stringify(copy)));
  try {
    const r = runGate(ctx, 'g004');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const { plant, final } = runRest(ctx, r.status, { existing: { 'g001.json': JSON.stringify(BASE_PLANT) } });
    assert.notEqual(plant.status, 0, plant.stdout);
    assert.match(plant.stdout, /^REJECTED: .*plants\/g001\.json/m);
    assert.notEqual(final.status, 0);
    assert.match(final.stdout, /^REJECTED: .*plants\/g001\.json/m);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('the plant step refuses a gate.json of an unknown kind', () => {
  const root = mkdtempSync(join(tmpdir(), 'desk-plant-'));
  try {
    for (const gate of [{ kind: 'weird', item_id: 'g001' }, { kind: 'remove', item_id: 'g001' }, { kind: 'remove', path: 'plants/g001.json' }]) {
      writeFileSync(join(root, 'gate.json'), JSON.stringify(gate));
      const r = spawnSync(process.execPath, [PLANT, '--gate', join(root, 'gate.json'), '--out', root], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
      assert.notEqual(r.status, 0, JSON.stringify(gate));
      assert.match(r.stdout, /^REJECTED: /m);
      assert.equal(JSON.parse(readFileSync(join(root, 'verdict.json'), 'utf8')).accepted, false);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
