import { loadAll } from './load.js';
import { mountMap, FILTERS, BASEMAPS } from './map.js';

const TABS = ['map', 'tonight', 'log', 'intel'];
// Views without a tab button, opened from the header.
const VIEWS = [...TABS, 'roadmap'];

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) node.append(c);
  return node;
}

// How far the sheet is pulled up for each view. The grab handle toggles it.
const SHEET_STATE = { map: 'peek', tonight: 'half', log: 'full', intel: 'full', roadmap: 'full' };

function setSheet(state) {
  const sheet = document.getElementById('sheet');
  if (sheet) sheet.dataset.state = state;
}

function toggleSheet() {
  const sheet = document.getElementById('sheet');
  if (!sheet) return;
  const next = { peek: 'half', half: 'full', full: 'half' };
  setSheet(next[sheet.dataset.state] || 'half');
}

function showTab(name) {
  setSheet(SHEET_STATE[name] || 'half');
  document.body.dataset.view = name;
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

const GROUPS = [['frogs', 'Frogs'], ['snakes', 'Snakes'], ['geckos', 'Geckos'], ['dusk', 'Dusk']];

/** Ring gauge. value is 0 to 10, or null before scores exist. */
function ring(label, value) {
  const NS = 'http://www.w3.org/2000/svg';
  const r = 18;
  const c = 2 * Math.PI * r;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 46 46');
  svg.setAttribute('aria-hidden', 'true');
  const track = document.createElementNS(NS, 'circle');
  Object.entries({ cx: 23, cy: 23, r, class: 'track' }).forEach(([k, v]) => track.setAttribute(k, v));
  svg.append(track);
  if (value !== null) {
    const arc = document.createElementNS(NS, 'circle');
    Object.entries({ cx: 23, cy: 23, r, class: 'arc', 'stroke-dasharray': `${(value / 10) * c} ${c}` })
      .forEach(([k, v]) => arc.setAttribute(k, v));
    svg.append(arc);
  }
  const text = document.createElementNS(NS, 'text');
  Object.entries({ x: 23, y: 27, 'text-anchor': 'middle' }).forEach(([k, v]) => text.setAttribute(k, v));
  text.textContent = value === null ? '?' : value.toFixed(1);
  svg.append(text);
  return el('div', { class: 'ring' }, svg, label);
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

let mapCtl = null;

// Fill the map tile with the tapped zone, or the default text when nothing is tapped.
function showZone(info, data) {
  const box = document.getElementById('map-info');
  if (!box) return;
  box.classList.toggle('zone', Boolean(info));
  if (!info) {
    box.replaceChildren(
      el('div', { class: 'label' }, 'Verified spots'),
      el('div', { class: 'stat' }, String(data.spots.length)),
      el('div', { class: 'meta' }, 'Zoom in and tap a zone for its vegetation community.'));
    return;
  }
  const near = mapCtl?.nearestSpot(info.latlng);
  box.replaceChildren(
    el('div', { class: 'label' }, 'Zone'),
    el('div', { class: 'name' }, el('i', { class: 'sw', style: `background: var(--zone-${info.zone})` }), info.zoneLabel),
    el('div', { class: 'community' }, info.community),
    el('div', { class: 'meta' }, near ? `Nearest spot: ${near.spot.name}, ${near.km} km` : 'Potential habitat only, never a guarantee.'));
}

const RENDERERS = {
  map(root, data) {
    const legend = el('div', { class: 'legend' });
    for (const [key, label] of ZONES) {
      legend.append(el('span', {}, el('i', { style: `background: var(--zone-${key})` }), label));
    }
    document.querySelector('.map-bases')?.remove();
    const bases = el('div', { class: 'seg map-bases', role: 'group', 'aria-label': 'Basemap' });
    for (const [key, b] of Object.entries(BASEMAPS)) {
      const btn = el('button', { type: 'button', 'data-basemap': key, 'aria-pressed': String(key === 'dark') }, b.label);
      btn.addEventListener('click', () => {
        bases.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === btn)));
        mapCtl?.setBasemap(key);
      });
      bases.append(btn);
    }
    root.replaceChildren(
      el('h2', { class: 'sr-only' }, 'Map'),
      el('div', { class: 'tiles' },
        el('div', { class: 'card tile', id: 'map-info' }),
        el('div', { class: 'card tile' }, el('div', { class: 'label' }, 'Habitat zones'), legend)
      )
    );
    document.body.append(bases);
    showZone(null, data);

    // Filter chips float under the top pill, shown only on the Map view.
    document.querySelector('.map-chips')?.remove();
    const chips = el('div', { class: 'map-chips', role: 'group', 'aria-label': 'Spot filter' });
    for (const [key, f] of Object.entries(FILTERS)) {
      const btn = el('button', { class: 'chip', type: 'button', 'data-filter': key, 'aria-pressed': String(key === 'all') }, f.label);
      btn.addEventListener('click', () => {
        chips.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === btn)));
        mapCtl?.setFilter(key);
      });
      chips.append(btn);
    }
    document.body.append(chips);
  },
  tonight(root, data) {
    const rings = el('div', { class: 'rings' });
    for (const [, label] of GROUPS) rings.append(ring(label, null));
    const groupTile = el('div', { class: 'card tile' },
      el('div', { class: 'label' }, 'Group activity'),
      rings,
      el('div', { class: 'meta' }, 'Scores arrive with the scoring engine (roadmap step 2).')
    );
    const list = el('ul', { class: 'spot-list' });
    data.spots.forEach((spot, i) => {
      list.append(el('li', { class: i === 0 ? 'card tile hero' : 'row', 'data-spot-id': spot.id },
        el('div', { class: 'name' }, spot.name),
        el('div', { class: 'meta' }, `${spot.walkInKm} km walk in, ${spot.difficulty.level}`)
      ));
    });
    root.replaceChildren(
      el('h2', {}, 'Tonight'),
      groupTile,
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
  document.getElementById('sheet-grab')?.addEventListener('click', toggleSheet);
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
  try {
    mapCtl = mountMap(document.getElementById('map'), {
      spots: data.spots,
      onZoneTap: (info) => {
        if (info && document.body.dataset.view !== 'map') showTab('map');
        if (info) setSheet('half');
        showZone(info, data);
      }
    });
    window.__hfMap = mapCtl;
  } catch (err) {
    console.warn('[habitat-finder] map failed', err);
  }
  document.body.dataset.ready = 'true';
}

start();
