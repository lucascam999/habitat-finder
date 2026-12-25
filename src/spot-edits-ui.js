// The approval list on Me: what people sent about spots, for Lucas to pass on
// to everyone or not. Shown on his phone only; the database checks it is him.
import { explain } from './backup.js';
import { checksInWords } from './confirm-ui.js';
import { CORRECT, checkedAs } from './recce-core.js';
import { addedOn, describe } from './recce-ui.js';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

/** @param {object} o { spotName(id), openSpot(id) } */
export function editsCard(edits, { spotName, openSpot }) {
  const node = el('section', { class: 'card me-edit me-edits', 'aria-label': 'Edits to check', 'data-edits-card': '' });
  let note = '';
  const button = (label, fn, cls = 'btn') => {
    const b = el('button', { type: 'button', class: cls }, label);
    b.addEventListener('click', async () => {
      for (const x of node.querySelectorAll('button')) x.disabled = true;
      note = '';
      try { await fn(); } catch (err) { note = explain(err); }
      draw();
    });
    return b;
  };
  const place = (id) => { const b = el('button', { type: 'button', class: 'linkish' }, spotName(id)); b.addEventListener('click', () => openSpot(id)); return b; };

  function row(q) {
    const no = button('Reject', () => edits.reject(q.id));
    if (!q.rec) return el('li', { 'data-edit-id': q.id }, q.takeBack ? 'Someone took back something they sent.' : 'This one could not be read, so it can only be rejected.', el('div', { class: 'rc-row' }, q.takeBack ? button('OK', () => edits.approve([q.id])) : no));
    const what = q.rec.kind === CORRECT ? ['Checked the spot. ', checksInWords(q.rec.checks), ' '] : q.takeBack ? ['Asks to remove. ', ...describe(q.rec)] : describe(q.rec);
    return el('li', { 'data-edit-id': q.id }, place(q.rec.spotId), el('div', {}, ...what, el('span', { class: 'meta' }, addedOn(q.rec))),
      q.was ? el('div', { class: 'meta' }, 'It would replace: ', ...describe(q.was)) : null,
      q.named?.length ? el('div', { class: 'meta' }, `It names a threatened species (${q.named.join(', ')}), so it cannot be passed on.`) : null,
      el('div', { class: 'rc-row' }, q.named?.length ? null : button(q.takeBack ? 'Remove it' : 'Approve', () => edits.approve([q.id]), 'btn pri'), no));
  }
  function draw() {
    const queue = edits.queue();
    // All right: one tap for the lot. Anything marked wrong is worth its own look.
    const allRight = (q) => q.rec?.kind === CORRECT && !checkedAs(q.rec.checks, 'wrong').length;
    const right = queue.filter(allRight);
    const rest = queue.filter((q) => !allRight(q));
    const spots = right.map((q) => `${spotName(q.rec.spotId)} (${checksInWords(q.rec.checks).replace(/^Right: |\.$/g, '')})`);
    node.replaceChildren(...[
      el('b', {}, queue.length ? `Edits to check (${queue.length})` : 'No edits to check'),
      el('p', { class: 'meta' }, 'What people add to spots waits here. Approve it and everyone sees it, still marked as not confirmed. You can take it down later on the spot\u2019s page.'),
      queue.length ? el('ul', {}, ...rest.map(row),
        right.length ? el('li', { 'data-edits-correct': String(right.length) }, el('b', {}, 'Spots confirmed: '), `${spots.join(', ')}.`, el('div', { class: 'rc-row' }, button(right.length === 1 ? 'Approve' : `Approve all ${right.length}`, () => edits.approve(right.map((q) => q.id)), 'btn pri'), button(right.length === 1 ? 'Reject' : 'Reject all', async () => { for (const q of right) await edits.reject(q.id); }))) : null) : null,
      el('p', { class: 'meta me-status', role: 'status' }, note || edits.problem())].filter(Boolean));
  }
  draw();
  return { node, draw };
}
