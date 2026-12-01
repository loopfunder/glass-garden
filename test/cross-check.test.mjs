// Independent cross-check test (SPEC item 7).
//
// Implements a deliberately separate, plain brute-force reference version of
// the L-system expander, fixed-point turtle, undirected graph fork/tip counter,
// bed-bounds verifier, and copy-equivalence check directly from docs/FORMAT.md,
// and compares it against BOTH tools/desk-check/plant.mjs AND src/engine.js on:
//   - all seed plants in plants/
//   - 400 deterministically generated random L-system plants covering accepted
//     and rejected cases
//   - hand-made adversarial cases for every rejection rule.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { checkPlant, loadSpec } from '../tools/desk-check/plant.mjs';
import { UNIT, SIN_Q1, normalizedRulesKey, drawnShapeKey } from '../tools/desk-check/lib/lsystem.mjs';
import { buildAllGenerations } from '../src/engine.js';

// --- Independent reference implementation (deliberately simple & brute-force) ---

function refStepDelta(deg) {
  const d = ((deg % 360) + 360) % 360;
  // Independently compute from Math.sin in first quadrant and mirror by symmetry.
  const q1 = (a) => Math.round(Math.sin((a * Math.PI) / 180) * 10000);
  if (d <= 90) return [q1(d), q1(90 - d)];
  if (d <= 180) return [q1(180 - d), -q1(d - 90)];
  if (d <= 270) return [-q1(d - 180), -q1(270 - d)];
  return [-q1(360 - d), q1(d - 270)];
}

function refExpand(axiom, rules, generations, maxSymbols = 20000) {
  const out = [axiom];
  let cur = axiom;
  for (let g = 1; g <= generations; g++) {
    let next = '';
    for (const ch of cur) {
      const piece = Object.hasOwn(rules, ch) ? rules[ch] : ch;
      if (next.length + piece.length > maxSymbols) return { ok: false, reason: 'budget', generation: g };
      next += piece;
    }
    cur = next;
    out.push(cur);
  }
  return { ok: true, strings: out };
}

function refTrace(str, angle, { maxStack = 32, maxSegs = 4000, maxAccs = 4000 } = {}) {
  let x = 0;
  let y = 0;
  let h = 0;
  const stack = [];
  let drawnSegments = 0;
  let drawnAccents = 0;
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;

  // Store edges as a plain array and deduplicate with brute-force linear scan
  // (for small/medium graphs) or sorted array, completely differently from Set+Map.
  const rawEdges = [];
  const rawAccents = [];
  const rawTypedAccents = [];

  for (const ch of str) {
    if (ch === 'F' || ch === 'G') {
      drawnSegments++;
      if (drawnSegments > maxSegs) return { ok: false, reason: 'segments_budget' };
      const [dx, dy] = refStepDelta(h);
      const nx = x + dx;
      const ny = y + dy;
      const e = (x < nx || (x === nx && y < ny))
        ? [x, y, nx, ny]
        : [nx, ny, x, y];
      rawEdges.push(e);
      x = nx;
      y = ny;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    } else if (ch === '+') {
      h = (h + angle) % 360;
    } else if (ch === '-') {
      h = (h - angle + 360) % 360;
    } else if (ch === '[') {
      if (stack.length >= maxStack) return { ok: false, reason: 'stack_depth' };
      stack.push({ x, y, h });
    } else if (ch === ']') {
      if (stack.length === 0) return { ok: false, reason: 'unbalanced' };
      ({ x, y, h } = stack.pop());
    } else if (ch === 'L' || ch === 'P') {
      drawnAccents++;
      if (drawnAccents > maxAccs) return { ok: false, reason: 'accents_budget' };
      rawAccents.push(`${x},${y}`);
      rawTypedAccents.push(`${ch},${x},${y},${h}`);
    }
  }
  if (stack.length !== 0) return { ok: false, reason: 'unbalanced' };

  // Deduplicate edges by sorting tuples
  rawEdges.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
  const edges = [];
  for (const e of rawEdges) {
    const prev = edges[edges.length - 1];
    if (!prev || prev[0] !== e[0] || prev[1] !== e[1] || prev[2] !== e[2] || prev[3] !== e[3]) {
      edges.push(e);
    }
  }

  // Compute vertex degrees by counting incident deduplicated edges
  const degrees = Object.create(null);
  for (const [x1, y1, x2, y2] of edges) {
    const u = `${x1},${y1}`;
    const v = `${x2},${y2}`;
    degrees[u] = (degrees[u] ?? 0) + 1;
    degrees[v] = (degrees[v] ?? 0) + 1;
  }
  let branchPoints = 0;
  let tips = 0;
  for (const [node, deg] of Object.entries(degrees)) {
    if (deg >= 3) branchPoints++;
    if (deg === 1 && node !== '0,0') tips++;
  }

  const uniqueAccents = new Set(rawAccents).size;
  const visualKey = edges.map((e) => e.join(',')).join('|') + '#' + [...new Set(rawTypedAccents)].sort().join('|');

  return {
    ok: true,
    drawnSegments,
    uniqueSegments: edges.length,
    uniqueAccents,
    branchPoints,
    tips,
    minX,
    maxX,
    minY,
    maxY,
    edges,
    visualKey,
  };
}

function refJudge(plant, spec) {
  if (plant.generations < spec.min_generations) return false;
  if (Object.keys(plant.rules).length < spec.min_rules) return false;
  const exp = refExpand(plant.axiom, plant.rules, plant.generations);
  if (!exp.ok) return false;

  // Every rule must fire at least once during expansion
  for (const k of Object.keys(plant.rules)) {
    let fired = false;
    for (let g = 0; g < plant.generations; g++) {
      if (exp.strings[g].includes(k)) { fired = true; break; }
    }
    if (!fired) return false;
  }

  const halfW = spec.bed_width * (UNIT / 2);
  const maxH = spec.bed_height * UNIT;
  const traces = [];
  for (let g = 0; g <= plant.generations; g++) {
    const tr = refTrace(exp.strings[g], plant.angle);
    if (!tr.ok) return false;
    if (tr.minY < 0 || tr.maxY > maxH || tr.minX < -halfW || tr.maxX > halfW) return false;
    if (g > 0 && tr.uniqueSegments <= traces[g - 1].uniqueSegments) return false;
    traces.push(tr);
  }

  const fin = traces[plant.generations];
  if (fin.maxY < spec.min_height * UNIT) return false;
  if (fin.maxX - fin.minX < spec.min_width * UNIT) return false;
  if (fin.uniqueSegments < spec.min_segments) return false;
  if (fin.uniqueSegments > 0 && fin.drawnSegments > 2 * fin.uniqueSegments) return false;
  if (fin.branchPoints < spec.min_branch_points) return false;
  if (fin.tips < spec.min_tips) return false;
  if (fin.uniqueAccents < spec.min_accents) return false;

  // Every rule must visibly matter
  for (const k of Object.keys(plant.rules)) {
    const reduced = { ...plant.rules };
    delete reduced[k];
    const rexp = refExpand(plant.axiom, reduced, plant.generations);
    if (!rexp.ok) continue;
    const rtr = refTrace(rexp.strings[plant.generations], plant.angle);
    if (!rtr.ok) continue;
    if (rtr.visualKey === fin.visualKey) return false;
  }

  return true;
}

// Deterministic PRNG for reproducible fuzzing.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function randomPlant(rand) {
  const twoRules = rand() < 0.65;
  const angle = 15 + Math.floor(rand() * 55); // 15..69
  const generations = 2 + Math.floor(rand() * 3); // 2..4

  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const branchPiece = (sym) => {
    const dir = rand() < 0.5 ? '+' : '-';
    const body = pick([
      `${dir}F${sym}L`,
      `${dir}F${sym}P`,
      `${dir}${dir}F${sym}L`,
      `${dir}FL`,
      `${dir}FFP`,
      `${dir}${sym}F`,
    ]);
    return `[${body}]`;
  };

  let axiom, rules;
  if (twoRules) {
    axiom = pick(['X', 'FX', 'F']);
    const xRhs = `F${branchPiece('X')}${rand() < 0.8 ? branchPiece('X') : ''}${pick(['FX', 'X', 'F', '+X'])}`;
    const fRhs = pick(['FF', 'FG', 'F[+FL]', 'F[-FP]F']);
    rules = { X: xRhs, F: fRhs };
    if (rand() < 0.15) rules.Y = 'F[+FL]'; // occasionally inject unused rule
    if (rand() < 0.12) { axiom = `${axiom}A`; rules.A = 'B'; } // occasionally inject filler rule
  } else {
    axiom = 'F';
    const fRhs = `${pick(['F', 'FF'])}${branchPiece('F')}${rand() < 0.7 ? branchPiece('F') : ''}${pick(['F', 'FL', 'FP', '+F'])}`;
    rules = { F: fRhs };
  }

  return {
    id: 'g004',
    title: 'Random Test Plant',
    axiom,
    rules,
    angle,
    generations,
    colours: { stem: 'olive', leaf: 'fern', blossom: 'rose' },
  };
}

test('reference trig table matches SIN_Q1 for all 91 first-quadrant degrees', () => {
  for (let d = 0; d <= 90; d++) {
    assert.equal(SIN_Q1[d], Math.round(Math.sin((d * Math.PI) / 180) * 10000), `deg ${d}`);
  }
});

test('every seed plant agrees across checker, reference implementation, and browser src/engine.js', () => {
  const plantsDir = new URL('../plants/', import.meta.url);
  const specsDir = new URL('../desk/items/', import.meta.url);
  const names = readdirSync(plantsDir).filter((n) => /^g[0-9]{3}\.json$/.test(n)).sort();
  assert.ok(names.length >= 3);

  for (const name of names) {
    const id = name.replace(/\.json$/, '');
    const text = readFileSync(new URL(name, plantsDir), 'utf8');
    const plant = JSON.parse(text);
    const spec = loadSpec(specsDir.pathname, id);

    const got = checkPlant(text, { expectedId: id, spec, existing: [] });
    const expected = refJudge(plant, spec);
    assert.equal(got.ok, true, `${name}: ${got.errors.join('; ')}`);
    assert.equal(expected, true, `${name}: reference should accept`);

    const siteFrames = buildAllGenerations(plant);
    assert.equal(siteFrames.length, plant.generations + 1);
    const fin = siteFrames[plant.generations];
    assert.equal(fin.uniqueSegments, got.stats.unique_segments, `${name} segments`);
    assert.equal(fin.branchPoints, got.stats.branch_points, `${name} forks`);
    assert.equal(fin.tips, got.stats.tips, `${name} tips`);
    assert.equal(fin.widthUnits, got.stats.width, `${name} width`);
    assert.equal(fin.heightUnits, got.stats.height, `${name} height`);
  }
});

test('checker and independent reference agree on 400 generated random L-systems (accepted and rejected)', () => {
  const rand = rng(20261201);
  const smallSpec = {
    bed_width: 32,
    bed_height: 32,
    min_height: 6,
    min_width: 4,
    min_segments: 12,
    min_branch_points: 2,
    min_tips: 3,
    min_generations: 2,
    min_rules: 1,
    min_accents: 2,
  };

  let accepted = 0;
  let rejected = 0;
  const total = 400;

  for (let i = 0; i < total; i++) {
    const plant = randomPlant(rand);
    const text = JSON.stringify(plant);
    const got = checkPlant(text, { expectedId: 'g004', spec: smallSpec, existing: [] });
    const expected = refJudge(plant, smallSpec);
    assert.equal(
      got.ok,
      expected,
      `case ${i} mismatch: checker=${got.ok} (${got.errors.join('; ')}) ref=${expected} plant=${text}`,
    );
    if (got.ok) {
      accepted++;
      // Also cross-check browser src/engine.js on every accepted plant!
      const frames = buildAllGenerations(plant);
      const fin = frames[plant.generations];
      assert.equal(fin.uniqueSegments, got.stats.unique_segments, `case ${i} site segments`);
      assert.equal(fin.branchPoints, got.stats.branch_points, `case ${i} site forks`);
      assert.equal(fin.tips, got.stats.tips, `case ${i} site tips`);
      assert.equal(fin.heightUnits, got.stats.height, `case ${i} site height`);
      assert.equal(fin.widthUnits, got.stats.width, `case ${i} site width`);
    } else {
      rejected++;
    }
  }

  // Must exercise both outcomes substantially so the comparison is meaningful.
  assert.ok(accepted >= 60, `only ${accepted} accepted cases out of ${total}`);
  assert.ok(rejected >= 100, `only ${rejected} rejected cases out of ${total}`);
});

test('hand-made adversarial cases for every rejection rule agree between checker and reference', () => {
  const spec = {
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
  };
  const mk = (patch) => ({
    id: 'g004',
    title: 'Adversarial Case',
    axiom: 'X',
    rules: { X: 'F[-FXL][+FXP]FX', F: 'FF' },
    angle: 28,
    generations: 3,
    colours: { stem: 'olive', leaf: 'fern', blossom: 'rose' },
    ...patch,
  });

  const adversarial = [
    ['below min_generations', mk({ generations: 1 })],
    ['symbol budget blowup', mk({ axiom: 'F', rules: { F: 'FFFFFFFFFFFF' }, generations: 8 })],
    ['soil line dip', mk({ axiom: 'F', rules: { F: 'F[++FFL][--FFL]F' }, angle: 90, generations: 2 })],
    ['bed height overflow', mk({ rules: { X: 'F[-FXL][+FXP]FX', F: 'FFF' }, generations: 4 })],
    ['bed wall overflow', mk({ axiom: 'F', rules: { F: 'F[+FFFFL][-FFFFL]F' }, angle: 80, generations: 2 })],
    ['single zig-zag stem (0 forks)', mk({ axiom: 'F', rules: { F: 'F+FL-FP' }, angle: 45, generations: 4 })],
    ['leaf pile at origin', mk({ axiom: 'LLLLLLLLLLX', rules: { X: 'F[-FX][+FX]FX', F: 'FF' } })],
    ['unused rule', mk({ rules: { X: 'F[-FXL][+FXP]FX', F: 'FF', Y: 'F[+FL]' } })],
    ['invisible filler rule', mk({ axiom: 'XA', rules: { X: 'F[-FXL][+FXP]FX', F: 'FF', A: 'B' } })],
    ['too short', mk({ axiom: 'F', rules: { F: 'F[+FL][-FP]' }, angle: 35, generations: 2 })],
    ['non-growing generation', mk({ axiom: 'A', rules: { A: 'BF[+FL][-FL]', B: 'A' }, generations: 3 })],
    ['overdraw spam', mk({ axiom: 'X', rules: { X: 'F[+FXL][-FXP]F++F++F++F++F++F', F: 'FF' }, angle: 90, generations: 2 })],
  ];

  for (const [label, plant] of adversarial) {
    const got = checkPlant(JSON.stringify(plant), { expectedId: 'g004', spec, existing: [] });
    const expected = refJudge(plant, spec);
    assert.equal(got.ok, false, `checker should reject: ${label}`);
    assert.equal(expected, false, `reference should reject: ${label}`);
  }

  // Symmetry copy equivalence cross-check: brute-force mirror of segments must match drawnShapeKey
  const base = mk({});
  const mirror = mk({ rules: { X: 'F[+FXL][-FXP]FX', F: 'FF' } });
  assert.equal(normalizedRulesKey(base), normalizedRulesKey(mirror));
  const tBase = refTrace(refExpand(base.axiom, base.rules, base.generations).strings[base.generations], base.angle);
  const tMirror = refTrace(refExpand(mirror.axiom, mirror.rules, mirror.generations).strings[mirror.generations], mirror.angle);
  assert.equal(
    drawnShapeKey({ segments: tBase.edges.map(([x1, y1, x2, y2]) => ({ x1, y1, x2, y2 })) }),
    drawnShapeKey({ segments: tMirror.edges.map(([x1, y1, x2, y2]) => ({ x1, y1, x2, y2 })) }),
  );
});
