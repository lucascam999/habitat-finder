// Explore tab (Lucas, 27 Dec 2026): trip plans by time, a photo list of
// regions worth a trip, the same regions as a season calendar, and a page for
// each trip and region. The walks are
// the app's own checked spots, found by where they are.
import * as L from '../vendor/leaflet/leaflet.esm.js';
import { MONTHS, REACHES, SEASONS, SORTS, bestMonths, dotsAt, noticesFor, placeOf, placesIn, reachOf, seasonOf, sortRegions, spotsByRegion } from './explore-core.js';
import { buildRegionIndex, regionsNear, samePlace, searchRegions } from './explore-search.js';
import { KIND_CHOICES, kindOf } from './animals.js';
import { kmBetween } from './data.js';
import { savedMark, speciesWords, targetMark } from './marks.js';
import { creditLine, keepTrying } from './photo-credit.js';
import { photoUrl } from './species-photos.js';
import { roadInNote } from './road-in.js';
import { goLevel } from './scoring/go.js';
import { pct } from './scoring/view.js';
import { matchesMode } from './spot-filter.js';
import { loadTargets } from './targets.js';
import { BASIS, datesLabel, nightLabel, openWalks, PICKS, splitFinds, tripsToShow, timeOfYear } from './trips-core.js';

/** Walks, or cruises, listed on a region page before the fold. */
const SHOWN = 8;
/** Animals a trip page lists before the fold: those not found near the start point, and those that are. */
const DIFFERENT = 8;
const SAME = 4;
/** A tap's click comes just after the finger lifts: wait this long before drawing over it. */
const TAP_MS = 350;
const PHOTOS = 'data/explore';
const VIEWS = [['trips', 'Trips'], ['regions', 'Regions'], ['calendar', 'Calendar']];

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
 *   near: () => { ids: Set<string>|null, words: string } (species within the search distance, and "30 km of home"),
 *   today: () => string, trips: () => Promise<object|null>,
 *   findPlace: (name: string) => Promise<{ places: object[], note: string|null }>,
 *   bring?: (spots: object[]) => Promise|null (loads what is not here yet, src/areas.js),
 *   openSpot: (id: string) => void, openSpecies: (id: string) => void, scroller: HTMLElement, place?: object }} ctx
 */
export function renderExplore(root, data, ctx) {
  const regions = (data['explore-regions'] || []).filter((r) => r.season && r.counts);
  const found = spotsByRegion(regions, data.spots);
  const species = new Map(data.species.map((s) => [s.id, s]));
  const photosOf = new Map((data['species-photos'] || []).map((p) => [p.id, p.photos]));
  const kept = ctx.place || {};
  const state = {
    view: VIEWS.some(([id]) => id === kept.view) ? kept.view : 'trips',
    place: placesIn(regions).includes(kept.place) ? kept.place : 'All',
    sort: SORTS.some(([id]) => id === kept.sort) ? kept.sort : 'season',
    reach: REACHES.some(([id]) => id === kept.reach) ? kept.reach : 'any', // how far, on Trips
    query: typeof kept.query === 'string' ? kept.query : '', // the search on Regions
    region: regions.some((r) => r.id === kept.region) ? kept.region : null,
    kind: KIND_CHOICES.some(([id]) => id === kept.kind) ? kept.kind : 'all', // the animals listed on a trip
    time: typeof kept.time === 'string' ? kept.time : null, // the time picked on Trips
    trip: typeof kept.trip === 'string' ? kept.trip : null // the time of the trip open, with its region
  };
  let chipsAt = 0;
  let plans; // undefined until asked for, null when they can't be had
  let asked = null;
  const more = new Set(); // times showing every trip
  const page = () => (state.region ? `${state.region} ${state.trip ?? ''}` : null);
  // Where each page was scrolled to, so coming back lands on the same region or walk.
  const tops = new Map();
  let map = null;
  ctx.scroller.addEventListener('scroll', () => {
    if (document.body.dataset.view === 'explore') tops.set(page(), ctx.scroller.scrollTop);
  }, { passive: true });

  // A finger on the screen: the page is never redrawn under it, or the tap would land on nothing.
  let held = false;
  let lifted = 0;
  addEventListener('pointerdown', () => { held = true; }, { capture: true, passive: true });
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { held = false; lifted = Date.now(); }, { capture: true, passive: true });
  const handsOff = async () => { while (held || Date.now() - lifted < TAP_MS) await new Promise((done) => { setTimeout(done, TAP_MS / 3); }); };

  // A spot its area turned out not to have (an old copy on the phone) is not listed.
  const open = (region) => { const here = new Set(data.spots); return found.get(region.id).filter((s) => here.has(s) && ctx.closures().get(s.id)?.status !== 'closed'); };
  const walksText = (spots) => {
    const walks = spots.filter((s) => matchesMode(s, 'walk')).length;
    const drives = spots.length - walks;
    return [walks ? count(walks, 'walk') : null, drives ? count(drives, 'night cruise') : null].filter(Boolean).join(', ');
  };
  const kmText = (region) => `${Math.round(ctx.kmTo(region.centre))} km away`;
  // The same count as a start point's (src/species-range.js); the records alone where it isn't there.
  const possible = (region) => data.speciesCounts?.regions.get(region.id) ?? region.counts.total;
  const possibleText = (region) => `${count(possible(region), 'species', 'species')} possible`;
  const names = (region) => region.notable.map((id) => species.get(id)?.commonName).filter(Boolean).join(', ');

  function picture(photo, attrs = {}) {
    return keepTrying(el('img', { src: `${PHOTOS}/${photo.file}`, alt: photo.caption, loading: 'lazy', decoding: 'async', ...attrs }));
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

  function photoCard({ region, reason }) {
    const now = seasonOf(region.season[ctx.month()]);
    const spots = open(region);
    return button({ class: 'ex-card', 'data-region': region.id }, () => show(region.id),
      el('span', { class: 'ex-pic' }, picture(region.photos[0]), el('small', { class: 'ex-credit' }, region.photos[0].by)),
      el('span', { class: 'ex-body' },
        el('span', { class: 'ex-top' }, el('b', {}, region.name), el('span', { class: `ex-now go-${now.go}` }, now.now)),
        el('span', { class: 'ex-sub' }, `${placeOf(region)}, ${kmText(region)}`),
        el('span', { class: 'ex-nums' }, el('b', {}, possibleText(region)), ` \u00b7 ${walksText(spots)}`),
        el('span', { class: 'ex-look' }, names(region)),
        reason ? el('span', { class: 'ex-reason' }, el('b', {}, 'Matches: '), reason) : null));
  }
  function calendarRow({ region }) {
    return button({ class: 'ex-row', 'data-region': region.id }, () => show(region.id),
      el('span', { class: 'ex-top' }, el('b', {}, region.name), el('span', { class: 'ex-sub' }, possibleText(region))),
      strip(region));
  }

  function drawList() {
    const pick = (key, value) => () => { state[key] = value; drawList(); };
    const views = el('div', { class: 'seg ex-views', role: 'group', 'aria-label': 'Show as' },
      ...VIEWS.map(([id, label]) => button({ 'data-explore-view': id, 'aria-pressed': String(state.view === id) }, pick('view', id), label)));
    const places = el('div', { class: 'ex-places', role: 'group', 'aria-label': 'State or country' },
      ...['All', ...placesIn(regions)].map((p) => button({ class: 'chip', 'data-place': p, 'aria-pressed': String(state.place === p) }, pick('place', p), p)));
    const top = (lead) => [el('h2', {}, 'Explore'), el('p', { class: 'ex-lead' }, lead), views];
    if (state.view === 'trips') {
      root.replaceChildren(...top('Trips worth planning, from this week to about two months ahead.'), ...tripCards());
      return;
    }
    const lead = 'Regions worth a trip, with checked walks and cruises to do when you get there.';
    const results = el('div');
    if (state.view === 'regions') {
      root.replaceChildren(...top(lead), searchBox(() => drawResults(results)), places, results);
      drawResults(results);
      return;
    }
    // With several states on, the calendar reads best a state at a time.
    const rows = rowsFor(regions.map((region) => ({ region })));
    const groups = state.place === 'All' ? placesIn(rows.map((r) => r.region)) : [null];
    root.replaceChildren(...top(lead), places, bar(rows, drawList),
      seasonKey(), el('div', { class: 'ex-months' }, monthLetters()),
      el('div', { class: 'ex-calendar' }, ...groups.flatMap((g) => [
        ...(groups.length > 1 ? [el('h3', { class: 'ex-group' }, g)] : []),
        ...rows.filter((r) => g === null || placeOf(r.region) === g).map(calendarRow)
      ])),
      rows.length ? el('p', { class: 'meta' }, SEASON_NOTE) : el('div', { class: 'card empty muted' }, 'No regions here yet.'));
  }

  /** The regions that can be visited in the state picked, in the order picked. */
  function rowsFor(list, place = state.place) {
    return sortRegions(list.filter(({ region }) => (place === 'All' || placeOf(region) === place) && open(region).length)
      .map((row) => ({ ...row, km: ctx.kmTo(row.region.centre) })), state.sort, ctx.month(), possible);
  }
  function bar(rows, redraw) {
    const sort = choice({ 'aria-label': 'Sort regions', id: 'explore-sort' }, SORTS, state.sort, (id) => { state.sort = id; redraw(); });
    return el('div', { class: 'ex-bar' }, el('span', { class: 'muted', role: 'status' }, count(rows.length, 'region')), sort);
  }
  /** A drop-down that keeps the focus after the page is drawn again. */
  function choice(attrs, options, value, onPick) {
    const select = el('select', attrs, ...options.map(([id, label]) => el('option', { value: id, ...(id === value ? { selected: '' } : {}) }, label)));
    select.addEventListener('change', () => { onPick(select.value); document.getElementById(attrs.id)?.focus({ preventScroll: true }); });
    return select;
  }

  let index = null; // made at the first search
  let town = null; // the last town looked up: { query, place, note }
  let waiting = 0;
  function searchBox(redraw) {
    const input = el('input', { type: 'search', class: 'in-search ex-search', placeholder: 'Search a town, animal, park or state', 'aria-label': 'Search regions', autocomplete: 'off', enterkeyhint: 'search' });
    input.value = state.query;
    input.addEventListener('input', () => { state.query = input.value; redraw(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    return input;
  }
  /** Regions for what was typed. A town we hold no name for is looked up on the map service, once typing stops. */
  function searchHits(query, redraw) {
    index ??= buildRegionIndex(regions, found, data);
    const { hits, sure } = searchRegions(index, query);
    clearTimeout(waiting);
    if (sure || query.length < 3) return { hits };
    if (town?.query !== query) {
      waiting = setTimeout(async () => {
        const { places, note } = await ctx.findPlace(query).catch(() => ({ places: [], note: null }));
        if (state.query.trim() !== query) return;
        town = { query, place: places[0] ?? null, note };
        redraw();
      }, 400);
      return { hits, looking: true };
    }
    const { place, note } = town;
    // A half-typed town counts only when nothing else fits it.
    if (!place || ((hits.length || note) && !samePlace(place, query))) return { hits, note: hits.length ? null : note };
    const near = regionsNear(regions, place);
    const reason = `near ${place.name}`;
    return { hits: [...near.map((region) => ({ region, rank: -2, reason })), ...hits.filter((h) => !near.includes(h.region))] };
  }
  /** Only this part is drawn again while typing, so the keyboard stays up. */
  function drawResults(box) {
    const again = () => { if (box.isConnected) drawResults(box); };
    const query = state.query.trim();
    const { hits, looking, note } = query ? searchHits(query, again) : { hits: regions.map((region) => ({ region })) };
    // The closest matches first, each kind of match in the order picked.
    const inOrder = (rows) => (query ? rows.sort((a, b) => a.rank - b.rank) : rows);
    const rows = inOrder(rowsFor(hits));
    const elsewhere = rows.length ? 0 : rowsFor(hits, 'All').length;
    box.replaceChildren(bar(rows, again), el('div', { class: 'ex-list' }, ...rows.map(photoCard)),
      ...(rows.length ? [] : [el('div', { class: 'card empty muted' },
        looking ? 'Looking for that place.' : elsewhere ? `Nothing in ${state.place} matches.` : query ? note || 'No region matches. Try a nearby town, an animal or a state.' : 'No regions here yet.',
        elsewhere ? button({ class: 'link ex-elsewhere' }, () => { state.place = 'All'; drawList(); }, `Show ${count(elsewhere, 'region')} in other places`) : null)]));
  }

  function speciesRow(id) {
    const sp = species.get(id);
    if (!sp) return null;
    const photo = photosOf.get(id)?.[0];
    return button({ class: 'ex-species', 'data-species': id }, () => ctx.openSpecies(id),
      photo ? el('img', { src: photoUrl(photo, 'small'), alt: '', loading: 'lazy', title: photo.by }) : el('span', { class: 'ex-nophoto' }),
      el('span', {}, ...[targetMark(id)].filter(Boolean), el('b', {}, sp.commonName), el('i', {}, sp.scientificName)));
  }
  function spotRow(spot) {
    const way = matchesMode(spot, 'walk') ? `${spot.difficulty.distanceKm} km walk, ${spot.difficulty.level}` : 'Night cruise';
    return button({ class: 'ex-spot', 'data-explore-spot': spot.id }, () => ctx.openSpot(spot.id),
      el('b', {}, ...[savedMark(spot.id)].filter(Boolean), spot.name),
      el('span', {}, [spot.suburb, way, speciesWords(spot.id)].filter(Boolean).join(' \u00b7 ')));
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
          .bindTooltip(s.name).addTo(map);
      }
      const here = map;
      here.on('click', (e) => {
        const at = here.mouseEventToContainerPoint(e.originalEvent);
        const near = dotsAt(at, spots.map((s) => ({ spot: s, ...here.latLngToContainerPoint([s.location.lat, s.location.lng]) })));
        if (near.length === 1) ctx.openSpot(near[0].id);
        else if (near.length) {
          here.eachLayer((l) => l.closeTooltip?.());
          L.popup({ className: 'ex-pick', maxHeight: 170, minWidth: 180, maxWidth: 260 }).setLatLng([near[0].location.lat, near[0].location.lng])
            .setContent(el('div', { role: 'group', 'aria-label': 'Spots here' }, ...near.map(spotRow))).openOn(here);
        }
      });
    });
  }

  /** What a trip's nights look like, in the app's words: a forecast is judged like any night, a time of year by the region's own calendar. */
  const verdict = (region, time, trip) => {
    if (time.basis === 'usual') return timeOfYear(region.season, trip.nights[0]);
    const go = goLevel(trip.pct);
    return { word: go.word, go: go.level };
  };
  const tripDates = (time, trip) => (time.basis === 'usual' ? `Around ${datesLabel(trip.nights[0], trip.nights.at(-1), { weekday: false })}` : datesLabel(trip.nights[0], trip.nights.at(-1)));
  const chance = (p) => `${pct(p)}%`;
  /** The finds worth naming: the likeliest target, then what the region is known for. */
  function headline(region, trip) {
    const targets = new Set(loadTargets());
    const known = new Set(region.notable);
    const pick = (test) => trip.species.filter(([id, p]) => test(id) && pct(p) >= 1 && species.has(id));
    const target = pick((id) => targets.has(id));
    const other = pick((id) => known.has(id) && !targets.has(id));
    return [...target.slice(0, other.length ? 1 : 2), ...other].slice(0, 2);
  }
  const byId = new Map(regions.map((r) => [r.id, r]));
  const wanted = (region) => (state.place === 'All' || placeOf(region) === state.place)
    && (state.reach === 'any' || reachOf(region, ctx.kmTo(region.centre)) === state.reach);
  const shownTimes = () => tripsToShow(plans, {
    today: ctx.today(),
    keep: (id) => byId.has(id) && wanted(byId.get(id)) && open(byId.get(id)).length > 0,
    kmApart: (a, b) => kmBetween(byId.get(a).centre, byId.get(b).centre)
  });

  /** Layout A (Lucas, 28 Dec 2026): pick a time along the top, then a few big cards for it. */
  function tripCards() {
    if (plans === undefined) {
      // Asked for once, and only when Explore is opened.
      if (document.body.dataset.view === 'explore') asked ??= ctx.trips().then((file) => { plans = file; if ((state.view === 'trips' && !state.region) || state.trip) draw(); });
      return [el('div', { class: 'card empty muted', role: 'status' }, 'Getting the trip plans.')];
    }
    if (!plans) return [el('div', { class: 'card empty muted' }, 'The trip plans could not be loaded. Try again with a signal.')];
    const filters = el('div', { class: 'ex-filters' },
      choice({ id: 'trips-reach', 'aria-label': 'How far' }, REACHES, state.reach, (id) => { state.reach = id; drawList(); }),
      choice({ id: 'trips-place', 'aria-label': 'State or country' }, [['All', 'All states'], ...placesIn(regions).map((p) => [p, p])], state.place, (id) => { state.place = id; drawList(); }));
    const times = shownTimes();
    const narrowed = state.reach !== 'any' || state.place !== 'All';
    if (!times.length) {
      return [filters, el('div', { class: 'card empty muted' }, narrowed ? 'No trips match.' : 'No trips in the next two months.',
        narrowed ? button({ class: 'link ex-elsewhere' }, () => { state.reach = 'any'; state.place = 'All'; drawList(); }, 'Show all trips') : null)];
    }
    const time = times.find((t) => t.id === state.time) ?? times[0];
    const chips = el('div', { class: 'ex-times', role: 'group', 'aria-label': 'When' }, ...times.map((t) => button({ class: 'chip', 'data-time': t.id, 'aria-pressed': String(t === time) }, () => {
      state.time = t.id;
      drawList();
      root.querySelector(`[data-time="${t.id}"]`)?.focus({ preventScroll: true });
    }, t.label)));
    chips.addEventListener('scroll', () => { chipsAt = chips.scrollLeft; }, { passive: true });
    // Back where the row was, with the chosen time in sight.
    requestAnimationFrame(() => {
      chips.scrollLeft = chipsAt;
      const on = chips.querySelector('[aria-pressed="true"]');
      if (on && (on.offsetLeft < chips.scrollLeft || on.offsetLeft + on.offsetWidth > chips.scrollLeft + chips.clientWidth)) chips.scrollLeft = on.offsetLeft - 40;
    });
    const all = more.has(time.id);
    // With few places left, naming each only once would leave a time looking empty.
    const first = narrowed ? PICKS : time.picks || PICKS;
    return [filters, chips,
      el('p', { class: 'meta ex-basis' }, `${datesLabel(time.from, time.to, { weekday: false })}. ${BASIS[time.basis]}`),
      el('div', { class: 'ex-list' }, ...time.trips.slice(0, all ? undefined : first).map((trip) => tripCard(time, trip))),
      ...(time.trips.length > first ? [button({ class: 'link ex-more-trips', 'aria-expanded': String(all) }, () => { if (all) more.delete(time.id); else more.add(time.id); drawList(); root.querySelector('.ex-more-trips')?.focus({ preventScroll: true }); }, all ? 'Show fewer' : `Show ${count(time.trips.length - first, 'more place')}`)] : [])];
  }
  function tripCard(time, trip) {
    const region = byId.get(trip.region);
    const v = verdict(region, time, trip);
    const finds = headline(region, trip);
    const photo = region.photos[0];
    return button({ class: 'ex-card ex-trip', 'data-trip': region.id }, () => show(region.id, { trip: time.id }),
      el('span', { class: 'ex-pic' }, picture(photo), el('small', { class: 'ex-credit' }, photo.by)),
      el('span', { class: 'ex-body' },
        el('span', { class: 'ex-top' }, el('b', {}, region.name), el('span', { class: `ex-now go-${v.go}` }, v.word)),
        el('span', { class: 'ex-nums' }, el('b', {}, tripDates(time, trip))),
        el('span', { class: 'ex-sub' }, `${kmText(region)}, ${count(trip.nights.length, 'night')}, ${possibleText(region)}`),
        finds.length ? el('span', { class: 'ex-finds' }, ...finds.map(([id, p]) => el('span', {}, ...[targetMark(id)].filter(Boolean), `${species.get(id).commonName} ${chance(p)}`))) : null));
  }

  /** Why these nights: the weather behind the plan and the moon, in plain words. */
  function whyThen(time, trip) {
    const w = trip.weather;
    const moon = w.moon < 0.15 ? 'Dark nights, with little or no moon.' : w.moon > 0.55 ? 'A bright moon, which some geckos and snakes avoid.' : 'Some moonlight.';
    const lines = w.from === 'forecast'
      ? [`Evenings near ${w.evening}\u00b0C, with ${w.rain72 >= 1 ? `${w.rain72} mm of rain` : 'no real rain'} in the three days before.`, w.gust > 40 ? `Gusts up to ${w.gust} km/h are forecast, so expect one night to be too windy.` : null]
      : [`Evenings are usually near ${w.evening}\u00b0C. About ${Math.round(w.wet * 10) * 10}% of nights have had rain in the three days before.`, `Over the past ten years, ${Math.round((trip.suits ?? 0) * 20) * 5}% of nights around then suited the animals here.`];
    return [...lines, moon].filter(Boolean).join(' ');
  }

  /** What the trip could find: targets, then what the start point doesn't have, then what it does (Lucas, 1 Jan 2027). */
  function tripFinds(trip) {
    const all = trip.species.filter(([id, p]) => species.has(id) && pct(p) >= 1);
    const near = ctx.near();
    const ofKind = (id) => all.filter(([s]) => id === 'all' || species.get(s).taxon === kindOf(id).taxon);
    const kinds = KIND_CHOICES.filter(([id]) => ofKind(id).length);
    const speciesChance = ([id, p]) => { const row = speciesRow(id); row.append(el('b', { class: 'ex-chance' }, chance(p))); return row; };
    const list = (rows) => el('div', { class: 'ex-species-list' }, ...rows.map(speciesChance));
    const part = (id, title, rows, first) => (rows.length ? [el('section', { 'data-finds': id }, el('h4', {}, title), list(rows.slice(0, first)),
      rows.length > first ? el('details', { class: 'ex-more' }, el('summary', {}, `${rows.length - first} more`), list(rows.slice(first))) : null)] : []);
    const lists = el('div');
    const chips = el('div', { class: 'ex-places', role: 'group', 'aria-label': 'Animals' }, ...kinds.map(([id, label]) => button({ class: 'chip', 'data-trip-kind': id }, () => { state.kind = id; fill(); }, label)));
    // Only the lists are drawn again, so the map and the page stay where they are.
    function fill() {
      // A kind picked on another trip may have nothing here.
      const kind = kinds.some(([id]) => id === state.kind) ? state.kind : 'all';
      for (const b of chips.children) b.setAttribute('aria-pressed', String(b.dataset.tripKind === kind));
      const { targets, different, same } = splitFinds(ofKind(kind), new Set(loadTargets()), near.ids);
      lists.replaceChildren(
        ...part('targets', 'Your targets', targets, targets.length),
        ...part('different', `Not found within ${near.words}`, different, DIFFERENT),
        ...part('same', near.ids ? `Also found within ${near.words}` : 'Everything else', same, near.ids ? SAME : DIFFERENT));
    }
    fill();
    return el('div', {}, kinds.length > 2 ? chips : null, lists);
  }

  function drawTrip(region, time, trip) {
    const spots = new Map(found.get(region.id).map((s) => [s.id, s]));
    const isOpen = (id) => spots.has(id) && ctx.closures().get(id)?.status !== 'closed';
    const { walks, days } = openWalks(trip, isOpen);
    const all = [...walks, ...days].map((id) => spots.get(id));
    const v = verdict(region, time, trip);
    const { shut, notices } = noticesFor(found.get(region.id), ctx.closures());
    const roads = all.map((s) => [s, roadInNote(s)]).filter(([, note]) => note);
    const mapBox = el('div', { class: 'ex-map', role: 'application', 'aria-label': `Map of this trip's walks in ${region.name}` });
    root.replaceChildren(
      button({ class: 'link ex-back', 'data-explore-back': '' }, () => close(), '\u2039 All trips'),
      el('h2', {}, region.name),
      el('p', { class: 'ex-lead' }, `${tripDates(time, trip)}. ${kmText(region)}, near ${listOf(region.towns)}.`),
      el('div', { class: 'ex-photos', tabindex: '0', role: 'group', 'aria-label': 'Photos' }, el('figure', {}, picture(region.photos[0]),
        el('figcaption', {}, region.photos[0].caption, creditLine(region.photos[0])))),
      el('h3', {}, 'Why then'),
      el('p', { class: 'ex-why' }, el('b', { class: `ex-now go-${v.go}` }, `${v.word}.`), ` ${whyThen(time, trip)}`),
      el('p', { class: 'meta' }, BASIS[time.basis]),
      el('h3', {}, 'Night by night'),
      el('div', { class: 'ex-spots' }, ...walks.map((id, i) => el('div', { class: 'ex-night' }, el('b', {}, time.basis === 'usual' ? `Night ${i + 1}` : nightLabel(trip.nights[i])), spotRow(spots.get(id))))),
      ...(days.length ? [el('h3', {}, 'By day'), el('div', { class: 'ex-spots' }, ...days.map((id) => spotRow(spots.get(id))))] : []),
      mapBox,
      el('h3', {}, 'Chance over the trip'),
      el('p', { class: 'meta' }, 'Estimates, for about 2 hours of looking on each walk.'),
      tripFinds(trip),
      el('h3', {}, 'Before you go'),
      el('p', {}, region.stay),
      ...(shut ? [el('p', { class: 'meta' }, `${count(shut, 'spot in this region is', 'spots in this region are')} closed and left out.`)] : []),
      el('ul', { class: 'ex-notices' }, ...roads.map(([s, note]) => el('li', {}, el('b', {}, s.name), ` ${note.title}`)),
        ...notices.map((a) => el('li', {}, el('b', {}, a.park), ' ', a.source?.url ? link(a.source.url, a.title) : a.title)),
        el('li', {}, 'Check closures and the forecast again just before you leave.')),
      button({ class: 'chip ex-about', 'data-about-region': '' }, () => show(region.id), `All walks in ${region.name}`),
      el('p', { class: 'meta' }, 'Weather: ', link('https://open-meteo.com/', 'Open-Meteo'), `, plans made ${datesLabel(plans.date, plans.date, { weekday: false }).split(' to ')[1]}.`));
    if (all.length) drawMap(mapBox, all);
  }

  /** Some regions have dozens: the first few, and the rest behind one tap. The map above shows them all. */
  function firstFew(list, what) {
    const top = list.length > SHOWN + 2 ? SHOWN : list.length;
    const rest = list.slice(top);
    return [el('div', { class: 'ex-spots' }, ...list.slice(0, top).map(spotRow)),
      ...(rest.length ? [el('details', { class: 'ex-more' }, el('summary', {}, `${rest.length} more ${what}`), el('div', { class: 'ex-spots' }, ...rest.map(spotRow)))] : [])];
  }

  function drawRegion(region) {
    const now = ctx.month();
    // Those that suit the most of the animals worth looking for come first.
    const suits = new Map(open(region).map((s) => [s, new Set(s.zones.flatMap((z) => z.targets).map((t) => t.speciesId).filter((id) => region.notable.includes(id))).size]));
    const spots = [...suits.keys()].sort((a, b) => suits.get(b) - suits.get(a) || a.name.localeCompare(b.name));
    const walks = spots.filter((s) => matchesMode(s, 'walk'));
    const drives = spots.filter((s) => !matchesMode(s, 'walk'));
    const { shut, notices } = noticesFor(found.get(region.id), ctx.closures());
    const { counts } = region;
    const stat = (n, label) => el('div', { class: 'card' }, el('div', { class: 'stat' }, String(n)), el('div', { class: 'meta' }, label));
    const mapBox = el('div', { class: 'ex-map', role: 'application', 'aria-label': `Map of walks and cruises in ${region.name}` });
    const rest = region.speciesFound.filter((id) => !region.notable.includes(id));
    root.replaceChildren(
      button({ class: 'link ex-back', 'data-explore-back': '' }, () => close(), state.view === 'trips' ? '\u2039 All trips' : '\u2039 All regions'),
      el('h2', {}, region.name),
      el('p', { class: 'ex-lead' }, `${placeOf(region)}, ${kmText(region)}. Near ${listOf(region.towns)}.`),
      el('div', { class: 'ex-photos', tabindex: '0', role: 'group', 'aria-label': 'Photos' }, ...region.photos.map((p) => el('figure', {}, picture(p),
        el('figcaption', {}, p.caption, creditLine(p))))),
      el('p', {}, region.summary),
      el('div', { class: 'ex-stats' }, stat(possible(region), 'species possible'), stat(walks.length, walks.length === 1 ? 'walk' : 'walks'), stat(drives.length, drives.length === 1 ? 'night cruise' : 'night cruises')),
      el('div', { class: 'meta' }, `${counts.total} on record: ${[count(counts.frogs, 'frog'), count(counts.lizards, 'lizard'), count(counts.snakes, 'snake'), counts.turtles ? count(counts.turtles, 'turtle') : null].filter(Boolean).join(', ')}.`),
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
      ...(walks.length > SHOWN + 2 ? [el('p', { class: 'meta' }, 'The ones that suit most of those animals are first.')] : []),
      ...firstFew(walks, 'walks'), ...firstFew(drives, 'night cruises'),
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
    if (region && state.trip) {
      if (plans === undefined) { root.replaceChildren(...tripCards()); return; }
      const time = plans?.times.find((t) => t.id === state.trip);
      const trip = time?.trips.find((t) => t.region === region.id);
      if (trip) { drawTrip(region, time, trip); fillIn(region); return; }
      state.trip = null; // that time has passed: the region itself is still worth opening
    }
    if (region) { drawRegion(region); fillIn(region); } else drawList();
  }
  /** What only a spot's own area knows (closure notices, walks shut): drawn again in place once it is here. */
  let asking = null;
  function fillIn(region) {
    const at = page();
    if (asking === at) return;
    const coming = ctx.bring?.(found.get(region.id));
    if (!coming) return;
    asking = at;
    const before = told(region);
    coming.then(async () => {
      asking = null;
      if (told(region) === before) return; // nothing new to show
      await handsOff();
      // A list of spots opened from the map stays until it is shut: drawing again would take it from under the finger.
      if (map && root.querySelector('.ex-pick')) await new Promise((done) => { map.once('popupclose', done); });
      if (page() === at && document.body.dataset.view === 'explore') redrawInPlace();
    });
  }
  /** Everything on a region or trip page that comes with its area. */
  const told = (region) => JSON.stringify([open(region).map((s) => [s.id, state.trip ? roadInNote(s) : null]), noticesFor(found.get(region.id), ctx.closures()).notices.map((a) => [a.park, a.title])]);
  /** Drawn again with the same folds open. */
  function redraw() {
    const folds = [...root.querySelectorAll('details.ex-more')].map((d) => d.open);
    draw();
    const now = [...root.querySelectorAll('details.ex-more')];
    if (now.length === folds.length) now.forEach((d, i) => { d.open = folds[i]; });
  }
  /** The same, and what is being looked at stays where it is on the screen. */
  function redrawInPlace() {
    const top = ctx.scroller.scrollTop;
    const { top: edge, bottom } = ctx.scroller.getBoundingClientRect();
    // Only what is on the screen: a walk's row before anything else, as that is what gets tapped. A row can go (its walk is shut), so the first still there is held.
    const marks = () => [...root.querySelectorAll('[data-explore-spot], [data-species], h2, h3, .ex-map')].filter((n) => n.offsetParent)
      .map((n) => ({ walk: 'exploreSpot' in n.dataset, key: n.dataset.exploreSpot ?? n.dataset.species ?? (n.matches('h2, h3') ? n.textContent : 'map'), y: n.getBoundingClientRect().top, end: n.getBoundingClientRect().bottom }));
    const seen = marks().filter((m) => m.end > edge && m.y < bottom).sort((a, b) => b.walk - a.walk);
    redraw();
    ctx.scroller.scrollTop = top;
    const now = new Map(marks().map((m) => [m.key, m.y]));
    const held = seen.find((m) => now.has(m.key));
    if (held) ctx.scroller.scrollTop += now.get(held.key) - held.y;
  }
  const land = () => { ctx.scroller.scrollTop = tops.get(page()) || 0; };

  /** Open a region. The address gets it too, so the phone's back button returns to the list. */
  function show(id, { push = true, trip = null } = {}) {
    if (!regions.some((r) => r.id === id)) return;
    state.region = id;
    state.trip = trip;
    tops.delete(page());
    const at = `#region=${id}${trip ? `&trip=${trip}` : ''}`;
    if (push && location.hash !== at) history.pushState(null, '', at);
    draw();
    land();
  }
  function close() {
    state.region = null;
    state.trip = null;
    if (location.hash.startsWith('#region=')) history.replaceState(null, '', location.pathname + location.search);
    draw();
    land();
  }
  const api = {
    show, close,
    isOpen: () => state.region !== null,
    /** The tab is on screen again: the start point, stars or closures may have changed. */
    refresh() { const top = tops.get(page()) || 0; redraw(); tops.set(page(), top); land(); },
    place: () => ({ ...state })
  };
  draw();
  return api;
}

const SEASON_NOTE = 'An estimate, from the months people record frogs, snakes and geckos in each region. It does not know this week\u2019s weather.';
/** "Nowra, Huskisson and Ulladulla" */
const listOf = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]);
