#!/usr/bin/env node
// Checks one plant file. Data only: parse, validate, expand under a symbol
// budget, trace with exact fixed-point turtle steps, verify bed bounds,
// growth, real branching, active rules and originality. Nothing in the file
// is ever executed or rendered here. The format is documented in docs/FORMAT.md.
//
//   node tools/desk-check/plant.mjs plants/g004.json [--existing plants] [--specs desk/items]             (local)
//   node base/tools/desk-check/plant.mjs --gate scratch/gate.json --existing base/plants --specs base/desk/items --out scratch  (CI)
//
// --existing is the folder of plants already merged (in CI, base/plants).
// --specs is the folder of work item files (in CI, base/desk/items).
// Both are fixed base paths written in the workflow, never values from the PR.
import { closeSync, constants, fstatSync, openSync, readFileSync, readdirSync, readSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { canopyProfile, canopyDistance } from './lib/canopy.mjs';
import { parseStrictJson } from './lib/strict-json.mjs';
import { finish, safeText, summary, decodeUtf8 } from './lib/common.mjs';
import {
  UNIT,
  RULE_LHS,
  PALETTE,
  ENGINE_LIMITS,
  validatePatternString,
  expandGenerations,
  traceTurtle,
  visualSignature,
  normalizedRulesKey,
  drawnShapeKey,
} from './lib/lsystem.mjs';

export const LIMITS = Object.freeze({
  maxBytes: 4096,
  titleMax: 60,
  noteMax: 200,
  maxDepth: 4,
  ...ENGINE_LIMITS,
});

const TOP_KEYS = new Set(['id', 'title', 'author_note', 'axiom', 'rules', 'angle', 'generations', 'colours']);
const COLOUR_KEYS = ['stem', 'leaf', 'blossom'];
const ORIGINAL_KEYS = [
  'bed_width',
  'bed_height',
  'min_height',
  'min_width',
  'min_segments',
  'min_branch_points',
  'min_tips',
  'min_generations',
  'min_rules',
  'min_accents',
];

const QUALITY_LIMITS = { min_axes: 12, min_foliage_bands: 8, min_distance: 100 };
export const SPEC_KEYS = [...ORIGINAL_KEYS, ...Object.keys(QUALITY_LIMITS)];
// The worked format example remains available for learning and comparison.
const example = { axiom: 'X', rules: { X: 'F[-FXL][+FXP]FX', F: 'FF' }, angle: 28 };
const exampleKey = normalizedRulesKey(example);
const exampleMass = canopyProfile(traceTurtle(expandGenerations(example.axiom, example.rules, 3).strings[3], 28)).mass;

const ID_RE = /^g(?:00[1-9]|0[1-9][0-9]|1[01][0-9]|120)$/;
const PLANT_FILE_RE = /^g(?:00[1-9]|0[1-9][0-9]|1[01][0-9]|120)\.json$/;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Control characters, bidi overrides and zero-width characters.
const BAD_CHARS = new RegExp('[\\x00-\\x1f\\x7f-\\x9f\\u200b-\\u200f\\u202a-\\u202e\\u2028\\u2029\\u2066-\\u2069\\ufeff]');
const BLANK_TITLE = /^[\p{White_Space}\p{Default_Ignorable_Code_Point}\u2800]*$/u;
const URL_PATTERNS = [
  /(?:^|[^a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\//i,
  /\b(?:data|javascript|vbscript|file|blob|mailto|about|ws|wss):/i,
  /\b(?:https?|ftps?|ssh|tel|sms|urn|magnet|ipfs|ipns):(?=\S)/i,
  /(?:^|[^\p{L}\p{N}])\/\/(?:localhost\b|[\p{L}\p{N}-]+[./:?#]|\[[0-9a-f:]+\])/iu,
  /\bwww\./i,
  /(?<![\p{L}\p{N}-])[\p{L}\p{N}-]+\.(?:com|net|org|edu|gov|mil|int|io|ai|dev|app|xyz|co|me|gg|ly|to|sh|info|biz|site|online|link|click|page)\b/iu,
];

const hasUrl = (s) => URL_PATTERNS.some((re) => re.test(s));

function visitStrings(value, fn) {
  if (typeof value === 'string') fn(value);
  else if (Array.isArray(value)) value.forEach((v) => visitStrings(v, fn));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) (fn(k), visitStrings(v, fn));
}

function checkText(name, value, max, required, errors) {
  if (value === undefined && !required) return;
  if (typeof value !== 'string') return errors.push(`${name} must be text`);
  if (required && (value.trim().length === 0 || BLANK_TITLE.test(value))) {
    return errors.push(`${name} must not be empty or visually blank`);
  }
  if ([...value].length > max) return errors.push(`${name} must be at most ${max} characters`);
  if (!value.isWellFormed()) return errors.push(`${name} contains an unpaired Unicode surrogate`);
  if (BAD_CHARS.test(value)) return errors.push(`${name} contains control, invisible or bidi characters`);
}

function parseWholeNumber(token) {
  const [coefficient, exponent = '0'] = token.toLowerCase().split('e');
  const [integer, fraction = ''] = coefficient.split('.');
  const digits = (integer + fraction).replace(/^-/, '');
  let end = digits.length;
  while (end > 0 && digits[end - 1] === '0') end--;
  if (end === 0) return 0;
  // Decide divisibility in decimal before Number can round a fraction to an integer.
  if (fraction.length - Number(exponent) > digits.length - end) {
    throw new Error('angle and generations must each be a whole number');
  }
  return Number(token);
}

function readPlantFile(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return { reason: 'the plant must be a regular file' };
    const tooLarge = { reason: `file is too large (max ${LIMITS.maxBytes} bytes)` };
    if (stat.size > LIMITS.maxBytes) return tooLarge;
    const buffer = Buffer.alloc(LIMITS.maxBytes + 1);
    let received = 0;
    while (received < buffer.length) {
      const count = readSync(fd, buffer, received, buffer.length - received, null);
      if (count === 0) break;
      received += count;
    }
    return received > LIMITS.maxBytes ? tooLarge : decodeUtf8(buffer.subarray(0, received));
  } finally {
    closeSync(fd);
  }
}

function fmtUnits(ticks) {
  return (ticks / UNIT).toFixed(2);
}

// Validates an item's `spec` object. Returns null if valid, else a one-line reason.
export function validateSpec(spec, { historical = false } = {}) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return 'missing or invalid item spec';
  const keys = Object.keys(spec);
  const required = historical ? ORIGINAL_KEYS : SPEC_KEYS;
  if (keys.length !== required.length || !required.every((k) => Object.hasOwn(spec, k))) {
    return `item spec must have exact keys ${required.join(', ')}`;
  }
  if (!Number.isInteger(spec.bed_width) || spec.bed_width < 10 || spec.bed_width > 120) {
    return 'item spec bed_width must be an integer from 10 to 120';
  }
  if (!Number.isInteger(spec.bed_height) || spec.bed_height < 10 || spec.bed_height > 120) {
    return 'item spec bed_height must be an integer from 10 to 120';
  }
  if (!Number.isInteger(spec.min_height) || spec.min_height < 1 || spec.min_height > spec.bed_height) {
    return 'item spec min_height must be an integer from 1 to bed_height';
  }
  if (!Number.isInteger(spec.min_width) || spec.min_width < 1 || spec.min_width > spec.bed_width) {
    return 'item spec min_width must be an integer from 1 to bed_width';
  }
  if (!Number.isInteger(spec.min_segments) || spec.min_segments < 1 || spec.min_segments > LIMITS.maxDrawnSegments) {
    return `item spec min_segments must be an integer from 1 to ${LIMITS.maxDrawnSegments}`;
  }
  if (!Number.isInteger(spec.min_branch_points) || spec.min_branch_points < 1 || spec.min_branch_points > 1000) {
    return 'item spec min_branch_points must be an integer from 1 to 1000';
  }
  if (!Number.isInteger(spec.min_tips) || spec.min_tips < 2 || spec.min_tips > 1000) {
    return 'item spec min_tips must be an integer from 2 to 1000';
  }
  if (!Number.isInteger(spec.min_generations) || spec.min_generations < LIMITS.minGenerations || spec.min_generations > LIMITS.maxGenerations) {
    return `item spec min_generations must be an integer from ${LIMITS.minGenerations} to ${LIMITS.maxGenerations}`;
  }
  if (!Number.isInteger(spec.min_rules) || spec.min_rules < LIMITS.minRules || spec.min_rules > LIMITS.maxRules) {
    return `item spec min_rules must be an integer from ${LIMITS.minRules} to ${LIMITS.maxRules}`;
  }
  if (!Number.isInteger(spec.min_accents) || spec.min_accents < 0 || spec.min_accents > LIMITS.maxDrawnAccents) {
    return `item spec min_accents must be an integer from 0 to ${LIMITS.maxDrawnAccents}`;
  }
  if (!historical) {
    for (const [key, max] of Object.entries(QUALITY_LIMITS)) {
      if (!Number.isInteger(spec[key]) || spec[key] < 1 || spec[key] > max) {
        return `item spec ${key} must be an integer from 1 to ${max}`;
      }
    }
  }
  return null;
}

// Reads and validates desk/items/<itemId>.json from a fixed base folder.
// Throws a one-line Error if missing or malformed; never defaults.
export function loadSpec(specsDir, itemId) {
  if (!ID_RE.test(itemId ?? '')) throw new Error(`invalid item id "${safeText(itemId, 40)}"`);
  const path = join(specsDir, `${itemId}.json`);
  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`no item spec found at desk/items/${itemId}.json`);
  }
  let item;
  try {
    item = JSON.parse(raw);
  } catch {
    throw new Error(`desk/items/${itemId}.json is not valid JSON`);
  }
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new Error(`desk/items/${itemId}.json must be a JSON object`);
  }
  if (item.item_id !== itemId) {
    throw new Error(`desk/items/${itemId}.json item_id does not match ${itemId}`);
  }
  const specErr = validateSpec(item.spec);
  if (specErr) throw new Error(`desk/items/${itemId}.json: ${specErr}`);
  return item.spec;
}

// Parse and validate plant JSON fields and L-system syntax (before expansion).
// Used by checkPlant, loadExistingKeys, and the registry index builder.
export function parsePlantData(text, { expectedId } = {}) {
  const errors = [];
  if (typeof text !== 'string') return { ok: false, errors: ['file is not text'], plant: null, bytes: 0 };
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > LIMITS.maxBytes) {
    return { ok: false, errors: [`file is too large (${bytes} bytes, max ${LIMITS.maxBytes})`], plant: null, bytes };
  }
  if (hasUrl(text)) errors.push('the file contains a URL; plants may not reference anything outside themselves');

  let plant;
  try {
    plant = parseStrictJson(text, {
      maxDepth: LIMITS.maxDepth, maxLength: LIMITS.maxBytes, parseNumber: parseWholeNumber,
    });
  } catch (e) {
    errors.push(`not valid plant JSON: ${safeText(e.message, 120)}`);
    return { ok: false, errors, plant: null, bytes };
  }
  if (!plant || typeof plant !== 'object' || Array.isArray(plant)) {
    errors.push('the file must be a JSON object');
    return { ok: false, errors, plant: null, bytes };
  }
  visitStrings(plant, (s) => {
    if (hasUrl(s) && !errors.some((e) => e.includes('URL'))) {
      errors.push('the file contains a URL; plants may not reference anything outside themselves');
    }
  });
  for (const k of Object.keys(plant)) {
    if (!TOP_KEYS.has(k)) errors.push(`unknown key "${safeText(k, 40)}"`);
  }

  if (typeof plant.id !== 'string' || !ID_RE.test(plant.id)) {
    errors.push('id must be a plant id from g001 to g120');
  } else if (expectedId !== undefined && plant.id !== expectedId) {
    errors.push(`id "${plant.id}" must equal the file name (${expectedId})`);
  }
  checkText('title', plant.title, LIMITS.titleMax, true, errors);
  checkText('author_note', plant.author_note, LIMITS.noteMax, false, errors);

  const axiomErr = validatePatternString('axiom', plant.axiom, LIMITS.maxAxiomLen);
  if (axiomErr) errors.push(axiomErr);

  if (!plant.rules || typeof plant.rules !== 'object' || Array.isArray(plant.rules)) {
    errors.push('rules must be a JSON object mapping single symbols to replacement strings');
  } else {
    const ruleKeys = Object.keys(plant.rules);
    if (ruleKeys.length < LIMITS.minRules || ruleKeys.length > LIMITS.maxRules) {
      errors.push(`rules must have between ${LIMITS.minRules} and ${LIMITS.maxRules} entries (got ${ruleKeys.length})`);
    }
    for (const k of ruleKeys) {
      if (!RULE_LHS.has(k)) {
        errors.push(`rule key "${safeText(k, 16)}" is not allowed (allowed keys: F, G, X, Y, A, B)`);
        continue;
      }
      const v = plant.rules[k];
      const rhsErr = validatePatternString(`rule "${k}"`, v, LIMITS.maxRuleLen);
      if (rhsErr) errors.push(rhsErr);
      else if (v === k) errors.push(`rule "${k}" is an identity rule (${k} -> ${k}) and does nothing`);
    }
  }

  if (!Number.isInteger(plant.angle) || plant.angle < LIMITS.minAngle || plant.angle > LIMITS.maxAngle) {
    errors.push(`angle must be a whole number from ${LIMITS.minAngle} to ${LIMITS.maxAngle} degrees`);
  }

  if (!Number.isInteger(plant.generations) || plant.generations < LIMITS.minGenerations || plant.generations > LIMITS.maxGenerations) {
    errors.push(`generations must be a whole number from ${LIMITS.minGenerations} to ${LIMITS.maxGenerations}`);
  }

  if (!plant.colours || typeof plant.colours !== 'object' || Array.isArray(plant.colours)) {
    errors.push('colours must be a JSON object with keys stem, leaf, blossom');
  } else {
    const cKeys = Object.keys(plant.colours);
    if (cKeys.length !== COLOUR_KEYS.length || !COLOUR_KEYS.every((k) => Object.hasOwn(plant.colours, k))) {
      errors.push('colours must have exact keys stem, leaf, blossom');
    } else {
      for (const k of COLOUR_KEYS) {
        const val = plant.colours[k];
        if (typeof val !== 'string' || !Object.hasOwn(PALETTE, val)) {
          errors.push(`colours.${k} must be a name from the fixed palette (see docs/FORMAT.md)`);
        }
      }
    }
  }

  return { ok: errors.length === 0, errors, plant, bytes };
}

// Loads canonical rules keys and drawn shape keys for every existing plant in
// `dir`, optionally skipping `skipName`.
export function loadExistingKeys(dir, { skipName } = {}) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    if (name === skipName || !PLANT_FILE_RE.test(name)) continue;
    try {
      const { text, reason } = readPlantFile(join(dir, name));
      if (reason) continue;
      const parsed = parsePlantData(text, { expectedId: basename(name, '.json') });
      if (!parsed.ok || !parsed.plant) continue;
      const p = parsed.plant;
      const exp = expandGenerations(p.axiom, p.rules, p.generations);
      if (!exp.ok) continue;
      const traced = traceTurtle(exp.strings[p.generations], p.angle);
      if (!traced.ok) continue;
      out.push({
        name,
        mass: canopyProfile(traced).mass,
        rulesKey: normalizedRulesKey(p),
        shapeKey: drawnShapeKey(traced),
        grammar: p,
        growth: exp.strings,
      });
    } catch {
      // Skip malformed files in existing dir without crashing the check.
    }
  }
  return out;
}

function matchesShapeAtAge(entry, age, final, shapeKey) {
  const plant = entry.grammar;
  if (!plant || plant.generations === age) return false;
  let symbols = entry.growth[age];
  if (symbols === undefined) {
    const extension = expandGenerations(plant.axiom, plant.rules, age);
    if (!extension.ok) return false;
    symbols = extension.strings[age];
  }
  const drawn = traceTurtle(symbols, plant.angle);
  return drawn.ok && drawn.uniqueSegments === final.uniqueSegments && drawn.spanX === final.spanX &&
    drawn.maxY - drawn.minY === final.maxY - final.minY && drawnShapeKey(drawn) === shapeKey;
}

// Checks whether every declared rule visibly affects the final drawn plant.
// Returns a rejection reason, or null when every rule matters.
function checkRuleEffects(plant, fullSignature, { maxSymbols, maxDrawnAccents }) {
  for (const k of Object.keys(plant.rules)) {
    const reduced = {};
    for (const [rk, rv] of Object.entries(plant.rules)) {
      if (rk !== k) reduced[rk] = rv;
    }
    const exp = expandGenerations(plant.axiom, reduced, plant.generations, { maxSymbols });
    if (!exp.ok) return `too large to verify: could not compare the plant without rule "${k}"`;
    const symbols = exp.strings[plant.generations];
    // An omitted rule leaves one symbol where a nonempty derivation used to be.
    // This can add redundant draw steps but cannot increase the symbol count.
    const traced = traceTurtle(symbols, plant.angle, { maxDrawnSegments: symbols.length, maxDrawnAccents });
    if (!traced.ok) return `too large to verify: could not trace the plant without rule "${k}"`;
    if (visualSignature(traced) === fullSignature) {
      return `rule "${k}" has no visible effect on the final plant; remove it or make it part of the plant`;
    }
  }
  return null;
}

// Full check enforcing every rule of docs/FORMAT.md.
// Returns { ok, errors: [one-line strings], stats }.
export function checkPlant(text, {
  expectedId,
  spec,
  existing,
  historical = false,
  maxSymbols = LIMITS.maxSymbols,
  maxDrawnSegments = LIMITS.maxDrawnSegments,
  maxDrawnAccents = LIMITS.maxDrawnAccents,
} = {}) {
  const parsed = parsePlantData(text, { expectedId });
  const errors = [...parsed.errors];
  const done = (stats = null) => ({ ok: errors.length === 0, errors, stats });

  const specErr = validateSpec(spec, { historical });
  if (specErr) {
    errors.push(specErr);
    return done();
  }
  if (!parsed.ok || !parsed.plant) return done();

  const plant = parsed.plant;
  const ruleCount = Object.keys(plant.rules).length;

  // Item pre-expansion limits.
  if (plant.generations < spec.min_generations) {
    errors.push(`plant uses ${plant.generations} ${plant.generations === 1 ? 'generation' : 'generations'}, this bed requires at least ${spec.min_generations}`);
  }
  if (ruleCount < spec.min_rules) {
    errors.push(`plant defines ${ruleCount} ${ruleCount === 1 ? 'rule' : 'rules'}, this bed requires at least ${spec.min_rules}`);
  }
  if (errors.length > 0) return done();

  // Expand all generations under the explicit symbol budget.
  const exp = expandGenerations(plant.axiom, plant.rules, plant.generations, { maxSymbols });
  if (!exp.ok) {
    errors.push(`too large to verify: expansion exceeded the symbol budget (${maxSymbols} symbols) at generation ${exp.generation}; shorten your rules or use fewer generations`);
    return done();
  }

  // Every declared rule must fire during expansion.
  for (const k of Object.keys(plant.rules)) {
    if (!exp.firedRules.has(k)) {
      errors.push(`rule "${k}" never fires during expansion; remove unused rules`);
    }
  }
  if (errors.length > 0) return done();

  // Trace every generation 0..generations with exact fixed-point turtle steps.
  const halfBedW = spec.bed_width * (UNIT / 2);
  const maxBedH = spec.bed_height * UNIT;
  const traces = [];

  for (let g = 0; g <= plant.generations; g++) {
    const t = traceTurtle(exp.strings[g], plant.angle, {
      maxStackDepth: LIMITS.maxStackDepth,
      maxDrawnSegments,
      maxDrawnAccents,
    });
    if (!t.ok) {
      if (t.reason === 'segments_budget') {
        errors.push(`too large to verify: generation ${g} exceeded the segment budget (${maxDrawnSegments} drawn segments)`);
      } else if (t.reason === 'accents_budget') {
        errors.push(`too large to verify: generation ${g} exceeded the accent budget (${maxDrawnAccents} leaves/blossoms)`);
      } else if (t.reason === 'stack_depth') {
        errors.push(`generation ${g} exceeded the maximum branch nesting depth (${LIMITS.maxStackDepth})`);
      } else {
        errors.push(`generation ${g} failed turtle verification (${t.reason})`);
      }
      return done();
    }
    traces.push(t);

    // Stay strictly inside the bed at every generation.
    if (t.minY < 0) {
      errors.push(`generation ${g} dips below the soil line (min y = ${fmtUnits(t.minY)}, must be >= 0)`);
      return done();
    }
    if (t.maxY > maxBedH) {
      errors.push(`generation ${g} exceeds the bed height (${fmtUnits(t.maxY)} > ${spec.bed_height})`);
      return done();
    }
    if (t.minX < -halfBedW || t.maxX > halfBedW) {
      const halfUnits = spec.bed_width / 2;
      errors.push(`generation ${g} extends past the bed walls (x in [${fmtUnits(t.minX)}, ${fmtUnits(t.maxX)}], allowed [${-halfUnits}, ${halfUnits}])`);
      return done();
    }
    // Every generation must visibly grow more unique stem segments than the previous one.
    if (g > 0 && t.uniqueSegments <= traces[g - 1].uniqueSegments) {
      errors.push(`generation ${g} does not grow new stem segments (${t.uniqueSegments} <= ${traces[g - 1].uniqueSegments} at generation ${g - 1})`);
      return done();
    }
  }

  const final = traces[plant.generations];
  const stats = {
    generations: plant.generations,
    rules: ruleCount,
    angle: plant.angle,
    symbols: exp.strings[plant.generations].length,
    width: Number((final.spanX / UNIT).toFixed(2)),
    height: Number((final.heightY / UNIT).toFixed(2)),
    drawn_segments: final.drawnSegments,
    unique_segments: final.uniqueSegments,
    branch_points: final.branchPoints,
    tips: final.tips,
    accents: final.uniqueAccents,
    leaves: final.uniqueLeaves,
    blossoms: final.uniqueBlossoms,
    bytes: parsed.bytes,
  };

  // Final generation quality, branching and size requirements.
  if (final.heightY < spec.min_height * UNIT) {
    errors.push(`plant is too short: height is ${fmtUnits(final.heightY)}, this bed requires at least ${spec.min_height}`);
  }
  if (final.spanX < spec.min_width * UNIT) {
    errors.push(`plant is too narrow: horizontal span is ${fmtUnits(final.spanX)}, this bed requires at least ${spec.min_width}`);
  }
  if (final.uniqueSegments < spec.min_segments) {
    errors.push(`plant has only ${final.uniqueSegments} unique stem segments, this bed requires at least ${spec.min_segments}`);
  }
  if (final.uniqueSegments > 0 && final.drawnSegments > LIMITS.maxOverdrawRatio * final.uniqueSegments) {
    errors.push(`too much stem retracing: ${final.drawnSegments} drawn steps for only ${final.uniqueSegments} unique segments (max ${LIMITS.maxOverdrawRatio}x overdraw)`);
  }
  if (final.branchPoints < spec.min_branch_points) {
    errors.push(`plant does not branch enough: ${final.branchPoints} fork junctions (degree >= 3), this bed requires at least ${spec.min_branch_points}`);
  }
  if (final.tips < spec.min_tips) {
    errors.push(`plant has too few branch tips: ${final.tips} tips, this bed requires at least ${spec.min_tips}`);
  }
  if (final.uniqueAccents < spec.min_accents) {
    errors.push(`plant has ${final.uniqueAccents} distinct leaf/blossom positions, this bed requires at least ${spec.min_accents}`);
  }
  const profile = historical ? null : canopyProfile(final);
  if (profile) {
    if (normalizedRulesKey({ ...plant, angle: 28 }) === exampleKey) {
      errors.push('0 branching-pattern changes from the format example, this bed needs an original grammar');
    }
    stats.axes = profile.axes;
    stats.foliage_bands = profile.bands;
    if (profile.axes < spec.min_axes) {
      errors.push(`${profile.axes} stem directions with two or more segments, this bed needs at least ${spec.min_axes}`);
    }
    if (profile.bands < spec.min_foliage_bands) {
      errors.push(`foliage in ${profile.bands} of eight height bands, this bed needs at least ${spec.min_foliage_bands}`);
    }
  }
  if (errors.length > 0) return done(stats);

  // Every declared rule must visibly affect the final plant.
  const fullSig = visualSignature(final);
  const ruleError = checkRuleEffects(plant, fullSig, { maxSymbols, maxDrawnAccents });
  if (ruleError) {
    errors.push(ruleError);
    return done(stats);
  }

  // Originality: reject same normalised rules OR same drawn shape (or mirror).
  if (Array.isArray(existing)) {
    const myRulesKey = normalizedRulesKey(plant);
    const sameRules = existing.find((e) => e.rulesKey === myRulesKey);
    if (sameRules) {
      errors.push(`this plant uses the same normalised rules as plants/${safeText(sameRules.name, 40)}; write your own grammar`);
      return done(stats);
    }
    const myShapeKey = drawnShapeKey(final);
    const sameShape = existing.find((e) => e.shapeKey === myShapeKey);
    if (sameShape) {
      errors.push(`this plant draws the same shape as plants/${safeText(sameShape.name, 40)} (or its mirror image); grow your own plant`);
      return done(stats);
    }
    // A different declared age must not hide a redraw of an existing grammar.
    // The catalog has at most 120 slots and each extra trace uses the normal caps.
    const sameAgeShape = existing.find((e) => matchesShapeAtAge(e, plant.generations, final, myShapeKey));
    if (sameAgeShape) {
      errors.push(`this plant draws the same shape as plants/${safeText(sameAgeShape.name, 40)} at generation ${plant.generations}; grow your own plant`);
      return done(stats);
    }
  }

  if (profile) {
    const references = [{ name: 'the format example', mass: exampleMass }, ...(existing ?? [])];
    for (const entry of references) {
      if (!entry.mass) continue;
      const distance = canopyDistance(profile.mass, entry.mass);
      if (distance < spec.min_distance) {
        errors.push(`canopy distance from ${safeText(entry.name, 40)} is ${(Math.floor(distance * 100) / 100).toFixed(2)}%, this bed needs at least ${spec.min_distance}%. Change the placement of the main boughs`);
        break;
      }
    }
  }

  return done(stats);
}

export function statsSummary(itemId, stats) {
  if (!stats) return itemId;
  return `${itemId} (${stats.width} x ${stats.height}, ${stats.generations} gen, ${stats.unique_segments} segments, ${stats.branch_points} forks, ${stats.tips} tips, ${stats.accents} accents)`;
}

export function reportMarkdown(itemId, r) {
  const lines = [`### desk-check: plant ${safeText(itemId, 10)} ${r.ok ? 'accepted' : 'rejected'}`, ''];
  if (r.stats) {
    lines.push('| metric | value |', '|---|---|');
    lines.push(`| size (w x h) | ${r.stats.width} x ${r.stats.height} |`);
    lines.push(`| generations | ${r.stats.generations} |`);
    lines.push(`| rules | ${r.stats.rules} |`);
    lines.push(`| angle | ${r.stats.angle} deg |`);
    lines.push(`| expanded symbols | ${r.stats.symbols} / ${LIMITS.maxSymbols} |`);
    lines.push(`| unique segments | ${r.stats.unique_segments} (${r.stats.drawn_segments} drawn) |`);
    lines.push(`| branch forks | ${r.stats.branch_points} |`);
    lines.push(`| branch tips | ${r.stats.tips} |`);
    lines.push(`| leaves & blossoms | ${r.stats.accents} (${r.stats.leaves}L, ${r.stats.blossoms}P) |`);
    if (r.stats.axes !== undefined) {
      lines.push(`| significant stem directions | ${r.stats.axes} |`);
      lines.push(`| occupied foliage bands | ${r.stats.foliage_bands} / 8 |`);
    }
    lines.push(`| bytes | ${r.stats.bytes} / ${LIMITS.maxBytes} |`);
  }
  for (const e of r.errors.slice(0, 20)) lines.push(`- ${safeText(e)}`);
  return lines.join('\n');
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      gate: { type: 'string' },
      out: { type: 'string' },
      id: { type: 'string' },
      existing: { type: 'string' },
      specs: { type: 'string' },
    },
  });
  let file, itemId;
  const out = values.out ? resolve(values.out) : null;
  if (values.gate) {
    const gate = JSON.parse(readFileSync(values.gate, 'utf8'));
    if (gate.kind === 'remove') {
      if (typeof gate.path !== 'string' || typeof gate.item_id !== 'string') {
        process.exit(finish(out, { stage: 'plant', accepted: false, reason: 'gate.json for a removal has no path or item id' }));
      }
      const what = `removal of ${safeText(gate.path, 200)} by the desk`;
      summary(`### desk-check: ${what} accepted`);
      process.exit(finish(out, { stage: 'plant', kind: 'remove', accepted: true, item_id: gate.item_id, summary: what }));
    }
    if (gate.kind !== 'add') {
      process.exit(finish(out, { stage: 'plant', accepted: false, reason: 'gate.json has an unknown kind' }));
    }
    if (!values.existing) {
      process.exit(finish(out, { stage: 'plant', accepted: false, reason: 'the plant step was called without --existing (the folder of plants already merged)' }));
    }
    if (!values.specs) {
      process.exit(finish(out, { stage: 'plant', accepted: false, reason: 'the plant step was called without --specs (the folder of item specs on base)' }));
    }
    file = join(dirname(values.gate), gate.file);
    itemId = gate.item_id;
  } else {
    file = positionals[0];
    itemId = values.id ?? basename(file ?? '', '.json');
  }
  if (!file) {
    console.log('usage: node tools/desk-check/plant.mjs <plant.json> [--id g004] [--existing plants] [--specs desk/items]');
    process.exit(2);
  }

  const specsDir = values.specs ? resolve(values.specs) : join(ROOT, 'desk', 'items');
  let spec;
  try {
    spec = loadSpec(specsDir, itemId);
  } catch (e) {
    const reason = safeText(e.message, 160);
    summary(`### desk-check: plant ${safeText(itemId, 10)} rejected\n\n- ${reason}`);
    process.exit(finish(out, { stage: 'plant', accepted: false, item_id: itemId, reason }));
  }

  let decoded;
  try {
    decoded = readPlantFile(file);
  } catch {
    decoded = { reason: 'could not read the plant file' };
  }

  let existing;
  if (!decoded.reason) {
    const existingDir = values.existing ? resolve(values.existing) : join(ROOT, 'plants');
    const slotName = `${itemId}.json`;
    const skipName = !values.gate && resolve(file) === join(existingDir, slotName) ? slotName : undefined;
    try {
      existing = loadExistingKeys(existingDir, { skipName });
    } catch {
      process.exit(finish(out, { stage: 'plant', accepted: false, item_id: itemId, reason: 'could not read the folder of existing plants given with --existing' }));
    }
  }

  const r = decoded.reason ? { ok: false, errors: [decoded.reason], stats: null } : checkPlant(decoded.text, { expectedId: itemId, spec, existing });
  summary(reportMarkdown(itemId, r));
  for (const e of r.errors) console.log(`  - ${safeText(e)}`);
  if (r.stats) {
    console.log(`  stats: ${r.stats.width} x ${r.stats.height}, ${r.stats.generations} gen, ${r.stats.unique_segments} segments, ${r.stats.branch_points} forks, ${r.stats.tips} tips, ${r.stats.accents} accents (${r.stats.symbols} symbols)`);
  }
  process.exit(
    finish(out, {
      stage: 'plant',
      accepted: r.ok,
      item_id: itemId,
      reason: r.errors[0],
      summary: statsSummary(itemId, r.stats),
      stats: r.stats,
    }),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
