// The "Why this spot" card at the top of a spot page (Lucas, 26 Dec 2026):
// what helps and what holds it back today, then a few notable species.
// The wording and numbers come from src/scoring/why.js.
import { targetMark } from './marks.js';
import { levelTag } from './status.js';
import { photoUrl } from './species-photos.js';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

function picture(name, photo) {
  const box = el('span', { class: 'why-pic', 'aria-hidden': 'true' });
  if (!photo) { box.textContent = name[0]; return box; }
  const img = el('img', { src: photoUrl(photo, 'small'), alt: '', loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => { box.textContent = name[0]; });
  box.append(img);
  return box;
}

/** The plain reasons on their own: also the top of an opened spot on Today. */
export function whyList(why) {
  return el('ul', { class: 'why-list' }, ...why.reasons.map((r) => el('li', { class: r.good ? 'good' : 'bad', 'data-reason': r.id },
    el('i', { role: 'img', 'aria-label': r.good ? 'Helps' : 'Holds it back' }, r.good ? '+' : '\u2212'),
    el('span', {}, `${r.text}.`))));
}

/**
 * @param {object|null} why  whySpot() result.
 * @param {{photosOf?: (id: string) => object[], onOpenSpecies?: (id: string) => void}} o
 *   A tap on a species opens its Intel page, which also credits the photo.
 */
export function whyCard(why, { photosOf = () => [], onOpenSpecies } = {}) {
  if (!why?.reasons.length) return null;
  const reasons = whyList(why);
  const species = why.notable.map((s) => {
    const b = el('button', { type: 'button', class: 'why-sp', 'data-notable': s.id },
      picture(s.name, photosOf(s.id)[0]),
      el('span', { class: 'why-name' }, targetMark(s.id), s.name, s.level ? levelTag(s.level) : null),
      el('b', {}, `${s.pct}%`),
      s.threatened ? el('small', {}, 'threatened, area level only') : null);
    b.addEventListener('click', () => onOpenSpecies?.(s.id));
    return b;
  });
  return el('section', { class: 'card why', 'data-why': why.part, 'aria-label': why.title },
    el('h3', {}, why.title),
    reasons,
    species.length ? el('div', { class: 'why-notable' },
      el('div', { class: 'why-sub' }, why.notableTitle, el('small', {}, 'Estimated chance in 2 hours')),
      el('div', { class: 'why-row' }, ...species)) : null,
    why.notableNote ? el('p', { class: 'meta' }, why.notableNote) : null);
}
