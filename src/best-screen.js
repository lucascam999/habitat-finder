// The best potential score screen of a spot (Lucas, 28 Dec 2026, picked "Three
// steps"): how good the spot gets on its best few days or nights of the year,
// then when to go, what weather to wait for and what could be found. Tapping an
// animal changes all three, because frogs want rain that keeps snakes in.
// Everything comes from the spot's own best past days and nights
// (src/spot-best.js), so it is an estimate, never a promise.
import { FILTER_KINDS } from './animals.js';
import { speciesPics } from './why-card.js';
import { goForTen, hundred } from './scoring/scale.js';
import { pct } from './scoring/view.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Judgement call: a month counts from this share of the best days or nights. */
const MONTH_SHARE = 0.08;
/** Photos shown before "Show all". */
const FIRST = 6;

/** The months that hold the best nights, in words: "Nov to Mar". A quiet month between two good ones is counted in. */
export function monthSpan(counts) {
  const total = counts.reduce((a, b) => a + b, 0);
  if (!total) return '';
  const good = counts.map((n) => n / total >= MONTH_SHARE);
  const on = good.map((g, i) => g || (good[(i + 1) % 12] && good[(i + 11) % 12]));
  if (on.every(Boolean)) return 'Any month';
  const spans = [];
  for (let i = 0; i < 12; i++) {
    if (!on[i] || on[(i + 11) % 12]) continue;
    let end = i;
    while (on[(end + 1) % 12]) end = (end + 1) % 12;
    spans.push(end === i ? MONTHS[i] : `${MONTHS[i]} to ${MONTHS[end]}`);
  }
  return spans.join(', ');
}

const between = ([a, b], unit) => (Math.round(a) === Math.round(b) ? `${Math.round(a)}${unit}` : `${Math.round(a)} to ${Math.round(b)}${unit}`);
/** The usual weather of those days or nights (the middle half of them), as [label, words]. */
export function weatherTiles(w) {
  return [
    w.temp && ['Temperature', between(w.temp, '\u00b0C')],
    w.rain72 && ['Rain, last 3 days', Math.round(w.rain72[1]) === 0 ? 'none' : between(w.rain72, ' mm')],
    w.rh && ['Humidity', between(w.rh, '%')],
    w.wind && ['Wind', `under ${Math.ceil(w.wind[1])} km/h`]
  ].filter(Boolean);
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

let shown = null;
/** What the open screen shows ({ part, kind }), or null: kept while an animal's profile is open. */
export const bestShown = () => shown;
export const closeBest = () => document.querySelector('#best-screen .help-x')?.click();

/**
 * @param {object} o
 * @param {string} o.name  The spot's name.
 * @param {{day: object|null, night: object|null}} o.bests  For each outing the spot has:
 *   { ten, months, temp, rain72, rh, wind, kinds: { frogs: { chance, months, temp and so on } }, species: [{ id, name, taxon, chance, threatened, level }] }
 * @param {{part: string, kind: string}} o.start
 * @param {(id: string) => object[]} o.photosOf
 * @param {(id: string) => void} o.onOpenSpecies
 */
export function openBest({ name, bests, start, photosOf, onOpenSpecies }) {
  if (document.getElementById('best-screen')) return;
  const from = document.activeElement;
  const parts = ['day', 'night'].filter((p) => bests[p]);
  if (!parts.length) return;
  shown = { part: bests[start.part] ? start.part : parts[0], kind: start.kind };
  const body = el('div', { class: 'help-body', 'aria-live': 'polite' });
  const close = el('button', { type: 'button', class: 'help-x', 'aria-label': 'Close' }, '\u00d7');
  const box = el('div', { id: 'best-screen', class: 'help bs', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Best potential score, ${name}` },
    el('div', { class: 'help-top' }, el('div', {}, el('h2', {}, 'Best potential score'), el('div', { class: 'meta' }, name)), close), body);

  const button = (attrs, on, tap, ...inside) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(on), ...attrs }, ...inside);
    b.addEventListener('click', () => { tap(); draw(); body.querySelector(`[data-best="${b.dataset.best}"]`)?.focus(); });
    return b;
  };
  function draw() {
    const best = bests[shown.part];
    if (shown.kind !== 'all' && !best.kinds[shown.kind]) shown.kind = 'all';
    const kind = FILTER_KINDS.find((k) => k.id === shown.kind) ?? null;
    const of = kind ? best.kinds[kind.id] : best;
    const days = `${shown.part}s`;
    const animals = best.species.filter((s) => s.chance > 0 && (!kind || s.taxon === kind.taxon)).sort((a, b) => b.chance - a.chance)
      .map((s) => ({ ...s, pct: pct(s.chance) }));
    const top = Math.max(...of.months);
    const pics = (list) => speciesPics(list, { photosOf, onOpenSpecies });
    body.replaceChildren(el('div', { class: 'card' }, ...[
      parts.length > 1 ? el('div', { class: 'seg bs-part', role: 'group', 'aria-label': 'Day or night' },
        ...parts.map((p) => button({ 'data-best': p }, p === shown.part, () => { shown.part = p; }, p === 'day' ? '\u2600\ufe0e Day' : '\u263e\ufe0e Night'))) : null,
      el('div', { class: `bs-hero${kind ? '' : ` go-${goForTen(best.ten).level}`}` },
        el('b', { 'data-best-score': '' }, kind ? `${pct(of.chance)}%` : String(hundred(best.ten)), kind ? null : el('small', {}, '/100')),
        el('p', {}, kind ? `Chance of finding ${kind.label.toLowerCase()} in about 2 hours, on their best few ${days} of the year here.` : `As good as this spot gets, on its best few ${days} of the year.`)),
      el('div', { class: 'bs-kinds', role: 'group', 'aria-label': 'Animals' },
        button({ class: 'chip', 'data-best': 'all' }, !kind, () => { shown.kind = 'all'; }, 'All'),
        ...FILTER_KINDS.filter((k) => best.kinds[k.id]).map((k) => button({ class: 'chip', 'data-best': k.id }, k === kind, () => { shown.kind = k.id; }, `${k.label} ${pct(best.kinds[k.id].chance)}%`))),
      el('h3', {}, '1. Go in these months'),
      el('p', { class: 'bs-months-word' }, monthSpan(of.months)),
      el('div', { class: 'bs-months', 'aria-hidden': 'true' }, ...of.months.map((n, i) => el('span', {}, el('i', n ? { class: 'on', style: `opacity: ${Math.max(0.25, n / top).toFixed(2)}` } : {}), MONTHS[i][0]))),
      el('h3', {}, '2. Wait for this weather'),
      el('dl', { class: 'bs-weather' }, ...weatherTiles(of).map(([label, words]) => el('div', {}, el('dt', {}, label), el('dd', {}, words)))),
      el('h3', {}, '3. What you could find'),
      pics(animals.slice(0, FIRST)),
      animals.length > FIRST ? el('details', { class: 'sc-more' }, el('summary', {}, `Show all ${animals.length} species`), pics(animals.slice(FIRST))) : null,
      el('p', { class: 'meta' }, 'Worked out from 10 years of real weather in this area. Each % is the chance in about 2 hours at its own best time. An estimate, never a guarantee.')
    ].filter(Boolean)));
  }

  const shut = () => { box.remove(); shown = null; document.removeEventListener('keydown', onKey); from?.focus?.(); };
  const onKey = (e) => {
    if (e.key === 'Escape') { shut(); return; }
    if (e.key !== 'Tab') return;
    // Keep the keyboard inside the screen while it covers the app.
    const all = [...box.querySelectorAll('button, summary')].filter((x) => x.offsetParent);
    const end = e.shiftKey ? all[0] : all.at(-1);
    if (document.activeElement === end) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0]).focus(); }
  };
  close.addEventListener('click', shut);
  document.addEventListener('keydown', onKey);
  draw();
  document.body.append(box);
  close.focus();
}
