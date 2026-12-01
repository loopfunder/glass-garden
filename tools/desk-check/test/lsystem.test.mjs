import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  UNIT,
  SIN_Q1,
  stepDelta,
  validatePatternString,
  expandGenerations,
  traceTurtle,
  visualSignature,
  normalizedRulesKey,
  drawnShapeKey,
} from '../lib/lsystem.mjs';

test('fixed-point sine table has exact cardinal values and exact reflection symmetry for all 0..359 degrees', () => {
  assert.equal(SIN_Q1.length, 91);
  assert.deepEqual(stepDelta(0), [0, UNIT]);
  assert.deepEqual(stepDelta(90), [UNIT, 0]);
  assert.deepEqual(stepDelta(180), [0, -UNIT]);
  assert.deepEqual(stepDelta(270), [-UNIT, 0]);
  assert.deepEqual(stepDelta(30), [5000, 8660]);
  assert.deepEqual(stepDelta(60), [8660, 5000]);

  for (let d = 0; d < 360; d++) {
    const [dx, dy] = stepDelta(d);
    assert.ok(Number.isInteger(dx) && Number.isInteger(dy));
    const [mdx, mdy] = stepDelta((360 - d) % 360);
    assert.equal(mdx, dx === 0 ? 0 : -dx, `mirror dx at ${d}`);
    assert.equal(mdy, dy, `mirror dy at ${d}`);
    const [odx, ody] = stepDelta((d + 180) % 360);
    assert.equal(odx, dx === 0 ? 0 : -dx, `opposite dx at ${d}`);
    assert.equal(ody, dy === 0 ? 0 : -dy, `opposite dy at ${d}`);
  }
});

test('validatePatternString enforces alphabet, balance, depth and rejects empty brackets', () => {
  assert.equal(validatePatternString('axiom', 'F[+XL][-XP]G', 16), null);
  assert.match(validatePatternString('axiom', '', 16), /empty/);
  assert.match(validatePatternString('axiom', 'F'.repeat(17), 16), /max 16/);
  assert.match(validatePatternString('axiom', 'F[+Z]', 16), /unknown symbol/);
  assert.match(validatePatternString('axiom', 'F[]F', 16), /empty brackets/);
  assert.match(validatePatternString('axiom', 'F[+F', 16), /unclosed/);
  assert.match(validatePatternString('axiom', 'F+F]', 16), /unmatched/);
  assert.match(validatePatternString('axiom', '['.repeat(33) + 'F' + ']'.repeat(33), 100), /deeper/);
});

test('expandGenerations halts cleanly before allocating on exponential blowup', () => {
  const bomb = expandGenerations('F', { F: 'FFFFFFFFFFFF' }, 8, { maxSymbols: 20000 });
  assert.equal(bomb.ok, false);
  assert.equal(bomb.reason, 'budget');
  assert.equal(bomb.generation, 4); // 12^4 = 20736 > 20000
});

test('traceTurtle deduplicates retraced segments and counts exact forks and tips', () => {
  // Simple Y-fork: (0,0)->(0,1), then left and right branches of length 1
  const yFork = traceTurtle('F[-F][+F]', 30);
  assert.equal(yFork.ok, true);
  assert.equal(yFork.drawnSegments, 3);
  assert.equal(yFork.uniqueSegments, 3);
  assert.equal(yFork.branchPoints, 1); // (0,1) has degree 3
  assert.equal(yFork.tips, 2); // two branch tips, root (0,0) excluded

  // Straight stem with fake empty-motion bracket: F[+L]F is still just a stem!
  const fakeBranch = traceTurtle('F[+L]F', 30);
  assert.equal(fakeBranch.ok, true);
  assert.equal(fakeBranch.branchPoints, 0);
  assert.equal(fakeBranch.tips, 1);

  // Back-and-forth retracing: F++F at 90 deg returns to (0,0) over exact same edge
  const retrace = traceTurtle('F++F', 90);
  assert.equal(retrace.ok, true);
  assert.equal(retrace.drawnSegments, 2);
  assert.equal(retrace.uniqueSegments, 1);
  assert.equal(retrace.branchPoints, 0);
  assert.equal(retrace.tips, 1);
});

test('normalizedRulesKey equates variable renames, mirroring, leaf swaps, generation changes, inert vars and leaf-only wrappers', () => {
  const base = { axiom: 'X', rules: { X: 'F[+XL][-XP]FX', F: 'FF' }, angle: 25 };
  const renamed = { axiom: 'A', rules: { G: 'GG', A: 'G[+AL][-AP]GA' }, angle: 25 };
  const mirrored = { axiom: 'X', rules: { X: 'F[-XL][+XP]FX', F: 'FF' }, angle: 25 };
  const noLeaves = { axiom: 'X', rules: { X: 'F[+X][-X]FX', F: 'FF' }, angle: 25 };
  const cancelling = { axiom: 'X', rules: { X: 'F[+-+X][--+[-]X]FX', F: 'FF' }, angle: 25 };
  const leafWrapper = { axiom: 'X', rules: { X: 'F[+XA][-XB]FX', A: 'L', B: 'P', F: 'FF' }, angle: 25 };
  const diffAngle = { axiom: 'X', rules: { X: 'F[+XL][-XP]FX', F: 'FF' }, angle: 30 };

  const kBase = normalizedRulesKey(base);
  assert.equal(normalizedRulesKey(renamed), kBase);
  assert.equal(normalizedRulesKey(mirrored), kBase);
  assert.equal(normalizedRulesKey(noLeaves), kBase);
  assert.equal(normalizedRulesKey(cancelling), kBase);
  assert.equal(normalizedRulesKey(leafWrapper), kBase);
  assert.notEqual(normalizedRulesKey(diffAngle), kBase);
});

test('drawnShapeKey equates mirrored shapes, reordered branches, angle subdivision and leaf changes', () => {
  const t1 = traceTurtle('F[+F][-FF]F', 60);
  const tMirror = traceTurtle('F[-F][+FF]F', 60);
  const tReorder = traceTurtle('F[-FF][+F]F', 60);
  const tHalfAngle = traceTurtle('F[++F][--FF]F', 30);
  const tLeaves = traceTurtle('F[+FL][-FFP]FL', 60);
  const tDifferent = traceTurtle('F[+F][-F]FF', 60);

  const s1 = drawnShapeKey(t1);
  assert.equal(drawnShapeKey(tMirror), s1);
  assert.equal(drawnShapeKey(tReorder), s1);
  assert.equal(drawnShapeKey(tHalfAngle), s1);
  assert.equal(drawnShapeKey(tLeaves), s1);
  assert.notEqual(drawnShapeKey(tDifferent), s1);

  // visualSignature DOES distinguish leaves/blossoms from bare stems
  assert.notEqual(visualSignature(t1), visualSignature(tLeaves));
});
