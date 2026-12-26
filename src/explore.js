// Explore tab (Lucas, 27 Dec 2026): a photo list of regions worth a trip, the
// same regions as a season calendar, and a page for each region. The walks are
// the app's own checked spots, found by where they are.
import * as L from '../vendor/leaflet/leaflet.esm.js';
import { MONTHS, SEASONS, SORTS, bestMonths, noticesFor, placeOf, placesIn, seasonOf, sortRegions, spotsByRegion } from './explore-core.js';
import { savedMark, targetMark } from './marks.js';
import { credit, photoUrl } from './species-photos.js';
import { matchesMode } from './spot-filter.js';

const PHOTOS = 'data/explore';

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids.filter((k) => k !== null));
  return node;
}
const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener' }, text);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const button = (attrs, onClick, ...kids) => {
  const b = el('button', { type: 'button', ...attrs }, ...kids);
  b.addEventListener('click', onClick);
  return b;
};

/**
 * @param {HTMLElement} root
 * @param {object} data  checked app data
 * @param {{ kmTo: (at: {lat: number, lng: number}) => number, month: () => number, closures: () => Map,
 *   openSpot: (id: string) => void, openSpecies: (id: string) => void, scroller: HTMLElement, place?: object }} ctx
 */
export function renderExplore(root, data, ctx) {
  const regions = (data['explore-regions'] || []).filter((r) => r.season && r.counts);
  const found = spotsByRegion(regions, data.spots);
  const species = new Map(data.species.map((s) => [s.id, s]));
  const photosOf = new Map((data['species-photos'] || []).map((p) => [p.id, p.photos]));
  const kept = ctx.place || {};
  const state = {
    view: kept.view === 'calendar' ? 'calendar' : 'photos',
    place: placesIn(regions).includes(kept.place) ? kept.place : 'All',
    sort: SORTS.some(([id]) => id === kept.sort) ? kept.sort : 'season',
    region: regions.some((r) => r.id === kept.region) ? kept.region : null
  };
  // Where each page was scrolled to, so coming back lands on the same region or walk.
  const tops = new Map();
  let map = null;
  ctx.scroller.addEventListener('scroll', () => {
    if (document.body.dataset.view === 'explore') tops.set(state.region, ctx.scroller.scrollTop);
  }, { passive: true });

  const open = (region) => found.get(region.id).filter((s) => ctx.closures().get(s.id)?.status !== 'closed');
  const walksText = (spots) => {
    const walks = spots.filter((s) => matchesMode(s, 'walk')).length;
    const drives = spots.length - walks;
    return [walks ? count(walks, 'walk') : null, drives ? count(drives, 'night cruise') : null].filter(Boolean).join(', ');
  };
  const kmText = (region) => `${Math.round(ctx.kmTo(region.centre))} km away`;
  const names = (region) => region.notable.map((id) => species.get(id)?.commonName).filter(Boolean).join(', ');

  function picture(photo, attrs = {}) {
    return el('img', { src: `${PHOTOS}/${photo.file}`, alt: photo.caption, loading: 'lazy', decoding: 'async', ...attrs });
  }

  /** Twelve month cells, this month outlined. The words carry the same meaning for screen readers. */
  function strip(region) {
    const now = ctx.month();
    return el('span', { class: 'ex-strip', role: 'img', 'aria-label': `Best ${bestMonths(region.season)}. ${seasonOf(region.season[now]).now}.` },
      ...region.season.map((v, i) => el('i', { class: `ex-m ex-${seasonOf(v).id}${i === now ? ' now' : ''}`, title: `${MONTHS[i]}: ${seasonOf(v).key.toLowerCase()}` })));
  }
  const monthLetters = () => el('span', { class: 'ex-letters', 'aria-hidden': 'true' },
    ...MONTHS.map((m, i) => el('b', { class: i === ctx.month() ? 'now' : '' }, m[0])));
  const seasonKey = () => el('div', { class: 'ex-key', 'aria-hidden': 'true' },
    ...SEASONS.map((s) => el('span', {}, el('i', { class: `ex-m ex-${s.id}` }), s.key)));

  function photoCard({ region }) {
    const now = seasonOf(region.season[ctx.month()]);
    const spots = open(region);
    return button({ class: 'ex-card', 'data-region': region.id }, () => show(region.id),
      el('span', { class: 'ex-pic' }, picture(region.photos[0]), el('small', { class: 'ex-credit' }, `${region.photos[0].by}, ${region.photos[0].licence}`)),
      el('span', { class: 'ex-body' },
        el('span', { class: 'ex-top' }, el('b', {}, region.name), el('span', { class: `ex-now go-${now.go}` }, now.now)),
        el('span', { class: 'ex-sub' }, `${placeOf(region)}, ${kmText(region)}`),
        el('span', { class: 'ex-nums' }, el('b', {}, count(region.counts.total, 'species', 'species')), ` \u00b7 ${walksText(spots)}`),
        el('span', { class: 'ex-look' }, names(region))));
  }
  function calendarRow({ region }) {
    return button({ class: 'ex-row', 'data-region': region.id }, () => show(region.id),
      el('span', { class: 'ex-top' }, el('b', {}, region.name), el('span', { class: 'ex-sub' }, count(region.counts.total, 'species', 'species'))),
      strip(region));
  }

  function drawList() {
    const pick = (key, value) => () => { state[key] = value; drawList(); };
    const views = el('div', { class: 'seg ex-views', role: 'group', 'aria-label': 'Show as' },
      ...[['photos', 'Photos'], ['calendar', 'Calendar']].map(([id, label]) => button({ 'data-explore-view': id, 'aria-pressed': String(state.view === id) }, pick('view', id), label)));
    const places = el('div', { class: 'ex-places', role: 'group', 'aria-label': 'State or country' },
      ...['All', ...placesIn(regions)].map((p) => button({ class: 'chip', 'data-place': p, 'aria-pressed': String(state.place === p) }, pick('place', p), p)));
    const sort = el('select', { 'aria-label': 'Sort regions', id: 'explore-sort' },
      ...SORTS.map(([id, label]) => el('option', { value: id, ...(state.sort === id ? { selected: '' } : {}) }, label)));
    sort.addEventListener('change', () => { state.sort = sort.value; drawList(); document.getElementById('explore-sort')?.focus(); });

    const rows = sortRegions(regions
      .filter((r) => (state.place === 'All' || placeOf(r) === state.place) && open(r).length)
      .map((region) => ({ region, km: ctx.kmTo(region.centre) })), state.sort, ctx.month());
    const calendar = state.view === 'calendar';
    // With several states on, the calendar reads best a state at a time.
    const groups = calendar && state.place === 'All' ? placesIn(rows.map((r) => r.region)) : [null];
    const list = groups.flatMap((g) => [
      groups.length > 1 ? el('h3', { class: 'ex-group' }, g) : null,
      ...rows.filter((r) => g === null || placeOf(r.region) === g).map(calendar ? calendarRow : photoCard)
    ]).filter(Boolean);
    root.replaceChildren(
      el('h2', {}, 'Explore'),
      el('p', { class: 'ex-lead' }, 'Regions worth a trip, with checked walks and cruises to do when you get there.'),
      views, places,
      el('div', { class: 'ex-bar' }, el('span', { class: 'muted' }, count(rows.length, 'region')), sort),
      ...(calendar ? [seasonKey(), el('div', { class: 'ex-months' }, monthLetters())] : []),
      el('div', { class: calendar ? 'ex-calendar' : 'ex-list' }, ...list),
      ...(rows.length ? [] : [el('div', { class: 'card empty muted' }, 'No regions here yet.')]),
      ...(calendar && rows.length ? [el('p', { class: 'meta' }, SEASON_NOTE)] : []));
  }

  function speciesRow(id) {
    const sp = species.get(id);
    if (!sp) return null;
    const photo = photosOf.get(id)?.[0];
    return button({ class: 'ex-species', 'data-species': id }, () => ctx.openSpecies(id),
      photo ? el('img', { src: photoUrl(photo, 'small'), alt: '', loading: 'lazy', title: credit(photo) }) : el('span', { class: 'ex-nophoto' }),
      el('span', {}, ...[targetMark(id)].filter(Boolean), el('b', {}, sp.commonName), el('i', {}, sp.scientificName)));
  }
  function spotRow(spot) {
    const way = matchesMode(spot, 'walk') ? `${spot.difficulty.distanceKm} km walk, ${spot.difficulty.level}` : 'Night cruise';
    return button({ class: 'ex-spot', 'data-explore-spot': spot.id }, () => ctx.openSpot(spot.id),
      el('b', {}, ...[savedMark(spot.id)].filter(Boolean), spot.name),
      el('span', {}, [spot.suburb, way].filter(Boolean).join(' \u00b7 ')));
  }
  function drawMap(box, spots) {
    // Leaflet needs the box on screen before it can size itself.
    requestAnimationFrame(() => {
      if (!box.isConnected || !box.clientWidth) return;
      map?.remove();
      // One finger scrolls the page, not the map: + and - zoom it.
      map = L.map(box, { scrollWheelZoom: false, dragging: !L.Browser.mobile, attributionControl: true });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 17, className: 'hf-plain-tiles', attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
      map.fitBounds(L.latLngBounds(spots.map((s) => [s.location.lat, s.location.lng])), { padding: [26, 26], maxZoom: 12 });
      for (const s of spots) {
        L.circleMarker([s.location.lat, s.location.lng], { renderer: L.svg(), radius: 9, weight: 2, className: `ex-dot${matchesMode(s, 'walk') ? '' : ' drive'}` })
          .bindTooltip(s.name).on('click', () => ctx.openSpot(s.id)).addTo(map);
      }
    });
  }

  function drawRegion(region) {
    const now = ctx.month();
    const spots = open(region).sort((a, b) => a.name.localeCompare(b.name));
    const walks = spots.filter((s) => matchesMode(s, 'walk'));
    const drives = spots.filter((s) => !matchesMode(s, 'walk'));
    const { shut, notices } = noticesFor(found.get(region.id), ctx.closures());
    const { counts } = region;
    const stat = (n, label) => el('div', { class: 'card' }, el('div', { class: 'stat' }, String(n)), el('div', { class: 'meta' }, label));
    const mapBox = el('div', { class: 'ex-map', role: 'application', 'aria-label': `Map of walks and cruises in ${region.name}` });
    const rest = region.speciesFound.filter((id) => !region.notable.includes(id));
    root.replaceChildren(
      button({ class: 'link ex-back', 'data-explore-back': '' }, () => close(), '\u2039 All regions'),
      el('h2', {}, region.name),
      el('p', { class: 'ex-lead' }, `${placeOf(region)}, ${kmText(region)}. Near ${listOf(region.towns)}.`),
      el('div', { class: 'ex-photos', tabindex: '0', role: 'group', 'aria-label': 'Photos' }, ...region.photos.map((p) => el('figure', {}, picture(p),
        el('figcaption', {}, p.caption, el('small', {}, link(p.page, `${p.by}, ${p.licence}`)))))),
      el('p', {}, region.summary),
      el('div', { class: 'ex-stats' }, stat(counts.total, 'species recorded'), stat(walks.length, walks.length === 1 ? 'walk' : 'walks'), stat(drives.length, drives.length === 1 ? 'night cruise' : 'night cruises')),
      el('div', { class: 'meta' }, `${[count(counts.frogs, 'frog'), count(counts.lizards, 'lizard'), count(counts.snakes, 'snake'), counts.turtles ? count(counts.turtles, 'turtle') : null].filter(Boolean).join(', ')}.`),
      el('h3', {}, 'When to go'),
      el('div', { class: 'ex-when' }, el('b', { class: `go-${seasonOf(region.season[now]).go} ex-now` }, seasonOf(region.season[now]).now), el('span', { class: 'muted' }, `Best ${bestMonths(region.season)}`)),
      strip(region), monthLetters(), el('p', { class: 'meta' }, SEASON_NOTE),
      el('h3', {}, 'Worth looking for'),
      el('div', { class: 'ex-species-list' }, ...region.notable.map(speciesRow).filter(Boolean)),
      ...(rest.length ? [el('details', { class: 'ex-more' }, el('summary', {}, `${rest.length} more recorded here`), el('div', { class: 'ex-species-list' }, ...rest.map(speciesRow).filter(Boolean)))] : []),
      ...(notices.length ? [el('h3', {}, 'Closures and notices'),
        ...(shut ? [el('p', { class: 'meta' }, `${count(shut, 'spot is', 'spots are')} closed and left out below.`)] : []),
        el('ul', { class: 'ex-notices' }, ...notices.map((a) => el('li', {}, el('b', {}, a.park), ' ', a.source?.url ? link(a.source.url, a.title) : a.title)))] : []),
      el('h3', {}, 'Walks and cruises'), mapBox,
      el('div', { class: 'ex-key ex-dots', 'aria-hidden': 'true' }, el('span', {}, el('i'), 'Walk'), ...(drives.length ? [el('span', {}, el('i', { class: 'drive' }), 'Night cruise')] : [])),
      el('div', { class: 'ex-spots' }, ...walks.map(spotRow), ...drives.map(spotRow)),
      el('h3', {}, 'Where to stay'), el('p', {}, region.stay),
      el('details', { class: 'ex-more' }, el('summary', {}, 'Sources'),
        el('ul', { class: 'ex-notices' }, ...region.sources.map((s) => el('li', {}, link(s.url, s.title), ` (checked ${s.checked})`)),
          el('li', {}, link(`https://www.inaturalist.org/observations?${new URLSearchParams({ lat: region.centre.lat, lng: region.centre.lng, radius: region.radiusKm, quality_grade: 'research', introduced: 'false', taxon_ids: '20978,26036', view: 'species' })}`, 'iNaturalist: frogs and reptiles recorded here'), ` (counted ${region.countsChecked})`))));
    if (spots.length) drawMap(mapBox, spots);
  }

  function draw() {
    map?.remove();
    map = null;
    const region = regions.find((r) => r.id === state.region);
    if (region) drawRegion(region); else drawList();
  }
  const land = () => { ctx.scroller.scrollTop = tops.get(state.region) || 0; };

  /** Open a region. The address gets it too, so the phone's back button returns to the list. */
  function show(id, { push = true } = {}) {
    if (!regions.some((r) => r.id === id)) return;
    tops.delete(id);
    state.region = id;
    if (push && location.hash !== `#region=${id}`) history.pushState(null, '', `#region=${id}`);
    draw();
    land();
  }
  function close() {
    state.region = null;
    if (location.hash.startsWith('#region=')) history.replaceState(null, '', location.pathname + location.search);
    draw();
    land();
  }
  draw();
  return {
    show, close,
    isOpen: () => state.region !== null,
    /** The tab is on screen again: the start point, stars or closures may have changed. */
    refresh() { const top = tops.get(state.region) || 0; draw(); tops.set(state.region, top); land(); },
    place: () => ({ ...state })
  };
}

const SEASON_NOTE = 'An estimate, from the months people record frogs, snakes and geckos in each region. It does not know this week\u2019s weather.';
/** "Nowra, Huskisson and Ulladulla" */
const listOf = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]);
