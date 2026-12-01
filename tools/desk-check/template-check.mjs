// The project's own check, called by tools/desk-check/local.mjs.
// CI calls plant.mjs directly with the same functions.
// Copies are compared with the plants/ folder and specs are read from
// desk/items/ of the checkout it runs in, leaving out the slot being checked.
import { join, basename } from 'node:path';
import { checkPlant, loadSpec, loadExistingKeys, statsSummary } from './plant.mjs';

export async function runTemplateCheck({ text, itemId, path, root }) {
  let spec;
  try {
    spec = loadSpec(join(root, 'desk', 'items'), itemId);
  } catch (e) {
    return { stage: 'plant', accepted: false, item_id: itemId, reason: e.message };
  }
  const existing = loadExistingKeys(join(root, 'plants'), { skipName: basename(path) });
  const r = checkPlant(text, { expectedId: itemId, spec, existing });
  for (const e of r.errors) console.log(`  - ${e}`);
  if (r.stats) {
    console.log(`  stats: ${r.stats.width} x ${r.stats.height}, ${r.stats.generations} gen, ${r.stats.unique_segments} segments, ${r.stats.branch_points} forks, ${r.stats.tips} tips, ${r.stats.accents} accents (${r.stats.symbols} symbols)`);
  }
  return {
    stage: 'plant',
    accepted: r.ok,
    item_id: itemId,
    reason: r.errors[0],
    summary: statsSummary(itemId, r.stats),
  };
}
