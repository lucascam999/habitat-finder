// Intel tab (layout A, field guide list, built overnight 19 Dec 2026 from
// mockups/log-intel/intel-a.png; Lucas can swap to B or C in the morning).
//
// A searchable, filterable list of every species in data/species.json with
// its active months, and a full overview from data/species-profiles.json on
// tap. Photos come from iNaturalist with their licence and observer shown;
// without a network the app falls back to a coloured initial.

const GROUPS = [['all', 'All'], ['frogs', 'Frogs'], ['snakes', 'Snakes'], ['geckos', 'Geckos'], ['dusk', 'Dusk']];
const TAXON = { frog: 'Frog', snake: 'Snake', lizard: 'Lizard', turtle: 'Turtle' };
const ACTIVITY = { nocturnal: 'nocturnal', crepuscular: 'dusk and dawn', diurnal: 'by day, dusk only' };
const METHOD = {
  'spotlight-walk': 'Spotlight walk', listen: 'Listen', 'dusk-scan': 'Dusk scan', 'road-cruise': 'Road cruise',
  'creek-search': 'Creek search', 'rock-wall': 'Rock wall scan', 'not-a-field-target': 'Not a field target'
};
const ZONE = { 'wet-forest-gully': 'Wet forest / gully', 'woodland-ridge': 'Woodland / ridge', 'heath-rock': 'Heath and rock', 'wetland-creek': 'Wetland / creek' };
const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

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

function thumb(sp) {
  const photo = photoCache.get(sp.inatTaxonId);
  const box = el('span', { class: `in-thumb g-${sp.group}`, 'aria-hidden': 'true', 'data-taxon': sp.inatTaxonId || '' });
  if (photo) box.append(el('img', { src: photo.square, alt: '', loading: 'lazy', decoding: 'async' }));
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
  const all = [...data.species].sort((a, b) => a.commonName.localeCompare(b.commonName));
  const byId = new Map(all.map((s) => [s.id, s]));
  const nowMonth = ctx.month ?? new Date().getMonth();
  const spotsFor = new Map();
  for (const spot of data.spots) {
    for (const z of spot.zones) for (const t of z.targets) {
      if (!spotsFor.has(t.speciesId)) spotsFor.set(t.speciesId, new Map());
      spotsFor.get(t.speciesId).set(spot.id, spot);
    }
  }
  const state = { q: '', group: 'all', sort: 'az', open: null, listScroll: 0, pushed: false };
  let photosAsked = false;

  function matches(sp) {
    if (state.group !== 'all' && sp.group !== state.group) return false;
    if (!state.q) return true;
    const q = state.q.toLowerCase();
    return sp.commonName.toLowerCase().includes(q) || sp.scientificName.toLowerCase().includes(q);
  }

  function sorted(list) {
    if (state.sort !== 'season') return list;
    const score = (sp) => monthStrength(profiles.get(sp.id))[nowMonth];
    return [...list].sort((a, b) => score(b) - score(a) || a.commonName.localeCompare(b.commonName));
  }

  function row(sp) {
    const p = profiles.get(sp.id);
    const tags = [TAXON[sp.taxon] || sp.group, ACTIVITY[sp.activity]];
    const btn = el('button', { type: 'button', class: 'in-row', 'data-species-id': sp.id, 'aria-label': `${sp.commonName}, ${tags.join(', ')}${sp.threatened ? ', threatened' : ''}. Open overview.` },
      thumb(sp),
      el('span', { class: 'in-row-body' },
        el('span', { class: 'in-row-top' }, el('span', { class: 'name' }, sp.commonName), sp.threatened ? el('span', { class: 'in-flag' }, 'Threatened') : null),
        el('span', { class: 'meta' }, tags.join(' · ')),
        monthStrip(monthStrength(p), { current: nowMonth })));
    btn.addEventListener('click', () => open(sp.id));
    return el('li', {}, btn);
  }

  let listEl = null;
  let countEl = null;
  function fillList() {
    const shown = sorted(all.filter(matches));
    countEl.textContent = `${shown.length} of ${all.length} species`;
    listEl.replaceChildren(...(shown.length ? shown.map(row) : [el('li', { class: 'card empty muted' }, `No species match "${state.q}".`)]));
    if (!photosAsked) {
      photosAsked = true;
      loadPhotos(all.map((s) => s.inatTaxonId)).then(() => {
        root.querySelectorAll('.in-thumb[data-taxon]').forEach((t) => {
          const photo = photoCache.get(Number(t.dataset.taxon));
          if (photo && !t.querySelector('img')) { t.textContent = ''; t.append(el('img', { src: photo.square, alt: '', loading: 'lazy', decoding: 'async' })); }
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
    const sort = el('div', { class: 'seg', role: 'group', 'aria-label': 'Sort' });
    for (const [id, label] of [['az', 'A to Z'], ['season', `Active in ${MONTH_NAMES[nowMonth]}`]]) {
      const b = el('button', { type: 'button', 'aria-pressed': String(state.sort === id) }, label);
      b.addEventListener('click', () => {
        state.sort = id;
        sort.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        fillList();
      });
      sort.append(b);
    }
    countEl = el('span', { class: 'meta', role: 'status' });
    listEl = el('ul', { class: 'in-list' });
    fillList();
    return [
      el('div', { class: 'in-top' }, el('h2', {}, 'Intel'), countEl),
      search, groups, el('div', { class: 'in-sort' }, sort),
      listEl,
      el('p', { class: 'meta in-foot' }, 'Bars show the months each species is most often recorded, from the sources in its overview. Photos from iNaturalist, credited on each overview.')
    ];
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
    const inat = sp.inatTaxonId ? el('a', { class: 'btn', href: `https://www.inaturalist.org/taxa/${sp.inatTaxonId}`, target: '_blank', rel: 'noopener' }, 'See on iNaturalist') : null;
    return [
      back,
      hero,
      el('div', { class: 'in-title' },
        el('h2', { tabindex: '-1' }, sp.commonName),
        el('div', { class: 'meta' }, el('i', {}, sp.scientificName), sp.threatened ? ' · Threatened' : '')),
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

  function draw({ focus = false } = {}) {
    const sheet = root.closest('.sheet');
    if (state.open && byId.has(state.open)) {
      root.replaceChildren(...detailView(state.open).filter(Boolean));
      if (sheet) sheet.scrollTop = 0;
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
  return { open, isOpen: () => !!state.open };
}
