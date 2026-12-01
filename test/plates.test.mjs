import assert from 'node:assert/strict';
import test from 'node:test';
import * as viewer from '../src/main.js';
import { buildAllGenerations, UNIT } from '../src/engine.js';
import { samples } from '../src/samples.js';

test('specimen plates frame the mature drawing, leaving a margin for foliage', () => {
  for (const plant of samples) {
    const frame = buildAllGenerations(plant).at(-1);
    const [left, top, width, height] = viewer.plateBounds(plant, frame);
    assert.ok(left < frame.minX / UNIT && left + width > frame.maxX / UNIT);
    assert.ok(top < -frame.maxY / UNIT && top + height > -frame.minY / UNIT);
    assert.ok(height < plant.bed_height);
  }
});
