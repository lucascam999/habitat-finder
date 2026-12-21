// Intel tab (layout A, field guide list, built overnight 19 Dec 2026 from
// mockups/log-intel/intel-a.png; Lucas can swap to B or C in the morning).
//
// A searchable, filterable list of every species in data/species.json with
// its active months, and a full overview from data/species-profiles.json on
// tap. Photos come from iNaturalist with their licence and observer shown;
// without a network the app falls back to a coloured initial.

import { LOGS_KEY, readStore } from './log-core.js';
import {
  LOCAL_COUNTS_SOURCE, cachedInatLife, cachedLocalCounts, cleanInatLogin, getInatUser, inatLifeRows,
  lookupInatUser, refreshInatLife, refreshLocalCounts, repoWalksFor, setInatUser
} from './inat-life.js';
import { loadTargets, saveTargets } from './targets.js';

// Browse by animal type (Lucas's pick, 19 Dec): all snakes together, with a
// night or dusk tag on each species instead of a separate Dusk tab.
const GROUPS = [['all', 'All'], ['frog', 'Frogs'], ['snake', 'Snakes'], ['lizard', 'Lizards'], ['turtle', 'Turtles']];
const TAXON = { frog: 'Frog', snake: 'Snake', lizard: 'Lizard', turtle: 'Turtle' };
const ACTIVITY = { nocturnal: 'nocturnal', crepuscular: 'dusk and dawn', diurnal: 'by day, dusk only' };
const METHOD = {
  'spotlight-walk': 'Spotlight walk', listen: 'Listen', 'dusk-scan': 'Dusk scan', 'road-cruise': 'Road cruise',
  'creek-search': 'Creek search', 'rock-wall': 'Rock wall scan', 'not-a-field-target': 'Not a field target'
};
const ZONE = { 'wet-forest-gully': 'Wet forest / gully', 'woodland-ridge': 'Woodland / ridge', 'heath-rock': 'Heath and rock', 'wetland-creek': 'Wetland / creek' };
// Plain names for the families in the list (sort by family).
const FAMILY_NAME = {
  Scincidae: 'Skinks', Elapidae: 'Elapid snakes', Pelodryadidae: 'Tree frogs', Myobatrachidae: 'Ground frogs',
  Limnodynastidae: 'Marsh and burrowing frogs', Agamidae: 'Dragons', Chelidae: 'Side-necked turtles',
  Cheloniidae: 'Sea turtles', Colubridae: 'Colubrid snakes', Gekkonidae: 'House geckos', Pythonidae: 'Pythons',
  Diplodactylidae: 'Velvet geckos', Varanidae: 'Monitors', Carphodactylidae: 'Leaf-tailed geckos',
  Pygopodidae: 'Legless lizards', Bufonidae: 'Toads', Typhlopidae: 'Blind snakes', Dermochelyidae: 'Leatherback turtle',
  Emydidae: 'Pond turtles'
};
const SORTS = [['az', 'A to Z'], ['season', 'Active this month'], ['rare', 'Rarest first'], ['common', 'Most recorded'], ['family', 'Family and genus']];
const genus = (sp) => sp.scientificName.split(' ')[0];

const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Extra filters, combined with AND. Lucas asked for group, active tonight
// and "as many other relevant filters" (19 Dec 2026).
const FILTERS = [
  ['active', 'Active now'], ['targets', 'My targets'], ['life', 'On my life list'],
  ['notseen', 'Not seen'], ['spots', 'In my spots'], ['threatened', 'Threatened']
];

/**
 * Life list from walk logs and iNaturalist: every species found (heard or
 * seen), with the first date and whether it has ever been seen. iNat
 * observations count as seen. Species outside our list are kept as extras
 * (key inat-<taxon id>) so the count matches iNaturalist.
 * @param {object[]} logs  walk logs
 * @param {object[]} inatRows  from inatLifeRows()
 */
export function lifeList(logs, inatRows = []) {
  const out = new Map();
  const ordered = [...logs].sort((a, b) => a.date.localeCompare(b.date));
  for (const log of ordered) {
    for (const f of log.found || []) {
      const cur = out.get(f.speciesId);
      if (!cur) out.set(f.speciesId, { first: log.date, spotId: log.spotId, placeName: log.place?.name, seen: f.how === 'seen', walks: 1, inat: 0, firstFrom: 'walk' });
      else { cur.walks += 1; if (f.how === 'seen') cur.seen = true; }
    }
  }
  for (const r of inatRows) {
    const key = r.id || `inat-${r.taxonId}`;
    const cur = out.get(key);
    if (cur) {
      cur.inat = r.count;
      cur.seen = true;
      if (r.first < cur.first) { cur.first = r.first; cur.firstFrom = 'inat'; }
    } else {
      out.set(key, { first: r.first, seen: true, walks: 0, inat: r.count, firstFrom: 'inat', extra: !r.id, taxonId: r.taxonId, name: r.name, commonName: r.commonName });
    }
  }
  return out;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === null || v === undefined) continue;
    node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

/** Month strength 0 to 1 for each month: calling counts when we have them, else peak months. */
export function monthStrength(profile) {
  const counts = profile?.callingRecordsByMonth?.counts;
  if (counts?.length === 12) {
    const top = Math.max(...counts);
    return counts.map((c) => (top ? c / top : 0));
  }
  const peak = new Set(profile?.when?.peakMonths || []);
  return MONTHS.map((_, i) => (peak.has(i + 1) ? 1 : 0));
}

function monthStrip(strength, { large = false, current = null } = {}) {
  const known = strength.some((v) => v > 0);
  const strip = el('div', { class: `in-months${large ? ' large' : ''}`, role: 'img', 'aria-label': known ? `Active months: ${strength.map((v, i) => (v >= 0.5 ? MONTH_NAMES[i] : null)).filter(Boolean).join(', ')}` : 'Active months not known' });
  strength.forEach((v, i) => {
    const cell = el('i', { class: `${v >= 0.5 ? 'on' : v > 0.15 ? 'mid' : ''}${current === i ? ' now' : ''}` });
    if (large) cell.style.setProperty('--h', `${Math.max(8, Math.round(v * 100))}%`);
    strip.append(cell);
  });
  if (large) {
    const labels = el('div', { class: 'in-month-labels', 'aria-hidden': 'true' }, ...MONTHS.map((m, i) => el('span', { class: current === i ? 'now' : '' }, m)));
    return el('div', {}, strip, labels);
  }
  return strip;
}

// iNaturalist photos, fetched in batches of up to 30 taxa per request.
const photoCache = new Map(); // taxon id -> photo or null
async function loadPhotos(ids, fetcher = fetch) {
  const todo = ids.filter((id) => id && !photoCache.has(id));
  for (let i = 0; i < todo.length; i += 30) {
    const batch = todo.slice(i, i + 30);
    batch.forEach((id) => photoCache.set(id, null));
    try {
      const res = await fetcher(`https://api.inaturalist.org/v1/taxa?id=${batch.join(',')}&per_page=30`);
      const body = res.ok ? await res.json() : null;
      for (const t of body?.results || []) {
        const p = t.default_photo;
        if (p?.square_url) photoCache.set(t.id, { square: p.square_url, medium: p.medium_url || p.square_url, attribution: p.attribution || 'iNaturalist' });
      }
    } catch {
      // Offline or blocked: the coloured initial stays.
    }
  }
}

// Offline or blocked photo: fall back to the coloured initial.
function thumbImg(src, letter) {
  const img = el('img', { src, alt: '', loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => { const box = img.parentElement; if (box) box.textContent = letter; });
  return img;
}

function thumb(sp) {
  const photo = photoCache.get(sp.inatTaxonId);
  const box = el('span', { class: `in-thumb g-${sp.group}`, 'aria-hidden': 'true', 'data-taxon': sp.inatTaxonId || '' });
  if (photo) box.append(thumbImg(photo.square, sp.commonName[0]));
  else box.textContent = sp.commonName[0];
  return box;
}

/**
 * Mount the Intel tab.
 * @param {HTMLElement} root
 * @param {object} data
 * @param {{openSpot?: (id: string) => void, month?: number}} ctx  month is 0 to 11.
 */
export function renderIntel(root, data, ctx = {}) {
  const profiles = new Map((data['species-profiles'] || []).map((p) => [p.id, p]));
  // Escaped or released pets are hidden (Lucas, 19 Dec): no wild population here.
  const all = data.species.filter((sp) => !sp.escapee).sort((a, b) => a.commonName.localeCompare(b.commonName));
  const byId = new Map(all.map((s) => [s.id, s]));
  const nowMonth = ctx.month ?? new Date().getMonth();
  const spotsFor = new Map();
  for (const spot of data.spots) {
    for (const z of spot.zones) for (const t of z.targets) {
      if (!spotsFor.has(t.speciesId)) spotsFor.set(t.speciesId, new Map());
      spotsFor.get(t.speciesId).set(spot.id, spot);
    }
  }
  const state = { q: '', group: 'all', sort: 'az', open: null, listScroll: 0, pushed: false, filters: new Set() };
  let photosAsked = false;
  const spotName = (id) => data.spots.find((s) => s.id === id)?.name || id;

  // Targets are shared with the map's target picker through ctx when mounted
  // by main.js, so a star on either side shows on both.
  const getTargets = () => new Set(ctx.getTargets ? ctx.getTargets() : loadTargets());
  const setTargets = (ids) => (ctx.setTargets ? ctx.setTargets(ids) : saveTargets(ids));
  let targets = getTargets();
  const readLogs = () => {
    const local = readStore(ctx.storage || globalThis.localStorage, LOGS_KEY, []);
    const ids = new Set(local.map((l) => l.id)); // phone edits replace repo walks
    return [...repoWalksFor(data, ctx.storage || globalThis.localStorage).filter((l) => !ids.has(l.id)), ...local];
  };
  const byTaxon = new Map(data.species.filter((sp) => sp.inatTaxonId).map((sp) => [sp.inatTaxonId, sp.id]));
  const store = ctx.storage || globalThis.localStorage;
  const inatRows = () => inatLifeRows(cachedInatLife(store)?.observations, byTaxon);
  let life = lifeList(readLogs(), inatRows());
  // Refresh from iNaturalist in the background; redraw if anything changed.
  const syncInat = (force = false) => refreshInatLife({ store, force }).then((c) => {
    if (c && JSON.stringify(inatLifeRows(c.observations, byTaxon)) !== JSON.stringify(inatRows.last)) draw();
  });
  syncInat();
  inatRows.last = inatRows();
  const lifeWhere = (l) => (l.firstFrom === 'inat' ? 'iNaturalist' : l.placeName || spotName(l.spotId));
  const lifeCounts = (l) => [l.walks ? `${l.walks} walk${l.walks === 1 ? '' : 's'}` : null, l.inat ? `${l.inat} iNaturalist observation${l.inat === 1 ? '' : 's'}` : null].filter(Boolean).join(', ');

  function toggleTarget(id) {
    targets = getTargets();
    if (targets.has(id)) targets.delete(id); else targets.add(id);
    setTargets([...targets]);
  }

  function matches(sp) {
    if (state.group !== 'all' && sp.taxon !== state.group) return false;
    const f = state.filters;
    if (f.has('active') && monthStrength(profiles.get(sp.id))[nowMonth] < 0.5) return false;
    if (f.has('targets') && !targets.has(sp.id)) return false;
    if (f.has('life') && !life.has(sp.id)) return false;
    if (f.has('notseen') && life.get(sp.id)?.seen) return false; // heard-only still counts as not seen
    if (f.has('spots') && !spotsFor.has(sp.id)) return false;
    if (f.has('threatened') && !sp.threatened) return false;
    if (!state.q) return true;
    const q = state.q.toLowerCase();
    return sp.commonName.toLowerCase().includes(q) || sp.scientificName.toLowerCase().includes(q);
  }

  function sorted(list) {
    const byName = (a, b) => a.commonName.localeCompare(b.commonName);
    if (state.sort === 'season') {
      const score = (sp) => monthStrength(profiles.get(sp.id))[nowMonth];
      return [...list].sort((a, b) => score(b) - score(a) || byName(a, b));
    }
    if (state.sort === 'rare' || state.sort === 'common') {
      const n = (sp) => localCounts?.counts[sp.id] || 0;
      const dir = state.sort === 'rare' ? 1 : -1;
      return [...list].sort((a, b) => dir * (n(a) - n(b)) || byName(a, b));
    }
    if (state.sort === 'family') {
      return [...list].sort((a, b) => (a.family || '~').localeCompare(b.family || '~') || genus(a).localeCompare(genus(b)) || a.scientificName.localeCompare(b.scientificName));
    }
    return list;
  }

  // Rarity uses local iNaturalist record counts, fetched once a day.
  let localCounts = cachedLocalCounts(store);
  refreshLocalCounts(byTaxon, { store }).then((c) => {
    const changed = c && JSON.stringify(c.counts) !== JSON.stringify(localCounts?.counts);
    localCounts = c || localCounts;
    if (changed && (state.sort === 'rare' || state.sort === 'common') && listEl?.isConnected) fillList();
  });

  function row(sp) {
    const p = profiles.get(sp.id);
    const tags = [TAXON[sp.taxon] || sp.group, ACTIVITY[sp.activity]];
    const when = sp.group === 'dusk' ? 'dusk' : 'night';
    const notTarget = (p?.how?.methods || []).includes('not-a-field-target');
    if (notTarget) tags.push('not a target');
    const status = [targets.has(sp.id) ? 'your target' : null, life.has(sp.id) ? (life.get(sp.id).seen ? 'on your life list' : 'heard only') : null, sp.threatened ? 'threatened' : null].filter(Boolean);
    const btn = el('button', { type: 'button', class: 'in-row', 'data-species-id': sp.id, 'aria-label': `${sp.commonName}, ${tags.join(', ')}${status.length ? `, ${status.join(', ')}` : ''}. Open overview.` },
      thumb(sp),
      el('span', { class: 'in-row-body' },
        el('span', { class: 'in-row-top' },
          el('span', { class: 'name' }, sp.commonName),
          targets.has(sp.id) ? el('span', { class: 'in-star', title: 'Target' }, '\u2605') : null,
          life.has(sp.id) ? el('span', { class: `in-life${life.get(sp.id).seen ? '' : ' heard'}` }, life.get(sp.id).seen ? 'Seen' : 'Heard') : null,
          sp.threatened ? el('span', { class: 'in-flag' }, 'Threatened') : null),
        el('span', { class: 'meta in-sci' }, sp.scientificName),
        el('span', { class: 'in-row-tags' },
          el('span', { class: `in-when ${when}` }, when === 'dusk' ? 'Dusk' : 'Night'),
          notTarget ? el('span', { class: 'in-when nt' }, 'Not a target') : null,
          el('span', { class: 'meta' }, tags.slice(0, 2).join(' · ')),
          (state.sort === 'rare' || state.sort === 'common') && localCounts ? el('span', { class: 'meta in-recs' }, `${localCounts.counts[sp.id] || 0} local records`) : null),
        monthStrip(monthStrength(p), { current: nowMonth })));
    btn.addEventListener('click', () => open(sp.id));
    return el('li', {}, btn);
  }

  let listEl = null;
  let countEl = null;
  function fillList() {
    const shown = sorted(all.filter(matches));
    countEl.textContent = `${shown.length} of ${all.length} species`;
    const rows = [];
    let fam = null;
    for (const sp of shown) {
      if (state.sort === 'family' && sp.family !== fam) {
        fam = sp.family;
        rows.push(el('li', { class: 'in-fam label' }, `${FAMILY_NAME[fam] || fam || 'Family not set'}`, el('span', {}, ` ${fam || ''}`)));
      }
      rows.push(row(sp));
    }
    const why = state.q ? `No species match "${state.q}"` : 'No species match these filters';
    const empty = el('li', { class: 'card empty muted' }, `${why}.`);
    if (state.filters.size || state.group !== 'all') {
      const clear = el('button', { type: 'button', class: 'linkish' }, 'Clear filters');
      clear.addEventListener('click', () => { state.filters.clear(); state.group = 'all'; draw(); });
      empty.append(' ', clear);
    }
    listEl.replaceChildren(...(shown.length ? rows : [empty]));
    if (!photosAsked) {
      photosAsked = true;
      loadPhotos(all.map((s) => s.inatTaxonId)).then(() => {
        root.querySelectorAll('.in-thumb[data-taxon]').forEach((t) => {
          const photo = photoCache.get(Number(t.dataset.taxon));
          if (photo && !t.querySelector('img')) { const letter = t.textContent; t.textContent = ''; t.append(thumbImg(photo.square, letter)); }
        });
      });
    }
  }

  function listView() {
    const search = el('input', { type: 'search', class: 'in-search', placeholder: 'Search species', 'aria-label': 'Search species', autocomplete: 'off', value: state.q });
    search.addEventListener('input', () => { state.q = search.value.trim(); fillList(); });
    const groups = el('div', { class: 'in-groups', role: 'group', 'aria-label': 'Animal group' });
    for (const [id, label] of GROUPS) {
      const b = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(state.group === id) }, label);
      b.addEventListener('click', () => {
        state.group = id;
        groups.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        fillList();
      });
      groups.append(b);
    }
    const sortSel = el('select', { class: 'q-sort', 'aria-label': 'Sort species by' },
      ...SORTS.map(([id, label]) => el('option', { value: id, selected: state.sort === id }, id === 'season' ? `Active in ${MONTH_NAMES[nowMonth]}` : label)));
    const sortNote = el('p', { class: 'meta in-sortnote' });
    const note = () => {
      sortNote.textContent = state.sort === 'rare' || state.sort === 'common'
        ? `By ${LOCAL_COUNTS_SOURCE}${localCounts ? '' : ' (loading, needs a connection)'}. Record counts reflect where people look as much as how rare a species is.`
        : state.sort === 'family' ? 'Grouped by family (iNaturalist taxonomy), then genus.' : '';
      sortNote.hidden = !sortNote.textContent;
    };
    note();
    sortSel.addEventListener('change', () => { state.sort = sortSel.value; note(); fillList(); });
    const sort = el('label', { class: 'q-sortbar in-sortbar' }, el('span', {}, 'Sort by'), sortSel);
    const filters = el('div', { class: 'in-groups in-filters', role: 'group', 'aria-label': 'Filters' });
    for (const [id, label] of FILTERS) {
      const b = el('button', { type: 'button', class: 'chip', 'data-filter': id, 'aria-pressed': String(state.filters.has(id)) }, label);
      b.addEventListener('click', () => {
        if (state.filters.has(id)) state.filters.delete(id); else state.filters.add(id);
        if (id === 'life') state.filters.delete('notseen');
        if (id === 'notseen') state.filters.delete('life');
        filters.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(state.filters.has(x.dataset.filter))));
        fillList();
      });
      filters.append(b);
    }
    const seenCount = [...life.values()].filter((l) => l.seen).length;
    const lifeBtn = el('button', { type: 'button', class: 'in-lifecount', 'aria-label': `Life list: ${life.size} species found, ${seenCount} seen. Show them.` },
      el('b', {}, String(life.size)), el('span', {}, 'life list'));
    lifeBtn.addEventListener('click', () => {
      const sheet = root.closest('.sheet');
      state.listScroll = sheet?.scrollTop || 0;
      state.lifeView = true;
      draw();
      if (sheet) sheet.scrollTop = 0;
      root.querySelector('h2')?.focus({ preventScroll: true });
    });
    countEl = el('span', { class: 'meta', role: 'status' });
    listEl = el('ul', { class: 'in-list' });
    fillList();
    return [
      el('div', { class: 'in-top' }, el('div', {}, el('h2', {}, 'Intel'), countEl), lifeBtn),
      meCard(),
      search, groups, filters, sort, sortNote,
      listEl,
      el('p', { class: 'meta in-foot' }, 'Life list counts species from your walk logs, heard or seen, plus your iNaturalist observations (set your username under Personalise). Bars show the months each species is most often recorded, from the sources in its overview. Photos from iNaturalist, credited on each overview.')
    ];
  }

  // Personalise: this phone's iNaturalist username, saved on the phone only,
  // so anyone Lucas sends the app to gets their own life list.
  function meCard() {
    const user = getInatUser(store);
    if (state.meOpen === undefined) state.meOpen = !user;
    const card = el('details', { class: 'card in-me', open: state.meOpen });
    card.addEventListener('toggle', () => { state.meOpen = card.open; });
    const summary = el('summary', {},
      el('span', { class: 'label' }, 'Personalise'),
      el('span', { class: 'meta in-me-who' }, user ? `iNaturalist: @${user}` : 'Add your iNaturalist username'));
    const input = el('input', { type: 'text', class: 'in-search in-me-input', id: 'in-me-user', name: 'inat-user', value: user, placeholder: 'e.g. yourname', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'done' });
    const save = el('button', { type: 'submit', class: 'btn pri' }, user ? 'Change' : 'Save');
    const status = el('p', { class: 'meta in-me-status', role: 'status' });
    const form = el('form', { class: 'in-me-form' },
      el('label', { class: 'meta', for: 'in-me-user' }, 'iNaturalist username'),
      el('div', { class: 'in-me-row' }, input, save));
    const changed = () => { state.meOpen = true; ctx.onUserChange?.(); draw(); };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const typed = input.value.trim();
      if (!typed) { status.textContent = 'Type a username first.'; return; }
      const login = cleanInatLogin(typed);
      if (!login) { status.textContent = 'That does not look like an iNaturalist username (letters, numbers, - and _ only).'; return; }
      save.disabled = true;
      status.textContent = 'Checking with iNaturalist...';
      const found = await lookupInatUser(login);
      save.disabled = false;
      if (!found.ok && found.reason === 'missing') { status.textContent = `No iNaturalist user called "${login}".`; return; }
      const saved = found.ok ? found.login : login;
      setInatUser(saved, store);
      state.meNote = found.ok
        ? `Saved. Loading @${saved}'s reptiles and frogs.`
        : `Saved @${saved}. Could not reach iNaturalist to check it, so the life list fills in once you are online.`;
      changed();
      syncInat(true).then(() => { state.meNote = `Life list now uses @${saved}.`; if (!state.open && !state.lifeView) draw(); });
    });
    const parts = [summary, form];
    if (state.meNote) { status.textContent = state.meNote; state.meNote = ''; }
    parts.push(status);
    if (user) {
      const remove = el('button', { type: 'button', class: 'linkish' }, 'Remove username');
      remove.addEventListener('click', () => { setInatUser('', store); state.meNote = 'Removed. The life list now only uses walks logged on this phone.'; changed(); });
      parts.push(el('p', { class: 'meta' }, el('a', { href: `https://www.inaturalist.org/people/${encodeURIComponent(user)}`, target: '_blank', rel: 'noopener' }, 'Open profile'), ' \u00b7 ', remove));
    }
    parts.push(el('p', { class: 'meta' }, 'Saved on this phone only. Your public reptile and frog observations on iNaturalist fill your life list (species and date only). No account or password needed.'));
    card.append(...parts);
    return card;
  }

  function section(title, ...body) {
    const content = body.filter(Boolean);
    if (!content.length) return null;
    return el('section', { class: 'card tile in-sec' }, el('h3', { class: 'label' }, title), ...content);
  }
  const para = (text) => (text ? el('p', {}, text) : null);

  function detailView(id) {
    const sp = byId.get(id);
    const p = profiles.get(id) || {};
    const photo = photoCache.get(sp.inatTaxonId);
    const back = el('button', { type: 'button', class: 'in-back', 'aria-label': 'Back to all species' }, '‹ All species');
    back.addEventListener('click', () => {
      if (state.pushed) { history.back(); return; }
      history.replaceState(null, '', location.pathname + location.search);
      state.open = null;
      draw({ focus: true });
    });
    const hero = photo
      ? el('figure', { class: 'in-hero' }, el('img', { src: photo.medium, alt: `${sp.commonName}`, decoding: 'async' }), el('figcaption', {}, `Photo: ${photo.attribution}, via iNaturalist`))
      : el('div', { class: `in-hero none g-${sp.group}`, 'aria-hidden': 'true' }, el('span', {}, sp.commonName[0]));
    const facts = el('div', { class: 'in-facts' });
    const fact = (value, label) => value && facts.append(el('div', {}, el('b', {}, value), el('span', {}, label)));
    fact(p.identification?.size?.replace(/^About /, ''), 'size');
    fact({ nocturnal: 'Night', crepuscular: 'Dusk', diurnal: 'Day' }[sp.activity], sp.activity === 'diurnal' ? 'dusk group only' : 'active');
    fact(p.triggers?.rain ? 'Rain' : null, p.triggers?.rain);
    fact(TAXON[sp.taxon], sp.group === 'dusk' ? 'dusk group' : `${sp.group} group`);
    const strength = monthStrength(p);
    const months = strength.some((v) => v > 0)
      ? section(p.callingRecordsByMonth ? 'Calling records by month' : 'Peak months', monthStrip(strength, { large: true, current: nowMonth }),
        el('p', { class: 'meta' }, p.callingRecordsByMonth ? `${p.callingRecordsByMonth.region}. Raw counts from the source, not a probability.` : 'Months with the most local records.'))
      : null;
    const spots = [...(spotsFor.get(id)?.values() || [])];
    const spotList = spots.length ? el('ul', { class: 'in-spots' }, ...spots.map((s) => {
      const b = el('button', { type: 'button', class: 'linkish' }, s.name);
      b.addEventListener('click', () => ctx.openSpot?.(s.id));
      return el('li', {}, b);
    })) : null;
    const look = (p.identification?.lookAlikes || []).length
      ? el('ul', { class: 'in-look' }, ...p.identification.lookAlikes.map((l) => el('li', {}, el('b', {}, l.name), ` ${l.howToTell}`)))
      : null;
    const methods = (p.how?.methods || []).length ? el('div', { class: 'in-tags' }, ...p.how.methods.map((m) => el('span', { class: 'chip' }, METHOD[m] || m))) : null;
    const zones = (p.where?.zones || []).length ? el('div', { class: 'in-tags' }, ...p.where.zones.map((z) => el('span', { class: 'chip' }, el('i', { class: 'sw', style: `background: var(--zone-${z})` }), ZONE[z] || z))) : null;
    const sources = el('ul', { class: 'in-sources' }, ...(p.sources || sp.sources || []).map((s) => el('li', {}, el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title), el('span', { class: 'meta' }, ` checked ${s.checked}`))));
    const isTarget = targets.has(id);
    const targetBtn = el('button', { type: 'button', class: `btn ${isTarget ? 'pri' : 'ghost'} in-target`, 'aria-pressed': String(isTarget) }, isTarget ? '\u2605 Target' : '\u2606 Make it a target');
    targetBtn.addEventListener('click', () => { toggleTarget(id); draw(); });
    const found = life.get(id);
    const lifeLine = el('p', { class: `in-lifeline${found ? ' on' : ''}` }, found
      ? `On your life list: first ${found.seen ? 'found' : 'heard'} ${new Date(`${found.first}T12:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' })}${found.firstFrom === 'inat' ? ' (iNaturalist)' : ` at ${lifeWhere(found)}`}${found.seen ? '' : ' (heard only so far)'}. ${lifeCounts(found)}.`
      : 'Not on your life list yet.');
    const inat = sp.inatTaxonId ? el('a', { class: 'btn', href: `https://www.inaturalist.org/taxa/${sp.inatTaxonId}`, target: '_blank', rel: 'noopener' }, 'See on iNaturalist') : null;
    return [
      back,
      hero,
      el('div', { class: 'in-title' },
        el('h2', { tabindex: '-1' }, sp.commonName),
        el('div', { class: 'meta' }, el('i', {}, sp.scientificName), sp.threatened ? ' · Threatened' : '')),
      el('div', { class: 'in-actions' }, targetBtn),
      lifeLine,
      para(p.summary) && el('p', { class: 'in-summary' }, p.summary),
      facts.childElementCount ? facts : null,
      months,
      section('How to find it', methods, para(p.how?.text)),
      section('When', para(p.when?.text), p.when?.timeOfDay ? para(p.when.timeOfDay) : null),
      section('Weather triggers', para(p.triggers?.text), p.triggers?.basis && p.triggers.basis !== 'species' ? el('p', { class: 'meta' }, p.triggers.basis === 'group' ? 'Based on evidence for the wider group, not this species.' : 'Based on a related species.') : null),
      section('Where', zones, para(p.where?.text), p.where?.microhabitat ? el('p', { class: 'meta' }, `Microhabitat: ${p.where.microhabitat}`) : null),
      section('Identification', para(p.identification?.features), look ? el('div', { class: 'label in-sub' }, 'Look-alikes') : null, look),
      section('Call', para(p.call)),
      section('Diet', para(p.diet)),
      section('Conservation', para(p.conservation), sp.threatened ? el('p', { class: 'meta' }, 'Locations are shown at area level only. Look, never handle or disturb.') : null),
      section('Spots where it is a target', spotList),
      section('Notes', para(p.notes || sp.notes)),
      section('Sources', sources),
      inat
    ];
  }

  // Full life list: every species found on a walk, newest first.
  function lifeView() {
    const back = el('button', { type: 'button', class: 'in-back', 'aria-label': 'Back to all species' }, '\u2039 All species');
    back.addEventListener('click', () => { state.lifeView = false; draw({ focus: true }); });
    const order = state.lifeSort || 'recent';
    const nameOf = ([id, l]) => byId.get(id)?.commonName || l.commonName || id;
    const entries = [...life.entries()].filter(([id, l]) => byId.has(id) || l.extra);
    entries.sort(order === 'az'
      ? (a, b) => nameOf(a).localeCompare(nameOf(b))
      : (a, b) => b[1].first.localeCompare(a[1].first) || nameOf(a).localeCompare(nameOf(b)));
    const sort = el('div', { class: 'seg', role: 'group', 'aria-label': 'Sort life list' });
    for (const [id, label] of [['recent', 'Newest first'], ['az', 'A to Z']]) {
      const b = el('button', { type: 'button', 'aria-pressed': String(order === id) }, label);
      b.addEventListener('click', () => { state.lifeSort = id; draw(); });
      sort.append(b);
    }
    const seen = entries.filter(([, l]) => l.seen).length;
    const fmt = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
    const list = el('ul', { class: 'in-list in-lifelist' }, ...entries.map(([id, l]) => {
      const sp = byId.get(id);
      const name = nameOf([id, l]);
      const body = el('span', { class: 'in-row-body' },
        el('span', { class: 'in-row-top' }, el('span', { class: 'name' }, name),
          el('span', { class: `in-life${l.seen ? '' : ' heard'}` }, l.seen ? 'Seen' : 'Heard'),
          l.inat ? el('span', { class: 'in-when nt' }, 'iNat') : null),
        el('span', { class: 'meta in-sci' }, sp?.scientificName || l.name || ''),
        el('span', { class: 'meta' }, `First ${fmt(l.first)}, ${lifeWhere(l)}`),
        el('span', { class: 'meta' }, lifeCounts(l) + (l.extra ? '. Not in the local species list.' : '')));
      if (l.extra) {
        return el('li', {}, el('a', { class: 'in-row', href: `https://www.inaturalist.org/taxa/${l.taxonId}`, target: '_blank', rel: 'noopener', 'data-inat-taxon': l.taxonId },
          el('span', { class: 'in-thumb g-snakes', 'aria-hidden': 'true' }, name[0]), body));
      }
      const b = el('button', { type: 'button', class: 'in-row', 'data-species-id': id, 'aria-label': `${name}, ${l.seen ? 'seen' : 'heard only'}, first ${fmt(l.first)}, ${lifeWhere(l)}. Open overview.` }, thumb(sp), body);
      b.addEventListener('click', () => open(id));
      return el('li', {}, b);
    }));
    return [
      back,
      el('div', { class: 'in-top' }, el('div', {}, el('h2', { tabindex: '-1' }, 'Life list'), el('span', { class: 'meta' }, `${entries.length} species: ${seen} seen, ${entries.length - seen} heard only`))),
      el('div', { class: 'in-sort' }, sort),
      entries.length ? list : el('div', { class: 'card empty muted' }, 'Nothing yet. Species you log on a walk, heard or seen, land here.'),
      el('p', { class: 'meta in-foot' }, getInatUser(store)
        ? `Includes @${getInatUser(store)}'s reptile and frog observations on iNaturalist, refreshed twice a day. Only the species and date are used.`
        : 'Add your iNaturalist username under Personalise on the Intel page to include your iNaturalist observations.')
    ];
  }

  function draw({ focus = false } = {}) {
    targets = getTargets();
    inatRows.last = inatRows();
    life = lifeList(readLogs(), inatRows.last);
    const sheet = root.closest('.sheet');
    if (state.open && byId.has(state.open)) {
      root.replaceChildren(...detailView(state.open).filter(Boolean));
      if (sheet) sheet.scrollTop = 0;
      if (focus) root.querySelector('h2')?.focus({ preventScroll: true });
    } else if (state.lifeView) {
      root.replaceChildren(...lifeView());
      if (focus) root.querySelector('h2')?.focus({ preventScroll: true });
    } else {
      root.replaceChildren(...listView());
      if (sheet && focus) sheet.scrollTop = state.listScroll;
    }
  }

  function open(id) {
    const sheet = root.closest('.sheet');
    state.listScroll = sheet?.scrollTop || 0;
    state.open = id;
    history.pushState({ species: id }, '', `#species=${id}`);
    state.pushed = true;
    loadPhotos([byId.get(id)?.inatTaxonId]).then(() => { if (state.open === id) draw(); });
    draw({ focus: true });
  }

  window.addEventListener('popstate', () => {
    const m = location.hash.match(/^#species=([a-z0-9-]+)$/);
    const next = m && byId.has(m[1]) ? m[1] : null;
    if (next === state.open) return;
    state.open = next;
    if (!next) state.pushed = false;
    draw({ focus: true });
  });

  const deep = location.hash.match(/^#species=([a-z0-9-]+)$/);
  if (deep && byId.has(deep[1])) state.open = deep[1];
  draw();
  return { open, isOpen: () => !!state.open, refresh: () => draw() };
}
