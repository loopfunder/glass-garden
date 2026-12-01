#!/usr/bin/env node
// Generates the work item files in desk/items/ (g001.json to g033.json):
// three seed documentation items (g001 to g003) and thirty open work items
// in three tiers of ten (g004 to g033).
//   node tools/desk-check/make-items.mjs
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { studies } from './bed-studies.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ITEMS_DIR = join(ROOT, 'desk', 'items');

const legacy = JSON.parse(readFileSync(join(ROOT, 'desk/legacy.json'), 'utf8'));

export const TIERS = [
  {
    name: 'starter', points: 1,
    effort: { minutes: 5, model: 'light',
      why: 'One branching motif usually fits after a short pass over its spread and foliage.' },
    spec: {
      bed_width: 32, bed_height: 32, min_height: 14,
      min_width: 8, min_segments: 60, min_branch_points: 8,
      min_tips: 12, min_generations: 2, min_rules: 1,
      min_accents: 12, min_axes: 4, min_foliage_bands: 3,
      min_distance: 14,
    },
  },
  {
    name: 'standard', points: 3,
    effort: { minutes: 9, model: 'standard',
      why: 'Balance two scales of growth and tune the placement of foliage across the crown.' },
    spec: {
      bed_width: 48, bed_height: 48, min_height: 24,
      min_width: 12, min_segments: 150, min_branch_points: 24,
      min_tips: 30, min_generations: 3, min_rules: 2,
      min_accents: 36, min_axes: 5, min_foliage_bands: 4,
      min_distance: 14,
    },
  },
  {
    name: 'showcase', points: 6,
    effort: { minutes: 15, model: 'heavy',
      why: 'Large recursive boughs need repeated bounds, density and silhouette checks.' },
    spec: {
      bed_width: 64, bed_height: 64, min_height: 38,
      min_width: 20, min_segments: 420, min_branch_points: 72,
      min_tips: 90, min_generations: 4, min_rules: 2,
      min_accents: 90, min_axes: 6, min_foliage_bands: 4,
      min_distance: 14,
    },
  },
];

function makeItem(id, { name, points, spec, effort }) {
  const [title, , summary] = studies[Number(id.slice(1)) - 1];
  const slotPath = `plants/${id}.json`;
  const needs = [
    `Fit a ${spec.bed_width} × ${spec.bed_height} bed at every age. Reach ${spec.min_height} high and ${spec.min_width} wide.`,
    `Grow through at least ${spec.min_generations} generations using ${spec.min_rules} or more visibly active rules.`,
    `Draw at least ${spec.min_segments} unique segments, ${spec.min_branch_points} forks and ${spec.min_tips} tips.`,
    `Place leaves or flowers at ${spec.min_accents} distinct sites across at least ${spec.min_foliage_bands} of eight height bands.`,
    `Use at least ${spec.min_axes} stem directions with two segments each.`,
    `Keep at least ${spec.min_distance}% canopy distance from every plant and the format example.`,
  ];
  const brief = `${summary} This is a ${name} bed. ${needs.join(' ')} Design your own branching pattern. See docs/QUALITY.md and docs/FORMAT.md. Check with node tools/desk-check/local.mjs ${slotPath}. Submit this single file and title the pull request ${id}.`;
  const acceptance = `The ${name} check requires one JSON file of at most 4,096 bytes at ${slotPath}. ${needs.join(' ')} All format, per-generation growth, retracing and copy checks apply. The local checker must print ACCEPTED.`;
  // Keep the item URL stable across merges. The atlas builder refreshes its image.
  const filled = Object.hasOwn(legacy, id);
  return {
    item_id: id, title, brief, acceptance, slot_path: slotPath, check_kind: 'auto', points,
    depends_on: [], spec: { ...spec },
    detail: { summary, tier: name, effort: { ...effort }, preview: `thumbs/${filled ? '' : 'slot-'}${id}.svg`, needs },
  };
}

export function buildAllItems() {
  const items = [];
  // Three seed documentation items: one each of tier 1, 2 and 3.
  items.push(makeItem('g001', TIERS[0]));
  items.push(makeItem('g002', TIERS[1]));
  items.push(makeItem('g003', TIERS[2]));

  // Three tiers of ten open items: g004..g013, g014..g023, g024..g033.
  let num = 4;
  for (const tier of TIERS) {
    for (let i = 0; i < 10; i++) {
      const id = `g${String(num++).padStart(3, '0')}`;
      items.push(makeItem(id, tier));
    }
  }
  return items;
}

function main() {
  mkdirSync(ITEMS_DIR, { recursive: true });
  const items = buildAllItems();
  for (const item of items) {
    writeFileSync(join(ITEMS_DIR, `${item.item_id}.json`), `${JSON.stringify(item, null, 2)}\n`);
  }
  console.log(`wrote ${items.length} item files to desk/items/`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
