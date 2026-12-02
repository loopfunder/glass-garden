// Headless interaction check against the same project-relative paths shipped by Pages.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bedPoint } from '../src/garden-presence.js';
import { browserSession } from './headless-garden.mjs';
const read = (path) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)));
const index = read('plants/index.json');
const history = read('test/fixtures/live/timeline.json');
const activity = read('test/fixtures/live/activity.json');
const cycle = read('test/fixtures/live/lease-cycle.json');
const moduleUrl = 'https://loopfunder.com/js/world-presence.js';
const api = 'https://loopfunder.com/api/desk?*';
const vacant = index.open[0].id;
const fakeModule = (bed) => `
export async function join(project,options) {
  window.joins=(window.joins || 0)+1;
  options.onChange({enabled:true, count:3,selfKey:'me',visitors:[
    {key:'me',...${JSON.stringify(bedPoint(bed,.1,.2))}},{key:'other',...${JSON.stringify(bedPoint(bed,.3,.4))},handle:'fern'},
    {key:'third',...${JSON.stringify(bedPoint(bed,.9,.6))},handle:'<img src=x>'}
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
    return route.fulfill({ contentType: 'text/javascript', body: fakeModule(vacant) });
  });
  await page.route('**/glass-garden/plants/index.json', (route) => {
    indexReads++;
    return indexReply ? route.fulfill({ json: indexReply }) : route.abort();
  });
  const wait = async (fn) => page.waitForFunction(fn, null, { timeout: 45000, polling: 100 });
  const bed = (id) => page.locator('.slot-card[data-bed="' + id + '"]');
  const built = (id) => page.locator('.bed-card[data-bed="' + id + '"]');
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await bed(vacant).waitFor();
  assert.equal(await page.locator('.bed-card').count(), index.plants.length);
  const ids = () => page.locator('.bed-card').evaluateAll((cards) => cards.map((c) => c.dataset.bed));
  const baseline = await ids();
  assert.equal(await page.locator('#conservatory-count').textContent(),
    index.plants.length + ' of ' + (index.plants.length + index.open.length) + ' registered beds planted');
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
  await bed(vacant).locator('summary').first().focus();
  await page.waitForFunction(id => window.lastPoint?.slot === id, vacant);
  assert.deepEqual(await page.evaluate(() => window.lastPoint), bedPoint(vacant));
  assert.equal(await bed(vacant).getByRole('img', { name: 'A visitor', exact: true }).count(), 1);
  await page.getByRole('button', { name: 'Hide visitors' }).dispatchEvent('click');
  await wait(() => window.leaves === 1 && !document.querySelector('.visitor-pin'));
  async function tick() {
    const before = indexReads;
    await page.clock.fastForward(15010);
    for (let n = 0; indexReads === before && n < 10; n++) await page.clock.runFor(100);
    assert.ok(indexReads > before, 'visible register is polled');
    await new Promise((r) => setTimeout(r, 20));
  }
  const row = { item_id: vacant, title: index.open[0].title, handle: '~ada', since: activity.now };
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
      await bed(vacant).locator('.slot-join').waitFor({ state: 'attached' });
      continue;
    }
    await page.locator(`[data-bed="${vacant}"][data-state="${state}"]`).waitFor();
    assert.ok((await bed(vacant).innerText()).includes('~ada'));
    assert.ok(
      (await page.locator('#activity-list').innerText()).includes(
        state === 'claimed' ? 'Claimed by ~ada' : 'Being checked · ~ada',
      ),
    );
    assert.equal(await bed(vacant).locator('.slot-join').count(), 0);
    assert.equal(await bed(vacant).evaluate((e) => getComputedStyle(e).animationName), 'none');
  }
  await page.locator(`[data-bed="${vacant}"][data-state="accepted"]`).waitFor();
  assert.equal(await built(vacant).count(), 0);
  // Isolated HTTP fixture only. The plant data on disk stays untouched.
  const plant = { ...index.plants[0], id: vacant, title: 'Foxglove study', author: '~ada', floor: 'current', tier: index.open[0].tier };
  indexReply = {
    ...index,
    plants: [...index.plants, plant],
    open: index.open.filter((s) => s.id !== vacant),
  };
  await tick();
  await built(vacant).waitFor();
  assert.ok(await built(vacant).evaluate((e) => e.classList.contains('arriving')));
  assert.ok((await built(vacant).innerText()).includes('Placed by ~ada'));
  await built(vacant).getByRole('link').dispatchEvent('click');
  await page.locator('#plant-title').waitFor();
  assert.equal(await page.locator('#plant-title').textContent(), 'Foxglove study');
  await page.getByRole('button', { name: '← Collection' }).dispatchEvent('click');
  reply = transition('removed', null);
  await tick();
  await built(vacant).waitFor({ state: 'detached' });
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
    open: index.open.filter((s) => s.id !== vacant),
  };
  await tick();
  await built(vacant).waitFor();
  assert.ok((await page.locator('#history-label').textContent()).includes((index.plants.length + 1) + ' plants'));
  indexReply = index;
  await tick();
  await built(vacant).waitFor({ state: 'detached' });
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
      body: fakeModule('g004'),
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
  await page.goto(url + '#' + vacant);
  await page.locator(`.slot-card[data-bed="${vacant}"] details[open] .slot-join`).waitFor();
  assert.deepEqual(errors, []);
}

async function checkReplacement(page, url) {
  let replacing = false, gate = Promise.withResolvers();
  const plants = index.plants.map((p) =>
    p.id === 'g004' ? { ...p, title: 'Replacement study', author: '~new-fern', floor: 'current' } : p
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
  const original = index.plants.find(p => p.id === 'g004');
  const publishedAuthor = original.author;
  await page.locator('#activity-list').locator('li').filter({ hasText: original.title })
    .filter({ hasText: 'Placed by ' + publishedAuthor }).waitFor();
  assert.equal(await card.locator('.bed-author').textContent(), 'Placed by ' + publishedAuthor);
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

// Exercise the normal DOM refresh while a visitor is reading a specimen. The
// registry fallback, the acceptance and the withdrawn epoch have distinct sources.
async function checkBylines(page, url) {
  const seed = index.plants[0];
  const plants = ['Fern', 'unknown', '~Blue-Fern'].map((author, i) => ({
    ...seed, id: ['g001', 'g002', 'g003'][i], author, github_login: undefined,
    title: 'Study ' + (i + 1), floor: 'current', tier: 'showcase', publication_order: 3 - i,
  }));
  await page.route('**/plants/index.json', route => route.fulfill({ json: { plants, open: [] } }));
  const acceptance = Promise.withResolvers();
  const historyRow = (handle, accepted_at, removed_at = null) => ({
    item_id: 'g001', title: 'Study 1', handle, accepted_at, removed_at,
  });
  const date = '2026-02-03T00:00:00Z';
  await page.route(api, async route => {
    if (new URL(route.request().url()).searchParams.get('action') === 'timeline') {
      return route.fulfill({ json: { project: 'glass-garden', items: [
        historyRow('Former', '2026-02-01T00:00:00Z', '2026-02-02T00:00:00Z'),
        historyRow('fern', date),
      ] } });
    }
    await acceptance.promise;
    return route.fulfill({ json: { live: [], cursor: '1', events: [
      { item_id: 'g001', kind: 'accepted', seq: 1, at: date, handle: 'fern' },
    ] } });
  });
  const card = id => page.locator('.bed-card[data-bed="' + id + '"] .bed-author');
  await page.goto(url + '#g001', { waitUntil: 'domcontentloaded' });
  const detail = page.locator('#plant-author');
  await detail.getByText('by Fern', { exact: true }).waitFor();
  assert.equal(await page.locator('#feature-credit').textContent(), 'Placed by Fern');
  assert.equal(await card('g001').textContent(), 'Placed by Fern');
  assert.equal(await card('g002').textContent(), 'Placed · contributor unrecorded');
  assert.equal(await card('g003').textContent(), 'Placed by ~Blue-Fern');
  acceptance.resolve();
  await detail.getByText('@Fern', { exact: true }).waitFor();
  assert.equal(await detail.textContent(), 'by @Fern');
  assert.equal(await page.locator('#feature-credit').textContent(), 'Placed by @Fern');
  assert.equal(await card('g001').textContent(), 'Placed by @Fern');
  assert.ok((await page.locator('#activity-list').textContent()).includes('Placed by @Fern'));
  await page.keyboard.press('Escape');
  await page.locator('#world-replay').click();
  const slider = page.locator('#history-step');
  await page.waitForFunction(() => !document.querySelector('#history-step').disabled);
  await slider.focus();
  for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('.historical-bed small').textContent(), 'Placed by @Former');
  assert.ok((await page.locator('#history-label').textContent()).includes('Placed by @Former'));
  await page.keyboard.press('End');
  assert.equal(await page.locator('#feature-credit').textContent(), 'Placed by @Fern');

  await page.route('**/plants/index.json', route => route.fulfill({ status: 503, body: '' }));
  await page.goto(url);
  await page.locator('#conservatory-message').waitFor();
  assert.equal(await page.locator('#feature-credit').isHidden(), true);
  assert.deepEqual(await page.locator('.bed-card .bed-author').allTextContents(),
    Array(3).fill('Placed · contributor unrecorded'));
  await page.locator('.bed-link[href="#g001"]').click();
  await detail.waitFor();
  assert.equal(await detail.textContent(), 'Contributor not recorded');
}

for (const width of [375, 1440]) {
  await browserSession(checkReplacement, { width });
  console.log(width + ' px · replacement artwork and credit passed');
  if (process.argv.includes('--replacement-only')) continue;
  await browserSession(checkBylines, { width });
  console.log(width + ' px · unverified, late acceptance, and historical credits passed');
  await browserSession(checkArt, { width });
  console.log(width + ' px · hero, Monsoon, botanical marks, cherry stages and named bed passed');
  console.log(width + ' px · testing live gallery');
  await browserSession(check, { width });
  console.log(width + ' px · testing replay and specimen links');
  await browserSession(checkDeepLink, { width, reducedMotion: 'no-preference' });
  console.log(width + ' px · claims, activity, arrivals, offline, replay and presence passed');
}
