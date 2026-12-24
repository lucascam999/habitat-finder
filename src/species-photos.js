// Species ID photos (Lucas, 24 Dec 2026): at least three per species, each a
// different view, chosen by eye from openly licensed iNaturalist photos. The
// list, credits and licences live in data/species-photos.json. The images load
// from iNaturalist's open data bucket for now; region packs can carry them later.

const BUCKET = 'https://inaturalist-open-data.s3.amazonaws.com/photos';

export const VIEW = {
  whole: 'Whole animal', side: 'Side', front: 'Front', above: 'From above', head: 'Head', belly: 'Underside',
  pattern: 'Pattern', marking: 'Key marking', colour: 'Other colour', juvenile: 'Juvenile', calling: 'Calling male',
  pair: 'Mating pair', defensive: 'Defensive pose', another: 'Another look'
};

const LICENCE = {
  cc0: ['CC0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  'cc-by': ['CC BY', 'https://creativecommons.org/licenses/by/4.0/'],
  'cc-by-sa': ['CC BY-SA', 'https://creativecommons.org/licenses/by-sa/4.0/'],
  'cc-by-nd': ['CC BY-ND', 'https://creativecommons.org/licenses/by-nd/4.0/'],
  'cc-by-nc': ['CC BY-NC', 'https://creativecommons.org/licenses/by-nc/4.0/'],
  'cc-by-nc-sa': ['CC BY-NC-SA', 'https://creativecommons.org/licenses/by-nc-sa/4.0/'],
  'cc-by-nc-nd': ['CC BY-NC-ND', 'https://creativecommons.org/licenses/by-nc-nd/4.0/']
};

/** @param {'square'|'small'|'medium'|'large'} size  75, 240, 500 or 1024 px on the long side. */
export const photoUrl = (photo, size) => `${BUCKET}/${photo.photoId}/${size}.${photo.ext}`;

/**
 * Where a photo came from. Threatened species link only to the species page,
 * so nothing here leads to a place.
 */
export function photoSource(photo, sp) {
  return photo.observationId && !sp.threatened
    ? `https://www.inaturalist.org/observations/${photo.observationId}`
    : `https://www.inaturalist.org/taxa/${sp.inatTaxonId}`;
}

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids);
  return node;
}
const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener' }, text);
const altFor = (photo, sp) => `${sp.commonName}: ${VIEW[photo.view].toLowerCase()}`;

const shownIndex = new Map(); // species id -> photo last picked, so a redraw keeps it

/** Main photo with a labelled strip of the other views. Tap the main photo for full screen. */
export function photoGallery(sp, photos) {
  let index = Math.min(shownIndex.get(sp.id) || 0, photos.length - 1);
  const img = el('img', { decoding: 'async' });
  const caption = el('span', { class: 'ph-credit' });
  const label = el('b', {});
  const open = el('button', { type: 'button', class: 'ph-open' }, img);
  const figure = el('figure', { class: 'in-hero' }, open, el('figcaption', {}, label, caption));
  img.addEventListener('error', () => figure.classList.add('failed'));
  img.addEventListener('load', () => figure.classList.remove('failed'));
  const strip = el('div', { class: 'ph-strip', role: 'group', 'aria-label': 'Photo views' }, ...photos.map((p, i) => {
    const thumb = el('img', { src: photoUrl(p, 'small'), alt: '', decoding: 'async' });
    thumb.addEventListener('error', () => thumb.remove());
    const b = el('button', { type: 'button', class: 'ph-thumb' }, el('span', { class: 'ph-pic' }, thumb), el('span', { class: 'ph-label' }, VIEW[p.view]));
    b.addEventListener('click', () => show(i));
    return b;
  }));
  function show(i) {
    index = i;
    shownIndex.set(sp.id, i);
    const p = photos[i];
    img.src = photoUrl(p, 'medium');
    img.alt = altFor(p, sp);
    open.setAttribute('aria-label', `${altFor(p, sp)}. Open full screen`);
    label.textContent = VIEW[p.view];
    caption.textContent = `Photo: ${p.by}, ${LICENCE[p.licence][0]}, via iNaturalist`;
    [...strip.children].forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
  }
  open.addEventListener('click', () => openViewer(sp, photos, index, show));
  show(index);
  return el('div', { class: 'ph' }, figure, strip);
}

/** Full screen, uncropped, swipe between views. The phone's back button closes it. */
function openViewer(sp, photos, start, onMove) {
  let index = start;
  const track = el('div', { class: 'pv-track', tabindex: '0', 'aria-label': 'Photos, swipe or use the arrow keys' }, ...photos.map((p) => el('figure', { class: 'pv-slide' },
    el('img', { src: photoUrl(p, 'large'), alt: altFor(p, sp), decoding: 'async' }),
    el('figcaption', {}, el('b', {}, VIEW[p.view]), el('span', {}, `Photo: ${p.by}, `, link(LICENCE[p.licence][1], LICENCE[p.licence][0]), ', ', link(photoSource(p, sp), 'iNaturalist'))))));
  const count = el('span', { class: 'pv-count' });
  const close = el('button', { type: 'button', class: 'pv-close', 'aria-label': 'Close photos' }, '\u00d7');
  const box = el('dialog', { class: 'pv', 'aria-label': `${sp.commonName} photos` }, el('div', { class: 'pv-top' }, el('span', { class: 'pv-name' }, sp.commonName), count, close), track);
  const mark = () => { count.textContent = `${index + 1} of ${photos.length}`; };
  const go = (i) => track.scrollTo({ left: Math.max(0, Math.min(photos.length - 1, i)) * track.clientWidth });
  track.addEventListener('scroll', () => {
    const i = Math.round(track.scrollLeft / (track.clientWidth || 1));
    if (i !== index) { index = i; mark(); }
  });
  const done = () => { window.removeEventListener('popstate', done); box.close(); box.remove(); onMove(index); };
  close.addEventListener('click', () => history.back());
  box.addEventListener('cancel', (e) => { e.preventDefault(); history.back(); });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(index + (e.key === 'ArrowRight' ? 1 : -1)); }
  });
  document.body.append(box);
  history.pushState({ photos: sp.id }, '');
  window.addEventListener('popstate', done);
  box.showModal();
  mark();
  track.scrollLeft = start * track.clientWidth;
}
