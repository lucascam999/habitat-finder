import { loadAll, dataDir } from './load.js';
import { createScorer } from './scores.js';
import { mountMap, BASEMAPS } from './map.js';
import { HOME, RADIUS_STEPS, DEFAULT_FILTER, useSpecies } from './spot-filter.js';
import { searchPlaces } from './geocode.js';
import { describe, loadTargets, pickerRows, saveTargets, targetTime } from './targets.js';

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
let picked = [];
let currentFilter = DEFAULT_FILTER;
let rankingText = 'ranked on habitat';
let speciesById = new Map();
let starred = loadTargets();
// Live scores (weather and local records). Test fixtures stay offline.
let scorer = null;

function pressOne(group, btn) {
  group.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === btn)));
}

const MODE_TEXT = { walk: 'walk', cruise: 'road cruise' };
const TIME_TEXT = { night: 'night', dusk: 'dusk' };
const GROUP_TEXT = { all: '', snakes: 'snakes, ', frogs: 'frogs, ' };
const EFFORT_TEXT = { easy: 'easy', any: 'any difficulty', hard: 'hard' };

function placeLabel(f) {
  return `${f.origin.name.replace(/^Home, /, '')}, ${f.radiusKm} km`;
}

// Start point and radius: the place button in the top pill opens this panel.
function startPanel() {
  const place = document.getElementById('place-btn');
  if (!place || document.getElementById('start-panel')) return;
  const input = el('input', { type: 'search', placeholder: 'Search a place, eg Royal National Park', 'aria-label': 'Search a place' });
  const results = el('ul', { class: 'place-results' });
  const radius = el('div', { class: 'seg', role: 'group', 'aria-label': 'Radius' });
  for (const km of RADIUS_STEPS) {
    const b = el('button', { type: 'button', 'data-radius': String(km), 'aria-pressed': String(km === currentFilter.radiusKm) }, `${km} km`);
    b.addEventListener('click', () => { mapCtl?.setFilter({ radiusKm: km }); close(); });
    radius.append(b);
  }
  const home = el('button', { type: 'button', class: 'chip', 'data-start': 'home' }, 'Home, Wahroonga');
  const gps = el('button', { type: 'button', class: 'chip', 'data-start': 'gps' }, 'My GPS');
  home.addEventListener('click', () => { mapCtl?.setFilter({ origin: HOME }); close(); });
  gps.addEventListener('click', () => { mapCtl?.locate(); close(); });
  const panel = el('div', { id: 'start-panel', class: 'start-panel card', hidden: '' },
    el('div', { class: 'label' }, 'Start from'), input, results,
    el('div', { class: 'chips' }, home, gps),
    el('div', { class: 'label' }, 'Radius (or drag the ring on the map)'), radius);
  document.body.append(panel);
  function close() { panel.hidden = true; place.setAttribute('aria-expanded', 'false'); }
  place.setAttribute('aria-expanded', 'false');
  place.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    place.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) input.focus();
  });
  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const found = await searchPlaces(input.value);
        results.replaceChildren(...found.map((p) => {
          const b = el('button', { type: 'button' }, p.name);
          b.addEventListener('click', () => { mapCtl?.setFilter({ origin: p }); input.value = ''; results.replaceChildren(); close(); });
          return el('li', {}, b);
        }));
      } catch (err) {
        results.replaceChildren(el('li', { class: 'muted' }, 'Place search is not reachable right now.'));
        console.warn('[habitat-finder] place search', err);
      }
    }, 350);
  });
}

function targetHead(f) {
  const sp = f.speciesId && speciesById.get(f.speciesId);
  if (!sp) return el('div', { class: 'label' }, `Top ${f.top}: ${GROUP_TEXT[f.group] || ''}${MODE_TEXT[f.mode]}, ${TIME_TEXT[f.time]}, ${EFFORT_TEXT[f.effort]}`);
  const change = el('button', { type: 'button', class: 'link', 'data-target-change': '' }, 'Change');
  change.addEventListener('click', openTargets);
  return el('div', { class: 'target-head' },
    el('div', { class: 'label' }, `${sp.commonName} ${f.time === 'dusk' ? 'at dusk' : 'tonight'}: top ${f.top}, ${MODE_TEXT[f.mode]}, ${EFFORT_TEXT[f.effort]}`),
    change);
}

// Target chip: one chip beside the toggles opens a searchable species list, his targets on top.
function setTarget(species) {
  const patch = species ? { speciesId: species.id, time: targetTime(species) } : { speciesId: null };
  if (patch.time) {
    const tog = document.querySelector('[data-toggle="time"]');
    const btn = tog?.querySelector(`[data-value="${patch.time}"]`);
    if (btn) pressOne(tog, btn);
  }
  mapCtl?.setFilter(patch);
  drawTargetChip(species?.id || null);
}

function drawTargetChip(id) {
  const chip = document.getElementById('target-chip');
  if (!chip) return;
  const sp = id && speciesById.get(id);
  chip.setAttribute('aria-pressed', String(Boolean(sp)));
  if (!sp) {
    chip.replaceChildren(el('span', { class: 'aim', 'aria-hidden': 'true' }), 'Target species');
    return;
  }
  const clear = el('span', { class: 'x', role: 'button', 'aria-label': 'Clear target', 'data-target-clear': '' }, '\u00d7');
  clear.addEventListener('click', (e) => { e.stopPropagation(); setTarget(null); });
  chip.replaceChildren(el('span', { class: 'aim', 'aria-hidden': 'true' }), sp.commonName, clear);
}

function speciesRow(r) {
  const s = r.species;
  const star = el('button', { type: 'button', class: 'star', 'aria-pressed': String(r.starred), 'aria-label': `${r.starred ? 'Remove' : 'Add'} ${s.commonName} ${r.starred ? 'from' : 'to'} your targets` }, r.starred ? '\u2605' : '\u2606');
  star.addEventListener('click', () => {
    starred = r.starred ? starred.filter((x) => x !== s.id) : [...starred, s.id];
    saveTargets(starred);
    fillTargets();
  });
  const count = r.spots ? `${r.spots} spot${r.spots === 1 ? '' : 's'}` : r.known ? 'none in range' : 'no spots yet';
  const pick = el('button', { type: 'button', class: 'pick', 'data-species': s.id, ...(r.spots ? {} : { disabled: '' }) },
    el('span', { class: 'nm' }, s.commonName, el('small', {}, describe(s))),
    el('span', { class: 'n' }, count));
  pick.addEventListener('click', () => { setTarget(s); closeTargets(); });
  return el('li', { class: r.starred ? 'mine' : '' }, star, pick);
}

let targetData = { species: [], spots: [] };

function fillTargets() {
  const panel = document.getElementById('target-panel');
  if (!panel) return;
  const q = panel.querySelector('input').value;
  const rows = pickerRows(targetData.species, targetData.spots, currentFilter, starred, q);
  const list = panel.querySelector('.species-list');
  const section = (title, items) => (items.length ? [el('li', { class: 'label' }, title), ...items.map(speciesRow)] : []);
  list.replaceChildren(
    ...section('Your targets', rows.targets),
    ...section(`In your spots (${currentFilter.radiusKm} km, ${MODE_TEXT[currentFilter.mode]}, ${EFFORT_TEXT[currentFilter.effort]})`, rows.all),
    ...section('Not in any verified spot yet', rows.none));
  if (!list.children.length) list.append(el('li', { class: 'muted' }, 'No species match that search.'));
}

function openTargets() {
  const panel = document.getElementById('target-panel');
  if (!panel) return;
  panel.hidden = false;
  document.getElementById('target-chip')?.setAttribute('aria-expanded', 'true');
  fillTargets();
}

function closeTargets() {
  const panel = document.getElementById('target-panel');
  if (panel) {
    panel.hidden = true;
    panel.querySelector('input').value = '';
  }
  document.getElementById('target-chip')?.setAttribute('aria-expanded', 'false');
}

function targetPanel(data) {
  targetData = data;
  speciesById = new Map(data.species.map((s) => [s.id, s]));
  document.getElementById('target-panel')?.remove();
  const input = el('input', { type: 'search', placeholder: `Search ${data.species.length} species`, 'aria-label': 'Search species' });
  input.addEventListener('input', fillTargets);
  const close = el('button', { type: 'button', class: 'link', 'aria-label': 'Close target species' }, 'Close');
  close.addEventListener('click', closeTargets);
  const panel = el('div', { id: 'target-panel', class: 'target-panel card', hidden: '' },
    el('div', { class: 'target-top' }, el('h3', {}, 'Target species'), close),
    input,
    el('ul', { class: 'species-list' }));
  document.body.append(panel);
}

// Fill the map tile with the tapped zone, or the default text when nothing is tapped.
function showZone(info, data) {
  const box = document.getElementById('map-info');
  if (!box) return;
  box.classList.toggle('zone', Boolean(info));
  if (!info) {
    const f = currentFilter;
    const list = el('ol', { class: 'picked' });
    for (const p of picked.slice(0, 3)) list.append(el('li', { 'data-picked': p.spot.id }, `${p.spot.name}, ${p.km} km`));
    box.replaceChildren(
      targetHead(f),
      picked.length ? list : el('div', { class: 'meta' }, `No verified spots match within ${f.radiusKm} km. Try a bigger radius or another toggle.`),
      el('div', { class: 'meta' }, `${picked.length} of ${data.spots.length} verified spots, ${rankingText}.`));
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
    const bases = el('div', { class: 'seg', role: 'group', 'aria-label': 'Basemap' });
    for (const [key, b] of Object.entries(BASEMAPS)) {
      const btn = el('button', { type: 'button', 'data-basemap': key, 'aria-pressed': String(key === 'dark') }, b.label);
      btn.addEventListener('click', () => {
        pressOne(bases, btn);
        mapCtl?.setBasemap(key);
      });
      bases.append(btn);
    }
    root.replaceChildren(
      el('h2', { class: 'sr-only' }, 'Map'),
      el('div', { class: 'tiles' },
        el('div', { class: 'card tile', id: 'map-info' }),
        el('div', { class: 'card tile' }, el('div', { class: 'label' }, 'Habitat zones'), legend)
      ),
      el('div', { class: 'card tile' }, el('div', { class: 'label' }, 'Basemap'), bases)
    );
    showZone(null, data);

    // Mode toggles float under the top pill, shown only on the Map view (style B, chosen 19 Dec 2026).
    document.querySelector('.map-chips')?.remove();
    const chips = el('div', { class: 'map-chips', role: 'group', 'aria-label': 'Spot filters' });
    const TOGGLES = [
      ['mode', [['walk', 'Walk'], ['cruise', 'Cruise']]],
      ['time', [['night', 'Night'], ['dusk', 'Dusk']]],
      ['group', [['all', 'All'], ['snakes', 'Snakes'], ['frogs', 'Frogs']]],
      ['effort', [['easy', 'Easy'], ['any', 'Any'], ['hard', 'Hard']]],
      ['top', [[10, 'Top 10'], [20, '20']]]
    ];
    for (const [key, opts] of TOGGLES) {
      const tog = el('div', { class: 'tog', role: 'group', 'data-toggle': key });
      for (const [value, label] of opts) {
        const btn = el('button', { type: 'button', 'data-value': String(value), 'aria-pressed': String(DEFAULT_FILTER[key] === value) }, label);
        btn.addEventListener('click', () => {
          pressOne(tog, btn);
          mapCtl?.setFilter({ [key]: value });
        });
        tog.append(btn);
      }
      chips.append(tog);
    }
    const target = el('button', { type: 'button', id: 'target-chip', class: 'chip target', 'aria-pressed': 'false', 'aria-expanded': 'false', 'aria-controls': 'target-panel' });
    target.addEventListener('click', () => (document.getElementById('target-panel')?.hidden === false ? closeTargets() : openTargets()));
    chips.append(target);
    document.body.append(chips);
    targetPanel(data);
    drawTargetChip(currentFilter.speciesId);
    startPanel();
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
    useSpecies(data.species);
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
    if (dataDir() === 'data') scorer = createScorer(data);
    mapCtl = mountMap(document.getElementById('map'), {
      spots: data.spots,
      scorer,
      onZoneTap: (info) => {
        if (info && document.body.dataset.view !== 'map') showTab('map');
        if (info) setSheet('half');
        showZone(info, data);
      },
      onPicked: (list, f, ranking) => {
        picked = list;
        rankingText = ranking === 'tonight' ? "ranked on tonight's chances" : scorer ? "ranked on habitat while tonight's chances load" : 'ranked on habitat';
        currentFilter = f;
        const place = document.getElementById('place-btn');
        if (place) place.textContent = placeLabel(f);
        document.querySelectorAll('[data-radius]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.radius) === f.radiusKm)));
        if (!document.getElementById('map-info')?.classList.contains('zone')) showZone(null, data);
        if (document.getElementById('target-panel')?.hidden === false) fillTargets();
      },
      onIssue: (m) => console.warn('[habitat-finder] map', m)
    });
    window.__hfMap = mapCtl;
  } catch (err) {
    console.warn('[habitat-finder] map failed', err);
  }
  document.body.dataset.ready = 'true';
}

start();
