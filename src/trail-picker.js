// One search bar for where a walk was (Lucas, 27 Dec 2026): type to search, or
// tap the arrow for the whole list, A to Z. Stands in for a <select>: it has a
// value and fires "change" when a person picks something.
import { searchSpots, searchText } from './spot-search.js';
import { isWide } from './wide.js';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

let count = 0;

/** Rows for the list, A to Z: { id, name, sub, name and text to search }. */
export function trailRows(spots) {
  return [...spots].sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({
    id: s.id, name: s.name, sub: s.suburb || '',
    find: { spot: { id: s.id, name: s.name }, name: searchText(s.name), text: searchText([s.name, ...(s.formerNames || []), s.suburb, s.parking?.name].filter(Boolean).join(' ')) }
  }));
}

/**
 * @param {object} o
 * @param {object[]} o.rows     From trailRows(), in list order.
 * @param {object[]} [o.first]  Rows shown above the list, under their own heading.
 * @param {object} [o.other]    { id, name }: always offered, whatever is typed.
 * @param {string} [o.value]    Picked to begin with, or ''.
 * @param {string} [o.name]     Its name, when it is not in the list any more.
 * @param {() => void} [o.onClose]
 */
export function trailPicker({ rows, first = [], other = null, value = '', name = '', onClose = () => {} }) {
  const listId = `lg-where-${++count}`;
  let made = 0; // place names can hold spaces, so rows are numbered
  const all = new Map([...first, ...rows, ...(other ? [other] : [])].map((r) => [r.id, r]));
  const input = el('input', {
    type: 'text', class: 'lg-input', role: 'combobox', 'aria-label': 'Search trails', placeholder: 'Search trails', autocomplete: 'off', autocapitalize: 'none',
    spellcheck: 'false', enterkeyhint: 'done', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': listId
  });
  const arrow = el('button', { type: 'button', class: 'lg-where-arrow', 'aria-label': 'Show all trails, A to Z', 'aria-expanded': 'false' });
  const list = el('ul', { class: 'lg-where-list', id: listId, role: 'listbox', 'aria-label': 'Trails', hidden: true });
  const node = el('div', { class: 'lg-where' }, input, arrow, list);
  let current = value;
  let open = false;
  let lit = null;
  const nameNow = () => all.get(current)?.name || (current ? name : '');
  input.value = nameNow();

  const row = (r) => el('li', { role: 'option', id: `${listId}-${++made}`, 'data-where': r.id, 'aria-selected': String(r.id === current) },
    el('span', {}, r.name), r.sub ? el('small', {}, r.sub) : null);
  const heading = (text) => el('li', { role: 'presentation', class: 'label' }, text);

  function light(li, { scroll = true } = {}) {
    lit?.classList.remove('lit');
    lit = li;
    lit?.classList.add('lit');
    if (lit) input.setAttribute('aria-activedescendant', lit.id); else input.removeAttribute('aria-activedescendant');
    if (lit && scroll) lit.scrollIntoView({ block: 'nearest' });
  }
  function fill(query = '') {
    let nodes;
    if (searchText(query)) {
      const hits = searchSpots([...first, ...rows].map((r) => r.find), query, Infinity).map((s) => row(all.get(s.id)));
      nodes = hits.length ? hits : [el('li', { role: 'presentation', class: 'meta' }, `No trails match "${query.trim()}".`)];
      if (other) nodes.push(row(other));
    } else {
      nodes = [...(other ? [row(other)] : []), ...(first.length ? [heading('Your places'), ...first.map(row), heading('Trails')] : []), ...rows.map(row)];
    }
    list.replaceChildren(...nodes);
    list.scrollTop = 0;
    light(searchText(query) ? list.querySelector('[data-where]') : null, { scroll: false });
  }
  // The list ends above the keyboard, and never needs the page behind it to scroll.
  function fit() {
    if (!open) return;
    const view = globalThis.visualViewport;
    const bottom = view ? view.offsetTop + view.height : innerHeight;
    const dock = document.querySelector('.dock')?.getBoundingClientRect();
    const floor = dock?.height && !isWide() && dock.top < bottom ? dock.top : bottom;
    const room = () => floor - input.getBoundingClientRect().bottom - 16;
    if (room() < 260) node.scrollIntoView({ block: 'start' });
    list.style.maxHeight = `${Math.max(140, Math.min(380, room()))}px`;
  }
  const outside = (e) => { if (!node.contains(e.target)) close(); };
  function show(query) {
    fill(query);
    if (!open) {
      open = true;
      list.hidden = false;
      for (const x of [input, arrow]) x.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', outside, true);
      globalThis.visualViewport?.addEventListener('resize', fit);
    }
    fit();
    const on = !query && list.querySelector('[aria-selected="true"]');
    if (on) { list.scrollTop = on.offsetTop - list.clientHeight / 3; light(on, { scroll: false }); }
  }
  function close() {
    if (!open) return;
    open = false;
    list.hidden = true;
    list.replaceChildren();
    light(null);
    for (const x of [input, arrow]) x.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    globalThis.visualViewport?.removeEventListener('resize', fit);
    input.value = nameNow(); // half-typed words never stand in for a pick
    onClose();
  }
  function pick(id) {
    current = id;
    node.dispatchEvent(new Event('change')); // also when it was filled in already: now it is their pick
    close();
    input.blur();
  }

  input.addEventListener('focus', () => { input.select(); show(''); });
  input.addEventListener('click', () => { if (!open) show(''); });
  input.addEventListener('input', () => show(input.value));
  input.addEventListener('change', (e) => e.stopPropagation()); // only a pick counts
  input.addEventListener('blur', (e) => { if (e.relatedTarget && !node.contains(e.relatedTarget)) close(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { close(); return; }
    if (e.key === 'Enter') { e.preventDefault(); if (open && lit) pick(lit.dataset.where); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    if (!open) { show(''); return; }
    const opts = [...list.querySelectorAll('[data-where]')];
    const at = opts.indexOf(lit);
    light(opts[e.key === 'ArrowDown' ? Math.min(opts.length - 1, at + 1) : Math.max(0, at - 1)] || null);
  });
  // The arrow opens the list without bringing up the keyboard.
  arrow.addEventListener('click', () => { if (open) close(); else show(''); });
  list.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') e.preventDefault(); });
  list.addEventListener('click', (e) => { const li = e.target.closest('[data-where]'); if (li) pick(li.dataset.where); });

  return {
    node,
    get value() { return current; },
    get open() { return open; },
    /** Fill in without it counting as a person's pick. */
    set(id) { current = id; if (!open) input.value = nameNow(); },
    show: () => show(''),
    onChange: (fn) => node.addEventListener('change', fn)
  };
}
