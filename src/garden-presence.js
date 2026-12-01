import { handle, project, validId } from './garden-live.js';

const remote = 'https://loopfunder.com/js/world-presence.js';
const clamp = (n) => Math.min(0.99, Math.max(0.01, n));

// Coordinates are in a fixed twelve-column bed plan, independent of screen width.
export function bedPoint(id, x = .5, y = .5) {
  const n = Number(id.slice(1)) - 1;
  return { slot: id, x: n % 12 + clamp(x), y: Math.floor(n / 12) + clamp(y) };
}
export function mountPresence({ reduced, load = () => import(remote) }) {
  const button = document.getElementById('world-people'), count = document.getElementById('people-count');
  let wanted = !reduced.matches,
    live = false,
    enabled = false,
    generation = 0,
    api,
    queue = Promise.resolve();
  let peers = [], point, lastMove = -Infinity, timer;
  function paint() {
    for (const node of document.querySelectorAll('.visitor-pin')) node.remove();
    for (const p of peers) {
      if (!Number.isFinite(p?.x) || !Number.isFinite(p.y)) continue;
      const id = validId(p.slot)
        ? p.slot
        : 'g' + String(Math.floor(p.y) * 12 + Math.floor(p.x) + 1).padStart(3, '0');
      if (!validId(id)) continue;
      const bed = document.querySelector('#specimen:not([hidden]) [data-bed="' + id + '"]') ||
        document.querySelector('#conservatory:not([hidden]) [data-bed="' + id + '"]');
      if (!bed) continue;
      const origin = bedPoint(id, 0, 0);
      const pin = document.createElement('span');
      pin.className = 'visitor-pin';
      pin.setAttribute('role', 'img');
      pin.title = handle(p.handle) || 'A visitor';
      pin.setAttribute('aria-label', pin.title);
      pin.style.left = clamp(p.x - Math.floor(origin.x)) * 100 + '%';
      pin.style.top = clamp(p.y - Math.floor(origin.y)) * 100 + '%';
      bed.append(pin);
    }
  }
  function send() {
    clearTimeout(timer);
    if (!api || !point) return;
    const delay = 200 - (performance.now() - lastMove);
    if (delay > 0) {
      timer = setTimeout(send, Math.ceil(delay));
      return;
    }
    lastMove = performance.now();
    try {
      Promise.resolve(api.move(point)).catch(() => {});
    } catch {}
  }
  function sync() {
    button.setAttribute('aria-pressed', String(wanted));
    button.textContent = wanted ? 'Hide visitors' : 'Show visitors';
    const next = wanted && live && !document.hidden;
    if (enabled === next) return;
    enabled = next;
    const turn = ++generation;
    const old = api;
    api = null;
    peers = [];
    count.textContent = '';
    paint();
    clearTimeout(timer);
    try {
      if (old) queue = queue.then(() => old.leave()).catch(() => {});
    } catch {}
    if (!enabled) return;
    queue = queue.then(async () => {
      const module = await load();
      if (turn !== generation) return;
      const joined = await module.join(project, {
        initialPoint: point,
        onChange(state) {
          if (turn !== generation) return;
          peers = state?.enabled && Array.isArray(state.visitors)
            ? state.visitors.filter((p) => p && (!state.selfKey || p.key !== state.selfKey)).slice(0, 50)
            : [];
          count.textContent = state?.enabled && Number.isSafeInteger(state.count) && state.count >= 0
            ? state.count + (state.count === 1 ? ' person here' : ' people here')
            : '';
          paint();
        },
      });
      const session = typeof joined?.move === 'function' ? joined : module;
      if (turn !== generation) {
        await session.leave();
        return;
      }
      if (joined?.active === false || joined === false) {
        wanted = false;
        sync();
        return;
      }
      api = session;
      send();
    }).catch(() => {
      if (turn === generation) {
        wanted = false;
        sync();
      }
    });
  }
  function focus(event) {
    const bed = event.target.closest('[data-bed]');
    if (!bed || !validId(bed.dataset.bed)) return;
    const rect = bed.getBoundingClientRect();
    point = event.type === 'pointermove'
      ? bedPoint(
        bed.dataset.bed,
        (event.clientX - rect.left) / rect.width,
        (event.clientY - rect.top) / rect.height,
      )
      : bedPoint(bed.dataset.bed);
    send();
  }
  document.addEventListener('pointermove', focus);
  document.addEventListener('focusin', focus);
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', () => {
    live = false;
    sync();
  });
  button.onclick = () => {
    wanted = !wanted;
    sync();
  };
  reduced.addEventListener('change', () => {
    wanted = !reduced.matches;
    sync();
  });
  return {
    paint,
    lookAt(id) {
      point = bedPoint(id);
      send();
    },
    setLive(value) {
      live = value;
      sync();
    },
  };
}
