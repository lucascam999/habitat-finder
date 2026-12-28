// Whose photo it is, everywhere in the app (Lucas, 28 Dec 2026): only the
// person's name shows. The licences also ask for the licence and a way to the
// original, so tapping the name opens those. Where the name can't be tapped (on
// a card or over a photo you swipe), the page it opens has one that can.

const CC = 'https://creativecommons.org';

/** The licence's own page, from its name: "CC BY-NC 4.0", "CC BY-SA 2.0" or "CC0". */
export function licenceUrl(name) {
  if (name === 'CC0') return `${CC}/publicdomain/zero/1.0/`;
  const [, kind, version] = /^CC (BY(?:-NC)?(?:-SA|-ND)?) (\d\.\d)$/.exec(name);
  return `${CC}/licenses/${kind.toLowerCase()}/${version}/`;
}

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids);
  return node;
}
const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener' }, text);

/**
 * The name, with the licence and the original behind a tap on it.
 * @param {{ by: string, licence: string, page: string, from?: string }} photo  `page` is where it came from, `from` what to call that
 */
export function creditLine({ by, licence, page, from = 'original photo' }) {
  return el('details', { class: 'by' }, el('summary', {}, by),
    el('span', {}, link(licenceUrl(licence), licence), ', ', link(page, from)));
}

// The later ones are for when the website turns a phone away for asking too much, which can last minutes.
const TRIES = [2000, 6000, 15000, 45000, 120000];

/**
 * A photo that failed to load is asked for again a few times, and when the
 * signal comes back. Until then its box stays plain (class `waiting`), without
 * the browser's broken picture and its description spilling over it.
 */
export function keepTrying(img) {
  let tries = 0;
  let timer = null;
  const again = () => {
    clearTimeout(timer);
    window.removeEventListener('online', again);
    if (img.isConnected) img.src = img.getAttribute('src');
  };
  img.addEventListener('error', () => {
    img.classList.add('waiting');
    if (tries < TRIES.length) timer = setTimeout(again, TRIES[tries++]);
    window.addEventListener('online', again);
  });
  img.addEventListener('load', () => {
    clearTimeout(timer);
    window.removeEventListener('online', again);
    img.classList.remove('waiting');
  });
  return img;
}
