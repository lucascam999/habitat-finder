import { loadAll, dataDir } from './load.js';
import { createScorer } from './scores.js';
import { mountMap, BASEMAPS } from './map.js';
import { HOME, RADIUS_STEPS, DEFAULT_FILTER } from './spot-filter.js';
import { searchPlaces } from './geocode.js';
import { spotView } from './scoring/view.js';
import { renderSpotDetail, defaultOption, ROUTE_COLOURS } from './spot-detail.js';

const TABS = ['map', 'tonight', 'log', 'intel'];
// Views without a tab button, opened from the header.
const VIEWS = [...TABS, 'roadmap', 'spot'];

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) node.append(c);
  return node;
}

// How far the sheet is pulled up for each view. The grab handle toggles it.
const SHEET_STATE = { map: 'peek', tonight: 'half', log: 'full', intel: 'full', roadmap: 'full', spot: 'site' };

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
  if (name !== 'spot' && document.body.dataset.view === 'spot') leaveSpot();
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
// Tonight: the map's picked spots with their live chances. Layout follows
// Lucas's blend (19 Dec): percentages, the out-of-10 tile look, the "species
// in 2 hours" line and the most likely species.
let tonightRoot = null;
let tonightData = null;
const SCORE_LAYOUT = 'score-first'; // Lucas chose Blend 1, 19 Dec

function scorePanel(spot, view, hero) {
  const head = el('div', { class: 'score-head' },
    el('div', {}, el('div', { class: 'name' }, spot.name), el('div', { class: 'meta' }, `${spot.difficulty.level}, ${spot.difficulty.distanceKm} km`)),
    el('div', { class: 'score-pct' }, el('b', {}, `${view.pct}%`), el('span', { class: 'meta' }, `best ${view.bestPct}%`)));
  const line = el('div', { class: 'score-line' }, `${view.headline}: `, el('em', {}, view.finds));
  if (!hero) {
    const two = view.species.slice(0, 2).map((s) => `${s.name} ${s.pct}%`).join(', ');
    return [head, line, el('div', { class: 'meta' }, two || 'No night targets listed')];
  }
  const tiles = el('div', { class: 'score-tiles' });
  for (const g of view.groups) {
    tiles.append(el('div', { class: `score-tile g-${g.id}` }, el('span', {}, g.label), el('b', {}, `${g.pct}%`), el('span', {}, `of ${g.bestPct}%`)));
  }
  const list = el('ul', { class: 'score-species' });
  for (const s of view.species) list.append(el('li', {}, el('span', {}, s.name, el('small', {}, s.kind)), el('b', {}, `${s.pct}%`)));
  const chips = el('div', { class: 'chips' });
  for (const h of view.holding) chips.append(el('span', { class: 'chip lo' }, h.text));
  const likely = [el('div', { class: 'label' }, 'Most likely tonight'), list];
  const parts = SCORE_LAYOUT === 'score-first' ? [head, line, tiles, ...likely] : [head, line, ...likely, tiles];
  if (view.holding.length) parts.push(el('div', { class: 'label' }, 'What is holding it back'), chips);
  return parts;
}

function drawTonight() {
  const root = tonightRoot;
  const data = tonightData;
  if (!root || !data) return;
  const species = new Map(data.species.map((s) => [s.id, s]));
  const spots = picked.length ? picked.map((p) => p.spot) : data.spots;
  const list = el('ul', { class: 'spot-list' });
  let scored = 0;
  spots.forEach((spot, i) => {
    const row = scorer?.rows.get(spot.id);
    const item = el('li', { class: i === 0 ? 'card tile hero' : 'row', 'data-spot-id': spot.id });
    if (row) {
      scored++;
      item.append(...scorePanel(spot, spotView(row.score, species), i === 0));
    } else {
      item.append(el('div', { class: 'name' }, spot.name), el('div', { class: 'meta' }, `${spot.walkInKm} km walk in, ${spot.difficulty.level}`));
    }
    list.append(item);
  });
  // Everything else stays behind show-all (project rule: best 20 to 30 by default).
  const shown = new Set(spots.map((s) => s.id));
  const rest = data.spots.filter((s) => !shown.has(s.id));
  const more = el('details', { class: 'show-all' }, el('summary', {}, `Show all ${data.spots.length} spots`));
  const restList = el('ul', { class: 'spot-list' });
  for (const spot of rest) restList.append(el('li', { class: 'row', 'data-spot-id': spot.id }, el('div', { class: 'name' }, spot.name), el('div', { class: 'meta' }, `${spot.walkInKm} km walk in, ${spot.difficulty.level}`)));
  more.append(restList);
  const note = !scorer ? 'Live chances load on the real data only.' : scored < spots.length ? "Working out tonight's chances..." : 'Chance of at least one night target in 2 hours. Potential, never a guarantee.';
  root.replaceChildren(
    el('h2', {}, 'Tonight'),
    el('div', { class: 'meta' }, note),
    spots.length ? list : emptyCard('No verified spots match the map filters.'),
    ...(rest.length ? [more] : [])
  );
}

// Spot detail (layout A with numbered stops, see src/spot-detail.js).
let appData = null;
let openSpotId = null;
let spotReturnTab = 'tonight';
const spotRoutes = new Map();

function openSpot(id, optionId, fit = true) {
  const spot = appData?.spots.find((s) => s.id === id);
  if (!spot) return;
  const root = document.getElementById('tab-spot');
  if (!root) return;
  if (document.body.dataset.view !== 'spot') spotReturnTab = document.body.dataset.view || 'tonight';
  const route = spotRoutes.get(id) || null;
  const selected = optionId || defaultOption(route)?.id || null;
  const species = new Map(appData.species.map((s) => [s.id, s]));
  const row = scorer?.rows.get(id);
  const view = row ? spotView(row.score, species) : null;
  openSpotId = id;
  renderSpotDetail(root, {
    spot,
    route,
    access: appData.access.find((a) => a.id === spot.accessId),
    speciesById: species,
    scoreView: view,
    selected,
    noRouteReason: route?.notMapped,
    onSelect: (opt) => openSpot(id, opt),
    onClose: () => closeSpot()
  });
  showTab('spot');
  root.dataset.spot = id;
  root.dataset.route = selected ?? '';
  mapCtl?.showSite(spot, route, selected, ROUTE_COLOURS, (opt) => openSpot(id, opt, false), fit);
  if (location.hash !== `#spot=${id}`) history.pushState(null, '', `#spot=${id}`);
}

// Leave the spot view: put the map back to the ranked pins.
function leaveSpot() {
  openSpotId = null;
  document.getElementById('zone-toast')?.remove();
  mapCtl?.clearSite();
  if (location.hash.startsWith('#spot=')) history.pushState(null, '', location.pathname + location.search);
}

function closeSpot() {
  leaveSpot();
  showTab(spotReturnTab === 'spot' ? 'tonight' : spotReturnTab);
}

let picked = [];
let currentFilter = DEFAULT_FILTER;
let rankingText = 'ranked on habitat';
// Live scores (weather and local records). Test fixtures stay offline.
let scorer = null;

function pressOne(group, btn) {
  group.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === btn)));
}

const MODE_TEXT = { walk: 'walk', cruise: 'road cruise' };
const TIME_TEXT = { night: 'night', dusk: 'dusk' };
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

// Fill the map tile with the tapped zone, or the default text when nothing is tapped.
function showZone(info, data) {
  const box = document.getElementById('map-info');
  if (!box) return;
  box.classList.toggle('zone', Boolean(info));
  if (!info) {
    const f = currentFilter;
    const list = el('ol', { class: 'picked' });
    for (const p of picked.slice(0, 3)) {
      const li = el('li', { 'data-picked': p.spot.id }, el('button', { type: 'button', class: 'linkish' }, `${p.spot.name}, ${p.km} km`));
      li.querySelector('button').addEventListener('click', () => openSpot(p.spot.id));
      list.append(li);
    }
    box.replaceChildren(
      el('div', { class: 'label' }, `Top ${f.top}: ${MODE_TEXT[f.mode]}, ${TIME_TEXT[f.time]}, ${EFFORT_TEXT[f.effort]}`),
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

// In the spot view a tapped zone shows its community name in a small label.
function zoneToast(info) {
  let t = document.getElementById('zone-toast');
  if (!info) { t?.remove(); return; }
  if (!t) { t = el('div', { id: 'zone-toast', class: 'zone-toast' }); document.body.append(t); }
  t.replaceChildren(el('i', { class: 'sw', style: `background: var(--zone-${info.zone})` }), el('b', {}, info.zoneLabel), el('span', {}, info.community));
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
    document.body.append(chips);
    startPanel();
  },
  tonight(root, data) {
    root.addEventListener('click', (e) => {
      const item = e.target.closest('[data-spot-id]');
      if (item && !e.target.closest('summary')) openSpot(item.dataset.spotId);
    });
    tonightRoot = root;
    tonightData = data;
    drawTonight();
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
  window.addEventListener('popstate', () => {
    const m = location.hash.match(/^#spot=([a-z0-9-]+)$/);
    if (m) openSpot(m[1]);
    else if (document.body.dataset.view === 'spot') closeSpot();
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

  appData = data;
  for (const r of data.routes || []) spotRoutes.set(r.id, r);
  for (const name of VIEWS) {
    if (!RENDERERS[name]) continue;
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
      onSpotTap: (spot) => openSpot(spot.id),
      onZoneTap: (info) => {
        if (document.body.dataset.view === 'spot') { zoneToast(info); return; }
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
        drawTonight();
      },
      onIssue: (m) => console.warn('[habitat-finder] map', m)
    });
    window.__hfMap = mapCtl;
  } catch (err) {
    console.warn('[habitat-finder] map failed', err);
  }
  const deep = location.hash.match(/^#spot=([a-z0-9-]+)$/);
  if (deep) openSpot(deep[1]);
  document.body.dataset.ready = 'true';
}

start();
