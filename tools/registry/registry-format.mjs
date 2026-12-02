#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { credit, addedCredit } from './history.mjs';
import { loadProject } from '../desk-check/lib/common.mjs';
// Builds plants/index.json from the plant files and the git history. The file
// is never committed: .github/workflows/main.yml builds it when the site is
// deployed, and you build it locally to preview.
//   node tools/registry/build-plants-index.mjs           write plants/index.json
//   node tools/registry/build-plants-index.mjs --check   exit 1 if it would change
//
// Author: the GitHub handle of whoever added the file, taken from the commit
// that added it (git log --diff-filter=A). A plant can be removed by the desk
// and added again later, so the credit comes from the most recent addition:
// the file as it exists now. With squash merges made through the GitHub API
// that commit's author is the pull request author; the handle is read from the
// noreply e-mail when present, otherwise the author name is used if it looks
// like a handle.
//
// A builder without a GitHub account: the desk's GitHub App opens the pull
// request and squash-merges it with the message "Builder: ~name". Only when
// the adding commit was authored by that App (its noreply e-mail) and its
// message has that exact line is the author "~name". The same line in anyone
// else's commit is ignored.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePlantData, loadSpec } from '../desk-check/plant.mjs';
import { UNIT, expandGenerations, traceTurtle } from '../desk-check/lib/lsystem.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export { handleFrom, parseLog } from './history.mjs';
// Public GitHub commit records corroborate these logins for these additions.
// A later replant has a different adding revision, even in the same bed.
const githubAuthors = new Map([
  ['76210775b3e29c560e5cbb2273ee72db1d11d519', 'msanchezgrice'],
  ['517797a645d27eb5e85502ec11c17c33f1dff838', 'msanchezgrice'],
  ['5721a830eac6f7007129c14ead0833b27a7bfcd9', 'msanchezgrice'],
]);
export function authorFrom(record) {
  return credit(record, loadProject(join(ROOT, 'desk/project.json')).desk_bot_id);
}

function defaultBedSize(trace) {
  const maxAbsX = Math.max(Math.abs(trace.minX), Math.abs(trace.maxX));
  const w = Math.max(32, Math.ceil((maxAbsX * 2) / UNIT));
  const h = Math.max(32, Math.ceil(trace.maxY / UNIT));
  return { bed_width: w % 2 === 0 ? w : w + 1, bed_height: h };
}

// entries: [{ file: 'g001.json', text, email, name, message, spec? }] -> { index, skipped }
export function buildPlantsIndex(entries, legacy = {}) {
  const plants = [];
  const skipped = [];
  for (const e of [...entries].sort((a, b) => a.file.localeCompare(b.file))) {
    const id = e.file.replace(/\.json$/, '');
    try {
      const parsed = parsePlantData(e.text, { expectedId: id });
      if (!parsed.ok || !parsed.plant) {
        skipped.push({ file: e.file, reason: parsed.errors[0] ?? 'invalid plant' });
        continue;
      }
      const p = parsed.plant;
      const exp = expandGenerations(p.axiom, p.rules, p.generations);
      if (!exp.ok) {
        skipped.push({ file: e.file, reason: `symbol budget exceeded at generation ${exp.generation}` });
        continue;
      }
      const final = traceTurtle(exp.strings[p.generations], p.angle);
      if (!final.ok) {
        skipped.push({ file: e.file, reason: `turtle failed: ${final.reason}` });
        continue;
      }
      if (final.uniqueSegments === 0 || final.branchPoints === 0) {
        skipped.push({ file: e.file, reason: 'plant has no branching stems' });
        continue;
      }
      const bed = e.spec
        ? { bed_width: e.spec.bed_width, bed_height: e.spec.bed_height }
        : defaultBedSize(final);
      const author = authorFrom(e) ?? 'unknown';
      const login = githubAuthors.get(e.commit);
      plants.push({
        id,
        title: p.title,
        floor: legacy[id]?.sha256 === createHash('sha256').update(e.text).digest('hex') ? 'early' : 'current',
        publication_order: e.publication_order,
        author_note: p.author_note ?? '',
        author,
        ...(login === author ? { github_login: login } : {}),
        axiom: p.axiom,
        rules: p.rules,
        angle: p.angle,
        generations: p.generations,
        colours: p.colours,
        bed_width: bed.bed_width,
        bed_height: bed.bed_height,
        width: Number((final.spanX / UNIT).toFixed(2)),
        height: Number((final.heightY / UNIT).toFixed(2)),
        unique_segments: final.uniqueSegments,
        branch_points: final.branchPoints,
        tips: final.tips,
        accents: final.uniqueAccents,
      });
    } catch (err) {
      skipped.push({ file: e.file, reason: err?.message ?? 'failed to process plant' });
    }
  }
  return { index: { version: 1, generated_by: 'tools/registry/build-plants-index.mjs', plants }, skipped };
}

// Bed availability follows the verified catalogue each time main publishes.
export function withBeds(index, items) {
  const byId = new Map(items.map(item => [item.item_id, item]));
  const filled = new Set(index.plants.map(plant => plant.id));
  return { ...index, plants: index.plants.map(plant => ({ ...plant, tier: byId.get(plant.id)?.detail.tier })),
    open: items.filter(item => !filled.has(item.item_id)).map(({ item_id, title, detail }) =>
      ({ id: item_id, title, ...detail, preview: `thumbs/slot-${item_id}.svg` })) };
}

export function serialize(index) {
  return `${JSON.stringify(index, null, 2)}\n`;
}

export function addedBy(file, cwd = ROOT) {
  const path = 'plants/' + file;
  const record = addedCredit(path, cwd);
  if (!record.email || authorFrom(record)?.startsWith('~')) return record;
  const commit = execFileSync('git', ['--literal-pathspecs', 'log', '-1', '--topo-order',
    '--diff-filter=A', '--format=%H', '--', path], { cwd, encoding: 'utf8' }).trim();
  return { ...record, commit };
}

// Count additions on the published branch. A replant gets its new position,
// and plants added together share a position regardless of author clock.
export function plantAdditions(root) {
  const log = execFileSync('git', ['log', '--reverse', '--first-parent', '--no-renames',
    '--diff-filter=A', '--name-only', '--format=tformat:addition', '--', 'plants/g[0-9][0-9][0-9].json'],
    { cwd: root, encoding: 'utf8' });
  const orders = new Map();
  let order = 0;
  for (const line of log.split('\n')) {
    if (line === 'addition') order++;
    const match = /^plants\/(g\d{3}\.json)$/.exec(line);
    if (match) orders.set(match[1], order);
  }
  return orders;
}

export function main() {
  const dir = join(ROOT, 'plants');
  const specsDir = join(ROOT, 'desk', 'items');
  const files = readdirSync(dir).filter((f) => /^g[0-9]{3}\.json$/.test(f));
  const additions = plantAdditions(ROOT);
  const legacy = JSON.parse(readFileSync(join(ROOT, 'desk/legacy.json'), 'utf8'));
  const entries = files.map((file) => {
    const id = file.replace(/\.json$/, '');
    let spec = null;
    try {
      spec = loadSpec(specsDir, id);
    } catch {
      spec = null;
    }
    return { file, text: readFileSync(join(dir, file), 'utf8'), spec, publication_order: additions.get(file), ...addedBy(file) };
  });
  const { index, skipped } = buildPlantsIndex(entries, legacy);
  for (const s of skipped) console.log(`skipped ${s.file}: ${s.reason}`);
  const items = readdirSync(specsDir).filter(name => /^g\d{3}\.json$/.test(name)).sort()
    .map(name => JSON.parse(readFileSync(join(specsDir, name), 'utf8')));
  const next = serialize(withBeds(index, items));
  const target = join(dir, 'index.json');
  let prev = '';
  try {
    prev = readFileSync(target, 'utf8');
  } catch {}
  if (process.argv.includes('--check')) {
    if (prev !== next) {
      console.log('plants/index.json is out of date');
      process.exit(1);
    }
    return;
  }
  if (prev !== next) writeFileSync(target, next);
  console.log(`plants/index.json: ${index.plants.length} plants${prev === next ? ' (unchanged)' : ''}`);
}
