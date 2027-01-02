// After-walk checklist (Lucas, 28 Dec 2026): what it was like out there, for the
// few things the phone can't know. Weather, moon, times and ground covered are
// already saved by themselves. Every question can be skipped, and one left out
// is stored as nothing at all, never as "none". No score reads these answers.
// Where each question comes from: docs/research/after-walk-checklist.md.

/**
 * Keys and values are the names saved in the log (`conditions`) and in
 * schemas/walk-logs.schema.json, so keep them stable.
 */
export const ASKS = [
  { key: 'frogs', label: 'Frogs calling', nightOnly: true, options: { none: 'None', few: 'A few', overlapping: 'Lots', chorus: 'Non-stop' } },
  { key: 'wind', label: 'Wind on the track', drive: 'Wind outside the car', options: { still: 'Still', light: 'Light', moderate: 'Breezy', strong: 'Strong' } },
  { key: 'ground', label: 'Ground', drive: 'Road surface', options: { dry: 'Dry', damp: 'Damp', wet: 'Wet' } },
  { key: 'water', label: 'Creeks and pools', walkOnly: true, options: { dry: 'Dry', pools: 'Pools', flowing: 'Flowing', high: 'High' } },
  { key: 'insects', label: 'Insects around your light', nightOnly: true, options: { none: 'None', some: 'Some', lots: 'Lots' } },
  { key: 'disturbance', label: 'People, dogs, cars', options: { none: 'None', some: 'Some', lots: 'Lots' } },
  { key: 'search', label: 'How closely you looked', walkOnly: true, options: { passing: 'Passing', steady: 'Steady', careful: 'Careful' } }
];

/** The questions that suit this walk. @param {{ method: string, day?: boolean }} walk */
export const asksFor = ({ method, day = false }) => ASKS.filter((a) => !(a.walkOnly && method === 'cruise') && !(a.nightOnly && day));

/** Pick an answer, or tap it again to clear it. */
export function answer(conditions, key, value) {
  const { [key]: was, ...rest } = conditions || {};
  return was === value ? rest : { ...rest, [key]: value };
}

/** Only known answers, or undefined when there are none. */
export function cleanConditions(c) {
  const out = Object.fromEntries(ASKS.filter((a) => typeof c?.[a.key] === 'string' && Object.hasOwn(a.options, c[a.key])).map((a) => [a.key, c[a.key]]));
  return Object.keys(out).length ? out : undefined;
}

const labelOf = (a, method) => (method === 'cruise' && a.drive) || a.label;
/** [question, answer] pairs for what was answered. */
export const conditionRows = (c, method) => { const got = cleanConditions(c) || {}; return ASKS.filter((a) => got[a.key]).map((a) => [labelOf(a, method), a.options[got[a.key]]]); };

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v);
  node.append(...children.filter(Boolean));
  return node;
}
function button(text, attrs, fn) {
  const b = el('button', { type: 'button', ...attrs }, text);
  b.addEventListener('click', fn);
  return b;
}

/**
 * The card on a walk's review. Saves on every tap; Done only folds it away.
 * @param {object} o { conditions, method, day, open, onOpen(bool), onChange(conditions|undefined) -> false when not saved }
 */
export function conditionsCard({ conditions, method, day, open, onOpen, onChange }) {
  let now = cleanConditions(conditions) || {};
  const card = el('section', { class: 'card tile rv-card aw', 'data-rv': 'conditions', 'aria-label': 'What it was like out there' });
  const show = (yes) => { open = yes; onOpen(yes); draw(); card.querySelector(yes ? '.aw-tick' : '[data-aw-open]')?.focus({ preventScroll: true }); if (!yes) card.scrollIntoView({ block: 'nearest' }); };

  function question(a) {
    const buttons = Object.entries(a.options).map(([v, text]) => button(text, { class: 'aw-tick', 'data-aw': `${a.key}:${v}` }, () => {
      const next = answer(now, a.key, v);
      if (onChange(cleanConditions(next)) === false) return;
      now = next;
      mark();
    }));
    const mark = () => Object.keys(a.options).forEach((v, i) => buttons[i].setAttribute('aria-pressed', String(now[a.key] === v)));
    mark();
    const label = labelOf(a, method);
    return el('div', { class: 'aw-tile', role: 'group', 'aria-label': label }, el('b', {}, label), ...buttons);
  }

  function draw() {
    const rows = conditionRows(now, method);
    card.classList.toggle('open', open);
    const title = el('div', { class: 'label' }, 'What it was like out there');
    if (open) {
      card.replaceChildren(title, el('p', { class: 'meta' }, 'Tick what fits. Leave the rest.'),
        el('div', { class: 'aw-tiles' }, ...asksFor({ method, day }).map(question), button('Done', { class: 'btn pri aw-done', 'data-aw-done': '' }, () => show(false))));
    } else {
      card.replaceChildren(el('div', { class: 'aw-head' }, title, button(rows.length ? 'Change' : 'Add', { class: 'chip', 'data-aw-open': '', 'aria-label': `${rows.length ? 'Change' : 'Add'} what it was like out there` }, () => show(true))),
        rows.length ? el('dl', { class: 'aw-sum' }, ...rows.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v)))) : el('p', { class: 'meta' }, `${day ? 'Wind' : 'Frogs calling, wind'}, wet or dry ground and a few more. Optional.`));
    }
  }
  draw();
  return card;
}
