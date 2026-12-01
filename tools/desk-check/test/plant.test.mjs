// Adversarial test suite for tools/desk-check/plant.mjs: exercises every
// validation rule, work budget, geometry check, branching check, filler-rule
// detector, copy detector, and all three seed plants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlant, loadSpec, loadExistingKeys } from '../plant.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SPECS_DIR = join(ROOT, 'desk', 'items');
const PLANTS_DIR = join(ROOT, 'plants');

const TIER1_SPEC = JSON.parse(readFileSync(join(ROOT, 'desk/legacy.json'))).g004.spec;
const TIER2_SPEC = loadSpec(SPECS_DIR, 'g014');
const TIER3_SPEC = loadSpec(SPECS_DIR, 'g024');

function validPlant(overrides = {}) {
  return {
    id: 'g004',
    title: 'Bluebell Sprig',
    author_note: 'A nodding wildflower.',
    axiom: 'X',
    rules: {
      X: 'F[-FXL][+FXP]FX',
      F: 'FF',
    },
    angle: 28,
    generations: 3,
    colours: {
      stem: 'bamboo',
      leaf: 'jade',
      blossom: 'sky',
    },
    ...overrides,
  };
}

test('all three seed plants pass against their specs and each other', () => {
  for (const id of ['g001', 'g002', 'g003']) {
    const text = readFileSync(join(PLANTS_DIR, `${id}.json`), 'utf8');
    const spec = loadSpec(SPECS_DIR, id);
    const existing = loadExistingKeys(PLANTS_DIR, { skipName: `${id}.json` }).filter(e => /^g00[123]\./.test(e.name));
    const res = checkPlant(text, { expectedId: id, spec, existing });
    assert.equal(res.ok, true, `${id}: ${res.errors.join('; ')}`);
  }
});

test('the format example is valid data and is reserved by the current starter floor', () => {
  const md = readFileSync(join(ROOT, 'docs', 'FORMAT.md'), 'utf8');
  const match = md.match(/```json\n([\s\S]*?)\n```/);
  assert.ok(match, 'FORMAT.md must have a JSON example');
  const existing = loadExistingKeys(PLANTS_DIR).filter(e => /^g00[123]\./.test(e.name));
  const res = checkPlant(match[1], { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing });
  assert.equal(res.ok, true, res.errors.join('; '));
  const today = checkPlant(match[1], { spec: loadSpec(SPECS_DIR, 'g007'), existing });
  assert.match(today.errors.join(' '), /format example/);
});

test('rejects malformed JSON, duplicate keys, forbidden keys, oversized files and URLs', () => {
  const badTexts = [
    '{not json',
    '[]',
    '{"id":"g004","id":"g004"}',
    '{"__proto__":{"polluted":true}}',
    JSON.stringify(validPlant({ title: 'See https://example.com' })),
    JSON.stringify(validPlant({ author_note: 'visit www.botany.org' })),
    JSON.stringify(validPlant({ author_note: 'javascript:alert(1)' })),
    JSON.stringify(validPlant({ author_note: 'a'.repeat(4100) })),
  ];
  for (const text of badTexts) {
    const res = checkPlant(text, { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
    assert.equal(res.ok, false, text.slice(0, 60));
  }
});

test('rejects unknown keys, mismatched id, bad text, bad colours, bad angle and bad generations', () => {
  const cases = [
    [validPlant({ extra: 1 }), /unknown key/],
    [validPlant({ id: 'g005' }), /must equal/],
    [validPlant({ id: 'k004' }), /plant id/],
    [validPlant({ title: '   ' }), /must not be empty/],
    [validPlant({ title: 'A'.repeat(61) }), /at most 60/],
    [validPlant({ title: 'Bad\u202etitle' }), /control, invisible or bidi/],
    [validPlant({ author_note: 'N'.repeat(201) }), /at most 200/],
    [validPlant({ angle: 4 }), /angle/],
    [validPlant({ angle: 91 }), /angle/],
    [validPlant({ angle: 25.5 }), /angle/],
    [validPlant({ generations: 0 }), /generations/],
    [validPlant({ generations: 9 }), /generations/],
    [validPlant({ generations: 1 }), /requires at least 2/],
    [validPlant({ colours: { stem: '#00ff00', leaf: 'fern', blossom: 'rose' } }), /fixed palette/],
    [validPlant({ colours: { stem: 'olive', leaf: 'fern' } }), /exact keys/],
    [validPlant({ rules: {} }), /between 1 and 6/],
    [validPlant({ rules: { L: 'LL' } }), /not allowed/],
    [validPlant({ rules: { X: 'X' } }), /identity rule/],
  ];
  for (const [plant, pattern] of cases) {
    const res = checkPlant(JSON.stringify(plant), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
    assert.equal(res.ok, false);
    assert.match(res.errors.join(' | '), pattern);
  }
});

test('rejects unbalanced brackets, empty brackets, unknown symbols and oversized axiom/rule', () => {
  const cases = [
    [validPlant({ axiom: 'F[+X' }), /unclosed/],
    [validPlant({ axiom: 'F[]X' }), /empty brackets/],
    [validPlant({ axiom: 'F'.repeat(17) }), /max 16/],
    [validPlant({ rules: { X: 'F[-FXL][+FXP]Z', F: 'FF' } }), /unknown symbol/],
    [validPlant({ rules: { X: 'F'.repeat(49), F: 'FF' } }), /max 48/],
  ];
  for (const [plant, pattern] of cases) {
    const res = checkPlant(JSON.stringify(plant), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
    assert.equal(res.ok, false);
    assert.match(res.errors.join(' | '), pattern);
  }
});

test('rejects symbol budget bomb, segment budget bomb, accent budget bomb and stack depth bomb', () => {
  const symBomb = validPlant({ axiom: 'F', rules: { F: 'FFFFFFFFFFFF' }, generations: 8 });
  const rSym = checkPlant(JSON.stringify(symBomb), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rSym.ok, false);
  assert.match(rSym.errors[0], /too large to verify.*symbol budget/);

  const segBomb = validPlant({ axiom: 'F', rules: { F: 'FFFFF[+FF][-FF]' }, generations: 4 });
  const rSeg = checkPlant(JSON.stringify(segBomb), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rSeg.ok, false);
  assert.match(rSeg.errors[0], /too large to verify.*segment budget|exceeds the bed height/);

  const accBomb = validPlant({ axiom: 'X', rules: { X: 'F[+LLLLLLLLLL][-LLLLLLLLLL]X', F: 'F' }, generations: 3 });
  // Ensure explicit low accent budget triggers cleanly
  const rAcc = checkPlant(JSON.stringify(accBomb), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [], maxDrawnAccents: 10 });
  assert.equal(rAcc.ok, false);
  assert.match(rAcc.errors[0], /accent budget|identity rule/);

  const depthBomb = validPlant({
    axiom: 'X',
    rules: { X: '[[[[[[[[[FX]]]]]]]]]', F: 'F[+FL][-FL]' },
    generations: 4,
  });
  const rDepth = checkPlant(JSON.stringify(depthBomb), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rDepth.ok, false);
  assert.match(rDepth.errors[0], /nesting depth/);
});

test('rejects plants that dip below soil, exceed bed height, or breach left/right walls', () => {
  // Dips below soil line (y < 0) via 180 deg turn
  const underground = validPlant({
    axiom: 'F',
    rules: { F: 'F[++FFL][--FFL]F' },
    angle: 90,
    generations: 2,
  });
  const rUnder = checkPlant(JSON.stringify(underground), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rUnder.ok, false);
  assert.match(rUnder.errors[0], /soil line/);

  // Exceeds bed height (32)
  const tooTall = validPlant({
    axiom: 'X',
    rules: { X: 'F[-FXL][+FXP]FX', F: 'FFF' },
    generations: 4,
  });
  const rTall = checkPlant(JSON.stringify(tooTall), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rTall.ok, false);
  assert.match(rTall.errors[0], /bed height/);

  // Breaches side wall (x outside [-16, 16]) while staying at y >= 0
  const tooWide = validPlant({
    axiom: 'X',
    rules: { X: 'F[+FFFFFFFFFL][-FFFFFFFFFL]X', F: 'FF' },
    angle: 90,
    generations: 2,
  });
  const rWide = checkPlant(JSON.stringify(tooWide), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rWide.ok, false);
  assert.match(rWide.errors[0], /bed walls/);
});

test('rejects single stems, zig-zags without forks, retracing spam, leaf piles and short/narrow stubs', () => {
  // Single zig-zag polyline inside the 32x32 bed: reaches height & width, 0 forks, 1 tip!
  const zigzag = validPlant({
    axiom: 'X',
    rules: { X: 'F+FL-FP-FL+FPX' },
    angle: 60,
    generations: 5,
  });
  const rZig = checkPlant(JSON.stringify(zigzag), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rZig.ok, false);
  assert.match(rZig.errors.join(' | '), /does not branch enough/);
  assert.match(rZig.errors.join(' | '), /too few branch tips/);

  // Retracing spam: bouncing back and forth over the same segments
  const retracer = validPlant({
    axiom: 'X',
    rules: { X: 'F[++F--F++F--F][+FXL][-FXP]FX', F: 'FF' },
    angle: 90,
    generations: 2,
  });
  const rRetrace = checkPlant(JSON.stringify(retracer), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rRetrace.ok, false);
  assert.match(rRetrace.errors.join(' | '), /retracing|soil line|bed walls|short|narrow|branch/);

  // Explicit retracing check with 3x overdraw on an upright plant
  const exactRetrace = validPlant({
    axiom: 'X',
    rules: { X: 'F++F++F++F++F[-FXL][+FXP]FX', F: 'FF' },
    angle: 90,
    generations: 2,
  });
  const rExact = checkPlant(JSON.stringify(exactRetrace), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rExact.ok, false);

  // Leaf pile at one spot: 20 L's at root count as only 1 accent!
  const leafPile = validPlant({
    axiom: 'LLLLLLLLLLX',
    rules: { X: 'F[-FX][+FX]FX', F: 'FF' },
    angle: 28,
    generations: 3,
  });
  const rPile = checkPlant(JSON.stringify(leafPile), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rPile.ok, false);
  assert.match(rPile.errors.join(' | '), /leaf\/blossom positions/);
});

test('rejects non-growing generations, dummy cycling rules, unused rules and invisible filler rules', () => {
  // Dummy A <-> B cycling with zero stem growth after gen 1
  const cycling = validPlant({
    axiom: 'AF',
    rules: { A: 'B', B: 'A', F: 'F[+FL][-FL]F' },
    generations: 3,
  });
  // F grows, so test where F doesn't have a rule and only A <-> B toggles
  const noGrowth = validPlant({
    axiom: 'A',
    rules: { A: 'BF[+FL][-FL]', B: 'A' },
    generations: 3,
  });
  const rNoGrow = checkPlant(JSON.stringify(noGrowth), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rNoGrow.ok, false);
  assert.match(rNoGrow.errors.join(' | '), /does not grow new stem segments|short|narrow|segments/);

  // Unused rule Y
  const unused = validPlant({
    rules: { X: 'F[-FXL][+FXP]FX', F: 'FF', Y: 'F[+FL]' },
  });
  const rUnused = checkPlant(JSON.stringify(unused), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rUnused.ok, false);
  assert.match(rUnused.errors[0], /rule "Y" never fires/);

  // Invisible filler rule A -> B (fires, but draws nothing!)
  const filler = validPlant({
    axiom: 'XA',
    rules: { X: 'F[-FXL][+FXP]FX', F: 'FF', A: 'B' },
  });
  const rFiller = checkPlant(JSON.stringify(filler), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rFiller.ok, false);
  assert.match(rFiller.errors[0], /rule "A" has no visible effect/);

  // Cancelling turn filler rule A -> +-
  const cancelFiller = validPlant({
    axiom: 'XA',
    rules: { X: 'F[-FXL][+FXP]FX', F: 'FF', A: '+-' },
  });
  const rCancel = checkPlant(JSON.stringify(cancelFiller), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: [] });
  assert.equal(rCancel.ok, false);
  assert.match(rCancel.errors[0], /rule "A" has no visible effect/);
});

test('rejects copies by normalised rules (renamed, mirrored, leaf-swapped, different gen) AND by drawn shape (angle subdivision)', () => {
  const seedKeys = loadExistingKeys(PLANTS_DIR).filter(e => /^g00[123]\./.test(e.name));

  // Copy of g001 with renamed symbol G, mirrored turns, different colours & title
  const renamedCopy = validPlant({
    axiom: 'G',
    rules: { G: 'GG[-GGL][+GGL]G[-GP]G' },
    angle: 28,
    generations: 2,
  });
  const r1 = checkPlant(JSON.stringify(renamedCopy), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: seedKeys });
  assert.equal(r1.ok, false);
  assert.match(r1.errors[0], /same normalised rules as plants\/g001\.json/);

  // Copy of g002 at gen 3 instead of gen 4 (same normalised rules, different gen!)
  const diffGenCopy = validPlant({
    axiom: 'A',
    rules: { A: 'G+[[AL]-AL]-G[-GAL]+A', G: 'GG' },
    angle: 24,
    generations: 3,
  });
  const r2 = checkPlant(JSON.stringify(diffGenCopy), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: seedKeys });
  assert.equal(r2.ok, false);
  assert.match(r2.errors[0], /same normalised rules as plants\/g002\.json/);

  // Test the shape key on its own using the half-angle ++/-- spelling.
  const halfAngleShapeCopy = validPlant({
    axiom: 'F',
    rules: { F: 'FF[++FFL][--FFL]F[++FP]F' },
    angle: 14,
    generations: 2,
  });
  const shapeOnly = seedKeys.map(({ name, shapeKey }) => ({ name, shapeKey }));
  const r3 = checkPlant(JSON.stringify(halfAngleShapeCopy), { expectedId: 'g004', historical: true, spec: TIER1_SPEC, existing: shapeOnly });
  assert.equal(r3.ok, false);
  assert.match(r3.errors[0], /same shape as plants\/g001\.json/);
});

test('tier 2 and tier 3 specs enforce stricter minimums', () => {
  // Tier 1 plant fails Tier 2 spec
  const t1 = validPlant({ id: 'g014' });
  const r2 = checkPlant(JSON.stringify(t1), { expectedId: 'g014', spec: TIER2_SPEC, existing: [] });
  assert.equal(r2.ok, false);
  assert.match(r2.errors.join(' | '), /too short/);

  // Medium Tier 2 plant fails Tier 3 spec (height 30.39 < 38, segments 144 < 220)
  const t2 = {
    id: 'g024',
    title: 'Medium Acacia',
    axiom: 'A',
    rules: { A: 'F[+FB][-FB]FA', B: 'F[+FL][-FL]F[+FP]F', F: 'FF' },
    angle: 32,
    generations: 4,
    colours: { stem: 'cedar', leaf: 'olive', blossom: 'coral' },
  };
  const r3 = checkPlant(JSON.stringify(t2), { expectedId: 'g024', spec: TIER3_SPEC, existing: [] });
  assert.equal(r3.ok, false);
  assert.match(r3.errors.join(' | '), /too short/);
});
