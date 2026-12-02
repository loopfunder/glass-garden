import { addBotanicalMarks } from './botanical-marks.js';
import { UNIT, PALETTE, buildAllGenerations, describeGeneration } from './engine.js';
import { GardenLive, acceptedName, contributorName, watchGarden, validId, markerLabel, placedBy, relative, countLine, readBoardWithRetry } from './garden-live.js';
import { replayPlayer } from './garden-replay.js';
import { mountPresence } from './garden-presence.js';
import { samples } from './samples.js';
import { cherryStages, createCherryStudy } from './cherry-study.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const indexSignatures = new WeakMap();
const plantSignatures = new WeakMap();
const RULE_KEY_RE = /^[FGXYAB]$/;
const PATTERN_RE = /^[FGXYABLP+\-\[\]]+$/;
const STEP_INTERVAL_MS = 650;

export function isPlantId(id) {
  return validId(id);
}

const tiers = ['showcase', 'standard', 'starter'];

export function collectionOrder(plants) {
  const rank = (p) => tiers.includes(p.tier) ? tiers.indexOf(p.tier) : tiers.length;
  return [...plants].sort((a, b) =>
    Number(a.floor === 'early') - Number(b.floor === 'early') ||
    rank(a) - rank(b) ||
    (b.publication_order || 0) - (a.publication_order || 0) ||
    a.id.localeCompare(b.id));
}

function isCherryStudy(plant) {
  return plant.id === 'g003' && plant.title === 'Conservatory Cherry';
}

export function parseSpecimenHash(hash) {
  const [id, stage, ...extra] = hash.replace(/^#/, '').split('/');
  if (!isPlantId(id) || extra.length) return null;
  if (stage === undefined) return { id, stage: id === 'g003' ? 'bloom' : null };
  if (id !== 'g003' || !cherryStages.some(item => item.id === stage)) return null;
  return { id, stage };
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

export async function loadConservatory(fetchIndex = fetch, previous = null) {
  try {
    const response = await fetchIndex('./plants/index.json');
    if (!response.ok) throw new Error('Conservatory index unavailable');
    const data = await response.json();
    if (!Array.isArray(data?.plants)) throw new Error('Invalid index');

    const signature = JSON.stringify(data);
    if (previous && indexSignatures.get(previous) === signature) return previous;
    const existing = new Map(previous?.plants.map(p => [p.id,p]));
    const ids = new Set();
    const plants = data.plants.map((entry) => {
      if (!validateIndexEntry(entry) || ids.has(entry.id)) {
        throw new Error('Invalid plant entry');
      }
      ids.add(entry.id);
      const key = JSON.stringify(entry);
      const old = existing.get(entry.id);
      if (old && plantSignatures.get(old) === key) return old;
      const plant = { ...entry, frames:buildAllGenerations(entry) };
      plantSignatures.set(plant,key);
      return plant;
    });
    const open = Array.isArray(data.open) ? data.open.filter(slot =>
      isPlantId(slot?.id) && !ids.has(slot.id) && ['starter','standard','showcase'].includes(slot.tier) &&
      slot.preview === `thumbs/slot-${slot.id}.svg` && Array.isArray(slot.needs) &&
      typeof slot.title === 'string' && typeof slot.summary === 'string' &&
      Number.isFinite(slot.effort?.minutes) && slot.effort.minutes > 0) : [];
    const index = { plants, open, fallback: false };
    indexSignatures.set(index, signature);
    return index;
  } catch {
    if (previous) return previous;
    return {
      plants: samples.map((sample) => ({ ...sample, author: 'unknown', floor: 'early', frames: buildAllGenerations(sample) })),
      open: [], fallback: true,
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

export function plateBounds(plant, frame) {
  const margin = Math.max(1, plant.bed_width * 0.048);
  return [frame.minX / UNIT - margin, -frame.maxY / UNIT - margin,
    (frame.maxX - frame.minX) / UNIT + margin * 2,
    (frame.maxY - frame.minY) / UNIT + margin * 2];
}

function createPlantSvg(plant, frame, { compact = false } = {}) {
  const bedW = plant.bed_width;
  const frames = compact ? [frame] : plant.frames;
  const extent = Object.fromEntries(['minX', 'minY', 'maxX', 'maxY'].map(key =>
    [key, Math[key.startsWith('min') ? 'min' : 'max'](...frames.map(item => item[key]))]));

  const svg = svgEl('svg', {
    viewBox: plateBounds(plant, extent).join(' '),
    class: compact ? 'plant-svg plant-svg--card' : 'plant-svg plant-svg--stage',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  const stemHex = PALETTE[plant.colours.stem] ?? '#556b2f';
  const leafHex = PALETTE[plant.colours.leaf] ?? '#2e7d32';
  const blossomHex = PALETTE[plant.colours.blossom] ?? '#c84b6b';

  // Root seed marker when at generation 0 with no stems
  if (frame.segments.length === 0) {
    svg.append(svgEl('circle', {
      cx: '0',
      cy: '0',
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
  // Batch same-width strokes so a detailed gallery plate stays light in the DOM.
  const paths = new Map();
  for (const s of frame.segments) {
    const width = (baseStroke * Math.max(0.42, Math.pow(0.78, s.depth))).toFixed(3);
    if (!paths.has(width)) paths.set(width, []);
    paths.get(width).push(`M${(s.x1 / UNIT).toFixed(3)} ${(-s.y1 / UNIT).toFixed(3)}L${(s.x2 / UNIT).toFixed(3)} ${(-s.y2 / UNIT).toFixed(3)}`);
  }
  for (const [width, strokes] of paths) {
    stemGroup.append(svgEl('path', { d: strokes.join(''), 'stroke-width': width }));
  }
  svg.append(stemGroup);

  addBotanicalMarks(svgEl, svg, frame, bedW, {leaf:leafHex, blossom:blossomHex});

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

  const renderStudy = createCherryStudy();
  const header = specimenSection.querySelector('.specimen-header');
  let plants = [];
  let open = [];
  let board = null;
  const live = new GardenLive();
  readBoardWithRetry().then(items => { board = items; draw(); });
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const presence = mountPresence({ reduced });
  let frame = null, featuredPlant, lastGallery = [], lastSlots = [];
  let initial = true, lastStrip = new Map(), lastPlanted = null;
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

  function openPlant(index, { pushHash = true, focusHeading = true, stage = null } = {}) {
    if (index < 0 || index >= plants.length) return;
    stopGrowth();
    activeIndex = index;
    const plant = plants[index];

    player.pause();
    stageEl.parentElement.dataset.bed = plant.id;
    presence.lookAt(plant.id);
    conservatorySection.hidden = true;
    specimenSection.hidden = false;

    document.getElementById('copy-status').textContent = '';
    document.title = `${plant.title} · Glass Garden`;
    const illustrated = isCherryStudy(plant);
    bedIdEl.textContent = illustrated ? 'Botanical study  /  Bed G003' : `Specimen record  /  Bed ${plant.id}`;
    specimenSection.classList.toggle('illustrated', illustrated);
    document.getElementById(illustrated ? 'study-heading-slot' : 'record-column').prepend(header);
    document.getElementById('model-title').hidden = !illustrated;
    plantTitleEl.textContent = plant.title;
    const companion=document.getElementById('monsoon-study');
    if(companion){
      companion.hidden=plant.id!=='g028'||plant.title!=='Embers Above the Monsoon';
      companion.open=false;
    }
    if (illustrated) {
      document.getElementById('growth-note').after(statsEl);
    } else {
      header.append(statsEl);
    }
    renderStudy(illustrated ? stage || 'bloom' : null);
    renderDetailCredit(plant);
    if (plant.author_note) {
      noteEl.hidden = false;
      noteEl.textContent = plant.author_note;
    } else {
      noteEl.hidden = true;
      noteEl.textContent = '';
    }
    const finalFrame = plant.frames[plant.generations];
    statsEl.textContent = `${finalFrame.widthUnits} x ${finalFrame.heightUnits} units in ${plant.bed_width} x ${plant.bed_height} bed · ${finalFrame.uniqueSegments} segments · ${finalFrame.branchPoints} forks · ${finalFrame.tips} tips`;

    const table = document.getElementById('growth-rows');
    table.replaceChildren();
    let surge = 1;
    const added = age => plant.frames[age].uniqueSegments - plant.frames[age-1].uniqueSegments;
    for (const frame of plant.frames) {
      const row = el('tr');
      const age = el('th', null, String(frame.gen));
      age.scope = 'row';
      row.append(age, ...[frame.uniqueSegments, frame.branchPoints, frame.tips].map(n => el('td', null, String(n))));
      table.append(row);
      if (frame.gen && added(frame.gen) > added(surge)) surge = frame.gen;
    }
    document.getElementById('growth-note').textContent = `The largest gain comes at generation ${surge}, with ${added(surge)} new stem segments. The mature crown carries ${finalFrame.leaves.length} leaves and ${finalFrame.blossoms.length} blossoms.`;
    renderGrammarCard(plant);
    prevPlantBtn.disabled = plants.length <= 1;
    nextPlantBtn.disabled = plants.length <= 1;

    if (pushHash && location.hash !== `#${plant.id}`) {
      history.pushState(null, '', `#${plant.id}`);
    }

    if (illustrated || prefersReducedMotion()) {
      currentGen = plant.generations;
      renderActiveGeneration();
    } else {
      currentGen = 0;
      renderActiveGeneration();
      startGrowth();
    }
    presence.paint();
    if (focusHeading) {
      plantTitleEl.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }

  const galleryLink = (id) => conservatorySection.querySelector(`.bed-link[href="#${id}"]`);
  let entryLink;
  conservatorySection.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#g"]');
    if (link) entryLink = link;
  });

  function showConservatory({ pushHash = true, focusHeading = true } = {}) {
    stopGrowth();
    const previousPlant = plants[activeIndex];
    activeIndex = -1;
    delete stageEl.parentElement.dataset.bed;
    document.title = 'Glass Garden';
    specimenSection.hidden = true;
    conservatorySection.hidden = false;
    if (pushHash && location.hash) {
      history.pushState(null, '', location.pathname + location.search);
    }
    presence.paint();
    if (focusHeading) {
      const source = entryLink?.isConnected && entryLink.hash === '#' + previousPlant?.id ? entryLink : null;
      (source || galleryLink(previousPlant?.id) || conservatoryTitle).focus();
    }
    entryLink = null;
  }

  function publishedName(plant) {
    if (live.index.fallback) return contributorName(plant.author);
    const event = live.latest.get(plant.id);
    const accepted = frame?.acceptedHandles?.get(plant.id) ??
      (event?.kind === 'accepted' ? event.handle : undefined);
    const login = plant.github_login || (typeof accepted === 'string' ? accepted.replace(/^@/, '') : undefined);
    return contributorName(plant.author, login);
  }

  function renderDetailCredit(plant) {
    const name = publishedName(plant);
    const prefix = isCherryStudy(plant) ? 'Plant by ' : 'by ';
    const text = name ? prefix + name : 'Contributor not recorded';
    if (authorEl.textContent !== text) {
      if (name.startsWith('@')) authorEl.replaceChildren(prefix, el('span', 'author-handle', name));
      else authorEl.textContent = text;
    }
    authorEl.hidden = false;
  }

  function renderGallery(arrivals) {
    const n = plants.length + (frame?.outlines.length || 0);
    const studyLink = document.getElementById('monsoon-feature');
    studyLink.hidden = !plants.some(p => p.id === 'g028' && p.title === 'Embers Above the Monsoon');
    const invitation = document.getElementById('study-invite');
    invitation.hidden = !plants.some(isCherryStudy);
    document.getElementById('loading').hidden = true;
    document.getElementById('empty').hidden = n !== 0 || Boolean(frame);
    const count = live.index.fallback ? `${n} saved specimens`
      : frame && !frame.end ? `${n} ${n === 1 ? 'plant' : 'plants'}` : countLine(plants, board);
    if (countEl.textContent !== count) countEl.textContent = count;
    const featured = plants[0];
    const credit = document.getElementById('feature-credit');
    const byline = featured && placedBy(publishedName(featured));
    if (featured && credit.textContent !== byline) credit.textContent = byline;
    if (featuredPlant !== featured) {
      featuredPlant = featured;
      const visit = document.getElementById('visit');
      const plate = document.getElementById('seal');
      for (const link of [visit, plate]) {
        link.hidden = !featured;
        if (featured) {
          link.href = '#' + featured.id;
          link.setAttribute('aria-label', 'Explore the growth of ' + featured.title);
        }
      }
      credit.hidden = !featured || live.index.fallback;
      conservatoryTitle.textContent = featured?.title || 'Glass Garden';
      document.getElementById('feature-label').textContent = featured
        ? [featured.floor === 'early' ? 'Early pieces' : '', featured.tier, 'Bed ' + featured.id].filter(Boolean).join(' · ')
        : 'A living botanical atlas';
      document.getElementById('feature-note').textContent = featured?.author_note || 'A public garden grown from code.';
      const plateArt = document.getElementById('seal-plant');
      plateArt.replaceChildren();
      if (featured) {
        plateArt.append(createPlantSvg(featured, featured.frames.at(-1), { compact: true }));
        document.getElementById('feature-caption').textContent = `Growth at generation ${featured.generations}`;
      }
    }
    const rows = plants.map(plant => [plant, placedBy(publishedName(plant))]);
    for (const outline of frame?.outlines || []) rows.push([outline, 'Historical planting']);
    if (rows.length === lastGallery.length && rows.every(([p,label],i)=>p === lastGallery[i][0] && label === lastGallery[i][1])) return;
    lastGallery = rows;
    const focus = document.activeElement.closest('.bed-card')?.dataset.bed;
    const earlyGrid = document.getElementById('early-grid');
    const formerGrid = document.getElementById('former-grid');
    for (const list of [gridEl, earlyGrid, formerGrid]) list.replaceChildren();
    document.getElementById('early-pieces').hidden = !plants.some(p => p.floor === 'early');
    document.getElementById('former-pieces').hidden = !frame?.outlines.length;
    rows.forEach(([plant, credit], position) => {
      if (!plant.frames) {
        const outline = el('li','bed-card historical-bed');
        outline.dataset.bed = plant.item_id;
        outline.append(el('span','bed-id','Bed '+plant.item_id),el('h3',null,plant.title || plant.item_id),
          el('p',null,'Historical planting · artwork unavailable'),el('small',null,placedBy(acceptedName(plant.handle))));
        formerGrid.append(outline); return;
      }
      const li = el('li', 'bed-card');
      li.dataset.bed = plant.id;
      if (arrivals.has(plant.id)) li.classList.add('arriving');
      const finalFrame = plant.frames[plant.generations];
      const link = el('a', 'bed-link');
      link.href = `#${plant.id}`;

      const thumb = el('div', 'bed-thumb');
      let artwork;
      if (live.observed.has(plant.id) || (position < 5 && plant.floor === 'current')) {
        artwork = createPlantSvg(plant, finalFrame, {compact:true});
      } else {
        artwork = el('img', 'specimen-thumb');
        artwork.src = isCherryStudy(plant) ? cherryStages.find(stage => stage.id === 'bloom').image : `./thumbs/${plant.id}.svg`;
        artwork.alt = '';
        artwork.loading = 'lazy';
        artwork.addEventListener('error', () => artwork.replaceWith(createPlantSvg(plant, finalFrame, {compact:true})), {once:true});
      }
      thumb.append(artwork, el('span', 'plate-label', `Fig. ${plant.id.slice(1)}`), el('span', 'corner', '↗'));
      const meta = el('div', 'bed-meta');
      meta.append(
        el('span', 'bed-id', [plant.tier, 'Bed ' + plant.id].filter(Boolean).join(' · ')),
        el('span', 'bed-name', plant.title),
        el('span', 'bed-stats', `${finalFrame.heightUnits} tall · ${finalFrame.branchPoints} forks · ${plant.generations} gen`),
      );
      const byline = el('span', 'bed-author');
      byline.textContent = credit;
      meta.insertBefore(byline, meta.lastChild);

      link.append(thumb, meta);
      li.append(link);
      (plant.floor === 'early' ? earlyGrid : gridEl).append(li);
    });
    if (focus) galleryLink(focus)?.focus({preventScroll:true});
  }

  const tierFilter = document.getElementById('tier-filter');
  function renderOpenBeds() {
    const list = document.getElementById('slot-grid');
    const visible = open.filter(slot => tierFilter.value === 'all' || slot.tier === tierFilter.value);
    document.getElementById('open-beds').hidden = !open.length;
    const count = visible.length+' '+(visible.length === 1 ? 'bed' : 'beds')+' shown';
    const counter = document.getElementById('open-count');
    if (counter.textContent !== count) counter.textContent = count;
    const rows = visible.map(slot => [slot, live.marker(slot.id)]);
    const keys = rows.map(([slot,row]) => JSON.stringify([slot,row?.state,row?.handle]));
    if (keys.length === lastSlots.length && keys.every((key,i)=>key===lastSlots[i])) return;
    lastSlots = keys;
    const expanded = new Set([...list.querySelectorAll('details[open]')].map(node => node.closest('[data-bed]').dataset.bed));
    const focus = document.activeElement;
    const focusedId = focus.closest('.slot-card')?.dataset.bed;
    list.replaceChildren();
    for (const [slot,row] of rows) {
      const card = el('li', 'slot-card');
      card.dataset.bed = slot.id;
      card.dataset.state = row?.state || 'open';
      const details = el('details','slot-details');
      details.open = expanded.has(slot.id);
      const head = el('summary','slot-head');
      const image = el('img','slot-sketch');
      image.src = './'+slot.preview;
      image.alt = ''; image.loading = 'lazy'; image.width = 160; image.height = 144;
      const label = el('span','slot-label');
      label.append(el('span','bed-id','Bed '+slot.id+' · '+slot.tier),el('strong','slot-title',slot.title),
        el('span','bed-author','About '+slot.effort.minutes+' min'),el('span','bed-marker',markerLabel(row)));
      head.title = row ? markerLabel(row) : 'View planting brief';
      head.append(image,label);
      details.append(head,el('p',null,slot.summary));
      if (!row) {
        const link = el('a','slot-join','Claim this spot');
        link.href = 'https://loopfunder.com/help-build/glass-garden?claim='+encodeURIComponent(slot.id);
        const how = el('p','how');
        how.append(el('strong',null,'How it works'),document.createElement('br'),'Reserve this bed on the board and give the planting brief to your agent.');
        details.append(how,link);
      }
      const requirements = el('details','requirements'), needs = el('ul');
      needs.append(...slot.needs.map(need => el('li',null,need)));
      requirements.append(el('summary',null,'Bed requirements'),el('p',null,slot.effort.why),needs);
      details.append(requirements);
      card.append(details); list.append(card);
      if (focusedId === slot.id) {
        const target = focus.tagName === 'A' ? card.querySelector('a') : null;
        (target || head).focus({preventScroll:true});
      }
    }
    if (focusedId && !list.querySelector('[data-bed="'+focusedId+'"]')) galleryLink(focusedId)?.focus({preventScroll:true});
  }
  tierFilter.addEventListener('change', () => {renderOpenBeds(); presence.paint();});

  function syncFromHash(focusHeading = false) {
    const route = parseSpecimenHash(location.hash);
    if (!location.hash) {
      showConservatory({ pushHash: false, focusHeading });
      return;
    }
    const idx = plants.findIndex(p => p.id === route?.id);
    if (idx >= 0 && idx === activeIndex && route.stage) {
      document.getElementById('copy-status').textContent = '';
      renderStudy(route.stage);
      return;
    }
    if (idx >= 0) {
      openPlant(idx, { pushHash: false, focusHeading, stage: route.stage });
    } else {
      showConservatory({ pushHash: false, focusHeading: false });
      if (route && open.some(slot => slot.id === route.id)) {
        tierFilter.value='all'; renderOpenBeds();
        const details=document.querySelector('[data-bed="'+route.id+'"] > details');
        if (details) { details.open=true; details.querySelector('summary').focus(); }
      }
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
    if (specimenSection.classList.contains('illustrated') && ev.key !== 'Escape' && !ev.target.closest('.detail-layout')) return;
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

  document.querySelector('.skip').addEventListener('click', event => {
    event.preventDefault();
    document.getElementById('main').focus();
  });
  window.addEventListener('hashchange', () => syncFromHash(true));
  document.getElementById('copy').addEventListener('click', async () => {
    const url = new URL(location.href);
    const status = document.getElementById('copy-status');
    try {
      await navigator.clipboard.writeText(url.href);
      if (location.href === url.href) status.textContent = 'Specimen link copied.';
    } catch {
      if (location.href === url.href) status.textContent = `Copy this specimen link: ${url.href}`;
    }
  });

  function renderStrip() {
    const current = new Map(plants.map(p=>[p.id,p]));
    const rows = [];
    const recent = [];
    for (const id of new Set([...current.keys(), ...live.latest.keys(), ...live.live.keys()])) {
      const plant = current.get(id), event = live.latest.get(id), marker = live.marker(id);
      const title = plant?.title || live.slots.get(id)?.title || id;
      if (!plant && marker && marker.state !== 'accepted') rows.push({id,title,label:markerLabel(marker),at:marker.since});
      else if (plant) recent.push({id,title,label:placedBy(publishedName(plant)),
        at:event?.kind==='accepted' ? event.at : live.observed.get(id)});
      else if (event && event.kind !== 'removed') recent.push({id,title,at:event.at,label:event.kind==='accepted' ? markerLabel(marker) : 'Bed reopened'});
    }
    recent.sort((a,b)=>(Date.parse(b.at)||0)-(Date.parse(a.at)||0));
    rows.push(...recent.slice(0,6));
    const list=document.getElementById('activity-list');
    const lines=rows.map(r=>r.title+' · '+r.label+' · '+relative(r.at));
    if (!lines.length) lines.push('Waiting for the first planting.');
    if (lines.join('\n') !== [...list.children].map(e=>e.textContent).join('\n')) list.replaceChildren(...lines.map(line=>el('li',null,line)));
    const changed=rows.filter(r=>lastStrip.get(r.id)!==r.label);
    if (changed.length) document.getElementById('activity-status').textContent=changed.map(r=>r.title+' · '+r.label).join('. ');
    lastStrip=new Map(rows.map(r=>[r.id,r.label]));
  }

  function draw() {
    if (!live.index) return;
    const activePlant = plants[activeIndex];
    const published = live.plants();
    plants = collectionOrder(frame?.plants || published);
    const planted = new Set(plants.map(p=>p.id));
    const arrivals = new Set(lastPlanted ? plants.filter(p=>lastPlanted.get(p.id)!==p).map(p=>p.id) : []);
    lastPlanted = new Map(plants.map(p=>[p.id,p]));
    open = frame && !frame.end ? [] : [...live.slots.values()].filter(slot=>!planted.has(slot.id));
    // The current register determines availability. Remember old briefs only for
    // a withdrawal that precedes its next static publication.
    const registered = new Set(live.index.open.map(s=>s.id));
    open = open.filter(s=>registered.has(s.id) || live.withdrawn.has(s.id));
    // With the desk read, offer only beds the board lists as tickets and has not merged.
    if (board) open = open.filter(s=>board.has(s.id) && board.get(s.id) !== 'merged');
    messageEl.hidden = !live.index.fallback;
    renderGallery(arrivals); renderOpenBeds();
    if (!player.active) renderStrip();
    if (activePlant) {
      const index=plants.findIndex(p=>p.id===activePlant.id);
      if (index<0) showConservatory();
      else if (plants[index]!==activePlant) openPlant(index,{pushHash:false,focusHeading:false});
      else { activeIndex=index; renderDetailCredit(plants[index]); }
    }
    presence.paint();
  }
  const player = replayPlayer({
    getPlants:()=>live.plants(), nameForPlant:publishedName, reduced,
    draw(next) { frame=next; draw(); },
    onMode(replay) {
      document.body.classList.toggle('replaying',replay);
      document.getElementById('watch-title').textContent=replay?'Garden replay':'Happening now';
      document.getElementById('activity-list').hidden=replay;
      document.getElementById('world-people').hidden=replay;
      if (!replay) { setPolling(false); setPolling(!document.hidden); }
      presence.setLive(!replay);
    }
  });
  const setPolling = watchGarden({live,loadIndex:loadConservatory,draw() {
    if (!live.index) return;
    if (player.active) { player.refreshEnd(); return; }
    draw();
    if (initial) {
      initial=false;
      document.getElementById('world-replay').hidden=false;
      const arrival = new URL(location.href);
      if (parseSpecimenHash(arrival.hash) && arrival.searchParams.has('replay')) {
        arrival.searchParams.delete('replay');
        history.replaceState(null, '', arrival);
      }
      if (arrival.searchParams.get('replay') === '1') void player.enter();
      else {syncFromHash(); presence.setLive(true);}
    }
  }});
  function refreshVisibility() {setPolling(!document.hidden);}
  document.addEventListener('visibilitychange',refreshVisibility);
  window.addEventListener('pagehide',()=>setPolling(false));
  window.addEventListener('pageshow',()=>{refreshVisibility(); if (!initial) presence.setLive(!player.active);});
  refreshVisibility();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initConservatory, { once: true });
  } else {
    initConservatory();
  }
}
