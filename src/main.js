import { loadAll } from './load.js';

const TABS = ['map', 'tonight', 'log', 'intel'];
// Views without a tab button, opened from the header.
const VIEWS = [...TABS, 'roadmap'];

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) node.append(c);
  return node;
}

function showTab(name) {
  for (const v of VIEWS) {
    const section = document.getElementById(`tab-${v}`);
    if (section) section.hidden = v !== name;
    const btn = document.querySelector(`[data-tab="${v}"]`);
    if (btn) btn.setAttribute('aria-selected', String(v === name));
  }
  document.getElementById('open-roadmap')?.setAttribute('aria-pressed', String(name === 'roadmap'));
}

// Each tab renders inside its own try/catch so one failure cannot blank the others.
const ZONES = [
  ['wet-forest-gully', 'Wet forest / gully'],
  ['woodland-ridge', 'Woodland / ridge'],
  ['heath-rock', 'Heath and rock'],
  ['wetland-creek', 'Wetland / creek']
];

function emptyCard(text) {
  return el('div', { class: 'card empty muted' }, text);
}

const TASK_MARK = { done: 'Done', active: 'Now', next: 'Next', todo: '' };

function taskList(tasks) {
  const list = el('ul', { class: 'tasks' });
  for (const t of tasks) {
    const mark = TASK_MARK[t.status];
    list.append(el('li', { class: t.status, 'data-status': t.status }, t.title, ...(mark ? [el('span', { class: 'tag' }, mark)] : [])));
  }
  return list;
}

const RENDERERS = {
  map(root, data) {
    const legend = el('div', { class: 'legend' });
    for (const [key, label] of ZONES) {
      legend.append(el('span', {}, el('i', { style: `background: var(--zone-${key})` }), label));
    }
    root.replaceChildren(
      el('h2', {}, 'Map'),
      el('div', { class: 'card' }, el('div', { class: 'label', style: 'margin-top: 0' }, 'Habitat zones'), legend),
      emptyCard(`${data.spots.length} verified spot(s). The map arrives in roadmap step 4.`)
    );
  },
  tonight(root, data) {
    const list = el('ul', { class: 'spot-list' });
    for (const spot of data.spots) {
      list.append(el('li', { class: 'card', 'data-spot-id': spot.id },
        el('div', { class: 'name' }, spot.name),
        el('div', { class: 'meta' }, `${spot.walkInKm} km walk in, ${spot.difficulty.level}`)
      ));
    }
    root.replaceChildren(
      el('h2', {}, 'Tonight'),
      data.spots.length ? list : emptyCard('No verified spots yet. Spots arrive in roadmap step 3.')
    );
  },
  roadmap(root, data) {
    const STATUS = { done: 'Done', active: 'In progress', next: 'Up next', todo: 'Not started' };
    const list = el('ol', { class: 'timeline' });
    for (const step of [...data.roadmap].sort((a, b) => a.step - b.step)) {
      let summary = step.summary;
      if (step.progress?.kind === 'spots-verified') {
        summary += ` ${Math.min(data.spots.length, step.progress.target)} of ${step.progress.target} verified.`;
      }
      list.append(el('li', { class: `step ${step.status}`, 'data-step': String(step.step), 'data-status': step.status },
        el('span', { class: 'dot', 'aria-hidden': 'true' }),
        el('div', { class: 'name' }, `${step.step}. ${step.title}`),
        el('div', { class: 'meta' }, `${STATUS[step.status]}. ${summary}`),
        taskList(step.tasks || [])
      ));
    }
    const tasks = data.roadmap.flatMap((r) => r.tasks || []);
    const done = tasks.filter((t) => t.status === 'done').length;
    root.replaceChildren(
      el('h2', {}, 'Roadmap'),
      el('p', { class: 'muted' }, `Start to finish. ${done} of ${tasks.length} tasks done.`),
      el('div', { class: 'bar' }, el('i', { style: `width: ${tasks.length ? Math.round((100 * done) / tasks.length) : 0}%` })),
      data.roadmap.length ? list : emptyCard('Roadmap could not be loaded.')
    );
  },
  log(root) {
    root.replaceChildren(el('h2', {}, 'Log'), emptyCard('The walk log arrives in roadmap step 5.'));
  },
  intel(root, data) {
    root.replaceChildren(
      el('h2', {}, 'Intel'),
      emptyCard(`${data.species.length} species loaded. The ID cheat sheet arrives in roadmap step 5.`)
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
  document.getElementById('open-roadmap')?.addEventListener('click', () => showTab('roadmap'));
  window.addEventListener('hashchange', () => {
    if (location.hash === '#roadmap') showTab('roadmap');
  });
  showTab(location.hash === '#roadmap' ? 'roadmap' : 'tonight');

  let data = { species: [], access: [], subareas: [], spots: [], roadmap: [] };
  try {
    const result = await loadAll();
    data = result.data;
    renderIssues(result.issues);
  } catch (err) {
    renderIssues([{ dataset: 'app', path: '$', message: err.message }]);
  }

  for (const name of VIEWS) {
    const root = document.getElementById(`tab-${name}`);
    if (!root) continue;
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
