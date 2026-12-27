// Species ID photos (Lucas, 24 Dec 2026): at least three per species, each a
// different view, chosen by eye from openly licensed iNaturalist photos, then
// (28 Dec) one or two more that each show a feature to identify it by. The
// list, credits and licences live in data/species-photos.json. The images load
// from iNaturalist's open data bucket, or from a downloaded state (sw-pack.js),
// which carries small copies with the same credits.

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
export const credit = (p) => `Photo: ${p.by}, ${LICENCE[p.licence][0]}, via iNaturalist`;
const altFor = (photo, sp) => `${sp.commonName}: ${photo.shows || VIEW[photo.view].toLowerCase()}`;
/** What the caption says: the ID feature to look for, or just which view it is. */
export const captionFor = (photo) => (photo.shows ? `Look for: ${photo.shows}` : VIEW[photo.view]);

/**
 * Where to put a photo in the 4:3 frame so the feature fills it, in percent of
 * the frame. Kept inside the photo, so no blank edge shows.
 * @param {number[]} focus  across, down and width, in percent of the photo
 */
export function zoomTo([across, down, width], w, h) {
  const cutH = Math.min((width / 100) * w * 0.75, h);
  const cutW = cutH / 0.75;
  const start = (at, size, cut) => Math.min(Math.max(0, (at / 100) * size - cut / 2), size - cut);
  return { width: (w / cutW) * 100, left: (-start(across, w, cutW) / cutW) * 100, top: (-start(down, h, cutH) / cutH) * 100 };
}

const shownIndex = new Map(); // species id -> photo last picked, so a redraw keeps it

/** Swipe between views, dots underneath (Lucas picked this, 24 Dec). Tap for full screen. */
export function photoGallery(sp, photos) {
  let index = Math.min(shownIndex.get(sp.id) || 0, photos.length - 1);
  const caption = el('span', { class: 'ph-credit' });
  const label = el('b', {});
  const track = el('div', { class: 'ph-track' }, ...photos.map((p, i) => {
    const img = el('img', { src: photoUrl(p, p.focus ? 'large' : 'medium'), alt: altFor(p, sp), decoding: 'async', loading: i === index ? 'eager' : 'lazy' });
    const open = el('button', { type: 'button', class: 'ph-open', 'aria-label': `${altFor(p, sp)}. Open full screen` }, img);
    if (p.focus) {
      img.addEventListener('load', () => {
        for (const [k, v] of Object.entries(zoomTo(p.focus, img.naturalWidth, img.naturalHeight))) img.style[k] = `${v}%`;
        open.classList.add('zoomed');
      });
    }
    img.addEventListener('error', () => open.classList.add('failed'));
    open.addEventListener('click', () => openViewer(sp, photos, i, (n) => go(n, 'instant')));
    return open;
  }));
  const dots = el('div', { class: 'ph-dots', role: 'group', 'aria-label': 'Photo views' }, ...photos.map((p, i) => {
    const b = el('button', { type: 'button', class: 'ph-dot', 'aria-label': `${captionFor(p)}, photo ${i + 1} of ${photos.length}` });
    b.addEventListener('click', () => go(i));
    return b;
  }));
  const go = (i, behavior = 'smooth') => track.scrollTo({ left: i * track.clientWidth, behavior });
  function mark(i) {
    index = i;
    shownIndex.set(sp.id, i);
    const p = photos[i];
    label.textContent = captionFor(p);
    caption.textContent = credit(p);
    [...dots.children].forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
  }
  track.addEventListener('scroll', () => {
    if (!track.clientWidth) return;
    const i = Math.round(track.scrollLeft / track.clientWidth);
    if (i !== index && photos[i]) mark(i);
  });
  mark(index);
  // A redraw keeps the photo he was on; the track has no width until it is on the page.
  if (index) { const at = index; requestAnimationFrame(() => go(at, 'instant')); }
  return el('div', { class: 'ph' }, el('figure', { class: 'in-hero' }, track, el('figcaption', {}, label, caption)), dots);
}

/** Full screen, uncropped, swipe between views. The phone's back button closes it. */
function openViewer(sp, photos, start, onMove) {
  let index = start;
  const track = el('div', { class: 'pv-track', tabindex: '0', 'aria-label': 'Photos, swipe or use the arrow keys' }, ...photos.map((p) => el('figure', { class: 'pv-slide' },
    el('img', { src: photoUrl(p, 'large'), alt: altFor(p, sp), decoding: 'async' }),
    el('figcaption', {}, el('b', {}, captionFor(p)), el('span', {}, `Photo: ${p.by}, `, link(LICENCE[p.licence][1], LICENCE[p.licence][0]), ', ', link(photoSource(p, sp), 'iNaturalist'))))));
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
