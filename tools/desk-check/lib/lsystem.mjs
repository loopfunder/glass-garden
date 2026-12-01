// Deterministic L-system expander, exact fixed-point turtle graphics,
// geometric branching analysis and canonical copy keys for Glass Garden.
//
// Zero dependencies, zero floating-point trig (exact integer lookup table),
// zero randomness, zero clock, explicit work budgets everywhere.
import { createHash } from 'node:crypto';

export const UNIT = 10000; // 1 bed unit = 10,000 fixed-point ticks

// Exact round(sin(deg * pi / 180) * 10000) for deg = 0..90.
// Extended by exact 90-degree symmetry to 0..359 so horizontal reflection
// (deg -> (360 - deg) % 360) negates dx and preserves dy bit-for-bit.
export const SIN_Q1 = Object.freeze([
  0, 175, 349, 523, 698, 872, 1045, 1219, 1392, 1564,
  1736, 1908, 2079, 2250, 2419, 2588, 2756, 2924, 3090, 3256,
  3420, 3584, 3746, 3907, 4067, 4226, 4384, 4540, 4695, 4848,
  5000, 5150, 5299, 5446, 5592, 5736, 5878, 6018, 6157, 6293,
  6428, 6561, 6691, 6820, 6947, 7071, 7193, 7314, 7431, 7547,
  7660, 7771, 7880, 7986, 8090, 8192, 8290, 8387, 8480, 8572,
  8660, 8746, 8829, 8910, 8988, 9063, 9135, 9205, 9272, 9336,
  9397, 9455, 9511, 9563, 9613, 9659, 9703, 9744, 9781, 9816,
  9848, 9877, 9903, 9925, 9945, 9962, 9976, 9986, 9994, 9998,
  10000,
]);

// Returns exact integer [dx, dy] in fixed-point ticks for heading deg in 0..359.
// deg = 0 is straight up (0, +10000); +angle turns clockwise (right).
export function stepDelta(deg) {
  const d = ((deg % 360) + 360) % 360;
  if (d <= 90) return [SIN_Q1[d], SIN_Q1[90 - d]];
  if (d <= 180) return [SIN_Q1[180 - d], -SIN_Q1[d - 90] || 0];
  if (d <= 270) return [-SIN_Q1[d - 180] || 0, -SIN_Q1[270 - d] || 0];
  return [-SIN_Q1[360 - d] || 0, SIN_Q1[d - 270]];
}

export const DRAW_SYMBOLS = new Set(['F', 'G']);
export const VAR_SYMBOLS = new Set(['X', 'Y', 'A', 'B']);
export const RULE_LHS = new Set(['F', 'G', 'X', 'Y', 'A', 'B']);
export const ACCENT_SYMBOLS = new Set(['L', 'P']);
export const ALPHABET = new Set(['F', 'G', 'X', 'Y', 'A', 'B', 'L', 'P', '+', '-', '[', ']']);

export const PALETTE = Object.freeze({
  bark: '#5c4033',
  cedar: '#7c4a2d',
  birch: '#8c7d6b',
  ebony: '#2c2b29',
  olive: '#556b2f',
  bamboo: '#6b8e23',
  fern: '#2e7d32',
  emerald: '#1b6e4a',
  cypress: '#1f4e43',
  sage: '#6b8f71',
  jade: '#2a9d8f',
  gold: '#c9961a',
  marigold: '#e08b1e',
  coral: '#d95d39',
  rose: '#c84b6b',
  crimson: '#a4243b',
  lavender: '#7b5ea7',
  sky: '#3b7ea1',
  ivory: '#d8cbb8',
  plum: '#5b2c4f',
});

export const PALETTE_NAMES = Object.freeze(Object.keys(PALETTE));

export const ENGINE_LIMITS = Object.freeze({
  maxAxiomLen: 16,
  minRules: 1,
  maxRules: 6,
  maxRuleLen: 48,
  minAngle: 5,
  maxAngle: 90,
  minGenerations: 1,
  maxGenerations: 8,
  maxSymbols: 20000,
  maxStackDepth: 32,
  maxDrawnSegments: 4000,
  maxDrawnAccents: 4000,
  maxOverdrawRatio: 2,
});

// Validates an L-system string (axiom or rule RHS): allowed alphabet, balanced
// brackets, no empty [] brackets, and nesting within maxStackDepth.
// Returns null if valid, or a clear one-line error message.
export function validatePatternString(label, str, maxLen) {
  if (typeof str !== 'string') return `${label} must be a string`;
  if (str.length === 0) return `${label} must not be empty`;
  if (str.length > maxLen) return `${label} is ${str.length} symbols (max ${maxLen})`;
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (!ALPHABET.has(ch)) {
      return `${label} contains unknown symbol at position ${i + 1} (allowed: F G X Y A B L P + - [ ])`;
    }
    if (ch === '[') {
      depth++;
      if (depth > ENGINE_LIMITS.maxStackDepth) {
        return `${label} nests brackets deeper than ${ENGINE_LIMITS.maxStackDepth}`;
      }
      if (str[i + 1] === ']') {
        return `${label} contains empty brackets []`;
      }
    } else if (ch === ']') {
      depth--;
      if (depth < 0) return `${label} has an unmatched closing bracket ]`;
    }
  }
  if (depth !== 0) return `${label} has an unclosed opening bracket [`;
  return null;
}

// Expands an L-system from generation 0 through `generations` under a strict
// symbol budget. Checks next-generation length BEFORE allocating so hostile
// exponential rules cannot exhaust memory.
export function expandGenerations(axiom, rules, generations, { maxSymbols = ENGINE_LIMITS.maxSymbols } = {}) {
  if (axiom.length > maxSymbols) {
    return { ok: false, reason: 'budget', generation: 0, maxSymbols };
  }
  const strings = [axiom];
  const firedRules = new Set();
  let cur = axiom;

  for (let g = 1; g <= generations; g++) {
    let nextLen = 0;
    for (let i = 0; i < cur.length; i++) {
      const ch = cur[i];
      const rep = Object.hasOwn(rules, ch) ? rules[ch] : null;
      nextLen += rep !== null ? rep.length : 1;
      if (nextLen > maxSymbols) {
        return { ok: false, reason: 'budget', generation: g, maxSymbols };
      }
    }
    const parts = new Array(cur.length);
    for (let i = 0; i < cur.length; i++) {
      const ch = cur[i];
      if (Object.hasOwn(rules, ch)) {
        firedRules.add(ch);
        parts[i] = rules[ch];
      } else {
        parts[i] = ch;
      }
    }
    cur = parts.join('');
    strings.push(cur);
  }
  return { ok: true, strings, firedRules };
}

function canonicalSegment(x1, y1, x2, y2) {
  if (x1 < x2 || (x1 === x2 && y1 < y2)) {
    return { x1, y1, x2, y2, key: `${x1},${y1};${x2},${y2}` };
  }
  return { x1: x2, y1: y2, x2: x1, y2: y1, key: `${x2},${y2};${x1},${y1}` };
}

// Executes the exact fixed-point turtle on one expanded string and computes
// its exact bounds, unique-segment graph, fork nodes, branch tips and accents.
export function traceTurtle(str, angle, {
  maxStackDepth = ENGINE_LIMITS.maxStackDepth,
  maxDrawnSegments = ENGINE_LIMITS.maxDrawnSegments,
  maxDrawnAccents = ENGINE_LIMITS.maxDrawnAccents,
} = {}) {
  let x = 0;
  let y = 0;
  let h = 0;
  const stack = [];
  let maxDepth = 0;

  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;

  let drawnSegments = 0;
  let drawnAccents = 0;

  const segmentKeys = new Set();
  const segments = [];
  const adj = new Map();
  const accentPositions = new Set();
  const accentVisualKeys = new Set();
  const leafPositions = new Set();
  const blossomPositions = new Set();

  const addEdge = (ax, ay, bx, by) => {
    const aKey = `${ax},${ay}`;
    const bKey = `${bx},${by}`;
    let aSet = adj.get(aKey);
    if (!aSet) { aSet = new Set(); adj.set(aKey, aSet); }
    let bSet = adj.get(bKey);
    if (!bSet) { bSet = new Set(); adj.set(bKey, bSet); }
    aSet.add(bKey);
    bSet.add(aKey);
  };

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === 'F' || ch === 'G') {
      drawnSegments++;
      if (drawnSegments > maxDrawnSegments) {
        return { ok: false, reason: 'segments_budget', maxDrawnSegments };
      }
      const [dx, dy] = stepDelta(h);
      const nx = x + dx;
      const ny = y + dy;
      const seg = canonicalSegment(x, y, nx, ny);
      if (!segmentKeys.has(seg.key)) {
        segmentKeys.add(seg.key);
        segments.push(seg);
        addEdge(seg.x1, seg.y1, seg.x2, seg.y2);
      }
      x = nx;
      y = ny;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    } else if (ch === '+') {
      h = (h + angle) % 360;
    } else if (ch === '-') {
      h = (h - angle + 360) % 360;
    } else if (ch === '[') {
      if (stack.length >= maxStackDepth) {
        return { ok: false, reason: 'stack_depth', maxStackDepth };
      }
      stack.push([x, y, h]);
      if (stack.length > maxDepth) maxDepth = stack.length;
    } else if (ch === ']') {
      if (stack.length === 0) {
        return { ok: false, reason: 'unbalanced_brackets' };
      }
      const state = stack.pop();
      x = state[0];
      y = state[1];
      h = state[2];
    } else if (ch === 'L' || ch === 'P') {
      drawnAccents++;
      if (drawnAccents > maxDrawnAccents) {
        return { ok: false, reason: 'accents_budget', maxDrawnAccents };
      }
      const posKey = `${x},${y}`;
      accentPositions.add(posKey);
      accentVisualKeys.add(`${ch},${x},${y}${ch === 'L' ? `,${h}` : ''}`);
      if (ch === 'L') leafPositions.add(posKey);
      else blossomPositions.add(posKey);
    }
  }

  if (stack.length !== 0) {
    return { ok: false, reason: 'unbalanced_brackets' };
  }

  let branchPoints = 0;
  let tips = 0;
  for (const [nodeKey, neighbors] of adj.entries()) {
    const deg = neighbors.size;
    if (deg >= 3) branchPoints++;
    if (deg === 1 && nodeKey !== '0,0') tips++;
  }

  return {
    ok: true,
    drawnSegments,
    uniqueSegments: segments.length,
    drawnAccents,
    uniqueAccents: accentPositions.size,
    uniqueLeaves: leafPositions.size,
    uniqueBlossoms: blossomPositions.size,
    branchPoints,
    tips,
    maxDepth,
    minX,
    maxX,
    minY,
    maxY,
    spanX: maxX - minX,
    heightY: maxY,
    segments,
    segmentKeys,
    accentVisualKeys,
  };
}

// Exact visual signature of stems, oriented leaves and circular blossoms.
// Used to prove every declared rule actually affects the final drawn plant.
export function visualSignature(trace) {
  const segs = [...trace.segmentKeys].sort().join('|');
  const accs = [...trace.accentVisualKeys].sort().join('|');
  return createHash('sha256').update(`${segs}#${accs}`).digest('hex');
}

// Simplify turtle commands after mapping symbols. A restored branch without
// potential stems is a no-op, and consecutive restored branches commute.
function normalizePattern(pattern, angle, flip, mapSymbol, drawing, keepFinalTurn) {
  let offset = 0;
  function block(insideBranch) {
    const parts = [];
    const siblings = new Set();
    let turns = 0;
    let draws = false;

    function flushBranches() {
      parts.push(...[...siblings].sort());
      siblings.clear();
    }

    function flushTurns() {
      const degrees = ((turns * angle * (flip ? -1 : 1) % 360) + 360) % 360;
      if (degrees !== 0) {
        flushBranches();
        parts.push('@' + degrees + ';');
      }
      turns = 0;
    }

    while (offset < pattern.length) {
      const symbol = pattern[offset++];
      if (symbol === ']') break;
      if (symbol === '+') turns++;
      else if (symbol === '-') turns--;
      else if (symbol === '[') {
        const child = block(true);
        if (child.draws) {
          flushTurns();
          siblings.add('[' + child.parts.join('') + ']');
          draws = true;
        }
      } else {
        const mapped = mapSymbol(symbol);
        if (mapped) {
          flushTurns();
          flushBranches();
          parts.push(mapped);
          draws ||= drawing.has(symbol);
        }
      }
    }

    if (!insideBranch && keepFinalTurn) flushTurns();
    if (insideBranch && siblings.size === 1) {
      // The outer pop already discards the state left by its last lone branch.
      const [lastBranch] = siblings;
      parts.push(lastBranch.slice(1, -1));
    } else {
      flushBranches();
    }
    return { parts, draws };
  }

  return block(false).parts.join('');
}

// Enumerate the ways to rename the active drawing and structural rule symbols.
// There are at most 2! * 4! assignments, with grammar strings capped at 48 chars.
function* renamings(names, labels) {
  if (names.length === 0) {
    yield [];
    return;
  }
  const [name, ...rest] = names;
  for (const label of labels) {
    for (const mapping of renamings(rest, labels.filter((other) => other !== label))) {
      yield [[name, label], ...mapping];
    }
  }
}

// Refine the drawing and structural classes until each class has one
// effective production. Starting with the broad classes lets mutually
// recursive aliases collapse even when their literal right-hand sides differ.
function groupEquivalentSymbols(rules, angle, drawing, structural) {
  let groups = [[...DRAW_SYMBOLS]];
  if (structural.length) groups.push(structural);
  for (let round = 0; round < RULE_LHS.size; round++) {
    const representative = new Map(groups.flatMap((group) => group.map((symbol) => [symbol, group[0]])));
    const replace = (symbol) => representative.get(symbol) ?? '';
    const refined = groups.flatMap((group) => {
      const signatures = new Map();
      for (const symbol of group) {
        const signature = normalizePattern(rules[symbol] ?? symbol, angle, false, replace, drawing, true);
        if (!signatures.has(signature)) signatures.set(signature, []);
        signatures.get(signature).push(symbol);
      }
      return [...signatures.values()];
    });
    if (refined.length === groups.length) return representative;
    groups = refined;
  }
  throw new Error('symbol classes did not converge');
}

// Computes a canonical key for the normalised stem grammar, independently of
// presentation, age, variable names and equivalent restored-branch order.
export function normalizedRulesKey({ axiom, rules, angle }) {
  const ruleKeys = Object.keys(rules);
  const vars = ruleKeys.filter((key) => VAR_SYMBOLS.has(key));

  // A structural variable can draw if some finite expansion reaches F or G.
  const drawing = new Set(DRAW_SYMBOLS);
  for (let round = 0; round < vars.length; round++) {
    for (const key of vars) {
      if ([...rules[key]].some((symbol) => drawing.has(symbol))) drawing.add(key);
    }
  }

  // Propagate heading effects as well. Heading changes confined to a branch
  // with no stems disappear when its stack state is restored.
  const active = new Set(drawing);
  for (let round = 0; round < vars.length; round++) {
    for (const key of vars) {
      if (active.has(key)) continue;
      const stemOrTurn = normalizePattern(rules[key], angle, false,
        (symbol) => active.has(symbol) ? symbol : '', drawing, true);
      if (stemOrTurn) active.add(key);
    }
  }

  const representative = groupEquivalentSymbols(rules, angle, drawing, vars.filter((key) => active.has(key)));
  const replace = (symbol) => representative.get(symbol) ?? '';
  const names = [...new Set(representative.values())];
  const drawNames = names.filter((key) => DRAW_SYMBOLS.has(key) &&
    normalizePattern(rules[key] ?? key, angle, false, replace, drawing, true) !== key);
  const varNames = names.filter((key) => VAR_SYMBOLS.has(key));
  let best;
  for (const drawMapping of renamings(drawNames, [...DRAW_SYMBOLS])) {
    for (const varMapping of renamings(varNames, [...VAR_SYMBOLS])) {
      const mapping = new Map([...drawMapping, ...varMapping]);
      const rename = (symbol) => mapping.get(replace(symbol)) ?? (DRAW_SYMBOLS.has(symbol) ? 'D' : '');
      for (const flip of [false, true]) {
        const cleaned = [...mapping].map(([key, name]) => [
          name, normalizePattern(rules[key], angle, flip, rename, drawing, true),
        ]).sort();
        const start = normalizePattern(axiom, angle, flip, rename, drawing, false);
        const key = JSON.stringify([start, cleaned]);
        if (best === undefined || key < best) best = key;
      }
    }
  }
  return createHash('sha256').update(best).digest('hex');
}

// Computes a canonical key for the final drawn stem shape, invariant under
// translation, horizontal mirroring, branch traversal order, and rule style.
export function drawnShapeKey(trace) {
  if (!trace || trace.segments.length === 0) {
    return createHash('sha256').update('empty').digest('hex');
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  for (const s of trace.segments) {
    if (s.x1 < minX) minX = s.x1;
    if (s.x2 < minX) minX = s.x2;
    if (s.x1 > maxX) maxX = s.x1;
    if (s.x2 > maxX) maxX = s.x2;
    if (s.y1 < minY) minY = s.y1;
    if (s.y2 < minY) minY = s.y2;
  }

  const encode = (mirror) => {
    const list = trace.segments.map((s) => {
      const ax = mirror ? maxX - s.x1 : s.x1 - minX;
      const ay = s.y1 - minY;
      const bx = mirror ? maxX - s.x2 : s.x2 - minX;
      const by = s.y2 - minY;
      return (ax < bx || (ax === bx && ay < by))
        ? `${ax},${ay};${bx},${by}`
        : `${bx},${by};${ax},${ay}`;
    });
    list.sort();
    return list.join('|');
  };

  const a = encode(false);
  const b = encode(true);
  const best = a <= b ? a : b;
  return createHash('sha256').update(best).digest('hex');
}
