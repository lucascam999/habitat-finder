// "Confirm spot" (Lucas, 26 Dec 2026): a small button beside the parking and
// access details that opens a list to tick. It never changes a warning, an
// access rule or a score.
import { openPage } from './help.js';
import { CHECKS, REPORT, REPORTS, REPORT_MAX, makeReport, newId } from './recce-core.js';
import { button, describe, el, niceDate, today } from './recce-ui.js';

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

const REPORT_STATE = {
  live: 'Everyone can see it.',
  waiting: 'Sent. Only you can see it until it has been checked.',
  here: 'Not sent yet. It goes by itself when you have signal.',
  refused: 'Checked, and not passed on. Only you can see it.',
  blocked: 'It names a threatened species, so it was not sent.',
  asked: 'Waiting for you. Nobody else can see it yet.'
};

/**
 * "Something's wrong here" (Lucas, 30 Dec 2026): say the gate was locked or the
 * track is shut. It waits for approval like any other edit, then shows here as
 * a dated, unconfirmed note. It never changes the walk, a warning or a score.
 * @param {object} o { edits, onChange(spotId), onLogin(), decide(fn) runs an approver's choice }
 */
export function createReports({ edits, onChange, onLogin, decide = (fn) => fn() }) {
  function open(spot) {
    if (document.getElementById('report')) return;
    const shut = () => document.querySelector('#report .help-x')?.click();
    const body = [el('p', { class: 'meta' }, spot.name)];
    if (!edits.canEdit()) {
      body.push(el('p', {}, 'Log in first, so you can see what happens to your report or take it back.'),
        button('Log in or join', { class: 'btn pri', 'data-report-login': '' }, () => { shut(); onLogin(); }));
    } else {
      const msg = el('p', { class: 'rp-msg', role: 'alert' });
      const note = el('textarea', { rows: '3', maxlength: String(REPORT_MAX), 'data-report-note': '', placeholder: 'Where it is, or what you saw' });
      const kinds = el('fieldset', { class: 'rp-kinds' }, el('legend', {}, 'What\u2019s wrong?'),
        ...Object.entries(REPORTS).map(([k, label]) => el('label', {}, el('input', { type: 'radio', name: 'report', value: k }), label)));
      const send = () => {
        const what = kinds.querySelector('input:checked')?.value;
        if (!what) { msg.textContent = 'Pick what\u2019s wrong first.'; return; }
        const named = edits.named(note.value);
        if (named.length) { msg.textContent = `Please leave out ${named.join(', ')}. Threatened species are never passed on.`; return; }
        const seenOn = today();
        const rec = makeReport({ id: newId(REPORT, seenOn), spotId: spot.id, what, name: note.value, seenOn });
        if (!rec) { msg.textContent = 'Add a few words about what\u2019s wrong.'; note.focus(); return; }
        if (!edits.save(rec)) { msg.textContent = 'Not saved: this phone is out of storage or blocks it.'; return; }
        shut();
        onChange(spot.id);
        document.querySelector('#tab-spot [data-reports]')?.scrollIntoView({ block: 'center' });
      };
      body.push(kinds, el('label', { class: 'rp-note' }, 'Anything to add? (optional)', note), msg,
        button('Send report', { class: 'btn pri rp-send', 'data-report-send': '' }, send),
        el('p', { class: 'meta' }, edits.approving() ? 'Yours shows to everyone straight away, as not confirmed.'
          : 'This sends the walk, what you put above, and the date and time. Your name and location aren\u2019t sent. Your login stays with it, privately, until it has been checked. If it\u2019s passed on, everyone sees it here as not confirmed.'));
    }
    openPage({ id: 'report', title: 'Something\u2019s wrong here', label: 'Report a problem', closeLabel: 'Close without sending', body });
  }

  function card(spotId) {
    const items = edits.reports(spotId);
    if (!items.length) return null;
    const tool = (label, name, fn) => button(label, { class: 'linkish', [`data-report-${name}`]: '' }, fn);
    return el('div', { class: 'gate-warn note', role: 'note', 'data-reports': String(items.length) },
      el('div', { class: 'gate-title' }, 'Something may be wrong here'),
      ...items.map(({ rec, state, mine, id }) => el('div', { class: 'rp-item', 'data-state': state },
        ...describe(rec),
        el('span', {}, `${mine ? 'By you' : 'By someone using the app'}, ${niceDate(rec.seenOn)}. ${mine || state === 'asked' ? REPORT_STATE[state] : ''}`),
        el('div', { class: 'rc-links' },
          mine ? tool('Remove', 'remove', () => { edits.remove(rec.id); onChange(spotId); }) : null,
          state === 'asked' ? tool('Approve', 'approve', () => decide(() => edits.approve([id]))) : null,
          state === 'asked' ? tool('Reject', 'reject', () => decide(() => edits.reject(id))) : null,
          !mine && state === 'live' && edits.approving() ? tool('Take down', 'down', () => decide(() => edits.takeDown(rec.id))) : null))),
      el('div', {}, 'Herp Finder has not confirmed this, and it doesn\u2019t change the score.'));
  }

  return { card, button: (spot) => button('Something\u2019s wrong here', { class: 'btn recce-open rp-open', 'data-report-open': '' }, () => open(spot)) };
}
