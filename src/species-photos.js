// Species ID photos (Lucas, 24 Dec 2026): at least three per species, each a
// different view, chosen by eye from openly licensed iNaturalist photos, then
// (28 Dec) one or two more that each show a feature to identify it by. The
// list, credits and licences live in data/species-photos.json. The images load
// from iNaturalist's open data bucket, or from a downloaded state (sw-pack.js),
// which carries small copies with the same credits.

import { creditLine } from './photo-credit.js';

const BUCKET = 'https://inaturalist-open-data.s3.amazonaws.com/photos';

export const VIEW = {
  whole: 'Whole animal', side: 'Side', front: 'Front', above: 'From above', head: 'Head', belly: 'Underside',
  pattern: 'Pattern', marking: 'Key marking', colour: 'Other colour', juvenile: 'Juvenile', calling: 'Calling male',
  pair: 'Mating pair', defensive: 'Defensive pose', another: 'Another look'
};

/** The licence as people write it. iNaturalist's are all version 4.0. */
const licenceName = (code) => (code === 'cc0' ? 'CC0' : `CC ${code.slice(3).toUpperCase()} 4.0`);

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
/** The name, with the licence and iNaturalist's page behind a tap on it. */
export const photoCredit = (p, sp) => creditLine({ by: p.by, licence: licenceName(p.licence), page: photoSource(p, sp), from: 'iNaturalist' });
const altFor = (photo, sp) => `${sp.commonName}: ${photo.shows || VIEW[photo.view].toLowerCase()}`;
/** What the caption says: the ID feature to look for, or just which view it is. */
export const captionFor = (photo) => (photo.shows ? `Look for: ${photo.shows}` : VIEW[photo.view]);

/**
 * Where to put a photo in its frame so the feature fills it, in percent of
 * the frame. Kept inside the photo, so no blank edge shows.
 * @param {number[]} focus  across, down and width, in percent of the photo
 * @param {number} [tall]  the frame's height over its width
 */
export function zoomTo([across, down, width], w, h, tall = 0.75) {
  const cutH = Math.min((width / 100) * w * tall, h);
  const cutW = cutH / tall;
  const start = (at, size, cut) => Math.min(Math.max(0, (at / 100) * size - cut / 2), size - cut);
  return { width: (w / cutW) * 100, left: (-start(across, w, cutW) / cutW) * 100, top: (-start(down, h, cutH) / cutH) * 100 };
}

const shownIndex = new Map(); // species id -> photo last picked, so a redraw keeps it

const PAD = 12; // copies past each end, so quick swipes in a row do not run out of photos
const PAUSE_MS = 500; // moving the row as a finger lands loses that swipe, so it waits for a pause

/**
 * A row of photos that goes round: on past the last comes the first, and back
 * from the first the last (Lucas, 1 Jan 2027). Copies wait past both ends, and
 * once the row is still on a copy it moves to the real one, which looks the same.
 * @param {HTMLElement} track
 * @param {number} n  how many photos
 * @param {(i: number, copy: boolean) => HTMLElement} make  one photo
 * @param {(i: number) => void} onShow  another photo is now the one in view
 */
function goRound(track, n, start, make, onShow) {
  const pad = n > 1 ? PAD : 0;
  let index = start;
  let held = false; // a finger is on it
  let wait = null;
  const real = (at) => (((at - pad) % n) + n) % n;
  const wide = () => track.getBoundingClientRect().width;
  const put = (at, behavior = 'instant') => track.scrollTo({ left: at * wide(), behavior });
  const now = () => Math.round(track.scrollLeft / wide());
  track.append(...Array.from({ length: n + pad * 2 }, (_, at) => {
    const copy = at < pad || at >= n + pad;
    const slide = make(real(at), copy);
    if (copy) {
      slide.setAttribute('aria-hidden', 'true');
      slide.dataset.copy = '';
      for (const x of [slide, ...slide.querySelectorAll('a, summary')]) if (x.matches('a, summary, button')) x.tabIndex = -1;
    }
    return slide;
  }));
  function home() {
    clearTimeout(wait);
    if (now() <= 0 || now() >= n + pad * 2 - 1) goHome(); // no copies left
    else wait = setTimeout(goHome, PAUSE_MS);
  }
  function goHome() {
    if (held || !wide() || track.classList.contains('dragging-row')) return;
    const at = now();
    if (at !== real(at) + pad && Math.abs(track.scrollLeft - at * wide()) < 1.5) put(real(at) + pad);
  }
  track.addEventListener('scroll', () => {
    if (!wide()) return;
    const i = real(now());
    if (i !== index) { index = i; onShow(i); }
    home();
  });
  track.addEventListener('touchstart', () => {
    // Swiped again and again without a stop, onto the very last copy.
    const at = now();
    if (pad && (at <= 0 || at >= n + pad * 2 - 1)) put(real(at) + pad);
    held = true;
    clearTimeout(wait);
  }, { passive: true });
  for (const type of ['touchend', 'touchcancel']) track.addEventListener(type, (e) => { held = e.touches.length > 0; home(); });
  // It has no width until it is on the page, and turning the phone changes it.
  let last = 0;
  new ResizeObserver(() => {
    if (!wide() || wide() === last) return;
    last = wide();
    put(index + pad);
  }).observe(track);
  return {
    go: (i, behavior = 'smooth') => put(i + pad, behavior),
    step: (dir) => put(Math.max(0, Math.min(n + pad * 2 - 1, now() + dir)), 'smooth')
  };
}

/** Swipe between views, dots underneath (Lucas picked this, 24 Dec). Tap for full screen. */
export function photoGallery(sp, photos) {
  const start = Math.min(shownIndex.get(sp.id) || 0, photos.length - 1);
  const caption = el('span', { class: 'ph-credit' });
  const label = el('b', {});
  const track = el('div', { class: 'ph-track', 'data-own-swipe': '' });
  const shot = (i, copy) => {
    const p = photos[i];
    const img = el('img', { src: photoUrl(p, p.focus ? 'large' : 'medium'), alt: altFor(p, sp), decoding: 'async', loading: i === start && !copy ? 'eager' : 'lazy' });
    const open = el('button', { type: 'button', class: 'ph-open', 'aria-label': `${altFor(p, sp)}. Open full screen` }, img);
    if (p.focus) {
      img.addEventListener('load', () => {
        for (const [k, v] of Object.entries(zoomTo(p.focus, img.naturalWidth, img.naturalHeight, 10 / 16))) img.style[k] = `${v}%`;
        open.classList.add('zoomed');
      });
    }
    img.addEventListener('error', () => open.classList.add('failed'));
    open.addEventListener('click', () => openViewer(sp, photos, i, (n) => go(n, 'instant')));
    return open;
  };
  const dots = el('div', { class: 'ph-dots', role: 'group', 'aria-label': 'Photo views' }, ...photos.map((p, i) => {
    const b = el('button', { type: 'button', class: 'ph-dot', 'aria-label': `${captionFor(p)}, photo ${i + 1} of ${photos.length}` });
    b.addEventListener('click', () => go(i));
    return b;
  }));
  function mark(i) {
    shownIndex.set(sp.id, i);
    const p = photos[i];
    label.textContent = captionFor(p);
    caption.textContent = p.by; // tap the photo: the name there opens its licence
    [...dots.children].forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
  }
  // A redraw keeps the photo he was on.
  const { go } = goRound(track, photos.length, start, shot, mark);
  mark(start);
  return el('div', { class: 'ph' }, el('figure', { class: 'in-hero' }, track, el('figcaption', {}, label, caption)), dots);
}

/** Full screen, uncropped, swipe between views. The phone's back button closes it. */
export function openViewer(sp, photos, start, onMove = () => {}) {
  let index = start;
  const track = el('div', { class: 'pv-track', tabindex: '0', 'aria-label': 'Photos, swipe or use the arrow keys' });
  const slide = (p) => el('figure', { class: 'pv-slide' },
    el('img', { src: photoUrl(p, 'large'), alt: altFor(p, sp), decoding: 'async' }),
    el('figcaption', {}, el('b', {}, captionFor(p)), photoCredit(p, sp)));
  const count = el('span', { class: 'pv-count' });
  const close = el('button', { type: 'button', class: 'pv-close', 'aria-label': 'Close photos' }, '\u00d7');
  const box = el('dialog', { class: 'pv', 'aria-label': `${sp.commonName} photos` }, el('div', { class: 'pv-top' }, el('span', { class: 'pv-name' }, sp.commonName), count, close), track);
  const mark = () => { count.textContent = `${index + 1} of ${photos.length}`; };
  const { go, step } = goRound(track, photos.length, start, (i) => slide(photos[i]), (i) => { index = i; mark(); });
  const done = () => { window.removeEventListener('popstate', done); box.close(); box.remove(); onMove(index); };
  close.addEventListener('click', () => history.back());
  box.addEventListener('cancel', (e) => { e.preventDefault(); history.back(); });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); }
  });
  document.body.append(box);
  history.pushState({ photos: sp.id }, '');
  window.addEventListener('popstate', done);
  box.showModal();
  mark();
  go(start, 'instant');
}
