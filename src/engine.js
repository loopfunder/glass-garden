// Browser-side L-system expander and exact fixed-point turtle engine for
// Glass Garden. Written directly from docs/FORMAT.md with zero dependencies.

export const UNIT = 10000;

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

export const MAX_SYMBOLS = 20000;
export const MAX_STACK_DEPTH = 32;
export const MAX_DRAWN_SEGMENTS = 4000;
export const MAX_DRAWN_ACCENTS = 4000;

export function stepDelta(deg) {
  const d = ((deg % 360) + 360) % 360;
  if (d <= 90) return [SIN_Q1[d], SIN_Q1[90 - d]];
  if (d <= 180) return [SIN_Q1[180 - d], -SIN_Q1[d - 90] || 0];
  if (d <= 270) return [-SIN_Q1[d - 180] || 0, -SIN_Q1[270 - d] || 0];
  return [-SIN_Q1[360 - d] || 0, SIN_Q1[d - 270]];
}

// Expands a plant's L-system for generations 0..plant.generations.
export function expandPlant(plant) {
  const { axiom, rules, generations } = plant;
  if (typeof axiom !== 'string' || !rules || typeof rules !== 'object' || !Number.isInteger(generations)) {
    throw new Error('Malformed plant grammar');
  }
  if (generations < 1 || generations > 8 || axiom.length === 0 || axiom.length > 16) {
    throw new Error('Plant grammar out of range');
  }
  const strings = [axiom];
  let cur = axiom;
  for (let g = 1; g <= generations; g++) {
    let nextLen = 0;
    for (let i = 0; i < cur.length; i++) {
      const ch = cur[i];
      nextLen += Object.hasOwn(rules, ch) ? rules[ch].length : 1;
      if (nextLen > MAX_SYMBOLS) throw new Error('Symbol budget exceeded');
    }
    const out = new Array(cur.length);
    for (let i = 0; i < cur.length; i++) {
      const ch = cur[i];
      out[i] = Object.hasOwn(rules, ch) ? rules[ch] : ch;
    }
    cur = out.join('');
    strings.push(cur);
  }
  return strings;
}

// Traces one expanded generation string into exact fixed-point segments,
// oriented leaves and blossoms, and structural stats for rendering and a11y.
export function traceGeneration(str, angle) {
  let x = 0;
  let y = 0;
  let h = 0;
  const stack = [];
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;

  let drawnSegments = 0;
  let drawnAccents = 0;
  const seenSeg = new Set();
  const segments = [];
  const adj = new Map();
  const leaves = [];
  const blossoms = [];
  const seenAccent = new Set();

  const link = (ax, ay, bx, by) => {
    const a = `${ax},${ay}`;
    const b = `${bx},${by}`;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  };

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === 'F' || ch === 'G') {
      drawnSegments++;
      if (drawnSegments > MAX_DRAWN_SEGMENTS) throw new Error('Segment budget exceeded');
      const [dx, dy] = stepDelta(h);
      const nx = x + dx;
      const ny = y + dy;
      const key = (x < nx || (x === nx && y < ny))
        ? `${x},${y};${nx},${ny}`
        : `${nx},${ny};${x},${y}`;
      if (!seenSeg.has(key)) {
        seenSeg.add(key);
        segments.push({ x1: x, y1: y, x2: nx, y2: ny, depth: stack.length });
        link(x, y, nx, ny);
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
      if (stack.length >= MAX_STACK_DEPTH) throw new Error('Stack depth exceeded');
      stack.push([x, y, h]);
    } else if (ch === ']') {
      if (stack.length === 0) throw new Error('Unbalanced brackets');
      const prev = stack.pop();
      x = prev[0];
      y = prev[1];
      h = prev[2];
    } else if (ch === 'L' || ch === 'P') {
      drawnAccents++;
      if (drawnAccents > MAX_DRAWN_ACCENTS) throw new Error('Accent budget exceeded');
      const aKey = `${ch},${x},${y}${ch === 'L' ? `,${h}` : ''}`;
      if (!seenAccent.has(aKey)) {
        seenAccent.add(aKey);
        if (ch === 'L') leaves.push({ x, y, h, depth: stack.length });
        else blossoms.push({ x, y });
      }
    }
  }

  if (stack.length !== 0) throw new Error('Unbalanced brackets');

  let branchPoints = 0;
  let tips = 0;
  for (const [k, nbrs] of adj.entries()) {
    if (nbrs.size >= 3) branchPoints++;
    if (nbrs.size === 1 && k !== '0,0') tips++;
  }

  return {
    segments,
    leaves,
    blossoms,
    minX,
    maxX,
    minY,
    maxY,
    widthUnits: Number(((maxX - minX) / UNIT).toFixed(2)),
    heightUnits: Number((maxY / UNIT).toFixed(2)),
    uniqueSegments: segments.length,
    branchPoints,
    tips,
  };
}

export function buildAllGenerations(plant) {
  const strings = expandPlant(plant);
  return strings.map((s, gen) => ({ gen, ...traceGeneration(s, plant.angle) }));
}

export function describeGeneration(plant, frame) {
  const stem = plant.colours.stem;
  const leaf = plant.colours.leaf;
  const blossom = plant.colours.blossom;
  if (frame.uniqueSegments === 0) {
    return `${plant.title}, generation ${frame.gen} of ${plant.generations}: seed in the soil bed, ready to sprout.`;
  }
  const parts = [
    `${plant.title}, generation ${frame.gen} of ${plant.generations}:`,
    `${frame.heightUnits} units tall and ${frame.widthUnits} units wide inside a ${plant.bed_width} by ${plant.bed_height} bed,`,
    `with ${frame.uniqueSegments} ${stem} stem segments, ${frame.branchPoints} branch forks, ${frame.tips} tips`,
  ];
  if (frame.leaves.length > 0 || frame.blossoms.length > 0) {
    const bits = [];
    if (frame.leaves.length > 0) bits.push(`${frame.leaves.length} ${leaf} leaves`);
    if (frame.blossoms.length > 0) bits.push(`${frame.blossoms.length} ${blossom} blossoms`);
    parts.push(`and ${bits.join(' and ')}.`);
  } else {
    parts.push('and bare stems.');
  }
  return parts.join(' ');
}
