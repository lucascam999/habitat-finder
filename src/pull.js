// Pull down to refresh. The Android and iPhone app has none of its own, and in
// a browser the pages scroll in a box that keeps the browser's one from starting,
// so this does it the same way everywhere: from the top of any page, or from the
// title bar over the map.

/** Pulled this far on screen, letting go refreshes. */
export const PULL_PX = 72;
const SLOP = 6; // a finger is never quite still

/** How far the badge follows a finger that has moved dy: it drags behind, and stops. */
export const follow = (dy) => Math.min(PULL_PX * 1.4, Math.max(0, dy) * 0.5);

/** Something under the finger that a drag already moves: a map, a slider, a list of its own. */
function ownsDrag(node, box) {
  for (let n = node; n && n !== box; n = n.parentElement) {
    if (n.matches('.leaflet-container, input, textarea, select')) return true;
    const s = getComputedStyle(n);
    if (s.touchAction === 'none' || (/auto|scroll/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1)) return true;
  }
  return false;
}

/**
 * @param {{ sheet: HTMLElement, bar: HTMLElement, blocked: () => boolean, refresh: () => void }} o
 *   blocked: true while a refresh would lose something
 */
export function mountPull({ sheet, bar, blocked, refresh }) {
  const badge = document.createElement('div');
  badge.className = 'pull';
  badge.setAttribute('role', 'status');
  badge.hidden = true;
  badge.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.4-5.7M20 3v4.5h-4.5"/></svg><span></span>';
  const words = badge.querySelector('span');
  document.body.append(badge);

  let from = null; // where the finger went down
  let far = null; // how far it has pulled, once it is a pull
  let hiding = null;
  const show = (px, text) => {
    clearTimeout(hiding);
    badge.hidden = false;
    badge.style.setProperty('--pull', `${px}px`);
    badge.style.setProperty('--turn', `${Math.round((px / PULL_PX) * 270)}deg`);
    if (words.textContent !== text) words.textContent = text;
  };
  const hide = (ms = 0) => { hiding = setTimeout(() => { badge.hidden = true; }, ms); };

  function down(e) {
    from = null;
    if (e.touches.length !== 1 || badge.classList.contains('going') || blocked()) return;
    const box = e.currentTarget;
    if (box === sheet && (sheet.scrollTop > 0 || sheet.dataset.state === 'peek')) return;
    if (ownsDrag(e.target, box)) return;
    from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }
  function move(e) {
    if (!from) return;
    const dx = e.touches[0].clientX - from.x;
    const dy = e.touches[0].clientY - from.y;
    if (far === null) {
      if (Math.hypot(dx, dy) < SLOP) return;
      // Up, sideways, or a second finger: not a pull, for the rest of this touch.
      if (e.touches.length !== 1 || dy <= Math.abs(dx)) { from = null; return; }
    }
    if (e.cancelable) e.preventDefault(); // or the page scrolls and the browser takes the touch over
    far = follow(dy);
    show(far, far >= PULL_PX ? 'Let go to refresh' : 'Pull down to refresh');
  }
  function up(e) {
    const go = e.type === 'touchend' && far >= PULL_PX;
    const pulled = far !== null;
    from = far = null;
    if (!pulled) return;
    if (!go) { hide(); return; }
    // With no signal there is nothing newer to fetch.
    if (navigator.onLine === false) { show(PULL_PX, 'No signal, try again later'); hide(2000); return; }
    badge.classList.add('going');
    show(PULL_PX, 'Refreshing...');
    refresh();
  }
  for (const box of [sheet, bar]) {
    box.addEventListener('touchstart', down, { passive: true });
    box.addEventListener('touchmove', move, { passive: false });
    box.addEventListener('touchend', up);
    box.addEventListener('touchcancel', up);
  }
}
