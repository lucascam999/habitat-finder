// Lookalikes on each Intel species page: the two animals side by side, then
// the features that separate them. Pairs live in data/lookalikes.json; one
// record serves both pages, with the open species always on the left.
import { VIEW, photoCredit, photoUrl } from './species-photos.js';

/** Pairs for one species, turned so it comes first. */
export function lookalikesFor(id, pairs = []) {
  return pairs.filter((p) => p.a.speciesId === id || p.b.speciesId === id).map((p) => {
    const mine = p.a.speciesId === id;
    return {
      ...p,
      self: mine ? p.a : p.b,
      other: mine ? p.b : p.a,
      rows: p.compare.map((c) => ({ part: c.part, self: mine ? c.a : c.b, other: mine ? c.b : c.a }))
    };
  });
}

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids.filter(Boolean));
  return node;
}

function side(sp, photo) {
  const img = el('img', { src: photoUrl(photo, 'small'), alt: `${sp.commonName}: ${VIEW[photo.view].toLowerCase()}`, loading: 'lazy', decoding: 'async' });
  const box = el('div', { class: 'lk-photo' }, img);
  img.addEventListener('error', () => { box.classList.add('failed'); box.textContent = 'No photo offline'; });
  return el('figure', {}, box, el('figcaption', {}, VIEW[photo.view], photoCredit(photo, sp)));
}

/**
 * One fold-out per lookalike, the first one open. Null when there are none.
 * @param {{byId: Map, photosFor: Map, open: (id: string) => void}} ctx
 */
export function lookalikeCards(sp, pairs, { byId, photosFor, open }) {
  const list = lookalikesFor(sp.id, pairs).filter((p) => byId.has(p.other.speciesId));
  if (!list.length) return null;
  const cards = list.map((p, i) => {
    const other = byId.get(p.other.speciesId);
    const photo = (s) => photosFor.get(s.speciesId)?.find((x) => x.photoId === s.photoId);
    const [mine, theirs] = [photo(p.self), photo(p.other)];
    const go = el('button', { type: 'button', class: 'btn ghost lk-go' }, `Open ${other.commonName}`);
    go.addEventListener('click', () => open(other.id));
    const table = el('table', { class: 'lk-table' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, sp.commonName), el('th', { scope: 'col' }, other.commonName))),
      ...p.rows.map((r) => el('tbody', {},
        el('tr', { class: 'lk-part' }, el('th', { scope: 'rowgroup', colspan: '2' }, r.part)),
        el('tr', {}, el('td', {}, r.self), el('td', {}, r.other)))));
    const card = el('details', { class: 'lk', 'data-lookalike': other.id },
      el('summary', {}, el('span', { class: 'lk-name' }, other.commonName), p.byEye === 'hard' ? el('span', { class: 'lk-hard' }, 'Hard by eye') : null),
      el('p', { class: 'lk-tell' }, p.tell),
      mine && theirs ? el('div', { class: 'lk-pair' }, side(sp, mine), side(other, theirs)) : null,
      table,
      p.note ? el('p', { class: 'meta' }, p.note) : null,
      el('p', { class: 'meta' }, p.named ? 'Sources: ' : 'We paired these two; the features come from: ',
        ...p.sources.flatMap((s, n) => [n ? ', ' : '', el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title)]), '.'),
      go);
    if (!i) card.open = true;
    return card;
  });
  const snake = sp.taxon === 'snake' || list.some((p) => byId.get(p.other.speciesId).taxon === 'snake');
  return [snake ? el('p', { class: 'meta' }, 'Colour varies a lot in snakes. Check from a distance or a zoomed photo, and treat any snake you cannot name as venomous.') : null, ...cards].filter(Boolean);
}
