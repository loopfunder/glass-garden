export const project = 'glass-garden';
export const validId = (id) => typeof id === 'string' && /^g(?:00[1-9]|0[1-9]\d|1[01]\d|120)$/.test(id);
const flight = new Set(['claimed', 'submitted', 'checked', 'agreeing']);
const terminal = new Set(['accepted', 'removed', 'released', 'rejected']);
export const handle = (value) => typeof value === 'string' && /^[~@]?[\w-]{1,39}$/.test(value) ? value : '';
// A public acceptance identifies its GitHub author. A bare registry credit or
// a claim in progress can also be a display name and supplies no such proof.
const githubLogin = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/i;
export function contributorName(value, verifiedLogin) {
  if (!handle(value)) return '';
  if (value.startsWith('~')) return value;
  const name = value.replace(/^@/, '');
  if (name === 'unknown') return '';
  return githubLogin.test(name) && typeof verifiedLogin === 'string' && name.toLowerCase() === verifiedLogin.toLowerCase()
    ? '@' + name : name;
}
export function acceptedName(value) {
  return contributorName(value, typeof value === 'string' ? value.replace(/^@/, '') : undefined);
}
export function placedBy(value) {
  return handle(value) && value !== 'unknown' ? 'Placed by ' + value : 'Placed · contributor unrecorded';
}
export function markerLabel(row) {
  if (!row) return 'Open bed';
  if (row.state === 'accepted') return 'Accepted · awaiting publication';
  const who = contributorName(row.handle);
  if (row.state === 'claimed') return who ? 'Claimed by ' + who : 'Claimed';
  return who ? 'Being checked · ' + who : 'Being checked';
}
export function relative(at, now = Date.now()) {
  const minutes = Math.floor(Math.max(0, now - Date.parse(at)) / 60000);
  if (!Number.isFinite(minutes)) return 'Date unrecorded';
  if (!minutes) return 'Just now';
  if (minutes < 60) return minutes + 'm ago';
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h ago';
  return Math.floor(minutes / 1440) + 'd ago';
}
export async function readDesk(action, signal, cursor) {
  const url = new URL('https://loopfunder.com/api/desk');
  url.search = new URLSearchParams({ action, project });
  if (cursor) url.searchParams.set('since', cursor);
  const response = await fetch(url, { credentials: 'omit', cache: 'no-cache', signal });
  if (!response.ok) throw Error('Desk unavailable');
  return response.json();
}
// One honest count line. Founding plants are built pieces that are not desk tickets; the contributors'
// built number and the open/ticket numbers come only from the desk's public board read.
const FOUNDING = new Set(['g001', 'g002', 'g003']);
export function readBoard(reply) {
  if (reply?.project?.slug !== project || !Array.isArray(reply.items)) throw Error('Invalid board');
  const items = new Map();
  for (const row of reply.items) if (validId(row?.item_id) && typeof row.state === 'string') items.set(row.item_id, row.state);
  return items;
}
export function countLine(plants, board) {
  const word = (n) => n === 1 ? 'plant' : 'plants';
  if (!(board instanceof Map)) {
    const founding = plants.filter((p) => FOUNDING.has(p.id)).length;
    return `${plants.length} ${word(plants.length)} built: ${founding} founding, ${plants.length - founding} by contributors`;
  }
  const states = [...board.values()];
  const founding = plants.filter((p) => !board.has(p.id)).length;
  const merged = states.filter((s) => s === 'merged').length;
  const open = states.filter((s) => s === 'open').length;
  const built = founding + merged;
  return `${built} ${word(built)} built: ${founding} founding, ${merged} by contributors · ${open} open of ${states.length} tickets`;
}
export async function readBoardWithRetry(tries = 4, wait = (ms) => new Promise((r) => setTimeout(r, ms)), read = readDesk) {
  for (let attempt = 0; attempt < tries; attempt++) {
    try { return readBoard(await read('board', AbortSignal.timeout(8000))); }
    catch { if (attempt < tries - 1) await wait(2000 * 2 ** attempt); }
  }
  return null;
}
const identity = (p) =>
  p && JSON.stringify([p.title, p.author, p.axiom, p.rules, p.angle, p.generations, p.colours]);

export class GardenLive {
  index = null;
  cursor = null;
  indexAtCursor = null;
  seq = -1;
  live = new Map();
  latest = new Map();
  withdrawn = new Map();
  observed = new Map();
  slots = new Map();

  publish(index, now = new Date().toISOString()) {
    if (index === this.index) return;
    const before = new Map((this.index?.plants || []).map((p) => [p.id, p]));
    const current = new Map(index.plants.map((p) => [p.id, p]));
    for (const slot of index.open) this.slots.set(slot.id, slot);
    for (const [id, p] of before) {
      if (!current.has(id)) {
        this.observed.delete(id);
        if (!(this.withdrawn.has(id) && this.latest.get(id)?.kind === 'accepted')) {
          this.latest.set(id, { kind: 'removed', item_id: id, at: now, handle: p.author });
        }
        this.withdrawn.delete(id);
      }
    }
    for (const p of index.plants) {
      if (
        this.index && !index.fallback && (!before.has(p.id) || identity(p) !== identity(before.get(p.id)))
      ) {
        this.observed.set(p.id, now);
        if (this.latest.get(p.id)?.kind === 'removed') this.latest.delete(p.id);
      }
      if (
        this.withdrawn.has(p.id) && this.withdrawn.get(p.id) !== identity(p) &&
        this.latest.get(p.id)?.kind !== 'removed'
      ) {
        this.withdrawn.delete(p.id);
      }
    }
    this.index = index;
  }
  apply(page) {
    if (typeof page?.cursor !== 'string' || !Array.isArray(page.live) || !Array.isArray(page.events)) {
      throw Error('Invalid activity');
    }
    const initial = this.cursor === null;
    this.live = new Map(
      page.live.filter((r) => validId(r?.item_id) && flight.has(r.state)).map((r) => [r.item_id, r]),
    );
    const events = [...page.events].filter((e) => validId(e?.item_id) && Number.isSafeInteger(e.seq)).sort((
      a,
      b,
    ) => a.seq - b.seq);
    for (const event of events) {
      if (event.seq <= this.seq) continue;
      this.seq = event.seq;
      if (!terminal.has(event.kind)) continue;
      const id = event.item_id;
      this.latest.set(id, event);
      const currentPlant = this.index?.plants.find((p) => p.id === id);
      if (event.kind === 'removed') {
        // The index and activity reads race. The latest index may already
        // contain the replacement from the same batch of desk events.
        const formerPlant = this.indexAtCursor?.plants.find((p) => p.id === id);
        this.withdrawn.set(id, identity(formerPlant || currentPlant));
        this.observed.delete(id);
      }
      if (event.kind === 'accepted') {
        const replaced = currentPlant && this.withdrawn.has(id) &&
          this.withdrawn.get(id) !== identity(currentPlant);
        if (replaced) this.observed.set(id, event.at);
        if (initial || replaced) this.withdrawn.delete(id);
      }
    }
    this.cursor = page.cursor;
    this.indexAtCursor = this.index;
  }
  plants() {
    return (this.index?.plants || []).filter((p) => !this.withdrawn.has(p.id));
  }
  marker(id) {
    const row = this.live.get(id), event = this.latest.get(id);
    return row || (event?.kind === 'accepted' ? { ...event, state: 'accepted' } : null);
  }
}

// Index reads keep their own cadence even while the public activity feed backs off.
export function watchGarden({ live, loadIndex, draw, getActivity = readDesk, now = Date.now }) {
  let run = null, timer, failures = 0, retryAt = 0;
  async function poll(controller) {
    const start = now();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    const current = () => controller === run && !controller.signal.aborted;
    const index = loadIndex(
      (url) => fetch(url, { signal, cache: 'no-cache', credentials: 'omit' }),
      live.index,
    ).then((next) => {
      if (current()) {
        live.publish(next);
        draw();
      }
    });
    const activity = async () => {
      if (start < retryAt) return;
      try {
        const data = await getActivity('activity', signal, live.cursor);
        if (!current()) return;
        live.apply(data);
        failures = 0;
        retryAt = 0;
      } catch {
        if (!current()) return;
        live.live.clear();
        retryAt = start + Math.min(120000, 15000 * 2 ** Math.min(3, ++failures));
      }
      draw();
    };
    await Promise.all([index, activity()]);
    if (current()) timer = setTimeout(() => poll(controller), Math.max(0, 15000 - (now() - start)));
  }
  return (enabled) => {
    if (enabled === Boolean(run)) return;
    if (enabled) {
      run = new AbortController();
      void poll(run);
    } else {
      clearTimeout(timer);
      run.abort();
      run = null;
    }
  };
}
