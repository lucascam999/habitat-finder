// "Set home" on Me: one line that opens a place search. Home is where trips
// start from. It is saved with the account and goes from the phone on log out.
import { clearHome, saveHome, savedHome } from './home.js';
import { shortName } from './start-places.js';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children.filter(Boolean));
  return node;
}

/**
 * @param {{ search(text), locate(), here(), onChange(set: boolean) }} o  here() is the start point after locate()
 * @returns {{ node: HTMLElement, draw() }}
 */
export function homeCard(o) {
  const node = el('section', { class: 'card me-home', 'aria-label': 'Home' });
  let open = false;
  let shown = null;

  function set(place) {
    if (place) saveHome(place); else clearHome();
    open = false;
    draw();
    o.onChange(Boolean(place));
  }

  function form(home) {
    const status = el('p', { class: 'meta me-status', role: 'status' });
    const input = el('input', { type: 'search', class: 'in-search', placeholder: 'Type your suburb', 'aria-label': 'Your home suburb', autocomplete: 'off' });
    const results = el('ul', { class: 'place-results' });
    const gps = el('button', { type: 'button', class: 'btn' }, 'Use my location');
    gps.addEventListener('click', async () => {
      gps.disabled = true;
      status.textContent = 'Finding your location...';
      try { await o.locate(); set(o.here()); } catch (err) {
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
          const found = await o.search(typed);
          if (typed !== input.value) return;
          results.replaceChildren(...found.map((p) => {
            const b = el('button', { type: 'button' }, p.name);
            b.addEventListener('click', () => set(p));
            return el('li', {}, b);
          }));
          status.textContent = !found.length && typed.trim().length > 2 ? 'No place found with that name.' : '';
        } catch { status.textContent = 'Place search is not reachable right now.'; }
      }, 350);
    });
    const remove = home && el('button', { type: 'button', class: 'linkish' }, 'Remove home');
    if (remove) remove.addEventListener('click', () => set(null));
    return [input, results, status, el('div', { class: 'me-home-foot' }, gps, remove)];
  }

  function draw() {
    const home = savedHome();
    shown = JSON.stringify(home);
    const btn = el('button', { type: 'button', class: 'linkish me-home-btn', 'aria-expanded': String(open) }, open ? 'Cancel' : home ? 'Change' : 'Set home');
    btn.addEventListener('click', () => { open = !open; draw(); if (open) node.querySelector('input').focus(); });
    node.replaceChildren(
      el('div', { class: 'me-home-row' }, el('span', {}, el('b', {}, 'Home'), el('span', { class: 'meta' }, home ? (home.name === 'Home' ? 'My location' : shortName(home.name)) : 'Not set')), btn),
      ...(open ? form(home) : []));
  }
  draw();
  return {
    node,
    /** Home may have arrived with the account. Leaves an open form alone. */
    draw: () => { if (!open && JSON.stringify(savedHome()) !== shown) draw(); }
  };
}
