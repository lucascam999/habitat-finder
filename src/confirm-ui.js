// "Confirm spot" (Lucas, 26 Dec 2026): a small button beside the parking and
// access details. It opens a checklist: right, wrong or not checked for each
// item, and wrong leads into Edit spot details. It never changes a warning,
// an access rule or a score.
import { CHECKS, checkedAs } from './recce-core.js';
import { button, el, niceDate, today } from './recce-ui.js';

const ANSWERS = [['right', 'Right'], ['wrong', 'Wrong'], ['', 'Not checked']];
const names = (counts) => Object.entries(counts).map(([k, n]) => `${CHECKS[k].label.toLowerCase()}${n > 1 ? ` (${n})` : ''}`).join(', ');

/** One checklist in words, for the list of edits to check. */
export const checksInWords = (checks) => [['right', 'Right'], ['wrong', 'Wrong']]
  .map(([a, t]) => [t, checkedAs(checks, a).map((k) => CHECKS[k].label.toLowerCase())])
  .filter(([, list]) => list.length).map(([t, list]) => `${t}: ${list.join(', ')}.`).join(' ');

/**
 * @param {object} o { edits, onFix(spot, preset) opens the editor, onSaved(spotId) }
 * @returns {(spot: object) => HTMLElement | null}
 */
export function createConfirm({ edits, onFix, onSaved }) {
  let form = null; // { spotId, checks } while the checklist is open, so a redraw keeps it

  return function confirmRow(spot) {
    const box = el('div', { class: 'recce-confirm' });
    let failed = '';
    const fixButton = (k, fn) => button(`Fix ${CHECKS[k].label.toLowerCase()}`, { class: 'btn', 'data-confirm-fix': k }, fn);
    const fix = (k) => onFix(spot, { kind: CHECKS[k].fix, name: CHECKS[k].fix === 'note' ? `${CHECKS[k].label}: ` : '' });
    function save() {
      if (!edits.confirm(spot.id, today(), { ...form.checks })) { failed = 'Not saved: this phone is out of storage or blocks it.'; draw(); return false; }
      form = null;
      onSaved(spot.id);
      draw();
      return true;
    }

    function checklist() {
      const { checks } = form;
      const row = ([k, item]) => el('li', { 'data-confirm-item': k },
        el('div', {}, el('b', {}, item.label), el('span', { class: 'meta' }, item.ask)),
        el('div', { class: 'rc-answers', role: 'group', 'aria-label': item.label },
          ...ANSWERS.map(([v, t]) => button(t, { 'data-answer': v || 'none', 'aria-pressed': String((checks[k] || '') === v) }, () => { if (v) checks[k] = v; else delete checks[k]; draw(); }))),
        checks[k] === 'wrong' && edits.canEdit() ? fixButton(k, () => { if (save()) fix(k); }) : null);
      const done = button('Save', { class: 'btn pri', 'data-confirm-save': '' }, save);
      done.disabled = !Object.keys(checks).length;
      return [el('b', {}, 'What did you check?'), el('ul', {}, ...Object.entries(CHECKS).map(row)),
        failed ? el('p', { class: 'meta', role: 'status' }, failed) : null,
        el('div', { class: 'rc-row' }, button('Cancel', { class: 'btn' }, () => { form = null; draw(); }), done)];
    }
    function summary() {
      const { n, last, right, wrong, mine } = edits.correct(spot.id);
      const can = edits.canEdit();
      const who = n === 1 ? (mine ? 'Checked by you' : 'Checked by one person') : `Checked by ${n} people, last`;
      const out = [];
      if (n) {
        out.push(el('div', { class: 'meta', 'data-recce-said': String(n) }, `${who} on ${niceDate(last)}. `,
          Object.keys(right).length ? `Right: ${names(right)}. ` : '', Object.keys(wrong).length ? el('b', {}, `Wrong: ${names(wrong)}.`) : ''));
      }
      if (can && mine) for (const k of checkedAs(mine.checks, 'wrong')) out.push(fixButton(k, () => fix(k)));
      if (can) {
        out.push(button(mine ? 'Check again' : 'Confirm spot', { class: 'btn', 'data-recce-correct': '' }, () => { form = { spotId: spot.id, checks: mine?.seenOn === today() ? { ...mine.checks } : {} }; draw(); }));
        if (mine) out.push(button('Undo mine', { class: 'linkish', 'data-recce-uncorrect': '' }, () => { edits.unconfirm(spot.id); onSaved(spot.id); draw(); }));
      }
      return out;
    }
    function draw() {
      const open = form?.spotId === spot.id;
      box.classList.toggle('open', open);
      box.replaceChildren(...(open ? checklist() : summary()).filter(Boolean));
      box.hidden = !box.childNodes.length;
    }
    draw();
    return box;
  };
}
