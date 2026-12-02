import { acceptedName, contributorName, placedBy, project, readDesk, validId } from './garden-live.js';

export function makeReplay(plants, history, nameForPlant = p => contributorName(p.author, p.github_login)) {
  const records = (history?.items || []).filter((r) =>
    validId(r?.item_id) && Number.isFinite(Date.parse(r.accepted_at))
  );
  const current = new Set(records.filter((r) => !r.removed_at).map((r) => r.item_id));
  const former = new Set(records.filter((r) => r.removed_at).map((r) => r.item_id));
  const published = new Map(plants.map((p) => [p.id, p]));
  const steps = [];
  for (const p of plants) {
    if (!current.has(p.id)) {
      steps.push({
        row: { item_id: p.id, title: p.title, handle: p.author },
        byline: nameForPlant(p),
        order: records.length ? (former.has(p.id) ? Infinity : -Infinity) : (p.publication_order || 0),
      });
    }
  }
  for (const row of records) {
    const byline = acceptedName(row.handle);
    steps.push({ row, byline, at: row.accepted_at, order: Date.parse(row.accepted_at) });
    if (Date.parse(row.removed_at) >= Date.parse(row.accepted_at)) {
      steps.push({ row, byline, at: row.removed_at, order: Date.parse(row.removed_at), remove: true });
    }
  }
  steps.sort((a, b) => a.order - b.order || a.row.item_id.localeCompare(b.row.item_id));
  const length = steps.length;
  return {
    length,
    duration: Math.min(40000, length * 250),
    frame(position) {
      const active = new Map(), outlines = [], visible = [];
      for (const step of steps.slice(0, position)) {
        const id = step.row.item_id;
        if (!step.remove) active.set(id, step.row);
        else if (active.get(id) === step.row) active.delete(id);
      }
      const acceptedHandles = new Map();
      for (const [id, row] of active) {
        if (!published.has(id) || row.removed_at) outlines.push(row);
        else {
          visible.push(published.get(id));
          if (row.accepted_at) acceptedHandles.set(id, row.handle);
        }
      }
      const end = position === length;
      return {
        end,
        plants: end ? plants : visible,
        outlines: end ? [] : outlines,
        acceptedHandles,
        last: steps[position - 1],
      };
    },
  };
}

export function replayPlayer({ getPlants, nameForPlant, draw, onMode, reduced }) {
  const $ = (id) => document.getElementById(id);
  const range = $('history-step'), play = $('history-play'), panel = $('history-panel');
  let active = false,
    generation = 0,
    read,
    plan,
    playing = false,
    position = 0,
    elapsed = 0,
    previous = 0,
    raf;
  function pause() {
    playing = false;
    cancelAnimationFrame(raf);
    if (active && plan) $('history-status').textContent = $('history-label').textContent;
    play.textContent = plan?.length && position === plan.length ? 'Play again' : 'Play';
  }
  function seek(step) {
    position = step;
    const frame = plan.frame(step);
    if (frame.end) frame.plants = getPlants();
    const last = frame.last;
    range.value = step;
    const date = last?.at
      ? new Date(last.at).toLocaleDateString(undefined, {
        timeZone: 'UTC',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }) + ' UTC'
      : 'Date unrecorded';
    const caption = last
      ? last.row.item_id + ' · ' + (last.remove ? 'Removed' : placedBy(last.byline))
      : 'Before the first planting';
    const count = frame.plants.length + frame.outlines.length;
    const text = [
      caption,
      date,
      count + ' ' + (count === 1 ? 'plant' : 'plants'),
      frame.end ? 'Present garden' : '',
    ].filter(Boolean).join(' · ');
    $('history-label').textContent = text;
    range.setAttribute('aria-valuetext', text);
    draw(frame);
  }
  function tick(time) {
    if (!playing) return;
    elapsed += Math.max(0, time - previous) * Number($('history-speed').value);
    previous = time;
    const step = Math.min(plan.length, Math.floor(elapsed * plan.length / plan.duration));
    if (step !== position) seek(step);
    if (step === plan.length) pause();
    else raf = requestAnimationFrame(tick);
  }
  function start() {
    if (!plan?.length) return;
    if (position === plan.length) seek(0);
    elapsed = position * plan.duration / plan.length;
    previous = performance.now();
    playing = true;
    play.textContent = 'Pause';
    raf = requestAnimationFrame(tick);
  }
  function mode(value) {
    active = value;
    generation++;
    const url = new URL(location.href);
    if (value) {
      url.searchParams.set('replay', '1');
      url.hash = '';
    } else url.searchParams.delete('replay');
    window.history.replaceState(null, '', url);
    panel.hidden = !value;
    $('world-replay').hidden = value;
    onMode(value);
  }
  async function enter() {
    if (active) return;
    mode(true);
    const turn = generation;
    range.disabled = play.disabled = true;
    $('history-label').textContent = 'Opening garden history…';
    draw({ plants: [], outlines: [], end: false });
    $('world-live').focus();
    read ??= readDesk('timeline', AbortSignal.timeout(8000)).then((data) =>
      data?.project === project && Array.isArray(data.items) ? data : null
    ).catch(() => null);
    const history = await read;
    if (!active || turn !== generation) return;
    $('history-source').textContent = history?.truncated
      ? 'Partial history'
      : history
      ? ''
      : 'Published order · dates unavailable';
    plan = makeReplay(getPlants(), history, nameForPlant);
    range.max = plan.length;
    range.disabled = play.disabled = !plan.length;
    seek(0);
    pause();
    if (!reduced.matches && !document.hidden) start();
  }
  function leave() {
    if (!active) return;
    pause();
    plan = null;
    mode(false);
    draw(null);
    $('world-replay').focus();
  }
  play.onclick = () => playing ? pause() : start();
  range.oninput = () => {
    seek(Number(range.value));
    pause();
  };
  $('world-replay').onclick = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    void enter();
  };
  $('world-live').onclick = leave;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
  });
  reduced.addEventListener('change', () => {
    if (reduced.matches) pause();
  });
  return {
    enter,
    leave,
    pause,
    refreshEnd() {
      if (plan && position === plan.length) seek(position);
    },
    get active() {
      return active;
    },
  };
}
