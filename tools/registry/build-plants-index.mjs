#!/usr/bin/env node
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
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePlantData, loadSpec } from '../desk-check/plant.mjs';
import { UNIT, expandGenerations, traceTurtle } from '../desk-check/lib/lsystem.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HANDLE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const NOREPLY_RE = /^(?:[0-9]+\+)?([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})@users\.noreply\.github\.com$/i;
const DESK_APP_RE = /^\d+\+loopfunder-desk\[bot\]@users\.noreply\.github\.com$/;
const BUILDER_LINE_RE = /^Builder: ~([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})$/;

export function handleFrom({ email, name }) {
  const m = NOREPLY_RE.exec(email ?? '');
  if (m) return m[1].toLowerCase();
  if (typeof name === 'string' && HANDLE_RE.test(name)) return name.toLowerCase();
  return null;
}

export function authorFrom({ email, name, message }) {
  if (DESK_APP_RE.test(email ?? '')) {
    for (const line of String(message ?? '').split(/\r?\n/)) {
      const m = BUILDER_LINE_RE.exec(line);
      if (m) return `~${m[1].toLowerCase()}`;
    }
  }
  return handleFrom({ email, name });
}

// git log output, one record per adding commit ("e-mail NUL name NUL message RS"), newest first
// (--topo-order: a commit is listed before its ancestors whatever its date says). The commit that
// added the file as it exists now is the first record.
export function parseLog(out) {
  const records = String(out).split('\x1e').map((r) => r.replace(/^\n/, '')).filter((r) => r.trim());
  const newest = records[0];
  if (!newest) return {};
  const [email, name, message] = newest.split('\0');
  return { email, name, message };
}

function defaultBedSize(trace) {
  const maxAbsX = Math.max(Math.abs(trace.minX), Math.abs(trace.maxX));
  const w = Math.max(32, Math.ceil((maxAbsX * 2) / UNIT));
  const h = Math.max(32, Math.ceil(trace.maxY / UNIT));
  return { bed_width: w % 2 === 0 ? w : w + 1, bed_height: h };
}

// entries: [{ file: 'g001.json', text, email, name, message, spec? }] -> { index, skipped }
export function buildPlantsIndex(entries) {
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
      plants.push({
        id,
        title: p.title,
        author_note: p.author_note ?? '',
        author: authorFrom(e) ?? 'unknown',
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

export function serialize(index) {
  return `${JSON.stringify(index, null, 2)}\n`;
}

export function addedBy(file, cwd = ROOT) {
  try {
    return parseLog(execFileSync('git', ['log', '--topo-order', '--diff-filter=A', '--format=%ae%x00%an%x00%B%x1e', '--', `plants/${file}`], { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString());
  } catch {
    return {};
  }
}

function main() {
  const dir = join(ROOT, 'plants');
  const specsDir = join(ROOT, 'desk', 'items');
  const files = readdirSync(dir).filter((f) => /^g[0-9]{3}\.json$/.test(f));
  const entries = files.map((file) => {
    const id = file.replace(/\.json$/, '');
    let spec = null;
    try {
      spec = loadSpec(specsDir, id);
    } catch {
      spec = null;
    }
    return { file, text: readFileSync(join(dir, file), 'utf8'), spec, ...addedBy(file) };
  });
  const { index, skipped } = buildPlantsIndex(entries);
  for (const s of skipped) console.log(`skipped ${s.file}: ${s.reason}`);
  const next = serialize(index);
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
