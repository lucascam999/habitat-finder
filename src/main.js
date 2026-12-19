import { loadAll } from './load.js';

const TABS = ['map', 'tonight', 'log', 'intel'];

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) node.append(c);
  return node;
}

function showTab(name) {
  for (const t of TABS) {
    document.getElementById(`tab-${t}`).hidden = t !== name;
    const btn = document.querySelector(`[data-tab="${t}"]`);
    btn.setAttribute('aria-selected', String(t === name));
  }
}

// Each tab renders inside its own try/catch so one failure cannot blank the others.
const RENDERERS = {
  map(root, data) {
    root.replaceChildren(
      el('h2', {}, 'Map'),
      el('p', { class: 'muted' }, `${data.spots.length} verified spot(s). The map arrives in roadmap step 4.`)
    );
  },
  tonight(root, data) {
    const list = el('ul', { class: 'spot-list' });
    for (const spot of data.spots) {
      list.append(el('li', { 'data-spot-id': spot.id }, spot.name));
    }
    root.replaceChildren(
      el('h2', {}, 'Tonight'),
      data.spots.length ? list : el('p', { class: 'muted' }, 'No verified spots yet. Spots arrive in roadmap step 3.')
    );
  },
  log(root) {
    root.replaceChildren(el('h2', {}, 'Log'), el('p', { class: 'muted' }, 'Walk log arrives in roadmap step 5.'));
  },
  intel(root, data) {
    root.replaceChildren(
      el('h2', {}, 'Intel'),
      el('p', { class: 'muted' }, `${data.species.length} species loaded. The ID cheat sheet arrives in roadmap step 5.`)
    );
  }
};

function renderIssues(issues) {
  const box = document.getElementById('data-issues');
  if (!issues.length) {
    box.hidden = true;
    return;
  }
  const list = el('ul');
  for (const i of issues) {
    list.append(el('li', {}, `${i.dataset}${i.id ? ` "${i.id}"` : ''} ${i.path}: ${i.message}`));
  }
  box.replaceChildren(el('summary', {}, `${issues.length} data issue(s): bad records were skipped`), list);
  box.hidden = false;
  console.warn('[habitat-finder] data issues', issues);
}

async function start() {
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => showTab(btn.dataset.tab));
  });
  showTab('tonight');

  let data = { species: [], access: [], subareas: [], spots: [] };
  try {
    const result = await loadAll();
    data = result.data;
    renderIssues(result.issues);
  } catch (err) {
    renderIssues([{ dataset: 'app', path: '$', message: err.message }]);
  }

  for (const name of TABS) {
    const root = document.getElementById(`tab-${name}`);
    try {
      RENDERERS[name](root, data);
    } catch (err) {
      root.replaceChildren(el('p', { class: 'error' }, `This tab failed to draw: ${err.message}`));
      console.warn(`[habitat-finder] tab ${name} failed`, err);
    }
  }
  document.body.dataset.ready = 'true';
}

start();
