// Headless interaction check against the same project-relative paths shipped by Pages.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { browserSession } from './headless-garden.mjs';
const read = (path) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)));
const index = read('plants/index.json');
const history = read('test/fixtures/live/timeline.json');
const activity = read('test/fixtures/live/activity.json');
const cycle = read('test/fixtures/live/lease-cycle.json');
const moduleUrl = 'https://loopfunder.com/js/world-presence.js';
const api = 'https://loopfunder.com/api/desk?*';
const fakeModule = `
export async function join(project,options) {
  window.joins=(window.joins || 0)+1;
  options.onChange({enabled:true, count:3,selfKey:'me',visitors:[
    {key:'me',x:6.1,y:.2,slot:'g007'},{key:'other',x:6.3,y:.4,slot:'g007',handle:'fern'},
    {key:'third',x:6.9,y:.6,slot:'g007',handle:'<img src=x>'}
  ]});
  return {active:true};
}
export function move(point){window.lastPoint=point;}
export function leave(){window.leaves=(window.leaves || 0)+1;}
`;

async function check(page, url) {
  const errors = [], getFailures = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (res) => {
    if (res.url().startsWith(url) && res.status() >= 400) getFailures.push(res.url());
  });
  let reply = activity,
    indexReply = index,
    timelineReads = 0,
    indexReads = 0,
    activityReads = 0,
    moduleReads = 0;
  const cursors = [];
  await page.clock.install({ time: new Date('2026-12-01T20:35:00Z') });
  await page.route(api, async (route) => {
    assert.equal(route.request().method(), 'GET');
    const q = new URL(route.request().url()).searchParams;
    assert.equal(q.get('project'), 'glass-garden');
    if (q.get('action') === 'timeline') {
      timelineReads++;
      return route.fulfill({ json: history });
    }
    assert.equal(q.get('action'), 'activity');
    activityReads++;
    cursors.push(q.get('since'));
    return reply ? route.fulfill({ json: reply }) : route.abort();
  });
  await page.route(moduleUrl, (route) => {
    moduleReads++;
    return route.fulfill({ contentType: 'text/javascript', body: fakeModule });
  });
  await page.route('**/glass-garden/plants/index.json', (route) => {
    indexReads++;
    return indexReply ? route.fulfill({ json: indexReply }) : route.abort();
  });
  const wait = async (fn) => page.waitForFunction(fn, null, { timeout: 45000, polling: 100 });
  const bed = (id) => page.locator('.slot-card[data-bed="' + id + '"]');
  const built = (id) => page.locator('.bed-card[data-bed="' + id + '"]');
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await bed('g007').waitFor();
  assert.equal(await page.locator('.bed-card').count(), index.plants.length);
  const ids = () => page.locator('.bed-card').evaluateAll((cards) => cards.map((c) => c.dataset.bed));
  const baseline = await ids();
  const cards = await page.locator('.slot-card').evaluateAll((nodes) =>
    nodes.map((card) => {
      const summary = card.querySelector('.slot-head');
      const link = card.querySelector('.slot-join');
      summary.click();
      const data = {
        id: card.dataset.bed,
        label: summary.textContent,
        href: link.href,
        picture: card.querySelector('img').getAttribute('src'),
        copy: card.innerText,
        opened: card.querySelector('details').open,
      };
      summary.click();
      return data;
    })
  );
  assert.equal(cards.length, index.open.length);
  for (const [i, slot] of index.open.entries()) {
    const card = cards[i];
    assert.equal(card.id, slot.id);
    assert.ok(card.opened);
    assert.equal(card.href, 'https://loopfunder.com/help-build/glass-garden?claim=' + slot.id);
    assert.ok(card.label.includes(slot.tier));
    assert.ok(card.label.includes('About ' + slot.effort.minutes + ' min'));
    assert.equal(card.picture, './' + slot.preview);
    assert.ok(card.copy.includes('How it works') && card.copy.includes('Claim this spot'));
  }
  for (const tier of ['starter', 'standard', 'showcase']) {
    const card = bed(index.open.find((slot) => slot.tier === tier).id);
    await card.locator('.slot-head').focus();
    await page.keyboard.press('Enter');
    assert.ok(await card.getByRole('link', { name: 'Claim this spot' }).isVisible());
    await page.keyboard.press('Enter');
  }
  await page.locator('#tier-filter').selectOption('showcase');
  assert.equal(
    await page.locator('.slot-card').count(),
    index.open.filter((s) => s.tier === 'showcase').length,
  );
  await page.locator('#tier-filter').selectOption('all');
  assert.equal(moduleReads, 0, 'reduced motion starts without presence');
  await page.getByRole('button', { name: 'Show visitors' }).dispatchEvent('click');
  await wait(() => window.joins === 1 && document.querySelectorAll('.visitor-pin').length === 2);
  assert.equal(await page.locator('#people-count').textContent(), '3 people here');
  await bed('g007').locator('summary').first().focus();
  await wait(() => window.lastPoint?.slot === 'g007');
  assert.deepEqual(await page.evaluate(() => window.lastPoint), { slot: 'g007', x: 6.5, y: .5 });
  assert.equal(await bed('g007').getByRole('img', { name: 'A visitor', exact: true }).count(), 1);
  await page.getByRole('button', { name: 'Hide visitors' }).dispatchEvent('click');
  await wait(() => window.leaves === 1 && !document.querySelector('.visitor-pin'));
  async function tick() {
    const before = indexReads;
    await page.clock.fastForward(15010);
    for (let n = 0; indexReads === before && n < 10; n++) await page.clock.runFor(100);
    assert.ok(indexReads > before, 'visible register is polled');
    await new Promise((r) => setTimeout(r, 20));
  }
  const row = { item_id: 'g007', title: 'Foxglove spire', handle: '~ada', since: activity.now };
  let seq = Number(activity.cursor);
  const transition = (kind, state) => ({
    now: activity.now,
    cursor: String(++seq),
    live: state ? [{ ...row, state }] : [],
    events: [{ ...row, seq, at: activity.now, kind }],
  });
  for (const { kind, state } of cycle.slice(0, -1)) {
    reply = transition(kind, state);
    await tick();
    if (kind === 'accepted') break;
    if (!state) {
      await bed('g007').locator('.slot-join').waitFor({ state: 'attached' });
      continue;
    }
    await page.locator('[data-bed="g007"][data-state="' + state + '"]').waitFor();
    assert.ok((await bed('g007').innerText()).includes('~ada'));
    assert.ok(
      (await page.locator('#activity-list').innerText()).includes(
        state === 'claimed' ? 'Claimed by ~ada' : 'Being checked · ~ada',
      ),
    );
    assert.equal(await bed('g007').locator('.slot-join').count(), 0);
    assert.equal(await bed('g007').evaluate((e) => getComputedStyle(e).animationName), 'none');
  }
  await page.locator('[data-bed="g007"][data-state="accepted"]').waitFor();
  assert.equal(await built('g007').count(), 0);
  // Isolated HTTP fixture only. The plant data on disk stays untouched.
  const plant = { ...index.plants[0], id: 'g007', title: 'Foxglove study', author: '~ada' };
  indexReply = {
    ...index,
    plants: [...index.plants, plant],
    open: index.open.filter((s) => s.id !== 'g007'),
  };
  await tick();
  await built('g007').waitFor();
  assert.ok(await built('g007').evaluate((e) => e.classList.contains('arriving')));
  assert.ok((await built('g007').innerText()).includes('Placed by ~ada'));
  await built('g007').getByRole('link').dispatchEvent('click');
  await page.locator('#plant-title').waitFor();
  assert.equal(await page.locator('#plant-title').textContent(), 'Foxglove study');
  await page.getByRole('button', { name: '← Collection' }).dispatchEvent('click');
  reply = transition('removed', null);
  await tick();
  await built('g007').waitFor({ state: 'detached' });
  assert.ok((await page.locator('#activity-list').innerText()).includes('Plant removed'));
  indexReply = index;
  await tick();
  reply = null;
  await tick();
  const atFailure = activityReads;
  indexReply = { ...index, plants: index.plants.slice(1) };
  await tick();
  await built('g001').waitFor({ state: 'detached' });
  assert.equal(activityReads, atFailure, 'desk backs off while local index keeps polling');
  indexReply = null;
  await tick();
  assert.equal(await page.locator('.bed-card').count(), baseline.length - 1);
  reply = activity;
  indexReply = index;
  await tick();
  await built('g001').waitFor();
  const hiddenReads = indexReads;
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.fastForward(90000);
  assert.equal(indexReads, hiddenReads);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await wait(() => !document.hidden);
  const replay = page.getByRole('link', { name: 'Replay', exact: true });
  await replay.dispatchEvent('click');
  await wait(() => document.querySelector('#history-step').max !== '0');
  assert.equal(await page.locator('.bed-card').count(), 0);
  assert.match(page.url(), /replay=1/);
  const scrub = page.locator('#history-step');
  await scrub.focus();
  await page.keyboard.press('Home');
  const datedBeds = new Set(history.items.map(record => record.item_id));
  const undated = index.plants.filter(plant => !datedBeds.has(plant.id)).length;
  for (let i = 0; i <= undated; i++) await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('.historical-bed[data-bed="g004"]').count(), 1);
  await page.keyboard.press('ArrowRight');
  assert.equal(await built('g004').count(), 0);
  await page.keyboard.press('End');
  assert.deepEqual(await ids(), baseline);
  indexReply = {
    ...index,
    plants: [...index.plants, plant],
    open: index.open.filter((s) => s.id !== 'g007'),
  };
  await tick();
  await built('g007').waitFor();
  assert.ok((await page.locator('#history-label').textContent()).includes((index.plants.length + 1) + ' plants'));
  indexReply = index;
  await tick();
  await built('g007').waitFor({ state: 'detached' });
  assert.ok((await page.locator('#history-label').innerText()).includes('UTC'));
  for (const speed of ['4', '16', '1']) await page.locator('#history-speed').selectOption(speed);
  // The short history can finish between two automation round trips under load.
  const labels = await page.locator('#history-play').evaluate((button) => {
    button.click();
    const playing = button.textContent;
    button.click();
    return [playing, button.textContent];
  });
  assert.deepEqual(labels, ['Pause', 'Play']);
  await page.getByRole('button', { name: 'Return to live' }).dispatchEvent('click');
  assert.deepEqual(await ids(), baseline);
  assert.ok(!page.url().includes('replay=1'));
  await replay.dispatchEvent('click');
  assert.equal(timelineReads, 1);
  await page.getByRole('button', { name: 'Return to live' }).dispatchEvent('click');
  assert.ok(cursors.includes(activity.cursor));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const copy = await page.locator('body').innerText();
  assert.doesNotMatch(copy, /!|\b(?:token|sokoban|openai|anthropic|claude|gemini|prize|money)\b/i);
  assert.deepEqual(errors, []);
  assert.deepEqual(getFailures, []);
}

async function checkDeepLink(page, url) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let reads = 0;
  await page.route(api, (route) => {
    if (new URL(route.request().url()).searchParams.get('action') === 'timeline') reads++;
    return route.abort();
  });
  await page.goto(url + '?replay=1');
  await page.waitForFunction(() => +document.querySelector('#history-step').max > 0);
  assert.equal(await page.locator('#history-source').textContent(), 'Published order · dates unavailable');
  await page.locator('#history-play').filter({ hasText: /Play again/ }).waitFor();
  assert.equal(await page.locator('.bed-card').count(), index.plants.length);
  await page.locator('#history-speed').selectOption('16');
  await page.locator('#history-play').dispatchEvent('click');
  await page.locator('#history-play').filter({ hasText: /Play again/ }).waitFor();
  await page.getByRole('button', { name: 'Return to live' }).dispatchEvent('click');
  assert.equal(reads, 1);
  await page.locator('.bed-link').first().dispatchEvent('click');
  await page.locator('#plant-title').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#conservatory').waitFor();
  assert.equal(await page.locator('.slot-card').count(), index.open.length);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  // A visitor arriving directly at a specimen has no pointer event on a gallery card.
  await page.route(moduleUrl, (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: fakeModule.replaceAll('g007', 'g004'),
    }));
  await page.goto('about:blank');
  await page.goto(url + '#g004');
  await page.waitForFunction(() => window.joins === 1);
  assert.equal(await page.evaluate(() => window.lastPoint?.slot), 'g004');
  await page.locator('#gen-next').evaluate((button) => {
    if (button.disabled) document.querySelector('#gen-prev').click();
    button.click();
  });
  assert.equal(await page.locator('#specimen .visitor-pin').count(), 2);
  assert.deepEqual(errors, []);
}

async function checkArt(page, url) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const imageLoads = async selector => {
    const picture = page.locator(selector);
    assert.ok(await picture.isVisible(), selector);
    assert.ok(await picture.evaluate(async img => {
      img.loading = 'eager';
      await img.decode();
      return img.naturalWidth > 0 && img.naturalHeight > 0;
    }), selector);
  };
  await page.goto(url);
  await imageLoads('.engraving img');
  await page.locator('#seal-plant svg').waitFor();
  await imageLoads('.bed-card[data-bed="g003"] .specimen-thumb');
  assert.match(await page.locator('.bed-card[data-bed="g003"] img').getAttribute('src'), /cherry\/bloom\.webp$/);
  await page.locator('#study-invite').click();
  await page.locator('#cherry-study').waitFor();
  for (const stage of ['germinating', 'leaf', 'bud', 'bloom', 'seed']) {
    const link = page.locator('#study-stages a[href="#g003/' + stage + '"]');
    await link.click();
    await page.waitForFunction(id => document.querySelector('#study-image').src.endsWith('/' + id + '.webp'), stage);
    assert.equal(await link.getAttribute('aria-current'), 'step');
    await imageLoads('#study-image');
    if (stage === 'bloom') {
      await page.locator('#flower-detail').click();
      assert.match(await page.locator('#study-image').getAttribute('src'), /flower\.webp$/);
      await imageLoads('#study-image');
    }
  }
  await page.locator('#back').click();
  await imageLoads('#monsoon-feature img');
  await page.locator('#monsoon-feature').click();
  await page.locator('#monsoon-study summary').click();
  await imageLoads('#monsoon-study img');
  assert.equal(await page.locator('#plant-title').textContent(), 'Embers Above the Monsoon');
  for (const symbol of ['leaf', 'bloom']) {
    assert.ok(await page.locator('#stage svg > g > use[href$="-' + symbol + '"]').count() > 0, symbol);
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.goto(url + '#g007');
  await page.locator('.slot-card[data-bed="g007"] details[open] .slot-join').waitFor();
  assert.deepEqual(errors, []);
}

async function checkReplacement(page, url) {
  let replacing = false, gate = Promise.withResolvers();
  const plants = index.plants.map((p) =>
    p.id === 'g004' ? { ...p, title: 'Replacement study', author: '~new-fern' } : p
  );
  await page.route(
    '**/plants/index.json',
    (route) => route.fulfill({ json: replacing ? { ...index, plants } : index }),
  );
  await page.route(api, async (route) => {
    const next = replacing;
    await gate.promise;
    const event = (seq, kind, handle) => ({
      seq,
      at: activity.now,
      kind,
      item_id: 'g004',
      title: 'A warm-up',
      handle,
    });
    const events = next
      ? [event(2, 'removed', '~former'), event(3, 'accepted', '~new-fern')]
      : [event(1, 'accepted', '~former')];
    await route.fulfill({ json: { now: activity.now, cursor: next ? '3' : '1', live: [], events } });
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const card = page.locator('.bed-card[data-bed="g004"]');
  await card.waitFor();
  gate.resolve();
  await card.getByText('Placed by ~former', { exact: true }).waitFor();
  replacing = true;
  gate = Promise.withResolvers();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await card.getByText('Replacement study', { exact: true }).waitFor();
  gate.resolve();
  await card.getByText('Placed by ~new-fern', { exact: true }).waitFor();
  assert.equal(await card.locator('.plant-svg').count(), 1);
}

for (const width of [375, 1440]) {
  await browserSession(checkReplacement, { width });
  console.log(width + ' px · replacement artwork and credit passed');
  if (process.argv.includes('--replacement-only')) continue;
  await browserSession(checkArt, { width });
  console.log(width + ' px · hero, Monsoon, botanical marks, cherry stages and named bed passed');
  console.log(width + ' px · testing live gallery');
  await browserSession(check, { width });
  console.log(width + ' px · testing replay and specimen links');
  await browserSession(checkDeepLink, { width, reducedMotion: 'no-preference' });
  console.log(width + ' px · claims, activity, arrivals, offline, replay and presence passed');
}
