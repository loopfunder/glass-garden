import { UNIT, PALETTE, buildAllGenerations, describeGeneration } from './engine.js';
import { samples } from './samples.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const PLANT_ID_RE = /^g(?:00[1-9]|0[1-9][0-9]|1[01][0-9]|120)$/;
const RULE_KEY_RE = /^[FGXYAB]$/;
const PATTERN_RE = /^[FGXYABLP+\-\[\]]+$/;
const STEP_INTERVAL_MS = 650;

export function isPlantId(id) {
  return typeof id === 'string' && PLANT_ID_RE.test(id);
}

function validText(value, limit) {
  return typeof value === 'string' && [...value].length <= limit;
}

export function validateIndexEntry(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (!isPlantId(entry.id)) return false;
  if (!validText(entry.title, 60) || !entry.title.trim()) return false;
  if (entry.author !== undefined && typeof entry.author !== 'string') return false;
  if (entry.author_note !== undefined && !validText(entry.author_note, 200)) return false;
  if (typeof entry.axiom !== 'string' || entry.axiom.length < 1 || entry.axiom.length > 16 || !PATTERN_RE.test(entry.axiom)) return false;
  if (!entry.rules || typeof entry.rules !== 'object' || Array.isArray(entry.rules)) return false;
  const rKeys = Object.keys(entry.rules);
  if (rKeys.length < 1 || rKeys.length > 6) return false;
  for (const k of rKeys) {
    const v = entry.rules[k];
    if (!RULE_KEY_RE.test(k) || typeof v !== 'string' || v.length < 1 || v.length > 48 || !PATTERN_RE.test(v)) return false;
  }
  if (!Number.isInteger(entry.angle) || entry.angle < 5 || entry.angle > 90) return false;
  if (!Number.isInteger(entry.generations) || entry.generations < 1 || entry.generations > 8) return false;
  if (!entry.colours || typeof entry.colours !== 'object') return false;
  for (const role of ['stem', 'leaf', 'blossom']) {
    if (typeof entry.colours[role] !== 'string' || !Object.hasOwn(PALETTE, entry.colours[role])) return false;
  }
  if (!Number.isInteger(entry.bed_width) || entry.bed_width < 10 || entry.bed_width > 120) return false;
  if (!Number.isInteger(entry.bed_height) || entry.bed_height < 10 || entry.bed_height > 120) return false;
  return true;
}

export async function loadConservatory(fetchIndex = fetch) {
  try {
    const response = await fetchIndex('./plants/index.json');
    if (!response.ok) throw new Error('Conservatory index unavailable');
    const data = await response.json();
    if (!Array.isArray(data?.plants)) throw new Error('Invalid index');

    const ids = new Set();
    const plants = data.plants.map((entry) => {
      if (!validateIndexEntry(entry) || ids.has(entry.id)) {
        throw new Error('Invalid plant entry');
      }
      const frames = buildAllGenerations(entry);
      ids.add(entry.id);
      return { ...entry, frames };
    });
    return { plants, fallback: false };
  } catch {
    return {
      plants: samples.map((sample) => ({ ...sample, frames: buildAllGenerations(sample) })),
      fallback: true,
    };
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function renderAuthor(byline, author) {
  byline.replaceChildren();
  if (!author || author === 'unknown') {
    byline.hidden = true;
    return;
  }
  byline.hidden = false;
  if (author.startsWith('~') || author === 'conservatory') {
    byline.textContent = `by ${author}`;
    return;
  }
  byline.append('by ', el('span', 'author-handle', `@${author}`));
}

// Builds a pure SVG element rendering a plant frame inside its glass bed.
function createPlantSvg(plant, frame, { compact = false } = {}) {
  const bedW = plant.bed_width;
  const bedH = plant.bed_height;
  const padX = Math.max(2, bedW * 0.08);
  const padTop = Math.max(2.5, bedH * 0.09);
  const soilH = Math.max(2.2, bedH * 0.075);

  const vbX = -(bedW / 2 + padX);
  const vbY = -(bedH + padTop);
  const vbW = bedW + padX * 2;
  const vbH = bedH + padTop + soilH;

  const svg = svgEl('svg', {
    viewBox: `${vbX.toFixed(2)} ${vbY.toFixed(2)} ${vbW.toFixed(2)} ${vbH.toFixed(2)}`,
    class: compact ? 'plant-svg plant-svg--card' : 'plant-svg plant-svg--stage',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  // Glass bed interior panel
  svg.append(svgEl('rect', {
    x: (-bedW / 2).toFixed(2),
    y: (-bedH).toFixed(2),
    width: bedW.toFixed(2),
    height: bedH.toFixed(2),
    rx: (bedW * 0.025).toFixed(2),
    class: 'svg-glass-pane',
  }));

  // Subtle vertical iron mullions
  for (const frac of [-0.25, 0, 0.25]) {
    const mx = (bedW * frac).toFixed(2);
    svg.append(svgEl('line', {
      x1: mx,
      y1: (-bedH).toFixed(2),
      x2: mx,
      y2: '0',
      class: 'svg-mullion',
    }));
  }

  // Soil planter bed
  svg.append(svgEl('rect', {
    x: (-(bedW / 2) - padX * 0.35).toFixed(2),
    y: '0',
    width: (bedW + padX * 0.7).toFixed(2),
    height: (soilH * 0.78).toFixed(2),
    rx: (soilH * 0.2).toFixed(2),
    class: 'svg-soil',
  }));

  const stemHex = PALETTE[plant.colours.stem] ?? '#556b2f';
  const leafHex = PALETTE[plant.colours.leaf] ?? '#2e7d32';
  const blossomHex = PALETTE[plant.colours.blossom] ?? '#c84b6b';

  // Root seed marker when at generation 0 with no stems
  if (frame.segments.length === 0) {
    svg.append(svgEl('circle', {
      cx: '0',
      cy: (-soilH * 0.12).toFixed(2),
      r: Math.max(0.55, bedW * 0.018).toFixed(2),
      fill: stemHex,
    }));
  }

  // Stem segments tapered by branch nesting depth
  const baseStroke = Math.max(0.28, bedW * (compact ? 0.014 : 0.012));
  const stemGroup = svgEl('g', {
    stroke: stemHex,
    'stroke-linecap': 'round',
    fill: 'none',
  });
  for (const s of frame.segments) {
    const taper = Math.max(0.42, Math.pow(0.78, s.depth));
    stemGroup.append(svgEl('line', {
      x1: (s.x1 / UNIT).toFixed(3),
      y1: (-s.y1 / UNIT).toFixed(3),
      x2: (s.x2 / UNIT).toFixed(3),
      y2: (-s.y2 / UNIT).toFixed(3),
      'stroke-width': (baseStroke * taper).toFixed(3),
    }));
  }
  svg.append(stemGroup);

  // Leaves oriented along turtle heading
  const leafLen = Math.max(0.65, bedW * 0.024);
  const leafHalfW = leafLen * 0.42;
  const leafPath = `M 0 0 Q ${leafHalfW.toFixed(3)} ${(-leafLen * 0.45).toFixed(3)} 0 ${(-leafLen).toFixed(3)} Q ${(-leafHalfW).toFixed(3)} ${(-leafLen * 0.45).toFixed(3)} 0 0 Z`;
  const leafGroup = svgEl('g', {
    fill: leafHex,
    'fill-opacity': '0.9',
  });
  for (const leaf of frame.leaves) {
    const lx = (leaf.x / UNIT).toFixed(3);
    const ly = (-leaf.y / UNIT).toFixed(3);
    leafGroup.append(svgEl('path', {
      d: leafPath,
      transform: `translate(${lx} ${ly}) rotate(${leaf.h})`,
    }));
  }
  svg.append(leafGroup);

  // Round blossoms with a crisp outline for light colours.
  const petalR = Math.max(0.42, bedW * 0.015);
  const blossomGroup = svgEl('g', {
    fill: blossomHex,
    stroke: '#243028',
    'stroke-width': (petalR * 0.14).toFixed(3),
  });
  for (const b of frame.blossoms) {
    const bx = (b.x / UNIT).toFixed(3);
    const by = (-b.y / UNIT).toFixed(3);
    blossomGroup.append(svgEl('circle', {
      cx: bx,
      cy: by,
      r: petalR.toFixed(3),
    }));
  }
  svg.append(blossomGroup);

  return svg;
}

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function initConservatory() {
  const conservatorySection = document.getElementById('conservatory');
  const specimenSection = document.getElementById('specimen');
  if (!conservatorySection || !specimenSection) return;

  const conservatoryTitle = document.getElementById('conservatory-title');
  const countEl = document.getElementById('conservatory-count');
  const messageEl = document.getElementById('conservatory-message');
  const gridEl = document.getElementById('bed-grid');

  const bedIdEl = document.getElementById('plant-bed-id');
  const plantTitleEl = document.getElementById('plant-title');
  const authorEl = document.getElementById('plant-author');
  const noteEl = document.getElementById('plant-note');
  const statsEl = document.getElementById('plant-stats');
  const stageEl = document.getElementById('stage');
  const descEl = document.getElementById('bed-description');
  const statusEl = document.getElementById('growth-status');
  const readoutEl = document.getElementById('gen-readout');
  const grammarListEl = document.getElementById('grammar-list');
  const paletteRowEl = document.getElementById('palette-row');

  const prevGenBtn = document.getElementById('gen-prev');
  const toggleBtn = document.getElementById('gen-toggle');
  const nextGenBtn = document.getElementById('gen-next');
  const replayBtn = document.getElementById('gen-replay');
  const prevPlantBtn = document.getElementById('prev-plant');
  const backBtn = document.getElementById('back');
  const nextPlantBtn = document.getElementById('next-plant');

  let plants = [];
  let activeIndex = -1;
  let currentGen = 0;
  let timerId = null;

  function stopGrowth() {
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
    toggleBtn.textContent = 'Grow';
    toggleBtn.setAttribute('aria-pressed', 'false');
  }

  function renderActiveGeneration({ announce = true } = {}) {
    if (activeIndex < 0 || activeIndex >= plants.length) return;
    const plant = plants[activeIndex];
    const frame = plant.frames[currentGen];

    stageEl.replaceChildren(createPlantSvg(plant, frame));
    const description = describeGeneration(plant, frame);
    stageEl.setAttribute('aria-label', `${plant.title}, generation ${currentGen} of ${plant.generations}. Click to step or replay growth.`);
    descEl.textContent = description;
    if (announce) statusEl.textContent = description;

    readoutEl.textContent = `Generation ${currentGen} of ${plant.generations} — ${frame.uniqueSegments} stem segments, ${frame.branchPoints} forks, ${frame.tips} tips`;
    prevGenBtn.disabled = currentGen <= 0;
    nextGenBtn.disabled = currentGen >= plant.generations;
  }

  function startGrowth() {
    if (activeIndex < 0) return;
    const plant = plants[activeIndex];
    stopGrowth();
    if (currentGen >= plant.generations) {
      currentGen = 0;
      renderActiveGeneration();
    }
    toggleBtn.textContent = 'Pause';
    toggleBtn.setAttribute('aria-pressed', 'true');
    timerId = setInterval(() => {
      if (currentGen >= plant.generations) {
        stopGrowth();
        return;
      }
      currentGen++;
      renderActiveGeneration();
      if (currentGen >= plant.generations) {
        stopGrowth();
      }
    }, STEP_INTERVAL_MS);
  }

  function renderGrammarCard(plant) {
    grammarListEl.replaceChildren();
    const addRow = (term, value) => {
      grammarListEl.append(el('dt', null, term), el('dd', 'mono', value));
    };
    addRow('Axiom', plant.axiom);
    for (const [lhs, rhs] of Object.entries(plant.rules)) {
      addRow(`Rule ${lhs}`, `${lhs} -> ${rhs}`);
    }
    addRow('Angle', `${plant.angle} deg`);
    addRow('Generations', String(plant.generations));
    addRow('Bed size', `${plant.bed_width} x ${plant.bed_height}`);

    paletteRowEl.replaceChildren();
    for (const role of ['stem', 'leaf', 'blossom']) {
      const name = plant.colours[role];
      const chip = el('span', 'swatch-chip');
      const dot = el('span', 'swatch-dot');
      dot.style.backgroundColor = PALETTE[name] ?? '#556b2f';
      chip.append(dot, document.createTextNode(`${role}: ${name}`));
      paletteRowEl.append(chip);
    }
  }

  function openPlant(index, { pushHash = true, focusHeading = true } = {}) {
    if (index < 0 || index >= plants.length) return;
    stopGrowth();
    activeIndex = index;
    const plant = plants[index];

    conservatorySection.hidden = true;
    specimenSection.hidden = false;

    bedIdEl.textContent = `Bed ${plant.id}`;
    plantTitleEl.textContent = plant.title;
    renderAuthor(authorEl, plant.author);
    if (plant.author_note) {
      noteEl.hidden = false;
      noteEl.textContent = plant.author_note;
    } else {
      noteEl.hidden = true;
      noteEl.textContent = '';
    }
    const finalFrame = plant.frames[plant.generations];
    statsEl.textContent = `${finalFrame.widthUnits} x ${finalFrame.heightUnits} units in ${plant.bed_width} x ${plant.bed_height} bed · ${finalFrame.uniqueSegments} segments · ${finalFrame.branchPoints} forks · ${finalFrame.tips} tips`;

    renderGrammarCard(plant);
    prevPlantBtn.disabled = plants.length <= 1;
    nextPlantBtn.disabled = plants.length <= 1;

    if (pushHash && location.hash !== `#${plant.id}`) {
      history.pushState(null, '', `#${plant.id}`);
    }

    if (prefersReducedMotion()) {
      currentGen = plant.generations;
      renderActiveGeneration();
    } else {
      currentGen = 0;
      renderActiveGeneration();
      startGrowth();
    }
    if (focusHeading) plantTitleEl.focus();
  }

  function showConservatory({ pushHash = true, focusHeading = true } = {}) {
    stopGrowth();
    activeIndex = -1;
    specimenSection.hidden = true;
    conservatorySection.hidden = false;
    if (pushHash && location.hash) {
      history.pushState(null, '', location.pathname + location.search);
    }
    if (focusHeading) conservatoryTitle.focus();
  }

  function renderGallery() {
    gridEl.replaceChildren();
    const n = plants.length;
    countEl.textContent = n === 1 ? '1 plant growing in the conservatory.' : `${n} plants growing in the conservatory.`;
    plants.forEach((plant, idx) => {
      const li = el('li', 'bed-card');
      const finalFrame = plant.frames[plant.generations];
      const link = el('a', 'bed-link');
      link.href = `#${plant.id}`;
      link.addEventListener('click', (ev) => {
        ev.preventDefault();
        openPlant(idx);
      });

      const thumb = el('div', 'bed-thumb');
      thumb.append(createPlantSvg(plant, finalFrame, { compact: true }));
      const meta = el('div', 'bed-meta');
      meta.append(
        el('span', 'bed-id', plant.id),
        el('span', 'bed-name', plant.title),
        el('span', 'bed-stats', `${finalFrame.heightUnits} tall · ${finalFrame.branchPoints} forks · ${plant.generations} gen`),
      );
      if (plant.author && plant.author !== 'unknown') {
        const label = plant.author.startsWith('~') || plant.author === 'conservatory' ? plant.author : `@${plant.author}`;
        meta.append(el('span', 'bed-author', `by ${label}`));
      }

      link.append(thumb, meta);
      li.append(link);
      gridEl.append(li);
    });
  }

  function syncFromHash() {
    const raw = location.hash.replace(/^#/, '');
    if (!raw) {
      showConservatory({ pushHash: false, focusHeading: false });
      return;
    }
    const idx = plants.findIndex((p) => p.id === raw);
    if (idx >= 0) {
      openPlant(idx, { pushHash: false, focusHeading: false });
    } else {
      showConservatory({ pushHash: false, focusHeading: false });
    }
  }

  stageEl.addEventListener('click', () => {
    if (activeIndex < 0) return;
    if (timerId !== null) {
      stopGrowth();
      return;
    }
    const plant = plants[activeIndex];
    if (currentGen >= plant.generations) {
      currentGen = 0;
      renderActiveGeneration();
      startGrowth();
    } else {
      currentGen++;
      renderActiveGeneration();
    }
  });

  prevGenBtn.addEventListener('click', () => {
    stopGrowth();
    if (currentGen > 0) {
      currentGen--;
      renderActiveGeneration();
    }
  });

  nextGenBtn.addEventListener('click', () => {
    stopGrowth();
    if (activeIndex >= 0 && currentGen < plants[activeIndex].generations) {
      currentGen++;
      renderActiveGeneration();
    }
  });

  toggleBtn.addEventListener('click', () => {
    if (timerId !== null) stopGrowth();
    else startGrowth();
  });

  replayBtn.addEventListener('click', () => {
    stopGrowth();
    currentGen = 0;
    renderActiveGeneration();
    startGrowth();
  });

  backBtn.addEventListener('click', () => showConservatory());

  prevPlantBtn.addEventListener('click', () => {
    if (plants.length === 0) return;
    openPlant((activeIndex - 1 + plants.length) % plants.length);
  });

  nextPlantBtn.addEventListener('click', () => {
    if (plants.length === 0) return;
    openPlant((activeIndex + 1) % plants.length);
  });

  window.addEventListener('keydown', (ev) => {
    if (specimenSection.hidden || activeIndex < 0) return;
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.key === 'ArrowLeft' || ev.key === '[') {
      ev.preventDefault();
      stopGrowth();
      if (currentGen > 0) { currentGen--; renderActiveGeneration(); }
    } else if (ev.key === 'ArrowRight' || ev.key === ']') {
      ev.preventDefault();
      stopGrowth();
      if (currentGen < plants[activeIndex].generations) { currentGen++; renderActiveGeneration(); }
    } else if (ev.key === 'r' || ev.key === 'R') {
      ev.preventDefault();
      stopGrowth();
      currentGen = 0;
      renderActiveGeneration();
      startGrowth();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      showConservatory();
    }
  });

  window.addEventListener('hashchange', syncFromHash);
  window.addEventListener('popstate', syncFromHash);

  loadConservatory().then((res) => {
    plants = res.plants;
    messageEl.hidden = !res.fallback;
    renderGallery();
    syncFromHash();
  });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initConservatory, { once: true });
  } else {
    initConservatory();
  }
}
