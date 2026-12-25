// "Confirm spot" (Lucas, 26 Dec 2026): a small button beside the parking and
// access details that opens a list to tick. It never changes a warning, an
// access rule or a score.
import { CHECKS } from './recce-core.js';
import { button, el, niceDate, today } from './recce-ui.js';

const words = (counts) => Object.entries(counts).map(([k, n]) => `${CHECKS[k].toLowerCase()}${n > 1 ? ` (${n})` : ''}`).join(', ');
/** Ticked items in words, for the list of edits to check. */
export const ticksInWords = (right) => words(Object.fromEntries(right.map((k) => [k, 1])));

/**
 * @param {object} o { edits, onSaved(spotId) }
 * @returns {(spotId: string) => HTMLElement | null}
 */
export function createConfirm({ edits, onSaved }) {
  let open = null; // { spotId, ticked } while the list is open, so a redraw keeps it

  return function confirmRow(spotId) {
    const box = el('div', { class: 'recce-confirm' });
    function save() {
      const right = [...open.ticked];
      if (right.length) { if (!edits.confirm(spotId, today(), right)) return; } else edits.unconfirm(spotId);
      open = null;
      onSaved(spotId);
      draw();
    }
    function draw() {
      const { n, last, right, mine } = edits.correct(spotId);
      const shown = open?.spotId === spotId;
      const who = n === 1 ? (mine ? 'you' : 'one person') : `${n} people, last`;
      const parts = [];
      if (n && !shown) parts.push(el('div', { class: 'meta', 'data-recce-said': String(n) }, `Confirmed by ${who} on ${niceDate(last)}: ${words(right)}.`));
      if (shown) {
        parts.push(...Object.entries(CHECKS).map(([k, label]) => {
          const tick = el('input', { type: 'checkbox', 'data-confirm-item': k });
          tick.checked = open.ticked.has(k);
          tick.addEventListener('change', () => { if (tick.checked) open.ticked.add(k); else open.ticked.delete(k); });
          return el('label', {}, tick, label);
        }));
      }
      // Tapping again with nothing ticked closes the list, or takes back an earlier one.
      if (edits.canEdit()) parts.push(button(shown ? 'Confirm' : 'Confirm spot', { class: 'btn', 'data-recce-correct': '' }, () => { if (shown) { save(); return; } open = { spotId, ticked: new Set(mine?.right) }; draw(); }));
      box.replaceChildren(...parts);
    }
    draw();
    return box.childNodes.length ? box : null;
  };
}
