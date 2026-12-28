// Search every spot by name, suburb, park, area, animal or habitat (Lucas,
// 28 Dec 2026): the magnifying glass in the top bar, on any tab. A page over the
// app, like the help page. It works from what is already on the phone, so it
// needs no signal. What matches is worked out in src/spot-search.js.
import { SEARCH_FILE, animalLine, findSpots, readMore, startSpotIndex } from './spot-search.js';
import { localRecords } from './frogid-records.js';

/** Results shown at first, and added by each tap on Show more. */
const PAGE = 30;
/** Animals named under a result before "and 3 more". */
const NAMED = 2;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

/** The animals that brought a spot up, and whether it suits them or they were only recorded. */
function whyLine(animals) {
  if (!animals.length) return null;
  const more = animals.length - NAMED;
  return el('div', { class: 'find-why' }, ...animals.slice(0, NAMED).map((a) => el('div', {}, el('b', {}, a.name), `: ${animalLine(a)}`)),
    more > 0 ? el('div', { class: 'meta' }, `and ${more} more`) : null);
}

/**
 * @param {object} o
 * @param {HTMLElement} o.button
 * @param {object} o.data
 * @param {((url: string) => Promise<object>)|null} [o.get]  reads SEARCH_FILE, when only the spots around are loaded whole
 * @param {((spots: object[]) => void)} [o.onShown]  the results on screen, once typing stops
 * @param {(spot: object) => number} o.kmTo
 * @param {(spot: object, km: number) => Node[]} o.row  what a result shows above its reason
 * @param {(id: string) => void} o.onOpen
 */
export function mountSearch({ button, data, get = null, onShown = () => {}, kmTo, row, onOpen }) {
  let making = null; // the index, made a little at a time
  let more = null; // everything else about the spots that are not loaded
  let asking = null;
  let settle = 0;
  let page = null; // { box, input, list, shown, hits, query }
  let kept = null; // where the results were when one was opened

  const start = () => { making ??= startSpotIndex(data, { records: localRecords(data), more }); return making; };
  /** All of it, now: a search is waiting. */
  function wholeIndex() {
    while (start().step()) { /* to the end */ }
    return making.index;
  }
  /** Made while the keyboard comes up and the first letters are typed. */
  function makeAhead() {
    const mine = start();
    const go = () => { if (making === mine && mine.step()) setTimeout(go, 8); };
    setTimeout(go, 100);
  }
  function readRest() {
    // Nothing but this file knows the animals and parking of a spot far away.
    if (!get || more || asking) return;
    asking = get(SEARCH_FILE).then((d) => { more = readMore(d); making = null; if (page?.query) find(); else makeAhead(); })
      .catch((err) => { console.info('[habitat-finder] search list did not load:', err.message); if (page) { page.lost = true; draw(); } })
      .finally(() => { asking = null; });
  }

  function draw() {
    const { list, hits, shown, query } = page;
    if (!query) {
      list.replaceChildren(el('p', { class: 'meta' }, `Type a spot, suburb, park, animal or kind of bush. This looks through all ${data.spots.length} spots, however far away.`));
      return;
    }
    const partly = page.lost && !more ? el('p', { class: 'meta', 'data-search-partly': '' }, 'With no signal, spots further away are found by name, suburb and park, not by animal.') : null;
    clearTimeout(settle);
    if (hits.length) settle = setTimeout(() => { if (page?.hits === hits) onShown(hits.slice(0, page.shown).map((h) => h.spot)); }, 700);
    if (!hits.length) {
      list.replaceChildren(el('p', { class: 'meta', role: 'status' }, asking ? 'Looking through every spot...' : `No spots match "${query}". Try fewer words, or a nearby suburb, a park or an animal.`), ...(partly ? [partly] : []));
      return;
    }
    const count = `${hits.length} spot${hits.length === 1 ? '' : 's'}`;
    const rows = hits.slice(0, shown).map(({ spot, km, animals }) =>
      el('li', { class: 'row q-hit', 'data-spot-id': spot.id, role: 'button', tabindex: '0' }, ...row(spot, km), whyLine(animals)));
    const rest = hits.length - rows.length;
    const next = rest > 0 ? el('button', { type: 'button', class: 'btn find-more' }, `Show ${Math.min(PAGE, rest)} more`) : null;
    next?.addEventListener('click', () => { page.shown += PAGE; draw(); });
    list.replaceChildren(...[
      el('p', { class: 'meta', role: 'status' }, `${count}${rest > 0 ? `, showing ${rows.length}` : ''}.${hits.length > 1 ? ' Best matches first, then the nearest.' : ''}`),
      partly, el('ul', { class: 'spot-list' }, ...rows), next].filter(Boolean));
  }
  function find() {
    page.query = page.input.value.trim();
    page.hits = page.query ? findSpots(wholeIndex(), page.query, kmTo) : [];
    draw();
  }

  function shut() {
    if (!page) return;
    document.removeEventListener('keydown', onKey);
    page.box.remove();
    page = null;
  }
  function onKey(e) {
    if (e.key === 'Escape') { shut(); button.focus(); return; }
    if (e.key !== 'Tab') return;
    // Keep the keyboard inside the page while it covers the app.
    const all = [...page.box.querySelectorAll('input, button, [tabindex="0"]')];
    const end = e.shiftKey ? all[0] : all.at(-1);
    if (document.activeElement === end) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0]).focus(); }
  }
  function pick(li) {
    kept = { query: page.query, shown: page.shown, top: page.list.scrollTop };
    shut();
    onOpen(li.dataset.spotId);
  }

  function open(query = '', { shown = PAGE, top = 0, type = false } = {}) {
    if (page) return;
    const input = el('input', { type: 'search', class: 'in-search', placeholder: 'Name, suburb, park or animal', 'aria-label': 'Search all spots', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search' });
    // An arrow on the left: the box has its own cross, to clear what was typed.
    const close = el('button', { type: 'button', class: 'help-x', 'aria-label': 'Close search' }, '\u2039');
    const list = el('div', { class: 'find-list' });
    const box = el('div', { id: 'spot-search', class: 'help find', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Search all spots' }, el('div', { class: 'find-top' }, close, input), list);
    page = { box, input, list, shown, hits: [], query: '' };
    input.value = query;
    input.addEventListener('input', () => { page.shown = PAGE; list.scrollTop = 0; find(); });
    // The results are already there: Search on the keyboard, or a scroll, puts the keyboard away.
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    list.addEventListener('touchmove', () => input.blur(), { passive: true });
    list.addEventListener('click', (e) => { const li = e.target.closest('[data-spot-id]'); if (li) pick(li); });
    list.addEventListener('keydown', (e) => {
      const li = e.target.closest('[data-spot-id]');
      if (li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(li); }
    });
    close.addEventListener('click', () => { shut(); button.focus(); });
    document.addEventListener('keydown', onKey);
    document.body.append(box);
    // Straight away, inside the tap: a phone only brings up its keyboard then.
    if (type) input.focus();
    readRest();
    find();
    list.scrollTop = top;
    makeAhead();
  }
  button.addEventListener('click', () => open('', { type: true }));

  return {
    open,
    /** What is typed while the page is open, for a refresh to bring back. */
    text: () => (page ? page.query : ''),
    /** Back to the results a spot was opened from. */
    back() { if (kept) open(kept.query, kept); },
    /** Scores, saved stars or the start point changed. */
    refresh() { if (page?.query) find(); }
  };
}
