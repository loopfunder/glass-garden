// The turtle already caps the mature trace at 4,000 stems and 4,000 accents.
const SIDE = 8;

export function canopyProfile(trace) {
  const mass = new Float64Array(SIDE * SIDE);
  const directions = new Uint16Array(12);
  for (const { x1, y1, x2, y2 } of trace.segments) {
    const axis = Math.round(Math.atan2(x2 - x1, y2 - y1) * 12 / Math.PI);
    directions[(axis + 12) % 12]++;
    // Distribute the midpoint over neighbouring cells to avoid abrupt jumps
    // when a small turn moves a branch across a cell boundary.
    const x = ((x1 + x2) / 2 - trace.minX) * (SIDE - 1) / (trace.spanX || 1);
    const y = ((y1 + y2) / 2 - trace.minY) * (SIDE - 1) / (trace.maxY - trace.minY || 1);
    const col = Math.floor(x), row = Math.floor(y);
    const dx = x - col, dy = y - row;
    for (const [i, wx] of [[col, 1 - dx], [col + 1, dx]]) {
      for (const [j, wy] of [[row, 1 - dy], [row + 1, dy]]) {
        if (wx && wy) mass[j * SIDE + i] += wx * wy / trace.uniqueSegments;
      }
    }
  }
  const bands = new Set();
  for (const key of trace.accentVisualKeys) {
    const y = Number(key.split(',')[2]);
    bands.add(Math.min(7, Math.floor(8 * y / (trace.maxY || 1))));
  }
  return { mass, axes: directions.filter(n => n >= 2).length, bands: bands.size };
}

// Total variation in percent. Compare both horizontal orientations.
export function canopyDistance(a, b) {
  let direct = 0, mirror = 0;
  for (let row = 0; row < SIDE; row++) {
    for (let col = 0; col < SIDE; col++) {
      const i = row * SIDE + col;
      direct += Math.abs(a[i] - b[i]);
      mirror += Math.abs(a[i] - b[row * SIDE + SIDE - 1 - col]);
    }
  }
  return 50 * Math.min(direct, mirror);
}
