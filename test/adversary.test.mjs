// Reference model written from FORMAT.md. It expands by symbol ancestry,
// calculates its own trig table, and compares complete coordinate tuples.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { checkPlant, loadExistingKeys, parsePlantData } from '../tools/desk-check/plant.mjs';
import { drawnShapeKey, expandGenerations, normalizedRulesKey, stepDelta, traceTurtle } from '../tools/desk-check/lib/lsystem.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
// Fixed original floor for the independent original-format oracle.
const tierOne = read('desk/legacy.json').g004.spec;
const witness = {
  id: 'g004', title: 'Bluebell Sprig', axiom: 'X', rules: { X: 'F[-FXL][+FXP]FX', F: 'FF' },
  angle: 28, generations: 3, colours: { stem: 'bamboo', leaf: 'jade', blossom: 'sky' },
};
const seeds = ['g001', 'g002', 'g003'].map((id) => read(`plants/${id}.json`));
const roomy = {
  bed_width: 120, bed_height: 120, min_height: 1, min_width: 1, min_segments: 1,
  min_branch_points: 1, min_tips: 2, min_generations: 1, min_rules: 1, min_accents: 0,
};
const evaluate = (plant, overrides) => checkPlant(JSON.stringify(plant), {
  historical: true, expectedId: plant.id, spec: tierOne, ...overrides,
});

function referenceExpansion(plant, omitted, ceiling) {
  const fired = new Set();
  const frames = [];
  for (let age = 0; age <= plant.generations; age++) {
    const frame = [];
    function visit(symbol, time) {
      const rule = symbol === omitted ? undefined : plant.rules[symbol];
      if (!time || rule === undefined) {
        if (frame.length === ceiling) return false;
        frame.push(symbol);
        return true;
      }
      fired.add(symbol);
      return [...rule].every((child) => visit(child, time - 1));
    }
    if (![...plant.axiom].every((symbol) => visit(symbol, age))) return null;
    frames.push(frame);
  }
  return { frames, fired };
}

function referenceTrace(symbols, angle, segmentsLimit = 4000, accentsLimit = 4000) {
  const trail = [];
  const vertices = [[0, 0]];
  const decorations = [];
  let draws = 0;
  let position = [0, 0];
  let turns = 0;
  let between = [];
  for (const symbol of symbols) {
    switch (symbol) {
      case '[':
        between.push([position, turns]);
        if (between.length > 32) return null;
        break;
      case ']':
        [position, turns] = between.pop();
        break;
      case '+': turns++; break;
      case '-': turns--; break;
      case 'G':
      case 'F': {
        if (++draws > segmentsLimit) return null;
        const radians = (turns * angle % 360) * (Math.PI / 180);
        const next = [
          position[0] + Math.round(10000 * Math.sin(radians)),
          position[1] + Math.round(10000 * Math.cos(radians)),
        ];
        trail.push([position.join(), next.join()].sort().join(';'));
        vertices.push(next);
        position = next;
        break;
      }
      case 'L':
      case 'P': {
        if (decorations.length === accentsLimit) return null;
        const heading = ((turns * angle % 360) + 360) % 360;
        decorations.push([symbol, ...position, symbol === 'L' ? heading : 0]);
        break;
      }
    }
  }
  const strokes = [...new Set(trail)].sort();
  const degree = new Map();
  for (const edge of strokes) {
    for (const point of edge.split(';')) degree.set(point, (degree.get(point) ?? 0) + 1);
  }
  const xs = vertices.map(([x]) => x);
  const ys = vertices.map(([, y]) => y);
  return {
    draws, strokes,
    accents: new Set(decorations.map(([, x, y]) => `${x},${y}`)).size,
    decorationKeys: [...new Set(decorations.map((d) => d.join()))].sort(),
    left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys),
    tips: [...degree].filter(([point, count]) => point !== '0,0' && count === 1).length,
    forks: [...degree.values()].filter((count) => count >= 3).length,
  };
}

function referenceShape(trace) {
  return [1, -1].map((direction) => trace.strokes.map((edge) => edge.split(';').map((vertex) => {
    const [x, y] = vertex.split(',').map(Number);
    return `${direction === 1 ? x - trace.left : trace.right - x},${y - trace.bottom}`;
  }).sort().join(';')).sort().join('|')).sort()[0];
}

function referenceVerdict(plant, spec, maxSymbols, maxDraws, maxAccents, existingShapes) {
  if (plant.generations < spec.min_generations || Object.keys(plant.rules).length < spec.min_rules) return false;
  const growth = referenceExpansion(plant, null, maxSymbols);
  if (!growth || Object.keys(plant.rules).some((key) => !growth.fired.has(key))) return false;
  let previous;
  for (const frame of growth.frames) {
    const t = referenceTrace(frame, plant.angle, maxDraws, maxAccents);
    if (!t || t.bottom < 0 || t.top > spec.bed_height * 10000 ||
        t.left < -spec.bed_width * 5000 || t.right > spec.bed_width * 5000 ||
        (previous && t.strokes.length <= previous.strokes.length)) return false;
    previous = t;
  }
  const final = previous;
  if (final.top < spec.min_height * 10000 || final.right - final.left < spec.min_width * 10000 ||
      final.strokes.length < spec.min_segments || final.draws > 2 * final.strokes.length ||
      final.forks < spec.min_branch_points || final.tips < spec.min_tips ||
      final.accents < spec.min_accents) return false;
  for (const key of Object.keys(plant.rules)) {
    const reduced = referenceExpansion(plant, key, maxSymbols);
    const counterfactual = reduced && referenceTrace(reduced.frames.at(-1), plant.angle, maxSymbols, maxAccents);
    if (!counterfactual ||
        (counterfactual.strokes.join('|') === final.strokes.join('|') &&
         counterfactual.decorationKeys.join('|') === final.decorationKeys.join('|'))) return false;
  }
  return !existingShapes.has(referenceShape(final));
}

test('independent ancestry and coordinate model agrees with 1,250 generated judgments', (t) => {
  let state = 0x6ab239df;
  const pick = (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 10) % n;
  };
  const actualSeeds = loadExistingKeys(join(root, 'plants')).filter(entry => seeds.some(seed => entry.name === seed.id + '.json'));
  const shapeOnly = actualSeeds.map(({ name, shapeKey, grammar, growth }) => ({ name, shapeKey, grammar, growth }));
  function shapeAtAge(seed, generations) {
    const growth = referenceExpansion({ ...seed, generations }, null, 20000);
    const trace = growth && referenceTrace(growth.frames.at(-1), seed.angle);
    return trace && referenceShape(trace);
  }
  const publishedShapes = seeds.map((seed) => shapeAtAge(seed, seed.generations));
  const expectedByAge = new Map([1, 2, 3, 4].map((age) => [
    age, new Set([...publishedShapes, ...seeds.map((seed) => shapeAtAge(seed, age))]),
  ]));
  let accepted = 0;
  let rejected = 0;
  for (let i = 0; i < 1250; i++) {
    const plant = {
      ...witness,
      axiom: ['X', 'FX', 'X', 'XA', 'F[+A]X'][pick(5)],
      angle: 5 + pick(86),
      generations: 1 + pick(4),
      rules: {
        X: `F[${'-'.repeat(1 + pick(2))}${'F'.repeat(1 + pick(3))}X${pick(2) ? 'L' : ''}][+FX${pick(2) ? 'P' : ''}]FX`,
        F: ['FF', 'FG', 'F[+F]F', 'F[-L]'][pick(4)],
      },
    };
    if (plant.axiom.includes('A')) plant.rules.A = ['L', 'F', '+-', 'P', 'B'][pick(5)];
    if (i % 11 === 0) plant.rules.Y = 'F';
    if (i % 23 === 0) {
      const seed = seeds[pick(3)];
      Object.assign(plant, structuredClone(seed), { id: witness.id });
    }
    const spec = i % 4 === 0 ? tierOne : {
      ...roomy,
      bed_width: 10 + pick(111),
      bed_height: 10 + pick(111),
      min_height: 1 + pick(10),
      min_width: 1 + pick(8),
      min_segments: 1 + pick(24),
      min_branch_points: 1 + pick(4),
      min_tips: 2 + pick(3),
      min_accents: pick(5),
    };
    const maxSymbols = i % 8 === 0 ? 25 + pick(450) : 20000;
    const maxDrawnSegments = i % 10 === 0 ? 8 + pick(130) : 4000;
    const maxDrawnAccents = i % 9 === 0 ? pick(60) : 4000;
    const expected = referenceVerdict(plant, spec, maxSymbols, maxDrawnSegments, maxDrawnAccents,
      expectedByAge.get(plant.generations));
    const actual = evaluate(plant, { spec, maxSymbols, maxDrawnSegments, maxDrawnAccents, existing: shapeOnly });
    assert.equal(actual.ok, expected, `case ${i} ${JSON.stringify({ plant, spec, maxSymbols, maxDrawnSegments, maxDrawnAccents })} ${actual.errors}`);
    if (expected) accepted++;
    else rejected++;
  }
  assert.ok(accepted > 150 && rejected > 200, `${accepted} acceptances, ${rejected} rejections`);
  t.diagnostic(`${accepted} acceptances and ${rejected} rejections agreed`);
});

test('all 360 headings match independently rounded sine and cosine', () => {
  for (let d = 0; d < 360; d++) {
    const radians = d * Math.PI / 180;
    assert.deepEqual(stepDelta(d), [
      Math.round(10000 * Math.sin(radians)) || 0, Math.round(10000 * Math.cos(radians)) || 0,
    ], String(d));
  }
});

test('seed copies cannot hide at another age behind neutral turns or nested wrappers', () => {
  const seed = seeds[1];
  const existing = loadExistingKeys(join(root, 'plants')).filter(entry => seeds.some(seed => entry.name === seed.id + '.json'));
  const arms = [
    { ...seed.rules, X: seed.rules.X.replace('F', 'F' + '+'.repeat(15)) },
    { ...seed.rules, X: seed.rules.X.replace('[-FXL]', '[[-FXL]]') },
    { ...seed.rules, X: seed.rules.X.replace('F', 'FA'), A: 'YL' },
    { ...seed.rules, X: seed.rules.X.replace('F', 'FA'), A: '[-YAL]' },
  ];
  for (const rules of arms) {
    const plant = { ...seed, id: witness.id, generations: 3, rules };
    const r = evaluate(plant, { existing });
    assert.match(r.errors.join('; '), /same normalised rules as plants\/g002\.json/, JSON.stringify(rules));
  }
});

test('normalisation preserves turns that can affect later stem motion', () => {
  const seed = seeds[1];
  const changed = { ...seed, rules: { ...seed.rules, X: seed.rules.X.replace('F', 'FA'), A: '+' } };
  assert.notEqual(normalizedRulesKey(changed), normalizedRulesKey(seed));
});

test('turn subdivision and redundant final branch scopes cannot disguise a seed at another age', () => {
  const seed = seeds[1];
  const plant = { ...seed, id: witness.id, generations: 3 };
  const existing = loadExistingKeys(join(root, 'plants')).filter(entry => seeds.some(seed => entry.name === seed.id + '.json'));
  const split = { ...plant, angle: 12, rules: { ...plant.rules, X: plant.rules.X.replace(/[+-]/g, (c) => c + c) } };
  const nested = { ...plant, rules: { ...plant.rules, X: plant.rules.X.replace('[-FXL]', '[-[FXL]]') } };
  for (const copy of [split, nested]) {
    assert.match(evaluate(copy, { existing }).errors.join('; '), /same normalised rules as plants\/g002\.json/);
  }
});

test('normalisation drops leaf-only wrapper chains and sorts adjacent independent branches', () => {
  const plant = { ...witness, axiom: 'F[+X][-FX]X' };
  const reordered = { ...plant, axiom: 'F[-FX][+X]X' };
  const duplicated = { ...plant, axiom: 'F[+X][-FX][+X]X' };
  const wrappers = {
    ...plant, axiom: 'F[+X][-FX]XA', rules: { ...plant.rules, A: 'B', B: 'YP' },
  };
  assert.equal(normalizedRulesKey(reordered), normalizedRulesKey(plant));
  assert.equal(normalizedRulesKey(duplicated), normalizedRulesKey(plant));
  assert.equal(normalizedRulesKey(wrappers), normalizedRulesKey(plant));
});

test('splitting one production across equivalent symbols cannot disguise an exact seed copy', () => {
  const seed = seeds[1];
  const plant = { ...seed, id: witness.id, generations: 3 };
  const existing = loadExistingKeys(join(root, 'plants')).filter(entry => seeds.some(seed => entry.name === seed.id + '.json'));
  for (const rules of [
    { ...plant.rules, F: 'FG', G: 'GF' },
    { ...plant.rules, X: plant.rules.X.replaceAll('X', 'Y'), Y: plant.rules.X },
  ]) {
    assert.match(evaluate({ ...plant, rules }, { existing }).errors.join('; '), /same normalised rules as plants\/g002\.json/);
  }
  const terminal = { ...plant, axiom: 'GX' };
  assert.equal(normalizedRulesKey({ ...terminal, rules: { ...plant.rules, G: 'GL' } }), normalizedRulesKey(terminal));
});

test('copy checking recognizes the same shape at the candidate age, including branch-state equivalents', (t) => {
  const seed = seeds[1];
  const atAgeThree = { ...seed, id: witness.id, generations: 3 };
  const existing = loadExistingKeys(join(root, 'plants')).filter(entry => seeds.some(seed => entry.name === seed.id + '.json'));
  const patterns = [
    { ...atAgeThree, axiom: '[X]' },
    { ...atAgeThree, rules: { ...seed.rules, X: seed.rules.X.slice(0, -1) + '[X]' } },
    { ...atAgeThree, rules: { ...seed.rules, X: '[' + seed.rules.X + ']' } },
  ];
  for (const plant of patterns) {
    assert.match(evaluate(plant, { existing }).errors.join('; '), /same shape as plants\/g002\.json.*generation 3/);
  }
  const earlierCatalog = mkdtempSync(join(root, '.adversary-fixture-'));
  t.after(() => rmSync(earlierCatalog, { recursive: true, force: true }));
  writeFileSync(join(earlierCatalog, 'g002.json'), JSON.stringify({ ...seed, generations: 2 }));
  const atAgeFour = { ...seed, id: witness.id, axiom: '[X]' };
  assert.match(evaluate(atAgeFour, { spec: roomy, existing: loadExistingKeys(earlierCatalog) }).errors[0],
    /same shape.*generation 4/);
  assert.equal(evaluate(witness, { existing }).ok, true);
});

test('a symmetric blossom cannot make a filler rule visible by changing its heading', () => {
  const plant = { ...witness, axiom: 'XAP', rules: { ...witness.rules, A: '+' } };
  assert.match(evaluate(plant).errors.join('; '), /rule "A" has no visible effect/);
  assert.equal(evaluate({ ...plant, axiom: 'XAL' }).ok, true);
});

test('higher counterfactual draw count is not proof that a rule is visible', () => {
  const plant = {
    ...witness, axiom: 'AX',
    rules: { G: 'Y', A: '[G]'.repeat(15) + 'P', ...witness.rules },
  };
  const cap = referenceTrace(referenceExpansion(plant, null, 20000).frames.at(-1), plant.angle).draws;
  const r = evaluate(plant, { maxDrawnSegments: cap });
  assert.match(r.errors.join('; '), /rule "G" has no visible effect/);
  const visible = { ...plant, rules: { ...plant.rules, A: '[+G]' + '[G]'.repeat(14) + 'P' } };
  assert.equal(evaluate(visible, { maxDrawnSegments: cap }).ok, true);
});

test('whole-number fields reject fractions rounded to integers and accept long exact spellings', () => {
  function raw(key, number) {
    return JSON.stringify({ ...witness, [key]: 'replace' }).replace('"replace"', number);
  }
  for (const [key, number] of [
    ['angle', '28.0000000000000001'], ['angle', '4.99999999999999999'],
    ['generations', '3.00000000000000001'], ['generations', '2.99999999999999999'],
  ]) {
    assert.match(parsePlantData(raw(key, number)).errors.join(' '), /whole number/);
  }
  for (const number of [`28.${'0'.repeat(110)}`, '2.8e1', `28${'0'.repeat(400)}e-400`]) {
    assert.equal(checkPlant(raw('angle', number), { historical: true, spec: tierOne }).ok, true, number);
  }
});

test('plain text rejects isolated surrogates and a visually blank title; Unicode pairs still pass', () => {
  for (const title of ['\ud800', '\udfff', '\u2800\ufe0f', '\u034f', '\u3164']) {
    assert.equal(parsePlantData(JSON.stringify({ ...witness, title })).ok, false, JSON.stringify(title));
  }
  assert.equal(evaluate({ ...witness, title: 'Fern 🪴', author_note: 'Peña' }).ok, true);
});

test('recognizable opaque and local network URLs are rejected even when escaped in JSON', () => {
  for (const author_note of ['tel:+15551234567', 'urn:isbn:0451450523', '//localhost/reference',
    '//intranet/guide', '//例え.テスト', 'See https://example.edu', 'See example.edu', 'javascript:']) {
    const raw = JSON.stringify({ ...witness, author_note }).replace(author_note, () =>
      [...author_note].map((c) => '\\u' + c.charCodeAt().toString(16).padStart(4, '0')).join(''));
    assert.match(parsePlantData(raw).errors.join(' '), /URL/, author_note);
  }
  assert.equal(evaluate({ ...witness, author_note: 'One specimen: blue, with a 1.5 unit spread.' }).ok, true);
});

test('the direct checker gives a bounded rejection for a large or unreadable submission', (t) => {
  const folder = mkdtempSync(join(root, '.adversary-fixture-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'g004.json');
  const run = () => spawnSync(process.execPath, ['tools/desk-check/plant.mjs', file], {
    cwd: root, encoding: 'utf8', timeout: 20000,
  });
  const missing = run();
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /^REJECTED:.*read/m);
  assert.equal(missing.stderr, '');
  writeFileSync(file, 'x');
  truncateSync(file, 64 * 1024 * 1024);
  const huge = run();
  assert.equal(huge.status, 1);
  assert.match(huge.stdout, /^REJECTED:.*too large/m);
  assert.equal(huge.stderr, '');
});

test('the direct checker rejects malformed byte sequences and deeply nested JSON cleanly', (t) => {
  const folder = mkdtempSync(join(root, '.adversary-fixture-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'g004.json');
  const good = Buffer.from(JSON.stringify(witness));
  const cases = [
    [Buffer.from([0xc0, 0x80]), /UTF-8/],
    [Buffer.from([0xed, 0xa0, 0x80]), /UTF-8/],
    [Buffer.from([0xf0, 0x9f]), /UTF-8/],
    [Buffer.from([0xff, 0xfe, 0x7b, 0]), /UTF-8/],
    [Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), good]), /byte order mark/i],
    [Buffer.concat([good, Buffer.from([0])]), /NUL/],
    ['['.repeat(2000) + '0' + ']'.repeat(2000), /nesting deeper than 4/],
  ];
  for (const [input, reason] of cases) {
    writeFileSync(file, input);
    const result = spawnSync(process.execPath, ['tools/desk-check/plant.mjs', file], {
      cwd: root, encoding: 'utf8', timeout: 20000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /^REJECTED:/m);
    assert.match(result.stdout, reason);
    assert.equal(result.stderr, '');
  }
});

test('the direct checker compares with the merged catalog by default', (t) => {
  const folder = mkdtempSync(join(root, '.adversary-fixture-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'g004.json');
  writeFileSync(file, JSON.stringify({ ...seeds[0], id: 'g004' }));
  const result = spawnSync(process.execPath, ['tools/desk-check/plant.mjs', file], {
    cwd: root, encoding: 'utf8', timeout: 20000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^REJECTED:.*same normalised rules/m);
});

test('budget primitives accept exact caps and reject one over', () => {
  for (const [count, passes] of [[20000, true], [20001, false]]) {
    const exp = expandGenerations('X', { X: 'F'.repeat(count) }, 1);
    assert.equal(exp.ok, passes);
  }
  for (const [symbol, expected] of [['F', 'segments_budget'], ['P', 'accents_budget']]) {
    assert.equal(traceTurtle(symbol.repeat(4000), 90).ok, true);
    assert.equal(traceTurtle(symbol.repeat(4001), 90).reason, expected);
  }
  for (const [depth, passes] of [[32, true], [33, false]]) {
    assert.equal(traceTurtle('['.repeat(depth) + 'F' + ']'.repeat(depth), 90).ok, passes);
  }
});

test('a real tier-three file can pass near all three work budgets', () => {
  const plant = {
    ...witness, id: 'g024', axiom: 'X'.repeat(16), angle: 90, generations: 4,
    rules: { X: 'F[+GGGGL][+GGGGL][-GGGGP][-GGGGP]' + 'L'.repeat(14) + 'X', G: 'GGLYYYY' },
  };
  const spec = read('desk/legacy.json').g003.spec;
  const existing = loadExistingKeys(join(root, 'plants')).filter(entry => seeds.some(seed => entry.name === seed.id + '.json'));
  const r = evaluate(plant, { spec, existing });
  assert.equal(r.ok, true, r.errors.join('; '));
  assert.equal(r.stats.symbols, 19920);
  assert.equal(r.stats.drawn_segments, 3904);
  assert.match(evaluate(plant, { spec, maxDrawnAccents: 3967 }).errors[0], /accent budget/);
  assert.equal(evaluate(plant, { spec, maxDrawnAccents: 3968 }).ok, true);
  assert.match(evaluate(plant, { spec, maxSymbols: 19919 }).errors[0], /symbol budget/);
  assert.equal(evaluate(plant, { spec, maxSymbols: 19920 }).ok, true);
  assert.match(evaluate(plant, { spec, maxDrawnSegments: 3903 }).errors[0], /segment budget/);
  assert.equal(evaluate(plant, { spec, maxDrawnSegments: 3904 }).ok, true);
});

test('file and field boundaries preserve valid submissions and reject one over', () => {
  const unicode = { ...witness, title: '🪴'.repeat(60), author_note: 'é'.repeat(200) };
  const unpadded = JSON.stringify(unicode);
  const atLimit = unpadded + ' '.repeat(4096 - Buffer.byteLength(unpadded));
  assert.equal(checkPlant(atLimit, { historical: true, spec: tierOne }).ok, true);
  assert.match(checkPlant(atLimit + ' ', { historical: true, spec: tierOne }).errors[0], /too large/);
  assert.match(evaluate({ ...unicode, title: unicode.title + 'x' }).errors[0], /60 characters/);
  assert.match(evaluate({ ...unicode, author_note: unicode.author_note + 'x' }).errors[0], /200 characters/);
  assert.equal(evaluate({ ...witness, title: 'A', author_note: '' }).ok, true);
  const parse = (patch) => parsePlantData(JSON.stringify({ ...witness, ...patch }));
  for (const id of ['g001', 'g120']) assert.equal(parse({ id }).ok, true);
  for (const id of ['g000', 'g121', 'G004', 'g004\n']) assert.equal(parse({ id }).ok, false);
  assert.equal(parsePlantData(JSON.stringify(witness), { expectedId: 'g005' }).ok, false);

  const oldRule = witness.rules.X;
  const atGrammarLimit = {
    ...witness, axiom: 'X' + 'Y'.repeat(15),
    rules: { ...witness.rules, X: oldRule + 'Y'.repeat(48 - oldRule.length) },
  };
  assert.equal(evaluate(atGrammarLimit).ok, true);
  assert.match(evaluate({ ...atGrammarLimit, axiom: atGrammarLimit.axiom + 'Y' }).errors[0], /max 16/);
  assert.match(evaluate({ ...atGrammarLimit, rules: { X: atGrammarLimit.rules.X + 'Y' } }).errors[0], /max 48/);
  for (const axiom of ['', '[X', 'X]', 'X[]', 'ƒ', 'f', 'F F']) assert.equal(parse({ axiom }).ok, false);
  for (const rules of [{}, [], { X: '' }, { X: 'X' }, { L: 'F' }, { X: 'F[]' }]) {
    assert.equal(parse({ rules }).ok, false);
  }
  assert.equal(parse({ axiom: 'F', rules: { X: 'F' } }).ok, true);
  const palette = 'bark cedar birch ebony olive bamboo fern emerald cypress sage jade gold marigold coral rose crimson lavender sky ivory plum'.split(' ');
  for (const shade of palette) {
    assert.equal(parse({ colours: { stem: shade, leaf: shade, blossom: shade } }).ok, true, shade);
  }
  for (const colours of [{ stem: 'bark', leaf: 'jade' }, { ...witness.colours, decoration: 'olive' },
    { ...witness.colours, leaf: 'Jade' }, { ...witness.colours, leaf: '#fff' }]) {
    assert.equal(parse({ colours }).ok, false);
  }
  for (const angle of [4, 5.5, 91, '5', null]) assert.equal(parse({ angle }).ok, false);
  for (const generations of [0, 1.5, 9, '8', null]) assert.equal(parse({ generations }).ok, false);
});

test('strict JSON rejects broken syntax, escaped duplicate keys and forbidden fields', () => {
  const json = JSON.stringify(witness);
  for (const raw of ['[', '', 'true', '[]', json + '{}', json.slice(0, -1) + ',}',
    '{"id":"g004","i\\u0064":"g004"}', '{"rules":{"X":"F","\\u0058":"G"}}',
    '{"__proto__":{} }', '{"constructor":{} }', '{"prototype":{} }']) {
    assert.equal(parsePlantData(raw).ok, false, raw);
  }
  assert.match(parsePlantData('[[[[]]]]').errors[0], /JSON object/);
  assert.match(parsePlantData('[[[[[]]]]]').errors[0], /nesting deeper than 4/);
  for (const unexpected of ['extra', 'min_height', 'bed_width', 'spec']) {
    assert.match(evaluate({ ...witness, [unexpected]: 1 }).errors[0], /unknown key/);
  }
});

test('generation, stack and active rule count extrema can pass real checks', () => {
  const plant = { ...witness, rules: { X: 'F[+FFFFFFFFFFFFL]FX' }, angle: 5, generations: 8 };
  assert.equal(evaluate(plant, { spec: roomy }).ok, true);
  const sixRules = {
    ...witness, axiom: '[A]X', angle: 60,
    rules: { X: 'FFFF[+GY][-FB]FP', F: 'FF', G: 'FG', Y: 'L', A: 'P', B: 'L' },
  };
  assert.equal(evaluate(sixRules, { spec: { ...roomy, min_rules: 6 } }).ok, true);
  assert.match(evaluate({ ...sixRules, rules: { ...sixRules.rules, Z: 'F' } }).errors.join(' '), /between 1 and 6/);
  const depth32 = { ...witness, axiom: '[[[X]]]', rules: { X: '[[[[F[+FL]X]]]]' }, generations: 7, angle: 90 };
  assert.equal(evaluate(depth32, { spec: roomy }).ok, true);
  assert.match(evaluate({ ...depth32, axiom: '[[[[X]]]]' }, { spec: roomy }).errors[0], /depth \(32\)/);
});

test('soil, bed walls, height and every item minimum use inclusive exact thresholds', () => {
  const atBounds = {
    ...witness, axiom: 'X', rules: { X: 'FFFFF[+FFFFFL][-FFFFFP]FFFFFL' }, angle: 90, generations: 1,
  };
  const exact = {
    ...roomy, bed_width: 10, bed_height: 10, min_width: 10, min_height: 10,
    min_segments: 20, min_branch_points: 1, min_tips: 3, min_accents: 3,
  };
  assert.equal(evaluate(atBounds, { spec: exact }).ok, true);
  for (const [axiom, error] of [['++FX', /soil line/], ['X', /bed walls/], ['FX', /bed height/]]) {
    const patch = axiom === 'X' ? 'F[+FFFFFF]F' : atBounds.rules.X;
    assert.match(evaluate({ ...atBounds, axiom, rules: { X: patch } }, { spec: exact }).errors[0], error);
  }
  const odd = { ...atBounds, angle: 30, rules: { X: 'F[+FFFFFFFFFFFL][-FFFFFFFFFFFP]F' } };
  assert.equal(evaluate(odd, { spec: { ...roomy, bed_width: 11, min_width: 11 } }).ok, true);
  assert.match(evaluate(odd, { spec: { ...roomy, bed_width: 10 } }).errors[0], /bed walls/);
  const flexible = { ...exact, bed_height: 12, bed_width: 12 };
  for (const [field, diagnostic] of [
    ['min_height', /too short/], ['min_width', /too narrow/], ['min_segments', /unique stem segments/],
    ['min_branch_points', /does not branch enough/], ['min_tips', /too few branch tips/],
    ['min_accents', /distinct leaf\/blossom positions/], ['min_generations', /requires at least 2/],
    ['min_rules', /requires at least 2/],
  ]) {
    const r = evaluate(atBounds, { spec: { ...flexible, [field]: exact[field] + 1 } });
    assert.match(r.errors[0], diagnostic, field);
  }
  const overdraw = (axiom) => evaluate({ ...atBounds, axiom }, { spec: exact });
  assert.equal(overdraw('[X][X]').ok, true);
  assert.match(overdraw('[X][X][F]').errors[0], /too much stem retracing/);
  const stacked = { ...atBounds, rules: { X: 'FFFFF[+FFFFF][-FFFFF]FFFFFLLLPP' } };
  assert.match(evaluate(stacked, { spec: exact }).errors[0], /1 distinct leaf\/blossom positions/);
});

test('an otherwise valid final drawing cannot hide an earlier out-of-bounds or non-growing generation', () => {
  const replacement = 'FFFFF[+FFFFF][-FFFFF]FFFFF';
  const healing = { ...witness, angle: 90, generations: 2, rules: { X: 'GGGGGGGGGGGY', G: 'B', Y: replacement } };
  assert.match(evaluate(healing, { spec: { ...roomy, bed_height: 10 } }).errors[0], /generation 1 exceeds the bed height/);
  const plateau = { ...healing, rules: { X: 'A', A: replacement } };
  assert.match(evaluate(plateau, { spec: roomy }).errors[0], /generation 1 does not grow/);
});

test('shape fingerprints ignore horizontal reflection, translation and edge order', () => {
  const traced = traceTurtle('F[+FG][-FL]F', 30);
  const shifted = traced.segments.toReversed().map(({ x1, y1, x2, y2 }) => ({
    x1: 32000 - x2, x2: 32000 - x1, y1: 24000 + y2, y2: 24000 + y1,
  }));
  assert.equal(drawnShapeKey({ segments: shifted }), drawnShapeKey(traced));
  assert.notEqual(drawnShapeKey(traceTurtle('F[+FG][-FL]F', 31)), drawnShapeKey(traced));
});
