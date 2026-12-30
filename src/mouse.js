// A mouse and a keyboard, for laptops (Lucas, 30 Dec 2026). Rows that slide
// sideways under a finger could not be moved with a mouse at all, and the page
// did not answer to the arrow or Page Down keys. A finger never comes here.
import { isWide } from './wide.js';

const FAR = 6; // px before a press is a drag and not a click

/** Whether a drag sideways on this already moves it. */
export const slides = (n) => n.scrollWidth > n.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(n).overflowX);
/** The row under the mouse that slides sideways, if there is one. */
function rowAt(target) {
  // The map moves by itself, and words being typed are selected, not dragged.
  if (!target?.closest || target.closest('input, textarea, select, .leaflet-container')) return null;
  for (let n = target; n && n !== document.body; n = n.parentElement) if (slides(n)) return n;
  return null;
}

function dragRows() {
  let from = null;
  addEventListener('pointerdown', (e) => {
    from = null;
    if (e.pointerType !== 'mouse' || e.button) return;
    const row = rowAt(e.target);
    if (row) from = { row, x: e.clientX, at: row.scrollLeft, moved: false };
  });
  addEventListener('pointermove', (e) => {
    if (!from || e.pointerType !== 'mouse') return;
    if (!(e.buttons & 1)) { drop(); return; } // let go outside the window
    const by = e.clientX - from.x;
    if (!from.moved && Math.abs(by) < FAR) return;
    if (!from.moved) { from.moved = true; from.row.classList.add('dragging-row'); }
    from.row.scrollLeft = from.at - by;
  });
  function drop() {
    if (!from) return;
    const { row, moved } = from;
    from = null;
    if (!moved) return;
    // Rows of pictures snap to the nearest one again from here.
    row.classList.remove('dragging-row');
    // Letting go over a card is the end of the drag, not a click on the card.
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', swallow, { capture: true }));
  }
  addEventListener('pointerup', drop);
  addEventListener('pointercancel', drop);
  // Pictures and links would be picked up and carried off instead.
  addEventListener('dragstart', (e) => { if (rowAt(e.target)) e.preventDefault(); });
}

/** A plain mouse wheel moves the spot cards on the map: there is nothing else there for it to scroll. */
function wheelCards() {
  addEventListener('wheel', (e) => {
    const row = e.target.closest?.('.spot-cards');
    if (!row || e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    row.scrollLeft += e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
  }, { passive: true });
}

/** How far a key scrolls a page this tall, or null for a key that does not. */
export function keyScroll(key, height, shift = false) {
  const page = Math.max(80, height * 0.85);
  return { ArrowDown: 60, ArrowUp: -60, PageDown: page, PageUp: -page, ' ': shift ? -page : page, Home: -Infinity, End: Infinity }[key] ?? null;
}
/** Whether something is open over the page, so its keys are not the page's. */
export const covered = () => Boolean(document.querySelector('.help, .welcome, .find, dialog[open], .wk-panel, .recce-panel, .target-panel:not([hidden])'));
function keys(sheet, bars) {
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || document.body.dataset.view === 'map') return;
    const at = document.activeElement;
    // Only when nothing else wants the key: no field, no pop-up, and not already inside the page.
    const onBar = bars.some((b) => b.contains(at));
    if (at && at !== document.body && !onBar) return;
    if (onBar && e.key === ' ') return; // presses the button
    if (covered()) return;
    // On a big screen the bars sit beside the page, not over it.
    const by = keyScroll(e.key, sheet.clientHeight - (isWide() ? [] : bars).reduce((n, b) => n + b.offsetHeight, 0), e.shiftKey);
    if (by === null) return;
    e.preventDefault();
    if (Number.isFinite(by)) sheet.scrollBy({ top: by, behavior: e.repeat ? 'auto' : 'smooth' });
    else sheet.scrollTop = by > 0 ? sheet.scrollHeight : 0;
  });
}

export function mountMouse({ sheet, bars }) {
  dragRows();
  wheelCards();
  keys(sheet, bars);
}
