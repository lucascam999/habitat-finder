// First open on a new phone: one question, where trips start from. Skipping
// is fine, and Settings on Me changes it any time.
import { placeLabel } from './geocode.js';
import { welcomeDone } from './home.js';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

/** @param {{ search(text), locate(), here(), onPick(place) }} o  here() is the start point after locate() */
export function showWelcome(o) {
  const status = el('p', { class: 'meta', role: 'status' });
  const input = el('input', { type: 'search', class: 'in-search', placeholder: 'Type your suburb', 'aria-label': 'Your suburb', autocomplete: 'off' });
  const results = el('ul', { class: 'place-results' });
  const gps = el('button', { type: 'button', class: 'btn pri' }, 'Use my location');
  const skip = el('button', { type: 'button', class: 'linkish', 'data-welcome-skip': '' }, 'Skip for now');
  const box = el('div', { id: 'welcome', class: 'welcome', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Welcome' },
    el('div', { class: 'card' },
      el('img', { src: 'icons/logo.svg', alt: '', width: '44', height: '44' }),
      el('h2', {}, 'Welcome to Herp Finder'),
      el('p', {}, 'Find out when and where to look for wild frogs, snakes and lizards, by day or after dark, across NSW, the ACT, Victoria, Queensland, South Australia, Tasmania and Western Australia.'),
      el('div', { class: 'label' }, 'Where do your trips start from?'),
      gps, input, results, status,
      el('p', { class: 'meta' }, 'This is your home. You can change it in Settings on Me.'), skip));
  const done = (place) => {
    welcomeDone();
    box.remove();
    if (place) o.onPick(place);
  };
  gps.addEventListener('click', async () => {
    gps.disabled = true;
    status.textContent = 'Finding your location...';
    try { await o.locate(); done(o.here()); } catch (err) {
      gps.disabled = false;
      status.textContent = err?.code === 1 ? 'Location is blocked. Type your suburb instead.' : 'Could not find your location. Type your suburb instead.';
    }
  });
  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const typed = input.value;
      try {
        const { places, note } = await o.search(typed);
        if (typed !== input.value) return;
        results.replaceChildren(...places.map((p) => {
          const b = el('button', { type: 'button' }, placeLabel(p));
          b.addEventListener('click', () => done(p));
          return el('li', {}, b);
        }));
        status.textContent = note ?? '';
      } catch { status.textContent = 'Place search is not reachable right now. You can skip and set it later.'; }
    }, 350);
  });
  skip.addEventListener('click', () => done(null));
  document.body.append(box);
}
