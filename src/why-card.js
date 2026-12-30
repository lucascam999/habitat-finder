// The plain reasons behind a score and the species photos on a spot page and
// an opened spot on Today (Lucas, 26 Dec 2026). The wording and numbers come
// from src/scoring/why.js; src/spot-scores.js puts them on the spot page.
import { targetMark } from './marks.js';
import { levelTag } from './status.js';
import { photoUrl } from './species-photos.js';
import { sciName } from './species-link.js';
import { chanceText } from './scoring/view.js';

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
 * A row of species with photos. A tap on one opens its Intel page, which also
 * credits the photo.
 * @param {{id: string, name: string, pct: number, chance?: number, threatened: boolean, level?: string|null, go?: object|null}[]} species
 */
export function speciesPics(species, { photosOf = () => [], onOpenSpecies } = {}) {
  return el('div', { class: 'why-row' }, ...species.map((s) => {
    const b = el('button', { type: 'button', class: 'why-sp', 'data-notable': s.id },
      picture(s.name, photosOf(s.id)[0]),
      el('span', { class: 'why-name' }, targetMark(s.id), s.name, s.level ? levelTag(s.level) : null),
      sciName(s.id, { block: true }),
      el('b', s.go ? { class: `go-${s.go.level}`, title: `${s.go.word}: ${s.go.why}` } : {}, chanceText(s)),
      s.threatened ? el('small', {}, 'threatened, area level only') : null);
    b.addEventListener('click', () => onOpenSpecies?.(s.id));
    return b;
  }));
}
