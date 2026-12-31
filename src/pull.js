// Pull down to refresh. The Android and iPhone app has none of its own, and in
// a browser the pages scroll in a box that keeps the browser's one from starting,
// so this does it the same way everywhere: from the top of any page, or from the
// title bar over the map.
//
// Swiping sideways between pages is here too (mountSwipe, below), so the two
// always agree on which way a finger is going.
import { covered, slides } from './mouse.js';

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

const EDGE = 20; // px at each side of the screen that belong to the phone's own back swipe
const FLICK = 0.35; // px per ms: a quick flick turns the page however short it is
const TURN_MS = 240;

/** Whether letting go here turns the page: a third of the way across (less on a big screen), or a flick that way. */
export const turns = (dx, speed, width) => Math.abs(dx) > Math.min(width / 3, 200) || (Math.abs(dx) > 24 && Math.abs(speed) > FLICK && Math.sign(speed) === Math.sign(dx));

/**
 * Swipe left for the next page and right for the one before (Lucas, 30 Dec 2026).
 * The page follows the finger with its neighbour beside it. Rows and photos that
 * slide sideways keep their own swipe. Arrow keys do the same on a laptop.
 * @param {{ box: HTMLElement, sheet: HTMLElement, on: () => boolean, side: (dir: 1|-1) => { nodes: Node[] }|null, turn: (made: { nodes: Node[] }) => void }} o
 *   side: the neighbour's page, null at the end of the list; turn: put what side made in place
 */
export function mountSwipe({ box, sheet, on, side, turn }) {
  let from = null; // where the finger went down
  let drag = null; // a swipe under way
  let settling = null; // ends the slide at once

  const taken = (node) => {
    if (!node?.closest || node.closest('input, textarea, select, .leaflet-container, [data-own-swipe]')) return true; // photos, even when there is only one
    for (let n = node; n && n !== sheet; n = n.parentElement) if (slides(n)) return true;
    return false;
  };
  function begin() {
    drag = { dx: 0, width: sheet.clientWidth, pages: new Map(), trail: [] };
    sheet.classList.add('swiping');
  }
  /** The neighbour on that side, made the first time the finger heads for it. */
  function neighbour(dir) {
    if (drag.pages.has(dir)) return drag.pages.get(dir);
    const made = side(dir);
    let page = null;
    if (made) {
      page = document.createElement('div');
      page.className = 'swipe-page';
      page.inert = true;
      // Its top level with the top of the screen, however far down this page is.
      Object.assign(page.style, { top: `${sheet.scrollTop}px`, left: `${dir * drag.width}px`, height: `${sheet.clientHeight}px` });
      page.append(...made.nodes);
      box.append(page);
    }
    drag.pages.set(dir, page && { page, made });
    return drag.pages.get(dir);
  }
  function moveTo(dx) {
    // Nothing further that way: it gives a little, then springs back.
    drag.dx = dx && !neighbour(dx < 0 ? 1 : -1) ? dx * 0.2 : dx;
    box.style.transform = `translateX(${drag.dx}px)`;
  }
  function settle(dir) {
    const { dx, width, pages } = drag;
    const next = dir && pages.get(dir);
    const to = next ? -dir * width : 0;
    drag = null;
    let slide = null;
    settling = () => {
      settling = null;
      if (slide) { slide.onfinish = null; slide.cancel(); }
      box.style.transform = '';
      if (next) turn(next.made);
      for (const p of pages.values()) p?.page.remove();
      sheet.classList.remove('swiping');
    };
    if (to === dx || matchMedia('(prefers-reduced-motion: reduce)').matches) { settling(); return; }
    box.style.transform = `translateX(${to}px)`;
    slide = box.animate([{ transform: `translateX(${dx}px)` }, { transform: `translateX(${to}px)` }], { duration: Math.max(120, TURN_MS * (Math.abs(to - dx) / width)), easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' });
    slide.onfinish = settling;
  }

  // On the sheet: while a page is landing, a finger can come down in the gap between two.
  sheet.addEventListener('touchstart', (e) => {
    from = null;
    if (drag) { settle(0); return; } // a second finger
    const { clientX: x, clientY: y } = e.touches[0];
    const landed = Boolean(settling);
    settling?.(); // swiping again before the last one has landed
    if (e.touches.length !== 1 || !on() || x < EDGE || x > innerWidth - EDGE) return;
    if (taken(landed ? document.elementFromPoint(x, y) : e.target)) return;
    from = { x, y };
    // On the thing touched, not the page: a redraw can take it off the page, and
    // its touches would then never get here.
    e.target.addEventListener('touchmove', move, { passive: false });
    for (const type of ['touchend', 'touchcancel']) e.target.addEventListener(type, up);
  }, { passive: true });
  function move(e) {
    if (!from) return;
    const { clientX: x, clientY: y } = e.touches[0];
    if (!drag) {
      const across = Math.abs(x - from.x);
      const down = Math.abs(y - from.y);
      if (Math.hypot(across, down) < SLOP) return;
      // Up or down, or not clearly sideways: the page scrolls, for the rest of this touch.
      // A touch that stops a gliding page can't be cancelled, but sideways there is
      // nothing for the browser to scroll, so it is a swipe like any other.
      if (across < down * 1.3) { from = null; return; }
      begin();
      // Starts from where it became a swipe, so the page does not jump. Not from
      // here: a busy phone can hand over the whole swipe as this one move.
      from.x += Math.sign(x - from.x) * SLOP;
    }
    if (e.cancelable) e.preventDefault();
    drag.trail.push([e.timeStamp, x]);
    while (drag.trail.length > 2 && e.timeStamp - drag.trail[0][0] > 100) drag.trail.shift();
    moveTo(x - from.x);
  }
  function up(e) {
    e.currentTarget.removeEventListener('touchmove', move);
    for (const type of ['touchend', 'touchcancel']) e.currentTarget.removeEventListener(type, up);
    from = null;
    if (!drag) return;
    const [t, x] = drag.trail[0];
    const last = drag.trail.at(-1);
    // A finger that stopped before letting go was not flicking.
    const speed = e.timeStamp - last[0] < 80 && last[0] > t ? (last[1] - x) / (last[0] - t) : 0;
    settle(e.type === 'touchend' && turns(drag.dx, speed, drag.width) ? (drag.dx < 0 ? 1 : -1) : 0);
  }

  addEventListener('keydown', (e) => {
    const dir = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!dir || e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !on() || drag || covered()) return;
    if (document.activeElement?.closest('input, textarea, select, [role="tablist"]')) return;
    settling?.();
    begin();
    if (neighbour(dir)) e.preventDefault();
    settle(dir);
  });
}
