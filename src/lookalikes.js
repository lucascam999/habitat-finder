// Lookalikes on each Intel species page: the two animals side by side with a
// ring on the one thing to check, then the other differences. Pairs live in data/lookalikes.json; one
// record serves both pages, with the open species always on the left.
import { sciName } from './species-link.js';
import { VIEW, openViewer, photoCredit, photoUrl, zoomTo } from './species-photos.js';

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

const TALL = 1.16; // a photo's frame: height over width, as in .lk-photo

/** Where the ring goes on a photo that zoomTo has placed, in percent of the frame. */
export function ringAt([across, down, width], focus, w, h) {
  const z = zoomTo(focus, w, h, TALL);
  const high = (z.width * (h / w)) / TALL; // the photo's height, in percent of the frame's
  return { left: z.left + (across / 100) * z.width, top: z.top + (down / 100) * high, width: (width / 100) * z.width };
}

const place = (node, at) => { for (const [k, v] of Object.entries(at)) node.style[k] = `${v}%`; };

/** One animal's photo, moved in on the part to check, with a ring around it. */
function framed(sp, photo, { focus, ring }) {
  const img = el('img', { src: photoUrl(photo, focus ? 'large' : 'medium'), alt: `${sp.commonName}: ${VIEW[photo.view].toLowerCase()}`, loading: 'lazy', decoding: 'async' });
  const box = el('span', { class: 'lk-photo' }, img);
  if (focus) {
    img.addEventListener('load', () => {
      const [w, h] = [img.naturalWidth, img.naturalHeight];
      place(img, zoomTo(focus, w, h, TALL));
      box.classList.add('zoomed');
      if (!ring) return;
      const mark = el('i', { class: 'lk-ring', 'aria-hidden': 'true' });
      place(mark, ringAt(ring, focus, w, h));
      box.append(mark);
    }, { once: true });
  }
  img.addEventListener('error', () => { box.classList.add('failed'); box.textContent = 'No photo offline'; });
  return box;
}

/** One side of a comparison: the photo, the name and what to look for. Also used by the quiz (quiz.js). */
export function side(sp, s, photos) {
  const at = photos?.findIndex((x) => x.photoId === s.photoId) ?? -1;
  const photo = photos?.[at];
  const open = photo && el('button', { type: 'button', class: 'lk-open', 'aria-label': `${sp.commonName}. See the whole photo` }, framed(sp, photo, s));
  open?.addEventListener('click', () => openViewer(sp, photos, at));
  return el('figure', {}, open, el('figcaption', {}, el('b', {}, sp.commonName, sciName(sp.id, { block: true })), el('span', { class: 'lk-says' }, s.says), photo ? photoCredit(photo, sp) : null));
}

/** Said on every pair with a snake in it. A match is never a reason to relax. */
export function snakeWarning(self, other, venomOf) {
  const venomous = [self, other].filter((s) => s.taxon === 'snake' && venomOf(s.id) !== 'none');
  const lead = venomous.length === 2 ? 'Both are venomous.' : venomous.length ? `The ${venomous[0].commonName} is ${venomOf(venomous[0].id) === 'dangerous' ? 'dangerously ' : ''}venomous.` : 'Keep back from any snake.';
  return [lead, ' Look from well back or zoom in on a photo. A match here is never a reason to treat a snake as harmless.'];
}

/**
 * The one thing that tells each lookalike apart, side by side (Lucas picked
 * this layout, 30 Dec 2026). With more than one, each folds, the first open.
 * Null when there are none.
 * @param {{byId: Map, photosFor: Map, venomOf: (id: string) => string, open: (id: string) => void}} ctx
 */
export function lookalikeCards(sp, pairs, { byId, photosFor, venomOf, open }) {
  const list = lookalikesFor(sp.id, pairs).filter((p) => byId.has(p.other.speciesId));
  if (!list.length) return null;
  return list.map((p, i) => {
    const other = byId.get(p.other.speciesId);
    const go = el('button', { type: 'button', class: 'btn ghost lk-go' }, `Open ${other.commonName}`);
    go.addEventListener('click', () => open(other.id));
    const table = el('table', { class: 'lk-table' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, sp.commonName), el('th', { scope: 'col' }, other.commonName))),
      ...p.rows.map((r) => el('tbody', {},
        el('tr', { class: 'lk-part' }, el('th', { scope: 'rowgroup', colspan: '2' }, r.part)),
        el('tr', {}, el('td', {}, r.self), el('td', {}, r.other)))));
    const snake = sp.taxon === 'snake' || other.taxon === 'snake';
    const [lead, rest] = snake ? snakeWarning(sp, other, venomOf) : [];
    const hard = p.byEye === 'hard' ? el('span', { class: 'lk-hard' }, 'Hard by eye') : null;
    const alone = list.length === 1;
    const body = [
      alone ? hard : null,
      el('p', { class: 'lk-check' }, p.check),
      el('div', { class: 'lk-pair' }, side(sp, p.self, photosFor.get(sp.id)), side(other, p.other, photosFor.get(other.id))),
      p.tell ? el('p', { class: 'lk-note' }, p.tell) : null,
      p.note ? el('p', { class: 'lk-note' }, p.note) : null,
      snake ? el('p', { class: 'lk-safe', role: 'note' }, el('b', {}, lead), rest) : null,
      el('details', { class: 'lk-more' }, el('summary', {}, 'More differences'), table),
      el('p', { class: 'meta' }, p.named ? 'Sources: ' : 'We paired these two; the features come from: ',
        ...p.sources.flatMap((s, n) => [n ? ', ' : '', el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title)]), '.'),
      go];
    if (alone) return el('div', { class: 'lk alone', 'data-lookalike': other.id }, ...body);
    const card = el('details', { class: 'lk', 'data-lookalike': other.id },
      el('summary', {}, el('span', { class: 'lk-name' }, other.commonName), hard), ...body);
    if (!i) card.open = true;
    return card;
  });
}

/** The row under a species' name that leads to its lookalikes. Null when there are none. */
export function lookalikeRow(sp, pairs, { byId, photosFor, go }) {
  const list = lookalikesFor(sp.id, pairs).filter((p) => byId.has(p.other.speciesId));
  if (!list.length) return null;
  const { other } = list[0];
  const first = byId.get(other.speciesId);
  const photo = photosFor.get(first.id)?.find((x) => x.photoId === other.photoId);
  const pic = photo && el('img', { src: photoUrl(photo, 'square'), alt: '', decoding: 'async' });
  pic?.addEventListener('error', () => pic.remove());
  const row = el('button', { type: 'button', class: 'lk-row' }, pic,
    el('span', {}, el('small', {}, 'Easily confused with'), el('b', {}, first.commonName + (list.length > 1 ? ` and ${list.length - 1} more` : ''))));
  row.addEventListener('click', go);
  return row;
}
