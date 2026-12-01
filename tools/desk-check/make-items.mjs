#!/usr/bin/env node
// Generates the work item files in desk/items/ (g001.json to g033.json):
// three seed documentation items (g001 to g003) and thirty open work items
// in three tiers of ten (g004 to g033).
//   node tools/desk-check/make-items.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ITEMS_DIR = join(ROOT, 'desk', 'items');

export const TIERS = [
  {
    tier: 1,
    title: 'A warm-up',
    points: 10,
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
  },
  {
    tier: 2,
    title: 'A conservatory specimen',
    points: 20,
    spec: {
      bed_width: 48,
      bed_height: 48,
      min_height: 22,
      min_width: 12,
      min_segments: 80,
      min_branch_points: 12,
      min_tips: 16,
      min_generations: 3,
      min_rules: 2,
      min_accents: 16,
    },
  },
  {
    tier: 3,
    title: 'A grand botanical',
    points: 30,
    spec: {
      bed_width: 64,
      bed_height: 64,
      min_height: 38,
      min_width: 20,
      min_segments: 220,
      min_branch_points: 30,
      min_tips: 40,
      min_generations: 4,
      min_rules: 2,
      min_accents: 40,
    },
  },
];

function makeItem(id, { title, points, spec }) {
  const slotPath = `plants/${id}.json`;
  const halfW = spec.bed_width / 2;
  const ruleWord = spec.min_rules === 1 ? 'rule' : 'rules';
  const brief = [
    `Grow an original L-system plant for bed ${id} and save it at ${slotPath}.`,
    `Your plant must stay inside its ${spec.bed_width} x ${spec.bed_height} bed (x in [-${halfW}, ${halfW}], y in [0, ${spec.bed_height}]) at every generation, grow new stem segments on every generation, and finish at least ${spec.min_height} units tall and ${spec.min_width} units wide.`,
    `It must use at least ${spec.min_generations} generations and ${spec.min_rules} active rewriting ${ruleWord}, and draw at least ${spec.min_segments} unique stem segments, ${spec.min_branch_points} real branch forks (degree >= 3), ${spec.min_tips} distinct branch tips, and ${spec.min_accents} distinct leaf or blossom positions.`,
    `The file is JSON with fields: "id" ("${id}"), "title" (your own name for the plant, 1 to 60 characters), an optional "author_note" (up to 200 characters), "axiom", "rules", "angle" (5 to 90 degrees), "generations" (1 to 8), and "colours" (stem, leaf, blossom from the fixed palette).`,
    `See docs/FORMAT.md for the full symbol alphabet, exact fixed-point turtle rules, fixed colour palette, and copy rules enforced by the checker.`,
    `Choose any botanical title you like for the plant. Check your file locally with: node tools/desk-check/local.mjs ${slotPath}`,
    `Write one file at the slot path (${slotPath}) and nothing else; open your pull request titled exactly ${id}.`,
  ].join('\n\n');

  const acceptance = [
    `One new JSON file at ${slotPath} (at most 4,096 bytes) matching docs/FORMAT.md: stays inside the ${spec.bed_width} x ${spec.bed_height} bed across all generations, reaches height >= ${spec.min_height} and span >= ${spec.min_width}, has >= ${spec.min_segments} unique segments, >= ${spec.min_branch_points} forks, >= ${spec.min_tips} tips, >= ${spec.min_accents} leaf/blossom positions, >= ${spec.min_generations} generations, >= ${spec.min_rules} active ${ruleWord}, every rule visibly active, and not a copy (same normalised rules or same drawn shape) of any existing plant.`,
    `Running \`node tools/desk-check/local.mjs ${slotPath}\` must print a line starting with ACCEPTED.`,
  ].join(' ');

  return {
    item_id: id,
    title,
    brief,
    acceptance,
    slot_path: slotPath,
    check_kind: 'auto',
    points,
    depends_on: [],
    spec: { ...spec },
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
