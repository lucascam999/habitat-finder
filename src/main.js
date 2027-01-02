import { appOpenedLink, inApp, onAppBack, onNoticeTapped, phoneNotices, setUpApp } from './native.js';
import { nightAlerts, tellPhone } from './night-alert.js';
import { onOpenedFile } from './open-file.js';
import { syncFrogid } from './frogid-profile.js';
import { withWalkStops } from './cruise-stops.js';
import { goFor, siteGo, GO_LEVELS } from './scoring/go.js';
import { siteRank } from './scoring/site.js';
import { goForTen, hundred } from './scoring/scale.js';
import { loadAll, dataDir, fetchJson, fetchLine, fetchLineBlob, fetchSmall } from './load.js';
import { NEW_URL, checkedWords, readNew, withNew } from './sightings.js';
import { createRouteLines, routeFile } from './route-lines.js';
import { PARK_SPECIES, loadParkSpecies } from './found-here.js';
import { localRecords } from './frogid-records.js';
import { kmBetween } from './data.js';
import { createScorer } from './scores.js';
import { LEARN_KEY } from './scoring/learn.js';
import { isLight, lastAreas } from './areas.js';
import { breather } from './breathe.js';
import { prefetchShared } from './scoring/forecast.js';
import { mountMap, BASEMAPS, prefetchHabitat } from './map.js';
import { LAYERS, readLayers, readStyle, saveLayers, saveStyle } from './own-map-style.js';
import { NEW_VERSION_MS, newerVersion, onReturn } from './away.js';
import { mountPull } from './pull.js';
import { mountMouse } from './mouse.js';
import { ROCK_COLOURS } from './rock.js';
import { addDays, dayText, localIso } from './sydney-time.js';
import { watchTheme } from './theme.js';
import { mountSplit } from './split.js';
import { START, RADIUS_MIN, RADIUS_MAX, snapRadius, DEFAULT_FILTER, useSpecies, useSaved, useWalked, targetFits, matchesMode, matchesTime, hasTarget, candidates, staysOpen, lateOn } from './spot-filter.js';
import { ACTIVE_KEY, LOGS_KEY, readStore } from './log-core.js';
import { getInatUser, isOwner, repoWalksFor } from './inat-life.js';
import { home, saveHome, savedHome, setUpPhone } from './home.js';
import { homeCard } from './home-ui.js';
import { startPhoneCopy } from './phone-copy.js';
import { howOpened, keepPlace, lastPlace, restoreScroll } from './reopen.js';
import { mountHelp } from './help.js';
import { walkGuard, watchBack } from './back.js';
import { toolFold } from './fold.js';
import { isHomeStart, matchAreas, nextDayStart, ownAreas, recentPlaces, rememberPlace, shortName } from './start-places.js';
import { spotsToSave } from './offline.js';
import { showWelcome } from './welcome.js';
import { placeLabel, searchPlaces } from './geocode.js';
import { describe, loadTargets, pickerRows, saveTargets, targetTime } from './targets.js';
import { FILTER_KINDS, KINDS, KIND_CHOICES, kindChance, kindOf, kindWho, newKind } from './animals.js';
import { isWide, onWide } from './wide.js';
import { EFFORT_TEXT, MODE_TEXT, animalsText, filtersText } from './filter-names.js';
import { spotView, pct as wholePct } from './scoring/view.js';
import { DAY_GROUP, onlyParts, partChance, PART_GROUPS, partOfGroup, partsOf, partVetoes } from './scoring/day.js';
import { localDate } from './scoring/live.js';
import { betterRating, dayRating, ratingWhy, SAFE_SHARE } from './scoring/day-rating.js';
import { whySpot } from './scoring/why.js';
import { pickNotable } from './scoring/notable.js';
import { whyList } from './why-card.js';
import { renderSpotDetail, defaultOption, markStop, ROUTE_COLOURS, speciesChanceList, closureNote, outsideParking } from './spot-detail.js';
import { closuresFor, trackingOf } from './closures.js';
import { mountOffline } from './offline-ui.js';
import { packedName } from './packed.js';
import { cruiseRoads } from './cruise.js';
import { createConfirm, createReports } from './confirm-ui.js';
import { createRecce, drawMyStops } from './recce-ui.js';
import { createMyStops } from './my-stops.js';
import { createSpotEdits } from './spot-edits.js';
import { editsCard } from './spot-edits-ui.js';
import { cruiseCard, showLoop } from './cruise-ui.js';
import { nightCard, shareNight } from './share.js';
import { renderLog } from './log.js';
import { createWalkMap } from './walk-map.js';
import { renderIntel } from './intel.js';
import { monthChances, parkNames } from './next-new.js';
import { renderMe } from './me.js';
import * as photoStore from './photo-store.js';
import { backupReady, createBackup, explain, watchBackup } from './backup.js';
import { accountCard, takeNewAccount } from './backup-ui.js';
import { readJoined } from './shared-core.js';
import { createSharing } from './sharing.js';
import { shareCard, takeJoinLink } from './sharing-ui.js';
import { mountSearch } from './search-page.js';
import { trackLoading } from './loading.js';
import { stateOf, warningsUrl } from './states.js';
import { loadSaved, spotNow, toggleSaved } from './saved.js';
import { renderExplore } from './explore.js';
import { readTrips, TRIPS_URL } from './trips-core.js';
import { speciesWithin } from './species-range.js';
import { placeKm, savedMark, setSpeciesCounts, speciesCountAt, targetIcon, targetMark } from './marks.js';
import { bestTimesCard } from './best-times.js';
import { NIGHTS, readKept, RECENTLY_URL, recentlyCard, recentNights, SCORED_KINDS } from './recently.js';
import { bestsFor, loadSpotBest } from './spot-best.js';
import { scoreBoxes } from './spot-scores.js';
import { bestShown, closeBest, openBest } from './best-screen.js';
import { chancesUrl, closeHow, howShown, howWent, openHow, REACH_KM, readChances } from './how-went.js';
import { closeYear, yearShown } from './year.js';
import { onSpeciesLink, sciName, setScientificNames, speciesLink, speciesLinks } from './species-link.js';
import { averageDay, averageRows } from './scoring/average-times.js';
import { runs, spanText } from './scoring/times.js';
import { chartSpecies, forecastCard, recordCounts } from './forecast-fit.js';
import { planDays, bestOutings, windowText, weatherLine, dayWords, dayLabel, ageWords, vetoesFor, vetoText } from './planner.js';

// Before anything reads or writes storage: is this phone new to the app?
const askWelcome = setUpPhone();

const TABS = ['map', 'tonight', 'plan', 'explore', 'me', 'intel'];
// Views without a tab button, opened from the header.
const VIEWS = [...TABS, 'spot'];

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) node.append(c);
  return node;
}

// How far the sheet is pulled up for each view.
// Lucas (21 Dec): the map is its own tab, so every other tab covers it fully.
const SHEET_STATE = { map: 'peek', tonight: 'full', plan: 'full', explore: 'full', me: 'full', intel: 'full', spot: 'site' };

function setSheet(state) {
  const sheet = document.getElementById('sheet');
  if (sheet) sheet.dataset.state = state;
}


// Left open past midnight, the app would keep calling yesterday "today".
// Opening the map, Today or Plan on a new day loads that day. Coming back after
// a long time away starts afresh too, for newer weather, sightings, closures and
// app version. A quick look at another app never does (Lucas, 28 Dec 2026), and
// from 5 minutes away only when a new version is out, on the same screen.
// Never from a spot page, Me or Intel, so a walk in progress is not interrupted.
const REOPEN_KEY = 'hf-reopen';
/** Something a reload would lose: a walk, a form, an open panel or half-typed words. */
const busy = () => Boolean(walkMap?.isOpen() || recce?.isOpen() || document.querySelector('#report, #spot-search, #tab-log .lg-field, .wk-panel, .target-panel:not([hidden]), .filter-panel:not([hidden]), #start-panel:not([hidden])') || document.activeElement?.closest?.('input, textarea, select'));
function newDay(view, longAway = false) {
  const old = longAway && navigator.onLine && !busy();
  if (!scorer || (scorer.date === localDate() && !old) || !['map', 'tonight', 'plan'].includes(view)) return false;
  try { sessionStorage.setItem(REOPEN_KEY, view); } catch { /* private mode */ }
  location.reload();
  return true;
}

// All the tabs share one scrolling page. Each keeps its own place on it, or Plan
// opened half way down after a scroll through Today (30 Dec 2026).
const tops = new Map();
function keepTop() {
  const view = document.body.dataset.view;
  if (view && !['map', 'spot'].includes(view)) tops.set(view, document.getElementById('sheet').scrollTop);
}
function backToTop(name) {
  if (name === 'explore') return; // keeps a place for each of its pages
  const go = () => { document.getElementById('sheet').scrollTop = tops.get(name) || 0; };
  go();
  // A wheel or key still gliding when the tab was tapped carries on for a frame.
  requestAnimationFrame(() => { if (document.body.dataset.view === name) go(); });
}

function showTab(name) {
  if (newDay(name)) return;
  if (name !== document.body.dataset.view) keepTop();
  if (name !== 'spot' && document.body.dataset.view === 'spot') leaveSpot();
  if (name !== 'map') clearCruise?.();
  setSheet(SHEET_STATE[name] || 'half');
  document.body.dataset.view = name;
  if (name === 'intel') intelApi?.refresh?.();
  if (name === 'me') meApi?.refresh();
  if (name === 'plan') drawPlanner();
  // A region's address stays only while it is on screen, or behind a spot opened from it.
  if (!['explore', 'spot'].includes(name) && location.hash.startsWith('#region=')) history.replaceState(null, '', location.pathname + location.search);
  for (const v of VIEWS) {
    const section = document.getElementById(`tab-${v}`);
    if (section) section.hidden = v !== name;
    const btn = document.querySelector(`[data-tab="${v}"]`);
    if (btn) btn.setAttribute('aria-selected', String(v === name));
  }
  // After the switch: its map and place on the page need the tab on screen.
  if (name === 'explore') exploreApi?.refresh();
}

// A species opened from anywhere outside Intel, and where to go back to: the
// page, how far down it was, and which folds were open.
const TAB_WORD = { map: 'Map', tonight: 'Today', plan: 'Plan', explore: 'Explore', me: 'Me' };
let speciesFrom = null;
function openSpecies(id) {
  if (!intelApi) return;
  const tab = document.body.dataset.view;
  const best = bestShown(); // tapped on a spot's best potential score screen, which comes back with it
  const how = howShown(); // and so does How did we go?
  const year = yearShown();
  closeBest();
  closeHow();
  closeYear();
  if (tab !== 'intel') {
    speciesFrom = { tab, best, how, year, top: document.getElementById('sheet').scrollTop, folds: [...document.querySelectorAll(`#tab-${tab} details`)].map((d) => d.open), spotFrom: spotReturnTab, search: fromSearch, route: document.getElementById('tab-spot')?.dataset.route || undefined };
  }
  intelApi.open(id, tab === 'intel' ? null : tab === 'spot' ? appData?.spots.find((s) => s.id === openSpotId)?.name ?? 'Spot' : TAB_WORD[tab]);
  showTab('intel');
}
function backFromSpecies() {
  const { tab, top, folds, spotFrom, search, route, best, how, year } = speciesFrom;
  speciesFrom = null;
  const spotId = location.hash.match(/^#spot=([a-z0-9-]+)$/)?.[1];
  if (spotId) { openSpot(spotId, route); spotReturnTab = spotFrom; fromSearch = search; } else if (REGION_HASH.test(location.hash)) openRegionLink();
  else showTab(tab === 'spot' ? spotFrom : tab);
  // After Intel has put its own list back.
  setTimeout(() => {
    const now = [...document.querySelectorAll(`#tab-${tab} details`)];
    if (now.length === folds.length) now.forEach((d, i) => { d.open = folds[i]; });
    document.getElementById('sheet').scrollTop = top;
    if (best && openSpotId) showBest(openSpotId, best);
    if (how) showHow(how);
    if (year) { logApi?.showYear(year); checkBack(); }
  });
}

// Each tab renders inside its own try/catch so one failure cannot blank the others.
const ZONES = [
  ['wet-forest-gully', 'Wet forest / gully'],
  ['woodland-ridge', 'Woodland / ridge'],
  ['grassy-woodland', 'Grassy woodland / grassland'],
  ['mallee-woodland', 'Mallee / dry inland woodland'],
  ['saltbush-mulga', 'Saltbush / mulga'],
  ['spinifex', 'Spinifex'],
  ['heath-rock', 'Heath and rock'],
  ['wetland-creek', 'Wetland / creek']
];

// Which herp groups each zone suits, straight from the research file
// (data/habitat-zones.json). Always potential, never a guarantee.
const GROUP_WORDS = { frogs: 'frogs', snakes: 'night snakes', geckos: 'geckos', dusk: 'day reptiles' };
const LIKELIHOODS = ['likely', 'possible', 'occasional'];
function zoneResearch(data, id) {
  return (data['habitat-zones'] || []).find((z) => z.id === id) || null;
}
function suitsText(zone) {
  if (!zone?.potential) return '';
  return LIKELIHOODS.map((lv) => {
    const groups = Object.entries(zone.potential).filter(([, v]) => v.likelihood === lv).map(([g]) => GROUP_WORDS[g] || g);
    return groups.length ? `${lv[0].toUpperCase()}${lv.slice(1)}: ${groups.join(', ')}` : '';
  }).filter(Boolean).join('. ');
}
function rockType(data, id) {
  return (data['rock-types'] || []).find((r) => r.id === id) || null;
}
const GROUP_NAMES = { frogs: 'Frogs', snakes: 'Night snakes', geckos: 'Geckos', dusk: 'Day reptiles' };
// What the research says a rock type means for herps, one line per note.
function rockNotes(r) {
  if (!r) return [];
  if (!r.herps.length) return [el('small', { class: 'why' }, 'No herp research found tied to this rock type yet. Go by the habitat zone.')];
  return r.herps.map((h) => el('small', { class: 'why' }, `${GROUP_NAMES[h.group] || h.group}: ${h.text}${h.judgementCall ? ' (judgement call)' : ''}`));
}
const SWAMP_TEXT = 'Hanging swamp or soak: potential Giant Burrowing Frog breeding seep.';

function emptyCard(text) {
  return el('div', { class: 'card empty muted' }, text);
}

const TASK_MARK = { done: 'Done', active: 'Now', next: 'Next', todo: '' };

let mapCtl = null;
let hillsAsked = false; // a hills switch was just turned on, so say why nothing shows
// Today (the Tonight tab until 26 Dec 2026, id kept): the map's picked spots with their live chances. Lucas (19 Dec):
// the quick view is just the name, the overall chance and each group's
// chance. Tap a row to open the full overview as a drop-down; tap again to
// close it. Inside: the score-first blend (species in 2 hours, group tiles,
// most likely species, what is holding it back).
let tonightRoot = null;
let tonightData = null;
const TONIGHT_ROW = 'pills'; // Lucas chose pills, 19 Dec (or 'columns')

const taxonOf = (id) => speciesById.get(id)?.taxon;

// Day, night or all (Lucas, 26 Dec 2026). Day and night are separate outings
// with their own animals and scores; All shows the better one and says which.
// Once a day outing no longer fits before sunset, All is the night.
const partsNow = () => (scorer ? scorer.partsNow(currentFilter.time) : partsOf(currentFilter.time));
const nightOnly = (f = currentFilter) => (scorer ? scorer.partsNow(f.time) : partsOf(f.time)).every((p) => p === 'night');
const whenWord = (f) => (nightOnly(f) ? 'tonight' : 'today');
const siteAt = (id, km) => scorer.site(id, km, currentFilter.time);
const PART_WORD = { day: 'by day', night: 'after dark' };
/** A road open only by day has no night animals to offer when All is on. */
const scoreShown = (spot, score) => (spot.openHoursOnly && currentFilter.time !== 'night' ? onlyParts(score, 'day') : score);
const viewOf = (spot, score, site, species) => spotView(scoreShown(spot, score), species, { time: nightOnly() && site?.part !== 'day' ? 'night' : currentFilter.time, part: site?.part });
/** "/100", with day or night beside it while both are being compared. */
const outOfTen = (site) => el('small', {}, `/100${partsNow().length > 1 || (site.part === 'day' && currentFilter.time === 'all') ? ` ${site.part}` : ''}`);
const isRanked = () => /^ranked on to(day|night)/.test(rankingText);

/** A meter as long as its number, in the go colour (Lucas, 26 Dec: bar and number must agree). */
function goMeter(p, go) {
  return el('span', { class: `go-meter go-${go.level}`, title: `${go.word}: ${go.why}` }, el('i', { style: `width: ${wholePct(p)}%` }));
}
/**
 * The groups worth showing: one with no chance at all is left out while
 * another has some, so a walk by day is never marked down for the night.
 */
const groupsShown = (view) => (view.groups.some((g) => g.chance > 0) ? view.groups.filter((g) => g.chance > 0) : view.groups);
/** The other outing, when only that one is over a safety limit, said once in plain words. */
function otherUnsafe(spot, score, site) {
  if (!site || site.vetoed) return null;
  const other = partsNow().find((p) => p !== site.part);
  const vetoes = other && !(other === 'night' && spot.openHoursOnly) && matchesTime(spot, other) ? partVetoes(score, other) : [];
  return vetoes.length ? `${other === 'day' ? 'By day' : 'After dark'}: not safe, ${[...new Set(vetoes.map(vetoText))].join(', ')}.` : null;
}
// `night` is the scored spot's own night (row.score.night), so a gusty or
// vetoed spot is never coloured by the Sydney-wide night.
const goClass = (p, who, night) => `go-${goFor(p, who, night).level}`;
/** Straight-line km from the chosen start point, as every list shows it. */
const kmTo = (spot) => Math.round(kmBetween(currentFilter.origin || START, spot.location) * 10) / 10;
/**
 * What the current filter chases, for the headline number: one species, or
 * a kind of animal. Null when everything counts (the site score is shown).
 */
function focusOf(score, spot = scorer?.rows.get(score.spotId)?.spot) {
  const f = currentFilter;
  if (f.speciesId) return { name: speciesById.get(f.speciesId)?.commonName || f.speciesId, chance: targetChance(score, f.speciesId), best: targetChance(score, f.speciesId, 'bestDay'), who: { speciesId: f.speciesId }, part: targetTime(speciesById.get(f.speciesId)) };
  if (f.group === 'all') return null;
  // One kind of animal: the better of the outings on, by day or after dark.
  const kind = kindOf(f.group);
  const parts = spot ? scorer.partsFor(spot, f.time) : partsNow();
  const on = kindChance(score, kind, parts, taxonOf) ?? { part: parts.at(-1), chance: 0, best: 0, who: kindWho(kind, parts.at(-1)) };
  return { ...on, name: parts.length > 1 || on.part === 'day' ? `${f.group} ${PART_WORD[on.part]}` : f.group };
}
/**
 * What the filter chases as a score out of 10 against the best real nights for
 * it around the spot (src/scoring/scale.js), null without a reference.
 */
const focusTen = (focus, score) => {
  const spot = scorer?.rows.get(score.spotId)?.spot;
  return spot ? scorer.chanceTen(spot, focus.chance, { group: focus.who.table ?? focus.who.group, speciesId: focus.who.speciesId ?? null }) : null;
};
/** Its go word follows that score, so the two never disagree; the chance keeps its own number. */
const focusGo = (focus, score) => {
  const ten = focusTen(focus, score);
  return ten === null ? goFor(focus.chance, { ...focus.who, spotBest: focus.best }, score.night) : goForTen(ten, { unit: focus.part === 'day' ? 'day' : 'night' });
};
/** Score out of 100 for what the filter chases, with its chance beside it. */
const focusNumber = (focus, score) => {
  const ten = focusTen(focus, score);
  return ten === null ? [`${wholePct(focus.chance)}%`] : [String(hundred(ten)), el('small', {}, '/100'), el('small', { class: 'q-chance' }, ` ${wholePct(focus.chance)}% chance`)];
};
/** "Forecast as of" line: when the shared forecast and the records were fetched. */
function asOfLine() {
  const st = scorer.status();
  const t = st.forecastAsOf ? new Date(st.forecastAsOf).toLocaleTimeString('en-AU', { timeZone: 'Australia/Sydney', hour: 'numeric', minute: '2-digit' }) : null;
  const d = st.forecastAsOf ? new Date(st.forecastAsOf).toLocaleDateString('en-AU', { timeZone: 'Australia/Sydney', weekday: 'short', day: 'numeric', month: 'short' }) : null;
  const text = t ? `Forecast from ${st.forecastSource}${st.forecastNote ? ` (Open-Meteo could not be reached: ${st.forecastNote})` : ''} as of ${t}${st.forecastStale ? ` ${d}` : ''}, ${ageWords(Date.now() - Date.parse(st.forecastAsOf))}${st.forecastStale ? ' (the latest could not be loaded)' : ''}. Sightings as of ${st.recordsAsOf ? dayText(st.recordsAsOf) : 'today'}.` : 'No forecast loaded.';
  return el('div', { class: 'meta as-of', 'data-forecast-as-of': st.forecastAsOf ?? '' }, text);
}
/** Plan's short version: when the weather was last updated. */
function updatedLine() {
  const at = scorer.status().forecastAsOf;
  if (!at) return '';
  const t = new Date(at).toLocaleTimeString('en-AU', { timeZone: 'Australia/Sydney', hour: 'numeric', minute: '2-digit' });
  return el('div', { class: 'meta plan-updated', 'data-forecast-as-of': at }, `Weather updated ${t}, ${ageWords(Date.now() - Date.parse(at))}`);
}
/** Official warnings for the state being searched: that of the spot nearest the start point. */
const warningsPage = () => warningsUrl(nearestSpot()?.state);
const nearestSpot = () => (appData?.spots ?? []).reduce((a, s) => { const km = kmFrom(currentFilter.origin || START, s); return a && a.km <= km ? a : { km, state: s.state }; }, null);
/** An old or stand-in forecast says so at the top; otherwise its time sits under the list. */
const staleForecast = () => { const st = scorer.status(); return Boolean(st.forecastStale || st.forecastNote); };
/** Hours like "3pm to 9pm" from a sorted list of whole hours. */
const hourSpan = (hs) => { const clock = (h) => `${((h + 11) % 12) + 1}${h % 24 < 12 ? 'am' : 'pm'}`; return `${clock(hs[0])} to ${clock(hs.at(-1) + 1)}`; };
/** Safety first: storms in the forecast and the official warnings stay at the top. */
function warningsLine() {
  const { likely, possible } = scorer.stormHours(undefined, nightOnly() ? 15 : 6);
  const span = hourSpan;
  return el('div', { class: 'meta warnings-line' },
    likely.length ? el('b', { class: 'storm-note', 'data-storms': likely.join(',') }, ` Storms likely near some spots, ${span(likely)}. `)
      : possible.length ? el('span', { class: 'storm-note', 'data-storms-possible': possible.join(',') }, ` Storm possible near some spots, ${span(possible)} (1 of 3 forecasts). `) : '',
    el('a', { href: warningsPage(), target: '_blank', rel: 'noopener' }, 'Official BOM warnings'));
}
// A week's ratings ask how far every spot is a dozen times over: kept while the start point stays put.
let farFrom = { at: '', km: new Map() };
function kmFrom(origin, spot) {
  const at = `${origin.lat},${origin.lng}`;
  if (farFrom.at !== at) farFrom = { at, km: new Map() };
  if (!farFrom.km.has(spot)) farFrom.km.set(spot, kmBetween(origin, spot.location));
  return farFrom.km.get(spot);
}
/** Today and Plan show only what is inside the search distance (Lucas, 27 Dec 2026). */
const inRadius = (spot) => kmFrom(currentFilter.origin || START, spot) <= (currentFilter.radiusKm || 30);
// Spots come in by area (src/areas.js): the app starts with those in reach. Null with test fixtures, which come whole.
let areas = null;
const scoredAreas = new Set(); // those whose spots are scored too
/** Every area a search needs. Starred spots always count, wherever they are. */
const wantedAreas = (f = currentFilter) => (areas ? [...new Set([...areas.needed({ origin: f.origin || START, radiusKm: f.radiusKm || 30 }), ...areas.areasOf(loadSaved())])] : []);
async function joinAreas(ids) {
  const got = await areas.bring(ids);
  try { await scorer?.grow(); } catch (err) { console.warn('[habitat-finder] scores of the new spots', err); }
  if (scorer) for (const id of got) scoredAreas.add(id);
}
/** Null once every spot a search needs is here and scored, else a promise of that. */
function bringFor(f) {
  const ids = wantedAreas(f).filter((id) => !scoredAreas.has(id));
  const coming = [...ids.filter((id) => areas.here.has(id)), ...(ids.length ? areas.waiting(ids) : [])];
  return coming.length ? joinAreas(coming) : null;
}
/** An area has just loaded: the parts of it kept outside the data lists. */
function areaJoined({ spots, routes, sightings }) {
  if (newSightings) for (const f of sightings) Object.assign(f, withNew(f, newSightings, sightingsChecked, localDate()));
  for (const s of spots) closures.delete(s.id);
  for (const [id, c] of closuresOf(spots)) closures.set(id, c);
  for (const r of routes) if (!routeLines?.whole(r.id)) spotRoutes.set(r.id, withWalkStops(r, spots.find((s) => s.id === r.id), appData.spots));
}
const closuresOf = (spots) => closuresFor(spots, appData.access, [...(appData['park-alerts'] || []), ...(appData['state-alerts'] || [])], new Map((appData.routes || []).map((r) => [r.id, (r.options || []).flatMap((o) => o.mappedNames || [])])));
/** Every animal's best chance this month on the walks in reach, for New for you in Intel: { key, work() }, or null before scoring is ready. */
function chancesThisMonth() {
  if (!scorer) return null;
  const { origin, radiusKm } = currentFilter;
  const month = Number(scorer.date.slice(5, 7)) - 1;
  const from = origin || START;
  const work = async () => {
    await bringFor(currentFilter)?.catch(() => {});
    const spots = appData.spots.filter((s) => !isLight(s) && !isClosed(s.id) && kmBetween(from, s.location) <= (radiusKm || 30));
    const regions = new Map((appData['regional-profiles'] || []).map((r) => [r.id, r]));
    const rows = await monthChances({
      spots, scorer, date: `${scorer.date.slice(0, 7)}-15`, month: new Date(2026, month, 15).toLocaleDateString('en-AU', { month: 'long' }),
      regionOf: (id) => regions.get(id) ?? null, kmTo: (s) => kmBetween(from, s.location), parkOf: parkNames(appData.spots, appData.access),
      speciesById: new Map(appData.species.map((s) => [s.id, s]))
    });
    return { rows, walks: spots.length, lost: Boolean(areas?.lost(wantedAreas()).length) };
  };
  return { key: `${from.lat},${from.lng},${radiusKm},${scorer.date.slice(0, 7)}`, work };
}
/** Said on Today and Plan when some spots in reach could not be fetched. */
function lostLine() {
  if (!areas?.lost(wantedAreas()).length) return null;
  const again = el('button', { type: 'button', class: 'link' }, 'Try again');
  again.addEventListener('click', () => { areas.forget(); mapCtl?.setFilter({}); });
  return el('div', { class: 'meta', 'data-areas-lost': '' }, 'Some spots in reach could not load, so they are not in this list. They need signal. ', again);
}
/** The loaded spots inside the search distance, kept until either changes. */
let reach = { key: null, spots: [] };
function spotsInReach() {
  const o = currentFilter.origin || START;
  const key = `${o.lat},${o.lng},${currentFilter.radiusKm},${areas?.here.size}`;
  if (reach.key !== key) reach = { key, spots: appData.spots.filter((s) => !isLight(s) && inRadius(s)) };
  return reach.spots;
}
/**
 * How good a day or night is within the search distance (scoring/day-rating.js).
 * Today and Plan both use this, so they always agree. scoreOf gives a spot's
 * score on the date; chase is { kind } (animals.js) or { speciesId }, or empty for all.
 */
function ratingFor(spots, scoreOf, part, chase = {}) {
  const origin = currentFilter.origin || START;
  const { kind, speciesId } = chase;
  // By day a kind counts only where it is out by day, so frogs have no day rating.
  const fits = (s) => (speciesId ? hasTarget(s, speciesId) : matchesTime(s, part, kind && part === 'day' ? kind.id : 'all')) && !(part === 'night' && s.openHoursOnly);
  return dayRating(spots.filter((s) => !isClosed(s.id) && inRadius(s) && fits(s)).map((s) => ({ km: kmFrom(origin, s), score: scoreOf(s) })).filter((r) => r.score), { part, speciesId, group: kind ? kindWho(kind, part).group : undefined, within: currentFilter.radiusKm || 30 });
}
/**
 * The Today icon wears today's rating (Lucas, 26 Dec), so it can be read from
 * any tab. Only nightVerdict sets it, so it always matches the word on Today.
 * Plain with no forecast.
 */
function markTodayTab(go) {
  const tab = document.querySelector('.dock [data-tab="tonight"]');
  if (!tab) return;
  const rated = Number.isInteger(go?.level);
  tab.classList.remove('go-0', 'go-1', 'go-2', 'go-3', 'go-4');
  if (rated) tab.classList.add(`go-${go.level}`);
  tab.setAttribute('aria-label', rated ? `Today, ${go.word}` : 'Today');
}
/**
 * When it is not advised, for the sentence under the rating: "7 to 10pm", or
 * "tonight" when no hour is safe. From the hours chart, so the two always agree.
 * Empty until that is worked out, or when it covers too few of the rated spots.
 */
let chartHours = null; // { part, spots, text }
const hoursOut = (r) => (chartHours?.part === r.part && !currentFilter.savedOnly && !currentFilter.speciesId && chartHours.spots >= r.total / 2 ? chartHours.text : '');
/** The day and the night by themselves, before any spot: overall and per night group. */
function nightVerdict(data) {
  const parts = partsNow();
  const rate = (part, chase) => ratingFor(spotsInReach(), (s) => scorer.rows.get(s.id)?.score, part, chase);
  const none = { go: { level: 'na', word: 'No forecast', why: 'No forecast yet' } };
  const verdicts = parts.map((p) => rate(p) ?? none);
  const all = betterRating(verdicts.filter((v) => v !== none)) ?? none;
  markTodayTab(all.go);
  if (all === none) return el('div', { class: 'meta', 'data-night-verdict': 'na' }, 'No forecast for these spots yet, so today has no rating.');
  const titles = parts.length > 1 ? { day: 'By day', night: 'After dark' } : { day: 'Today as a day', night: 'Tonight as a night' };
  const goOf = (kind) => (betterRating(parts.map((p) => rate(p, { kind }))) ?? none).go;
  const chip = (kind) => { const v = goOf(kind); return el('span', { class: `nv-g go-${v.level}`, title: v.why }, el('small', {}, kind.label), el('b', {}, v.word)); };
  const why = verdicts.map((v) => { const w = v === none ? v.go.why : ratingWhy(v, { hours: hoursOut(v), who: 'the animals near you' }); return w.charAt(0).toUpperCase() + w.slice(1); });
  return el('div', { class: `night-verdict go-${all.go.level}`, 'data-night-verdict': String(all.go.level) },
    ...parts.map((p, i) => el('div', { class: `nv-top go-${verdicts[i].go.level}`, 'data-part': p }, el('span', {}, titles[p]), el('b', {}, verdicts[i].go.word))),
    el('div', { class: 'meta' }, `${why.join('. ')}.`),
    // Only when one of them differs: three times the same word says nothing.
    ...(parts.includes('night') && FILTER_KINDS.some((k) => goOf(k).word !== all.go.word) ? [el('div', { class: 'nv-groups' }, ...FILTER_KINDS.map(chip))] : []));
}
/** Colour scale on Today and Plan. Lucas likes it (26 Dec 2026): keep it. */
function goLegend() {
  return el('div', { class: 'go-legend', role: 'note' },
    el('div', { class: 'go-legend-bar' }, ...GO_LEVELS.map((_, i) => el('i', { class: `go-${i}` }))),
    el('div', { class: 'go-legend-ends' }, el('span', {}, GO_LEVELS[0].word), el('span', {}, GO_LEVELS[GO_LEVELS.length - 1].word)));
}

// With a target species picked, the headline is that species' own chance
// tonight (Lucas, 20 Dec), not the site score.
function targetChance(score, id, key = 'today') {
  const ps = Object.values(score.groups).flatMap((g) => g.species).filter((s) => s.speciesId === id).map((s) => s[key]);
  return 1 - ps.reduce((m, p) => m * (1 - p), 1);
}

/**
 * What safety limit a spot is over tonight, as a warning beside its score,
 * for what the filter chases. Null when no limit is tripped.
 */
function unsafeNote(score, site) {
  const focus = focusOf(score);
  const vetoes = vetoesFor(score, currentFilter.speciesId ? { speciesId: currentFilter.speciesId } : { part: focus?.part ?? site?.part ?? partsNow()[0] });
  if (!vetoes.length) return null;
  const why = [...new Set(vetoes.map(vetoText))].join(', ');
  // The score beside it is still the weather's real effect (Lucas, 29 Dec 2026), so this only warns.
  return { why, text: `Not advised: ${why}.` };
}
/**
 * Rough weather box (Lucas, 24 Dec): when every listed spot is over a safety
 * limit, say what is forecast and that going out is not advised. It is our forecast,
 * not an official warning, so it links to the BOM's. Null otherwise.
 */
function roughBox(list) {
  const rows = list.filter((r) => r.score);
  if (!rows.length || !rows.every((r) => unsafeNote(r.score, siteAt(r.spot.id, null)))) return null;
  const day = !nightOnly();
  return el('div', { class: 'rough', role: 'note', 'data-rough': '' },
    el('b', {}, `Rough weather ${whenWord()}: going out is not advised`),
    ...scorer.roughWeather(rows.map((r) => r.spot), day ? DAY_GROUP : 'snakes').map((x) => el('span', {}, x)),
    el('span', {}, 'Scores show what this weather does to the animals. ',
      el('a', { href: warningsPage(), target: '_blank', rel: 'noopener' }, 'Check official BOM warnings')));
}

/** "day" beside a number that is for the daytime, while day and night are both on. */
const dayTag = (g) => (g.part === 'day' && partsNow().length > 1 ? el('small', {}, ' day') : '');

function quickRow(spot, view, km, site, focus, score) {
  const name = el('span', { class: 'name' }, ...[savedMark(spot.id)].filter(Boolean), spot.name, placeKm(spot, km));
  const groups = groupsShown(view).map((g) => el('span', { class: `q-g g-${g.id} ${goClass(g.chance, { group: g.group, table: g.table, spotBest: g.best }, score.night)}`, title: `${g.label} ${PART_WORD[g.part]}` }, el('small', {}, g.label), el('b', {}, `${g.pct}%`), dayTag(g)));
  const pct = focus
    ? el('b', { class: `q-pct go-${focusGo(focus, score).level}`, title: `${focus.name} ${whenWord()}: ${focusGo(focus, score).word}. Chance in 2 hours: ${wholePct(focus.chance)}%` }, ...focusNumber(focus, score), el('small', {}, ` ${focus.name}`))
    : el('b', { class: `q-pct go-${siteGo(site).level}`, title: `Site score out of 100 ${PART_WORD[site.part]}. ${siteGo(site).word}: ${siteGo(site).why}` }, String(hundred(site.ten)), outOfTen(site));
  const unsafe = unsafeNote(score, site);
  const other = unsafe ? null : otherUnsafe(spot, score, site);
  if (TONIGHT_ROW === 'columns') {
    return el('summary', { class: 'q-row q-columns' }, name, el('span', { class: 'q-groups' }, ...groups), pct);
  }
  return el('summary', { class: 'q-row q-pills' },
    el('span', { class: 'q-top' }, name, pct),
    el('span', { class: 'q-groups' }, ...groups),
    ...(unsafe ? [el('span', { class: 'unsafe', 'data-unsafe': '' }, unsafe.text)] : []),
    ...(other ? [el('span', { class: 'q-other', 'data-other-unsafe': '' }, other)] : []),
    ...(spot.parking?.insideGate ? [gateLine(spot)] : []));
}

/** On the list itself: this walk's parking is behind a gate that locks. */
function gateLine(spot) {
  const out = outsideParking(spot, appData?.spots, spotRoutes.get(spot.id));
  return el('span', { class: 'q-gate', 'data-inside-gate': '' }, `Parking is inside the gate. After it locks${out ? `, walk in ${out.walked ? '' : 'at least '}${out.km} km each way` : ', park outside and walk in'}.`);
}

/** "today", "yesterday" or "5 days ago". */
const agoWords = (d) => (d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`);

/** The full working behind a score: every part and why it has its colour. Folded away in an opened spot. */
function siteWorking(site, km, species, view, night, bush) {
  const pc = (x) => `${Math.round(x * 100)}%`;
  const mins = Math.round(site.drive * 30);
  const nameOf = (id) => species.get(id)?.commonName || id;
  const top = site.top.filter((t) => t.adds >= 0.01).map((t) => ({ id: t.speciesId, name: nameOf(t.speciesId), after: ` (${Math.round(t.today * 100)}%)` }));
  const go = siteGo(site);
  const lines = [
    `Score: ${hundred(site.ten)} out of 100 ${PART_WORD[site.part]}, where 100 is about the best nights of the year at the best spots around here. Each species counts by its chance against how findable it is, so a good chance at a hard-to-find animal counts as much as a sure common one, and more species count more.`,
    [`${site.part === 'day' ? 'Today' : 'Tonight'} ${pc(site.parts.tonight)}`, ...(top.length ? [', most from ', ...speciesLinks(top)] : []), '.'],
    `Place ${pc(site.parts.place)} on a perfect ${site.part}, from its habitat and the natural land around it.`,
    ...(bush.share === null ? [] : [`Natural habitat around it: ${pc(bush.natural)} of the land within 3 km, and ${pc(bush.joined)} is joined up with this walk. Cut-off pieces count half, which multiplies the score by ${bush.factor.toFixed(2)}. Any natural country counts, open and dry too; towns, farmland and plantations do not. Studies find fewer kinds of animal, above all snakes, in small, cut-off patches. How hard this counts is a judgement call.`]),
    km != null ? `Trip ${pc(site.parts.trip)}: ${site.hours} h of searching after about ${mins} min driving each way.` : `Trip ${pc(site.parts.trip)}: ${site.hours} h of searching.`,
    `Colour: ${go.word.toLowerCase()}. ${go.why}. The lower of the two sets the colour, so the same score is always the same colour, and green needs a good day or night and a good spot.`,
    ...groupsShown(view).map((g) => { const x = goFor(g.chance, { group: g.group, table: g.table, spotBest: g.best }, night); return `${g.label} ${g.pct}%: ${x.word.toLowerCase()}. ${x.why}.`; }),
    `Chance of any ${view.part} find ${view.pct}%, best ${view.part} here ${view.bestPct}%.`,
    ...(site.fresh?.length ? [['Seen beside this walk lately, so a little more likely: ', ...speciesLinks(site.fresh.slice(0, 4).map((x) => ({ id: x.speciesId, name: nameOf(x.speciesId), after: ` (${agoWords(x.recent.daysAgo)})` }))), '.']] : []),
    ...(view.holding.length ? [`Holding it back: ${view.holding.map((h) => h.text).join('; ')}.`] : [])
  ];
  return el('details', { class: 'q-site', 'data-working': '' }, el('summary', {}, 'How this score is worked out'), el('ul', {}, ...lines.map((x) => el('li', {}, ...[x].flat()))));
}

function whyFor(spot, score, site, km, species) {
  return whySpot({ spot, bush: scorer.bushAt(spot.id), score: scoreShown(spot, score), site, speciesById: species, profiles: scorer.profilesAt(spot), route: spotRoutes.get(spot.id) || null, check: (appData?.['spot-habitat'] || []).find((c) => c.id === spot.id), km, filter: { speciesId: currentFilter.speciesId, group: currentFilter.group, parts: partsNow() } });
}

function overview(spot, view, site, km, species, score) {
  const { night } = score;
  const meta = el('div', { class: 'meta' }, `${spot.difficulty.level[0].toUpperCase()}${spot.difficulty.level.slice(1)}, ${spot.difficulty.distanceKm} km.`);
  const line = el('div', { class: 'score-line' }, `${view.headline}: `, el('em', {}, view.finds));
  const tiles = el('div', { class: 'score-tiles' });
  for (const g of groupsShown(view)) {
    const go = goFor(g.chance, { group: g.group, table: g.table, spotBest: g.best }, night);
    tiles.append(el('div', { class: `score-tile g-${g.id} go-${go.level}` }, el('span', {}, g.label, dayTag(g)), el('b', {}, `${g.pct}%`), goMeter(g.chance, go), el('span', {}, go.word)));
  }
  const why = whyFor(spot, score, site, km, species);
  const note = closureNote(closures.get(spot.id), alertStates[spot.state]?.checked ?? alertsChecked);
  const parts = [...(note ? [note] : []), ...(why?.reasons.length ? [whyList(why)] : []), line, meta, tiles, el('div', { class: 'label' }, `Most likely ${whenWord()}`), view.allSpecies.length ? speciesChanceList(view.allSpecies, 6, night) : el('div', { class: 'meta' }, 'No potential species listed')];
  parts.push(siteWorking(site, km, species, view, night, scorer.bushAt(spot.id)));
  parts.push(el('button', { type: 'button', class: 'q-open', 'data-spot-id': spot.id }, 'Open spot, routes and access'));
  return el('div', { class: 'q-body' }, ...parts);
}

// Sort for the Today list (Lucas, 19 Dec). Higher first, distance nearest first.
const SORTS = [
  ['site', 'Overall score'],
  ['distance', 'Distance'],
  ...FILTER_KINDS.map((k) => [k.id, k.label]),
  ['targets', 'Your targets'],
  ['any', 'Any find'],
  ['expected', 'Species expected'],
  ['best', 'Best-ever potential']
];
const SORT_KEY = 'hf-tonight-sort';
let tonightSort = (() => { try { const v = newKind(localStorage.getItem(SORT_KEY)); return SORTS.some(([k]) => k === v) ? v : 'site'; } catch { return 'site'; } })();

function sortValue(key, r) {
  const kind = kindOf(key);
  if (kind) return kindChance(r.score, kind, scorer.partsFor(r.spot, currentFilter.time), taxonOf)?.chance ?? 0;
  switch (key) {
    case 'distance': return -(r.km ?? 1e9);
    case 'targets': {
      const star = new Set(starred);
      const ps = Object.values(r.score.groups).flatMap((x) => x.species).filter((x) => star.has(x.speciesId)).map((x) => x.today);
      return 1 - ps.reduce((m, p) => m * (1 - p), 1);
    }
    case 'any': return partChance(r.score, r.site.part);
    case 'expected': return PART_GROUPS[r.site.part].reduce((a, x) => a + (r.score.groups[x]?.expected ?? 0), 0);
    case 'best': return partChance(r.score, r.site.part, undefined, 'bestDay');
    default: return focusOf(r.score)?.chance ?? siteRank(r.site);
  }
}

/** Map filters that also shape the Today list, named so it is never a surprise. */
function filterWords() {
  const f = currentFilter;
  const bits = [f.speciesId ? speciesById.get(f.speciesId)?.commonName : f.group !== 'all' ? f.group : null, lateOn(f) ? 'late night' : null, f.effort !== 'any' ? f.effort : null, f.newOnly ? 'new spots' : null].filter(Boolean);
  return bits.length ? `: ${bits.join(', ')}` : '';
}

/** Which day is scored, and the hours out: past midnight it is the coming one. */
function eveningLine() {
  const day = new Date(`${scorer.date}T12:00:00Z`).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  return el('div', { class: 'meta evening', 'data-evening': scorer.date }, `${day}, ${partsNow().map((p) => (p === 'day' ? 'sunrise to sunset' : '8 to 11pm')).join(' and ')}`);
}

// The forecast against each species' ideal (Lucas, 24 Dec), one state per tab
// so the picked species and order survive a redraw.
// Closed until tapped on both (Lucas, 30 Dec 2026), then as left while the app is open.
const fitState = { tonight: { open: false }, plan: { open: false } };
let commonCounts = null;
/** `part` and `start` follow the page's own filters; the chart's bubbles then change only the chart. */
function fitCard(data, tab, { spot, score = null, which, scores, part, day, when, only = null, kind = null }) {
  if (!scorer || !spot) return null;
  const f = currentFilter;
  const start = only ? 'one' : kind ? kind.id : f.targetsOnly ? 'targets' : f.unseen ? 'unseen' : 'close';
  return forecastCard({
    ids: only ? [...new Set([only, ...chartSpecies(scores, ALL_GROUPS)])] : chartSpecies(scores, ALL_GROUPS), wx: scorer.weatherAt(spot, day), place: `${which}, ${spot.name}`, when, part, start, seen: new Set(seenIds()),
    hours: { day: windowText('day', score ?? scores[0]), night: windowText('night', score ?? scores[0]) },
    speciesById, groupModels: scorer.groupModels, targets: starred, common: (commonCounts ??= data.everySpot ? new Map(Object.entries(data.everySpot.recordCounts)) : recordCounts(data['local-records'])), state: only ? Object.assign(fitState[tab], { focus: only }) : fitState[tab], mark: (id) => targetMark(id, starred)
  });
}
const ALL_GROUPS = ['snakes', 'geckos', 'frogs', DAY_GROUP];

/**
 * Best times, averaged over every spot in the radius that passes the filters
 * (Lucas, 26 Dec 2026), not the listed top few and never one spot. With Saved
 * on, over the saved spots. Kept until a score, spot or start point changes.
 */
const evenings = new WeakMap(); // score -> its half hours, per Day / Night / All
// What he picks on the chart survives a redraw.
const timesState = {};
let timesRun = 0;
/**
 * The card's place on the page. A few hundred spots take a moment on a phone, so
 * their hours are worked out in short bursts that never hold up a tap, and the
 * chart drops in when they are done. A redraw with nothing new is instant.
 */
function timesBox(data, savedSpots) {
  const run = ++timesRun;
  const items = timesItems(data, savedSpots);
  if (!items.length) return null;
  const waiting = items.filter((x) => x.kept[x.part]?.km !== x.km);
  const card = () => timesCard(items, savedSpots);
  if (!waiting.length) return card();
  const box = el('section', { class: 'card bt bt-wait', 'data-best-times-wait': '', 'aria-busy': 'true' }, el('span', { class: 'meta' }, `Averaging the day over ${items.length} spots...`));
  const step = () => {
    if (run !== timesRun) return; // a newer draw has taken over
    const until = performance.now() + 12;
    try {
      while (waiting.length && performance.now() < until) {
        const x = waiting.pop();
        x.kept[x.part] = spotDay(x);
      }
      if (waiting.length) { setTimeout(step); return; }
      const done = card();
      if (done) box.replaceWith(done); else box.remove();
      // The rating was drawn before these hours were known.
      const rated = chartHours?.text && tonightRoot?.querySelector('[data-night-verdict]');
      if (rated) rated.replaceWith(nightVerdict(data));
    } catch (err) { box.remove(); console.warn('[habitat-finder] best times', err); }
  };
  setTimeout(step);
  return box;
}
let averaged = null;
/** One spot's half hours with its site score at each, worked out once per distance. */
function spotDay({ spot, part, km, kept }) {
  const evening = kept[part]?.evening ?? scorer.eveningAt(spot, part);
  const values = new WeakMap();
  const value = (s, p) => {
    if (!values.has(s)) values.set(s, {});
    return (values.get(s)[p] ??= scorer.siteFor({ spot, score: s }, km, p, [p]).value);
  };
  for (const { score } of evening?.points ?? []) for (const p of new Set(Object.keys(score.groups).map(partOfGroup))) value(score, p);
  return { evening, km, value };
}
const timesPart = () => (currentFilter.speciesId ? targetTime(speciesById.get(currentFilter.speciesId)) : currentFilter.time);
function timesItems(data, savedSpots) {
  // One species is charted over its own hours; otherwise the Day / Night / All choice.
  const time = timesPart();
  const origin = currentFilter.origin || START;
  return (savedSpots || candidates(currentFilter.savedOnly ? data.spots : spotsInReach(), currentFilter)).filter((s) => !isClosed(s.id) && scorer.rows.get(s.id)).map((spot) => {
    const { score } = scorer.rows.get(spot.id);
    if (!evenings.has(score)) evenings.set(score, {});
    const km = Math.round(kmBetween(origin, spot.location) * 10) / 10;
    // A road shut at dark has no night out.
    return { spot, score, km, part: spot.openHoursOnly && time === 'all' ? 'day' : time, kept: evenings.get(score) };
  });
}
function timesCard(all, savedSpots) {
  const f = currentFilter;
  const time = timesPart();
  const items = all.map((x) => ({ ...x, ...x.kept[x.part] })).filter((x) => x.evening);
  if (!items.length) return null;
  const same = averaged?.items.length === items.length && averaged.items.every((x, i) => x.value === items[i].value);
  if (!same) averaged = { items, day: averageDay(items) };
  const kind = f.speciesId ? null : kindOf(f.group);
  const unsafe = (part) => {
    const out = items.filter((x) => partsOf(x.part).includes(part) && matchesTime(x.spot, part));
    return out.filter((x) => !vetoesFor(scoreShown(x.spot, x.score), f.speciesId ? { speciesId: f.speciesId } : { part }).length).length < out.length * SAFE_SHARE;
  };
  const over = averaged.day && time !== 'all' ? averageRows(averaged.day, time) : [];
  const out = runs(over, (r) => r.vetoes.length > 0);
  chartHours = { part: time, spots: items.length, text: !out.length ? '' : over.every((r) => r.vetoes.length) ? (time === 'day' ? 'today' : 'tonight') : out.map(spanText).join(' and ') };
  const now = Math.round((Date.now() - Date.parse(localIso(scorer.date, '00:00', stateOf(items[0].spot).timeZone))) / 60000);
  const n = items.length;
  return bestTimesCard({
    day: averaged.day, over: savedSpots ? `${n === 1 ? 'your saved spot' : `your ${n} saved spots`}` : `${n === 1 ? 'the 1 spot' : `${n} spots`} within ${f.radiusKm} km`,
    time, metric: f.speciesId || kind?.id || time, kinds: (id) => (x) => taxonOf(x) === kindOf(id).taxon,
    name: (id) => speciesById.get(id)?.commonName ?? id, profiles: scorer.profiles, targets: starred, mark: (id) => targetMark(id, starred),
    nowMin: now, unsafe: { day: unsafe('day'), night: unsafe('night') }, state: timesState
  });
}

// The last 7 nights (Lucas, 29 Dec 2026), src/recently.js. What was kept of them
// comes by area once Today is drawn, and only that card is drawn again for it.
const recentlyState = { open: false };
const keptAreas = new Map(); // area id -> its file, null while it is coming or could not be had
function askKept(ids) {
  if (!location.hostname.endsWith('github.io') || dataDir() !== 'data') return null;
  const fresh = ids.filter((id) => !keptAreas.has(id));
  if (!fresh.length) return null;
  for (const id of fresh) keptAreas.set(id, null);
  return Promise.all(fresh.map((id) => fetchJson(`${RECENTLY_URL}areas/${id}.json`).then((f) => keptAreas.set(id, f), () => {}))).then(() => {
    const at = tonightRoot?.querySelector('[data-recently]');
    if (at) at.replaceWith(recently() ?? '');
  });
}
function recently() {
  if (!scorer) return null;
  try {
    const f = currentFilter;
    const part = f.speciesId ? targetTime(speciesById.get(f.speciesId)) : f.time;
    const spots = f.savedOnly ? candidates(appData.spots, { ...f, speciesId: null, effort: 'any', newOnly: false }).filter((s) => !isLight(s)) : spotsInReach();
    if (!spots.length) return null;
    askKept(areas?.areasOf(spots.map((s) => s.id)) ?? []);
    const seen = f.unseen ? new Set(seenIds()) : null;
    const wanted = f.targetsOnly ? new Set(targetsInUse(f)) : null;
    const kind = kindOf(f.group);
    // Scores are kept for every animal and for each kind, not for one species or a set of them.
    const all = !f.speciesId && !seen && !wanted;
    const scores = all && (!kind || SCORED_KINDS.includes(kind.id));
    const parks = new Map((appData.access ?? []).map((a) => [a.id, a.npwsPark ?? null]));
    const kept = readKept([...keptAreas.values()].filter(Boolean));
    const feeds = appData.sightings ?? [];
    const read = new Set(feeds.map((x) => x.id));
    const rows = recentNights({
      today: scorer.date, part, kind: kind?.id ?? 'all', kmTo, spots, kept, feeds, speciesById, profilesAt: scorer.profilesAt, targets: new Set(starred),
      want: (sp) => (all && !kind ? true : Boolean(sp) && (!f.speciesId || sp.id === f.speciesId) && (!kind || sp.taxon === kind.taxon) && !seen?.has(sp.id) && (!wanted || wanted.has(sp.id))),
      parkOf: (s) => parks.get(s.accessId) ?? null, weatherAt: scorer.pastWeatherAt,
      scored: scores ? (s) => matchesMode(s, f.mode) : null
    });
    return recentlyCard({ rows, part, scores, kind: kind?.label ?? null, spots: spots.length, read: spots.filter((s) => read.has(s.id)).length, state: recentlyState, checked: checkedWords(newSightings, sightingsChecked)?.text ?? '', mark: (id) => targetMark(id, starred), onHow: read.size ? () => showHow({ date: addDays(scorer.date, -1), part: part === 'day' ? 'day' : 'night' }) : null });
  } catch (err) { console.warn('[habitat-finder] recently', err); return null; }
}

/**
 * "How did we go?" (src/how-went.js): a past night or day against what was posted.
 * Over REACH_KM however short the search is: near home there are often no finds at
 * all on a night, and this judges the scores, it doesn't pick where to go.
 */
const keptChances = new Map(); // "date/area" -> its file
function showHow(start) {
  try {
    const origin = currentFilter.origin || START;
    const radiusKm = Math.max(REACH_KM, currentFilter.radiusKm || 0);
    const inReach = () => appData.spots.filter((s) => kmBetween(origin, s.location) <= radiusKm);
    const ids = areas?.areasOf(inReach().map((s) => s.id)) ?? [];
    const live = location.hostname.endsWith('github.io') && dataDir() === 'data';
    const parks = new Map((appData.access ?? []).map((a) => [a.id, a.npwsPark ?? null]));
    const targets = new Set(starred);
    openHow({
      start, dates: Array.from({ length: NIGHTS }, (_, i) => addDays(scorer.date, -1 - i)),
      load(date) {
        const fresh = live ? ids.filter((id) => !keptChances.has(`${date}/${id}`)) : [];
        const away = areas?.waiting(ids) ?? [];
        const kept = askKept(ids);
        // A failed one is asked for again next time: it may only have been the signal.
        return fresh.length || away.length || kept ? Promise.all([kept, away.length ? areas.bring(away) : null,
          ...fresh.map((id) => fetchJson(chancesUrl(date, id)).then((f) => { keptChances.set(`${date}/${id}`, f); }, () => {}))]) : null;
      },
      work: (date, part) => ({
        h: howWent({ today: scorer.date, date, part, spots: inReach().filter((s) => !isLight(s)), feeds: appData.sightings ?? [], speciesById, targets, parkOf: (s) => parks.get(s.accessId) ?? null,
          kept: readKept([...keptAreas.values()].filter(Boolean)), chances: readChances(ids.map((id) => keptChances.get(`${date}/${id}`)).filter(Boolean)) }),
        where: `within ${radiusKm} km of ${{ 'My location': 'you', Home: 'home' }[origin.name] || shortName(origin.name || 'your start point')}`,
        part: ids.some((id) => areas && !areas.here.has(id)), checked: checkedWords(newSightings, sightingsChecked)?.text ?? '', mark: (id) => targetMark(id, starred)
      })
    });
    checkBack();
  } catch (err) { console.warn('[habitat-finder] how did we go', err); }
}

let fitLegend = () => {}; // the map's Legend, for the part of the map in view
const BEST_FIRST = 3;
const ALL_PICKS = 'hf.today.all';
// More than the best three asked for: kept through redraws and a refresh, so the page stays where it was.
let allPicks = (() => { try { return Boolean(sessionStorage.getItem(ALL_PICKS)); } catch { return false; } })();
function showAllPicks() {
  allPicks = true;
  try { sessionStorage.setItem(ALL_PICKS, '1'); } catch { /* private mode */ }
}
onWide(() => drawTonight());
function drawTonight() {
  const root = tonightRoot;
  const data = tonightData;
  if (!root || !data) return;
  const species = new Map(data.species.map((s) => [s.id, s]));
  // Saved filter (Lucas, 22 Dec): every saved spot, wherever it is, instead
  // of the map's top picks. Scores the ones not scored yet. One switch with the
  // map's since 27 Dec, so both always show the same spots.
  const savedIds = currentFilter.savedOnly ? loadSaved() : null;
  const spots = savedIds ? candidates(data.spots, currentFilter).filter((s) => !isClosed(s.id))
    : picked.length || scorer ? picked.map((p) => p.spot) : data.spots;
  const kmById = savedIds
    ? new Map(spots.map((s) => [s.id, Math.round(kmBetween(currentFilter.origin || START, s.location) * 10) / 10]))
    : new Map(picked.map((p) => [p.spot.id, p.km]));
  if (savedIds && scorer) {
    const missing = spots.filter((s) => !scorer.rows.has(s.id) && !scorer.unscored.has(s.id));
    if (missing.length) scorer.scoreAll(missing).then(() => { if (currentFilter.savedOnly) drawTonight(); }, () => {});
  }
  const open = root.querySelector('details.q-item[open]')?.dataset.scoreId;
  const list = el('ul', { class: 'spot-list' });
  const rows = spots.map((spot) => {
    const row = scorer?.rows.get(spot.id);
    const km = kmById.get(spot.id) ?? null;
    return row ? { spot, km, score: row.score, site: siteAt(spot.id, km) } : { spot, km, why: scorer?.unscored.get(spot.id) };
  });
  // Same conditions, same answer (Lucas, 22 Dec): no list, verdict or colours
  // until every spot being compared is scored.
  const loading = scorer && (!scorer.resolved() || rankingText.startsWith('working'));
  if (loading) {
    root.replaceChildren(el('h2', {}, 'Today'), el('div', { class: 'meta', 'data-tonight-loading': '' }, `Working out ${whenWord()}'s chances for every spot...`));
    return;
  }
  const scoredRows = rows.filter((r) => r.score);
  // Ties (every spot at 0 on an unsafe night) keep the map's order.
  const order = new Map(spots.map((s, i) => [s.id, i]));
  scoredRows.sort((a, b) => sortValue(tonightSort, b) - sortValue(tonightSort, a) || siteRank(b.site) - siteRank(a.site) || order.get(a.spot.id) - order.get(b.spot.id));
  for (const r of [...scoredRows, ...rows.filter((x) => !x.score)]) {
    const { spot, km } = r;
    if (r.score) {
      const view = viewOf(spot, r.score, r.site, species);
      const item = el('details', { class: 'q-item', 'data-score-id': spot.id }, quickRow(spot, view, km, r.site, focusOf(r.score), r.score), overview(spot, view, r.site, km, species, r.score));
      if (open === spot.id) item.open = true;
      list.append(el('li', { class: 'row' }, item));
    } else {
      list.append(el('li', { class: 'row', 'data-spot-id': spot.id, 'data-unscored': '' }, el('div', { class: 'name' }, ...[savedMark(spot.id)].filter(Boolean), spot.name, placeKm(spot)), el('div', { class: 'meta' }, `Not scored ${whenWord()}: ${r.why || 'no forecast'}. ${wayIn(spot)}, ${spot.difficulty.level}`)));
    }
  }
  // With every spot vetoed the list is empty but the night is still scored.
  const scored = scoredRows.length || (scorer?.rows.size ?? 0);
  const sort = el('select', { class: 'q-sort', 'aria-label': 'Sort spots by' }, ...SORTS.map(([k, label]) => el('option', { value: k }, label)));
  sort.value = tonightSort;
  sort.addEventListener('change', () => {
    tonightSort = sort.value;
    try { localStorage.setItem(SORT_KEY, tonightSort); } catch { /* private mode */ }
    drawTonight();
  });
  const sortBar = el('label', { class: 'q-sortbar' }, el('span', {}, 'Sort by'), sort);
// Everything else stays behind show-all (project rule: best 20 to 30 by default).
  const shown = new Set(spots.map((s) => s.id));
  const rest = savedIds ? [] : spotsInReach().filter((s) => !shown.has(s.id) && !isClosed(s.id) && gateFits(s));
  const more = el('details', { class: 'show-all' }, el('summary', {}, `Show all ${spots.length + rest.length} spots within ${currentFilter.radiusKm} km`));
  const restList = el('ul', { class: 'spot-list' });
  const vetoed = [];
  const restRows = rest.map((spot) => {
    const row = scorer?.rows.get(spot.id);
    const km = kmTo(spot);
    const site = row ? siteAt(spot.id, km) : null;
    const veto = site?.vetoed ? partVetoes(row.score, site.part)[0] : null;
    if (veto) vetoed.push(veto);
    return { spot, km, site, veto };
  }).sort((a, b) => (b.site ? siteRank(b.site) : -1) - (a.site ? siteRank(a.site) : -1) || (b.site?.ifCalm?.value ?? 0) - (a.site?.ifCalm?.value ?? 0) || a.km - b.km);
  for (const { spot, km, site, veto } of restRows) {
    restList.append(el('li', { class: 'row', 'data-spot-id': spot.id },
      el('div', { class: 'q-top' }, el('span', { class: 'name' }, ...[savedMark(spot.id)].filter(Boolean), spot.name, placeKm(spot, km)),
        site ? el('b', { class: `q-pct go-${siteGo(site).level}` }, String(hundred(site.ten)), outOfTen(site)) : el('span', {})),
      el('div', { class: 'meta' }, `${veto ? `Not ${whenWord()}: ${veto.label.toLowerCase()}. ` : ''}${wayIn(spot)}, ${spot.difficulty.level}`)));
  }
  // Say so when more spots are over a safety limit (West Head on a gusty night).
  const vetoLine = vetoed.length ? el('div', { class: 'meta', 'data-vetoed-count': String(vetoed.length) },
    `${vetoed.length} more spot${vetoed.length === 1 ? ' is' : 's are'} in range and over a safety limit ${whenWord()}: ${[...new Set(vetoed.map((v) => v.label.toLowerCase()))].join(', ')}. See Show all.`) : null;
  more.append(restList);
  let cruise = null;
  // The loop is a night drive, so it stays off the page when only day is on.
  try { cruise = currentFilter.time === 'day' ? null : cruiseLoopCard(data); } catch (err) { console.warn('[habitat-finder] cruise loop', err.message); }
  // Spots in a closed park or on a closed track: out of the ranking, listed with the reason.
  const shut = spotsInReach().filter((s) => isClosed(s.id));
  const shutCard = shut.length ? el('details', { class: 'card closed-list', 'data-closed-count': String(shut.length) },
    el('summary', {}, `${shut.length} spot${shut.length === 1 ? '' : 's'} closed today`),
    ...shut.map((s) => el('div', { class: 'closed-row', 'data-spot-id': s.id }, el('b', {}, s.name), el('div', { class: 'meta' }, closures.get(s.id).reason)))) : null;
  if (!scored) markTodayTab(null);
  const note = !scorer ? 'Live chances load on the real data only.' : !scored ? 'No scores today: the forecast could not be loaded. Spots below are ranked on habitat only.' : '';
  const rough = roughBox(scoredRows);
  const f = currentFilter;
  // The spot at the top of the list, as sorted (Lucas, 26 Dec 2026). With one kind
  // of animal picked, on that kind's outing: frogs are out at night, even at midday.
  const [first] = scoredRows;
  const fitPart = first ? (f.speciesId ? targetTime(speciesById.get(f.speciesId)) : focusOf(first.score)?.part ?? first.site.part) : 'night';
  const fit = first ? fitCard(data, 'tonight', {
    spot: first.spot, score: first.score, which: 'the top spot in your list', scores: scoredRows.map((r) => r.score), day: scorer.date, when: fitPart === 'day' ? 'today' : 'tonight', only: f.speciesId || null,
    part: fitPart, kind: kindOf(f.group)
  }) : null;
  let times = null;
  chartHours = null;
  try { times = scoredRows.length ? timesBox(data, savedIds ? spots : null) : null; } catch (err) { console.warn('[habitat-finder] best times', err); }
  const body = el('div', { class: 'q-body-list' });
  // On a phone the best three come first and the charts go under the list (Lucas, 31 Dec
  // 2026). A laptop has room for all of it side by side.
  const wide = isWide();
  const names = [...list.children];
  if (names.findIndex((li) => li.querySelector('details[open]')) >= BEST_FIRST) showAllPicks();
  const short = !wide && !savedIds && !allPicks && names.length > BEST_FIRST + 1;
  const morePicks = short ? el('button', { type: 'button', class: 'btn more-picks', 'data-more-picks': '' }, `Show ${names.length - BEST_FIRST} more`) : null;
  const tail = [vetoLine, rest.length ? more : null].filter(Boolean);
  if (short) {
    for (const n of [...names.slice(BEST_FIRST), ...tail]) n.hidden = true;
    morePicks.addEventListener('click', () => {
      showAllPicks();
      for (const n of [...names, ...tail]) n.hidden = false;
      morePicks.remove();
      names[BEST_FIRST].querySelector('summary')?.focus({ preventScroll: true });
    });
  }
  const charts = [times, fit].filter(Boolean);
  root.replaceChildren(
    el('h2', {}, 'Today'),
    ...(scorer ? [eveningLine(), ...(staleForecast() ? [asOfLine()] : []), warningsLine()] : []),
    ...(scored ? [goLegend()] : [el('div', { class: 'meta' }, note)]),
    ...[lostLine()].filter(Boolean),
    // Filter sits at the end of the Day and Night row (Lucas, 31 Dec 2026).
    el('div', { class: 'when-row' }, todayBubbles(), toolFold('tonight', 'Filter', [currentFilter.savedOnly, currentFilter.unseen, currentFilter.targetsOnly, lateOn(currentFilter), scored && tonightSort !== 'site'].filter(Boolean).length,
      el('div', { class: 'q-tools' }, el('span', { class: 'q-keep' }, savedChip(), ...keepChips()), ...(scored ? [sortBar] : [])))),
    ...(scored ? [nightVerdict(data)] : []),
    // Near the top, under the verdict, not below the picks (Lucas, 30 Dec 2026).
    ...[recently()].filter(Boolean),
    ...(wide ? charts : []),
    body);
  body.replaceChildren(
    el('h3', { class: 'q-section' }, savedIds ? `Saved ${{ walk: 'walks', cruise: 'road cruises' }[currentFilter.mode] || 'spots'}${filterWords()}` : `Best ${{ walk: 'walks', cruise: 'road cruises' }[currentFilter.mode] || 'walks and cruises'} ${whenWord()}${filterWords()}`),
    ...(rough ? [rough] : []),
    spots.length ? list : emptyCard(savedIds ? noSavedText() : noFrogsByDay() ?? 'No spots match the map filters.'),
    ...(morePicks ? [morePicks] : []),
    ...(vetoLine ? [vetoLine] : []),
    ...(cruise && !savedIds ? [cruise] : []),
    ...(shutCard ? [shutCard] : []),
    ...(rest.length ? [more] : []),
    ...(wide ? [] : charts),
    ...(scorer && !staleForecast() ? [asOfLine()] : [])
  );
}

/**
 * The top of Today and Plan (Lucas, 26 and 28 Dec 2026): day or night, then
 * which animals. One kind can be on at once; tap it again for every animal.
 */
function bubbles({ time, kind, onTime, onKind }) {
  return el('div', { class: 'plan-chips', role: 'group', 'aria-label': 'When, and which animals' },
    dayNightSwitch({}, time, onTime),
    el('span', { class: 'chips-break', 'aria-hidden': 'true' }),
    ...FILTER_KINDS.map((k) => {
      const b = el('button', { type: 'button', 'aria-pressed': String(kind === k.id), 'data-pick': k.id }, k.label);
      b.addEventListener('click', () => onKind(kind === k.id ? 'all' : k.id));
      return b;
    }));
}
/**
 * Day or night, never both (Lucas, 28 Dec 2026: it must be obvious which one
 * you are looking at). The same switch sits on the map under Filter and at the
 * top of Today and Plan, and all three work the one filter.
 */
const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.6" fill="currentColor"/><path d="M12 2v2.6M12 19.4V22M2 12h2.6M19.4 12H22M4.9 4.9l1.9 1.9M17.2 17.2l1.9 1.9M4.9 19.1l1.9-1.9M17.2 6.8l1.9-1.9"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.2A8.3 8.3 0 0 1 9.8 4a8.3 8.3 0 1 0 10.2 10.2z" fill="currentColor"/></svg>';
function dayNightSwitch(attrs = {}, time = currentFilter.time, onTime = pickTime) {
  const side = (value, label, icon) => {
    const b = el('button', { type: 'button', 'data-when': value });
    b.innerHTML = icon;
    b.append(label);
    b.addEventListener('click', () => onTime(value));
    return b;
  };
  const node = el('div', { class: 'day-night', role: 'group', 'aria-label': 'Day or night', ...attrs }, side('day', 'Day', SUN), side('night', 'Night', MOON));
  markWhen(node, { time });
  return node;
}
function markWhen(node, f) {
  node.dataset.on = f.time;
  for (const b of node.querySelectorAll('[data-when]')) b.setAttribute('aria-pressed', String(b.dataset.when === f.time));
}
const pickTime = (value) => { if (currentFilter.time !== value || currentFilter.speciesId) setWhen(value); };
/** Go to 'day' or 'night'. A target that is out at the other time is let go, and says so. */
function setWhen(value) {
  const patch = value === 'day' ? { time: value, late: false } : { time: value };
  const sp = currentFilter.speciesId && speciesById.get(currentFilter.speciesId);
  if (sp && targetTime(sp) !== patch.time) {
    timeBeforeTarget = null;
    mapCtl?.setFilter({ ...patch, speciesId: null });
    drawTargetChip(null);
    mapNote(`${sp.commonName} is out ${patch.time === 'day' ? 'at night' : 'by day'}, so it is no longer your target.`, 5000);
  } else mapCtl?.setFilter(patch);
}
/**
 * Late night (Lucas, 1 Jan 2027): only spots where no gate shuts the car in or
 * out. One switch for Map, Today and Plan; turning it on by day goes to night.
 */
function setLate(on) {
  if (on) setWhen('night');
  mapCtl?.setFilter({ late: on });
}
const LATE_TITLE = 'Only spots you can drive to, park at and leave at any hour of the night';
const gateFits = (s) => !lateOn(currentFilter) || staysOpen(s);
/** What Late night leaves out of the search, so nothing goes missing without a word. */
function lateNote(f) {
  if (!lateOn(f) || !appData) return '';
  const out = candidates(f.savedOnly ? appData.spots : spotsInReach(), { ...f, late: false }).filter((s) => !isLight(s) && !isClosed(s.id) && !staysOpen(s));
  const unknown = out.filter((s) => s.parking.nightGate?.status === 'unknown').length;
  const bits = [out.length - unknown ? `${out.length - unknown} behind a gate that locks` : null, unknown ? `${unknown} where nobody could find out` : null].filter(Boolean);
  return bits.length ? `Late night leaves out ${out.length} spot${out.length === 1 ? '' : 's'}: ${bits.join(' and ')}.` : '';
}
/** Frogs have no day spots, so say where they are rather than show an empty list. */
const noFrogsByDay = (f = currentFilter) => (f.group === 'frogs' && f.time === 'day' && !f.speciesId ? 'Frogs are out at night. Switch to Night to see their spots.' : null);

/** Today's switch and bubbles are the map's filters, so the two always agree. */
const todayBubbles = () => bubbles({
  time: currentFilter.time, kind: currentFilter.speciesId ? null : currentFilter.group, onTime: pickTime,
  onKind: (id) => {
    if (currentFilter.speciesId) setTarget(null);
    pressToggle('group', id);
    mapCtl?.setFilter({ group: id });
  }
});
function pressToggle(key, value) {
  const tog = document.querySelector(`[data-toggle="${key}"]`);
  const btn = tog?.querySelector(`[data-value="${value}"]`);
  if (btn) pressOne(tog, btn);
}

// Saved spots only (Lucas, 22 and 27 Dec 2026): one switch for Map and Today.
function setSaved(on) {
  useSaved(loadSaved());
  document.getElementById('saved-only')?.setAttribute('aria-pressed', String(on));
  mapCtl?.setFilter({ savedOnly: on }, { fit: true });
}
/** A star went on or off: the Saved filter follows at once. */
function savedChanged() {
  useSaved(loadSaved());
  if (currentFilter.savedOnly) mapCtl?.setFilter({});
}
const noSavedText = () => (loadSaved().length ? 'None of your saved spots match the other filters.' : 'No saved spots yet. Tap the \u2606 on any spot page to save it.');
function savedChip() {
  const b = el('button', { type: 'button', class: 'chip unseen-chip saved-chip', 'data-saved-filter': '', 'aria-pressed': String(!!currentFilter.savedOnly), title: 'Show only your saved spots' }, el('span', { class: 'mk mk-saved', 'aria-hidden': 'true' }, '\u2605'), 'Saved');
  b.addEventListener('click', () => setSaved(!currentFilter.savedOnly));
  return b;
}

// Search every spot, from the top bar on any tab (Lucas, 28 Dec 2026; it was a box on Today).
let spotSearch = null;
let fromSearch = false; // the open spot was a search result, so closing it goes back to the results
function searchRow(spot, km) {
  const row = scorer?.rows.get(spot.id);
  const site = row ? siteAt(spot.id, km) : null;
  const area = appData.subareas?.find((x) => x.id === spot.subareaId)?.name.replace(/ \(.*\)$/, '');
  return [
    el('div', { class: 'q-hit-top' }, el('span', { class: 'name' }, ...[savedMark(spot.id)].filter(Boolean), spot.name, placeKm(spot)), site ? el('b', { class: `q-pct go-${siteGo(site).level}` }, String(hundred(site.ten)), outOfTen(site)) : el('span', {})),
    el('div', { class: 'meta' }, [area, spot.state, `${km < 10 ? km : Math.round(km)} km`, isClosed(spot.id) ? 'closed today' : spot.difficulty.level].filter(Boolean).join(' \u00b7 '))
  ];
}

// Planner (Lucas, 20 Dec): the next 7 nights. Layout "strip with best
// outings": a day strip on top (tap a day for its spots), the best nights
// ranked underneath. Chase everything, a group, or one species.
let plannerRoot = null;
let plannerData = null;
let planMetric = 'all'; // all, a kind of animal (animals.js) or a species id
let planDay = null;
let planToken = 0;

// The tile's word on a night over a safety limit: the main reason, with its number (gusts 50 km/h).
const warnWord = (vs) => {
  const v = vs.find((x) => /gust/i.test(x.id)) ?? vs[0];
  if (!v) return 'not advised';
  return /gust/i.test(v.id) && Number.isFinite(v.value) ? `gusts ${Math.round(v.value)} km/h` : vetoWord(v);
};
const vetoWord = (v) => (/gust/i.test(v.id) ? 'gusty' : /storm/i.test(v.id) ? 'storms' : /flood|rain/i.test(v.id) ? 'heavy rain' : 'unsafe');


function planSpecies(data, spots) {
  const ids = new Set(spots.flatMap((s) => s.zones.flatMap((z) => z.targets || []).map((t) => t.speciesId)));
  return data.species.filter((s) => ids.has(s.id)).sort((a, b) => a.commonName.localeCompare(b.commonName));
}

/**
 * Score the week quietly once Today is up and the phone is free, so Plan opens
 * at once however many spots there are. Opening Plan sooner scores what is left.
 */
let planReadied = null;
function readyPlan(data) {
  if (!scorer || planReadied === scorer) return;
  planReadied = scorer;
  setTimeout(() => {
    if (document.visibilityState !== 'visible' || planReadied !== scorer) return;
    scorer.scoreWeek(data.spots.filter((s) => !isLight(s) && !isClosed(s.id)), scorer.nextDates(7), { quiet: true }).catch((err) => console.warn('[habitat-finder] week ahead', err));
  }, 4000);
}

/**
 * Great-night alerts on the phone (night-alert.js), in the app only: set again
 * from the newest forecast once Today is up, and when home or the distance changes.
 * They are about nights near home, or the start point while no home is set.
 */
let alertsFor = null;
let alertsAt = 0;
function readyAlerts(data) {
  const phone = scorer && dataDir() === 'data' ? phoneNotices() : null;
  if (!phone) return;
  const origin = savedHome() || currentFilter.origin || START;
  const radiusKm = currentFilter.radiusKm || 30;
  const key = `${origin.lat},${origin.lng},${radiusKm}`;
  if (key === alertsFor) return;
  alertsFor = key;
  clearTimeout(alertsAt);
  alertsAt = setTimeout(() => setAlerts(data, phone, origin, radiusKm, () => key === alertsFor).catch((err) => { console.warn('[habitat-finder] great-night alerts', err?.message); if (key === alertsFor) alertsFor = null; }), 3000);
}
async function setAlerts(data, phone, origin, radiusKm, wanted) {
  // Never the phone's question over a walk being recorded, our own welcome or a half-filled form: the next opening asks.
  const mayAsk = () => !busy() && !document.querySelector('[data-welcome-skip]') && !readStore(localStorage, ACTIVE_KEY, null);
  if (!await phone.allowed(mayAsk)) { if (!mayAsk()) alertsFor = null; return; }
  const away = areas ? areas.needed({ origin, radiusKm }).filter((id) => !scoredAreas.has(id)) : [];
  if (away.length) await joinAreas(away);
  // Without all of home's spots the night can't be rated: what the phone holds stays.
  if (away.some((id) => !scoredAreas.has(id))) return;
  const near = data.spots.filter((s) => !isLight(s) && !isClosed(s.id) && matchesTime(s, 'night') && !s.openHoursOnly)
    .map((spot) => ({ spot, id: spot.id, name: spot.name, km: kmBetween(origin, spot.location) })).filter((s) => s.km <= radiusKm);
  const dates = scorer.nextDates(7);
  await scorer.scoreWeek(near.map((s) => s.spot), dates, { quiet: true });
  if (wanted()) await tellPhone(phone, nightAlerts({ spots: near, dates, scoreOf: (s, date) => scorer.wholeNight(s.spot, date), radiusKm, asOf: scorer.status().forecastAsOf }));
}

async function drawPlanner() {
  const root = plannerRoot;
  const data = plannerData;
  if (!root || !data) return;
  // Every open spot inside the search distance (Lucas, 27 Dec 2026), not only the map's top few.
  const origin = currentFilter.origin || START;
  const kind = kindOf(planMetric);
  const chasing = !kind && planMetric !== 'all'; // one species, by day or by night as it lives
  // Day or night is the same choice as on Map and Today.
  const when = chasing ? targetTime(speciesById.get(planMetric)) : currentFilter.time;
  // Every animal together is scored out of 100; a kind of animal or a species too, with its chance beside it.
  const metric = planMetric === 'all' ? when : planMetric;
  // Night chases only rank spots with night targets: a daytime basking cruise
  // would otherwise top a vetoed night with 0% for everything (Lucas, 21 Dec).
  // The same goes for gated roads open only by day.
  const fits = (s) => (chasing ? hasTarget(s, planMetric)
    : matchesTime(s, when, kind?.id) && !(s.openHoursOnly && when === 'night'));
  const byDay = when === 'day';
  // Colours compare the whole region, so all of it is scored, but only these are shown.
  const compared = data.spots.filter((s) => !isLight(s) && !isClosed(s.id) && fits(s));
  const spots = compared.filter((s) => inRadius(s) && (when !== 'night' || !currentFilter.late || staysOpen(s)));
  const within = `within ${currentFilter.radiusKm} km of ${{ 'My location': 'you', Home: 'home' }[origin.name] || shortName(origin.name || 'your start point')}`;
  const kmById = new Map(spots.map((s) => [s.id, Math.round(kmBetween(origin, s.location) * 10) / 10]));
  // Each day's weather is read at the closest spot, the evening's unless only day is on.
  const closest = [...spots].sort((a, b) => kmFrom(origin, a) - kmFrom(origin, b))[0];
  const wxAt = (spot, d, day) => (spot ? scorer.weatherAt(spot, d)?.[day ? 'dusk' : 'night'] ?? null : null);
  const wxOn = (d) => wxAt(closest, d, byDay);
  // Storms that touch the outing: for a night from 3pm, as on Today; a day until 6pm.
  const stormsOn = (d) => {
    // A night's storm word counts the evening on, not an afternoon storm that has passed by dark.
    const hours = scorer.stormHours(d, byDay ? 8 : 18);
    const [likely, possible] = [hours.likely, hours.possible].map((hs) => (byDay ? hs.filter((h) => h < 18) : hs));
    return { storm: likely.length ? 2 : possible.length ? 1 : 0, hours: likely.length ? likely : possible };
  };
  const shutN = spotsInReach().filter((s) => isClosed(s.id)).length;
  const head = [el('h2', {}, 'Plan'), el('div', { class: 'meta' }, `Next 7 days, ${spots.length} spot${spots.length === 1 ? '' : 's'} ${within}.${shutN ? ` ${shutN} spot${shutN === 1 ? '' : 's'} closed by the park left out (closures have no end date in the feed, so check the alert).` : ''}`)];
  if (!scorer) {
    root.replaceChildren(...head, emptyCard('The forecast loads on the real data only.'));
    return;
  }
  const token = ++planToken;
  if (areas && bringFor(currentFilter)) { // the map draws Plan again once they are in
    root.replaceChildren(...head, el('div', { class: 'meta', 'data-planner-loading': '' }, 'Scoring the week ahead...'));
    return;
  }
  const lost = lostLine();
  if (lost) head.push(lost);
  const dates = scorer.nextDates(7);
  const have = compared.every((s) => dates.every((d) => scorer.weekRows.has(`${s.id}|${d}`)));
  if (!have) {
    root.replaceChildren(...head, el('div', { class: 'meta', 'data-planner-loading': '' }, 'Scoring the week ahead...'));
    await scorer.scoreWeek(compared, dates);
    if (token !== planToken) return;
  }
  const rows = spots.flatMap((s) => dates.map((d) => scorer.weekRows.get(`${s.id}|${d}`)).filter(Boolean));
  const siteFor = (row, time) => scorer.siteFor(row, kmById.get(row.spot.id) ?? null, time);
  const kindFor = (row, metric) => kindChance(row.score, kindOf(metric), scorer.partsFor(row.spot, when, row.date), taxonOf);
  const zero = planMetric === 'all' ? '0.0' : '0%';
  const hoursOf = (x) => windowText(x?.part ?? (byDay ? 'day' : 'night'), x?.row.score);
  // Each day's own rating near the start, apart from its best spots.
  const chase = planMetric === 'all' ? {} : kind ? { kind } : { speciesId: planMetric };
  const days = planDays(rows, dates, metric, siteFor, kindFor, when).map((d) => {
    const parts = scorer.partsNow(when, d.date);
    const ratings = parts.map((part) => ratingFor(spots, (s) => scorer.weekRows.get(`${s.id}|${d.date}`)?.score, part, chase)).filter(Boolean);
    return { ...d, ratings, rating: betterRating(ratings) };
  });
  if (!planDay || !dates.includes(planDay)) planDay = bestOutings(days, 1)[0]?.date || dates[0];
  const species = new Map(data.species.map((x) => [x.id, x]));

  const noFrogs = noFrogsByDay({ group: kind?.id, time: when });

  // What to chase: the bubbles plus a species menu.
  const chips = bubbles({
    time: when, kind: kind?.id ?? null,
    onKind: (id) => { planMetric = id; drawPlanner(); },
    onTime: (value) => {
      if (value === when) return;
      if (chasing) planMetric = 'all'; // it is out at the other time
      if (currentFilter.time === value) drawPlanner();
      else setWhen(value);
    }
  });
  const pick = el('select', { class: 'q-sort plan-species', 'aria-label': 'Best time for a species' },
    el('option', { value: '' }, 'A species...'),
    ...planSpecies(data, spots).map((x) => el('option', { value: x.id }, x.commonName)));
  pick.value = chasing ? planMetric : '';
  pick.addEventListener('change', () => { planMetric = pick.value || 'all'; drawPlanner(); });

  // Day strip.
  const strip = el('div', { class: 'plan-strip', role: 'list' });
  for (const d of days) {
    const w = wxOn(d.date);
    const words = dayWords(w, stormsOn(d.date));
    const lab = dayLabel(d.date, scorer.date);
    const b = el('button', { type: 'button', class: `plan-day${d.date === planDay ? ' on' : ''}`, 'data-date': d.date, role: 'listitem' },
      el('b', {}, lab.day), el('span', {}, lab.num),
      el('span', { class: 't' }, words.temp, words.temp ? el('small', {}, byDay ? ' day' : ' night') : ''),
      el('span', { class: 'r' }, d.rating?.go.warn ? warnWord(d.rating.vetoes) : words.word),
      el('span', { class: 'past' }, words.past),
      el('span', { class: `sc go-${d.rating?.go.level ?? 'na'}` }, d.rating?.go.word ?? ''),
      d.rating ? el('span', { class: `plan-bar go-${d.rating.go.level}`, 'aria-hidden': 'true' }, el('i', { style: `width:${d.rating.ten * 10}%` })) : '');
    b.addEventListener('click', () => { planDay = d.date; drawPlanner(); });
    strip.append(b);
  }

  // The chosen day.
  const stormWords = ({ storm, hours }) => (storm ? [' ', el('b', { class: 'storm-note' }, storm === 2 ? `Storms likely near some spots, ${hourSpan(hours)}.` : `Storm possible near some spots, ${hourSpan(hours)} (1 of 3 forecasts).`)] : []);
  const day = days.find((d) => d.date === planDay);
  const shown = day.best ? day.ranked : day.ifCalm;
  const dl = dayLabel(planDay, scorer.date);
  const list = el('ul', { class: 'spot-list plan-spots' });
  // Walks first, then the best couple of cruise roads (Lucas, 21 Dec).
  const isCruise = (x) => x.row.spot.methods.includes('road-cruise');
  const walks = shown.filter((x) => !isCruise(x)).slice(0, 5);
  const cruises = shown.filter(isCruise).slice(0, 2);
  for (const x of [...walks, ...cruises]) {
    if (x === cruises[0]) list.append(el('li', { class: 'q-section plan-cruise-head' }, 'Road cruising'));
    const { score, spot } = x.row;
    const kindsHere = groupsShown(spotView(spot.openHoursOnly ? onlyParts(score, 'day') : score, species, { time: when, part: x.part ?? when }));
    const pc = (g) => el('span', { class: goClass(g.chance, { group: g.group, table: g.table, spotBest: g.best }, score.night) }, `${g.pct}%`);
    list.append(el('li', { class: 'row', 'data-spot-id': x.row.spot.id },
      el('div', { class: 'q-top' }, el('span', { class: 'name' }, ...[savedMark(x.row.spot.id)].filter(Boolean), x.row.spot.name, placeKm(x.row.spot, kmById.get(x.row.spot.id))), day.best ? el('b', { class: `q-pct${x.go ? ` go-${x.go.level}` : ''}` }, x.label) : el('b', { class: 'q-pct go-0' }, zero, el('small', {}, ` ${x.label} if it eases`))),
      el('div', { class: 'meta go-text' }, ...kindsHere.flatMap((g, i) => [i ? `, ${g.label.toLowerCase()} ` : day.best ? `${g.label} ` : `If it eases: ${g.label.toLowerCase()} `, pc(g)]))));
  }
  const dayCard = el('div', { class: 'card plan-daycard' },
    el('div', { class: 'q-top' }, el('b', {}, `${dl.day}${dl.num ? ` ${dl.num}` : ''}`)),
    el('div', { class: 'meta plan-wx' }, `${weatherLine(wxOn(planDay), { day: byDay })}.`, ...stormWords(stormsOn(planDay))),
    ...(day.ratings.length ? [el('div', { class: 'plan-rate' }, ...day.ratings.map((r) => el('div', { 'data-rate': r.part },
      `${r.part === 'day' ? 'By day' : 'After dark'} `, el('b', { class: `go-${r.go.level}` }, r.go.word), ratingWhy(r) ? `, ${ratingWhy(r)}` : '')))] : []),
    ...(!day.best && day.vetoes.length ? [el('div', { class: 'plan-veto' }, `Not ${byDay ? 'this day' : 'this night'} as forecast: ${day.vetoes.map((v) => v.label.toLowerCase()).join(', ')}. ${planDay === scorer.date ? '' : 'Forecasts this far out often change, so check again closer to the day. '}If it eases, these would be best:`)] : []),
    el('div', { class: 'label' }, `Best spots, ${hoursOf(shown[0])}`),
    shown.length ? list : el('div', { class: 'meta' }, !spots.length ? noFrogs ?? `No spots ${within} for this. Tap the place at the top to search further.` : wxOn(planDay) ? 'No chance at these spots then.' : 'No forecast right now, so these spots can\u2019t be scored. Try again soon.'));
  if (!day.best) list.classList.add('if-calm');

  // The spot at the top of the list below, as on Today.
  const top = walks[0] ?? cruises[0];
  const fitDay = !chasing ? (top?.part ?? (byDay ? 'day' : 'night')) === 'day' : byDay;
  const fit = fitCard(data, 'plan', {
    spot: top?.row.spot ?? spots[0], score: top?.row.score, which: 'the top spot in the list that day', scores: rows.filter((r) => r.date === planDay).map((r) => r.score), day: planDay,
    when: planDay === scorer.date ? (fitDay ? 'today' : 'tonight') : `on ${dl.day} ${dl.num}`, only: chasing ? planMetric : null, part: fitDay ? 'day' : 'night', kind
  });

  const fold = toolFold('plan', 'Filter', [pick.value, currentFilter.unseen, currentFilter.targetsOnly, lateOn(currentFilter)].filter(Boolean).length,
    el('div', { class: 'q-tools' }, el('span', { class: 'q-keep' }, ...keepChips()), pick));
  root.replaceChildren(...head, goLegend(), el('div', { class: 'when-row' }, chips, fold), strip, updatedLine(), ...(fit ? [fit] : []), dayCard);
}

// Spot detail (layout A with numbered stops, see src/spot-detail.js).
let appData = null;
let openSpotId = null;
let recce = null;
let confirmRow = null;
let reports = null;
let spotEdits = null;
let myStops = null;
let editsBox = null;
let spotEditsShown = '';
// Live walk and route drawer, over the same map (src/walk-map.js).
let walkMap = null;
let spotReturnTab = 'tonight';
const spotRoutes = new Map();
// Every route is light at the start. A spot's lines come when it is opened (src/route-lines.js).
let routeLines = null;
let linesFailed = null; // the open spot, when its lines could not be reached
/** Fetch the open spot's lines and draw it again, in place, once they are here. */
function bringLines(id) {
  routeLines.load(id).then((ok) => {
    if (openSpotId !== id || document.body.dataset.view !== 'spot' || walkMap?.isOpen()) return;
    linesFailed = ok ? null : id;
    // Someone adding a road or gate keeps their form: only the map changes.
    if (!recce?.isOpen()) redrawSpot();
    else if (ok) showSpotOnMap(appData.spots.find((s) => s.id === id), document.getElementById('tab-spot').dataset.route, false);
  });
}
// Signal can go at any time out there: have the lines ready for the walks most
// likely to be opened next, which are his saved spots and today's picks.
let readyTimer = null;
function readyLines() {
  clearTimeout(readyTimer);
  readyTimer = setTimeout(() => routeLines?.loadAll([...loadSaved(), ...picked.map((p) => p.spot.id)]), 3000);
}

function showSpotOnMap(spot, optionId, fit) {
  mapCtl?.showSite(spot, spotRoutes.get(spot.id) || null, optionId, ROUTE_COLOURS, (opt) => openSpot(spot.id, opt, false), fit, (n) => markStop(document.getElementById('tab-spot'), n, true));
}

/** The best potential score screen of a spot (src/best-screen.js), on the outing and animal given. */
async function showBest(id, start) {
  const spot = appData.spots.find((s) => s.id === id);
  const row = scorer?.rows.get(id);
  if (!spot || !row) return;
  try {
    const record = await loadSpotBest(row.score.region, id);
    if (!record || openSpotId !== id || document.body.dataset.view !== 'spot') return;
    const { score, sites, taxonOf: taxon, bestOf, speciesOf } = scoresFor(spot, row.score, siteAt(id, kmTo(spot)), speciesById);
    const bests = bestsFor({ record, rows: scoreBoxes(score, sites, taxon, bestOf), speciesOf, taxonOf: taxon });
    openBest({ name: spot.name, bests, start, photosOf: (sid) => (appData['species-photos'] || []).find((p) => p.id === sid)?.photos || [], onOpenSpecies: openSpecies });
    checkBack();
  } catch (err) {
    console.warn('[habitat-finder] best potential score', err);
    mapNote('This needs signal the first time. Try again when you have some.');
  }
}

// The box open on a spot page, kept while that spot stays open (a new score or route redraws it).
let spotBox = null;
/** What the score grid on a spot page reads (src/spot-scores.js): day and night apart, whatever the filter shows. */
function scoresFor(spot, full, site, species) {
  const score = scoreShown(spot, full);
  const km = kmTo(spot);
  const parts = spot.openHoursOnly ? ['day'] : ['day', 'night'];
  // Coloured on the scale of the list it was opened from; an outing the list leaves out is on its own.
  const outingsFor = (part) => (partsNow().includes(part) ? partsNow() : [part]);
  const sites = Object.fromEntries(parts.map((part) => [part, site?.part === part ? site : { ...scorer.site(spot.id, km, part), outings: outingsFor(part) }]));
  const target = currentFilter.speciesId ? speciesById.get(currentFilter.speciesId) : null;
  const kindId = target ? KINDS.find((k) => k.taxon === target.taxon)?.id : currentFilter.group;
  if (spotBox?.id !== spot.id) spotBox = { id: spot.id, part: target ? targetTime(target) : focusOf(score, spot)?.part ?? site.part, kind: kindId };
  return {
    score, sites, taxonOf, bestOf: (table) => scorer.bestChance(spot, table), start: spotBox,
    // The top row names what is scored (Lucas, 29 Dec 2026: not "All animals" with a filter on).
    allLabel: ((t) => (t ? t[0].toUpperCase() + t.slice(1) : 'All animals'))(animalsText({ unseen: currentFilter.unseen, targetsOnly: currentFilter.targetsOnly, group: 'all' })),
    weatherBestOf: (key) => scorer.weatherBest(spot, key),
    onPick: (box) => { Object.assign(spotBox, box); }, // the same object, so the filter it holds stays with it
    onBest: dataDir() === 'data' && scorer.bestChance(spot, parts[0]) !== null ? (box) => showBest(spot.id, box) : null,
    speciesOf: (part) => spotView(score, species, { time: part, part }).allSpecies,
    // Life list as it is now: everything found, seen or heard.
    notableOf: (items) => pickNotable(items, { speciesById: species, profiles: scorer.profilesAt(spot), life: new Set((intelApi?.getLife?.() ?? new Map()).keys()), targets: new Set(starred) }),
    whyOf: ({ part, kind }) => whySpot({ spot, bush: scorer.bushAt(spot.id), score, site: sites[part], speciesById: species, profiles: scorer.profilesAt(spot), route: spotRoutes.get(spot.id) || null, check: (appData['spot-habitat'] || []).find((c) => c.id === spot.id), km, filter: { group: kind, parts: [part] } })
  };
}

function openSpot(asked, optionId, fit = true) {
  const id = spotNow(asked);
  const spot = appData?.spots.find((s) => s.id === id);
  // A tap always does something, even with an old copy of the app that lacks the spot.
  if (!spot) { if (appData) mapNote('That spot is not in the copy of the app on this phone. Close the app and open it again with signal.', 6000); return; }
  const root = document.getElementById('tab-spot');
  if (!root) return;
  if (isLight(spot)) { openFar(spot, optionId, fit); return; }
  if (document.body.dataset.view !== 'spot') { spotReturnTab = document.body.dataset.view || 'tonight'; fromSearch = false; }
  const route = spotRoutes.get(id) || null;
  const selected = optionId || defaultOption(route)?.id || null;
  const species = new Map(appData.species.map((s) => [s.id, s]));
  const row = scorer?.rows.get(id);
  const site = row ? siteAt(id, kmTo(spot)) : null;
  const fresh = openSpotId !== id; // not the same page drawn again
  openSpotId = id;
  const stopPlaces = new Map((appData['stop-places'] || []).map((r) => [r.id, r]));
  const waiting = !routeLines.has(id);
  if (linesFailed !== id || !waiting) linesFailed = null;
  renderSpotDetail(root, {
    spot,
    route,
    access: appData.access.find((a) => a.id === spot.accessId),
    closure: closures.get(id),
    outside: outsideParking(spot, appData.spots, route),
    onShowAfterGate: () => mapCtl?.showAfterGate(),
    alertsChecked,
    tracking: trackingOf(spot, appData.access.find((a) => a.id === spot.accessId), alertStates),
    sightings: (appData.sightings || []).find((f) => f.id === id) || null,
    sightingsChecked: checkedWords(newSightings, sightingsChecked),
    today: localDate(),
    speciesById: species,
    stopPlaces,
    rockTypes: appData['rock-types'] || [],
    habitatChecks: appData['spot-habitat'] || [],
    waterTests: appData['water-tests'] || [],
    localRecord: localRecords(appData).get(id) || null,
    speciesCount: speciesCountAt(id),
    parkSpecies: dataDir() === 'data' ? loadParkSpecies : null,
    suited: row ? Object.values(row.score.groups).flatMap((g) => g.species) : null,
    night: row?.score.night,
    scores: row ? scoresFor(spot, row.score, site, species) : null,
    photosOf: (sid) => (appData['species-photos'] || []).find((p) => p.id === sid)?.photos || [],
    onOpenSpecies: openSpecies,
    selected,
    noRouteReason: route?.notMapped,
    linesFailed: linesFailed === id,
    onRetryLines: () => { linesFailed = null; redrawSpot(); },
    onSelect: (opt) => openSpot(id, opt),
    onStopTap: (n) => mapCtl?.focusStop(n),
    onClose: () => closeSpot(),
    backupSpot: appData.spots.find((x) => x.id === spot.openHoursOnly?.backupSpotId) || null,
    onOpenSpot: (other) => openSpot(other),
    spotsById: new Map(appData.spots.map((s) => [s.id, s])),
    accessById: new Map(appData.access.map((a) => [a.id, a])),
    onLog: () => { meApi?.showPane('walks'); logApi?.pickSpot(id); showTab('me'); },
    isSaved: loadSaved().includes(id),
    onToggleSave: () => { toggleSaved(id); savedChanged(); readyLines(); offlineApi?.spotsChanged(); meApi?.refresh(); drawTonight(); openSpot(id, selected, false); },
    onShare: () => shareSpot(spot),
    myStopsCard: recce?.stopsCard(spot, (stop) => recce.start(mapCtl.map, spot, stop), { speciesById: species, places: stopPlaces, month: Number(localDate().slice(5, 7)) }),
    recceCard: recce?.card(id, (rec) => recce.start(mapCtl.map, spot, rec)),
    confirmRow: confirmRow?.(id),
    reportCard: reports?.card(id),
    editButton: recce && mapCtl ? recce.editButton(() => recce.start(mapCtl.map, spot), toLogin, reports?.button(spot)) : null
  });
  showTab('spot');
  root.dataset.spot = id;
  root.dataset.route = selected ?? '';
  showSpotOnMap(spot, selected, fit);
  if (mapCtl) recce?.draw(mapCtl.map, id);
  spotEditsShown = recce?.print(id);
  if (fresh) document.getElementById('sheet').scrollTop = 0;
  if (waiting && !linesFailed) bringLines(id);
  // Explore brings an area in without scoring it: scored now that one of its spots is open.
  const unscored = !row && scorer && areas ? areas.areasOf([id]).filter((a) => areas.here.has(a) && !scoredAreas.has(a)) : [];
  if (unscored.length) joinAreas(unscored).then(() => { if (openSpotId === id && document.body.dataset.view === 'spot' && scorer.rows.has(id) && !recce?.isOpen() && !walkMap?.isOpen()) redrawSpot(); });
  if (location.hash !== `#spot=${id}`) history.pushState(null, '', `#spot=${id}`);
}

/** A spot whose area is not here yet: its name at once, the rest when it comes. */
function openFar(spot, optionId, fit) {
  const root = document.getElementById('tab-spot');
  if (document.body.dataset.view !== 'spot') { spotReturnTab = document.body.dataset.view || 'tonight'; fromSearch = false; }
  openSpotId = spot.id;
  const back = el('button', { type: 'button', class: 'sd-back', 'aria-label': 'Close' }, '\u00d7');
  back.addEventListener('click', closeSpot);
  const line = el('div', { class: 'meta', role: 'status', 'data-spot-loading': '' }, 'Loading this spot...');
  root.replaceChildren(el('div', { class: 'q-top' }, el('h2', {}, spot.name), back), line);
  root.dataset.spot = spot.id;
  root.dataset.route = '';
  showTab('spot');
  document.getElementById('sheet').scrollTop = 0;
  if (location.hash !== `#spot=${spot.id}`) history.pushState(null, '', `#spot=${spot.id}`);
  areas.forget(); // tapped, so tried now
  const still = () => openSpotId === spot.id && document.body.dataset.view === 'spot';
  areas.bring(areas.areasOf([spot.id])).then(async (got) => {
    if (still() && !isLight(spot)) openSpot(spot.id, optionId, fit);
    else if (still()) {
      const again = el('button', { type: 'button', class: 'btn' }, 'Try again');
      again.addEventListener('click', () => openFar(spot, optionId, fit));
      line.replaceChildren('This spot could not load. It needs signal. ', again);
    }
    if (!got.length) return;
    await joinAreas(got);
    if (still() && !recce?.isOpen()) redrawSpot();
  });
}

// Share a night (option A, picture card, Lucas 20 Dec). The phone's share sheet
// does the sending; nothing leaves the app without Lucas picking who.
async function shareSpot(spot) {
  const species = new Map(appData.species.map((s) => [s.id, s]));
  const row = scorer?.rows.get(spot.id);
  const date = scorer?.date || new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
  const site = row ? siteAt(spot.id, kmTo(spot)) : null;
  const day = site?.part === 'day';
  const card = nightCard({
    spot,
    date,
    site,
    hours: day ? windowText('day', row.score) : '8 to 11pm',
    species: row ? viewOf(spot, row.score, site, species).allSpecies.filter((x) => (x.group === DAY_GROUP) === day) : [],
    weather: scorer?.weatherAt(spot, date)?.[day ? 'dusk' : 'night'] ?? null
  });
  const result = await shareNight(card);
  if (result?.fallback) showSharePreview(result);
}

// No share sheet (desktop browsers): show the card to copy or save by hand.
function showSharePreview({ text, blob }) {
  document.getElementById('share-preview')?.remove();
  const url = blob ? URL.createObjectURL(blob) : null;
  const copy = el('button', { type: 'button', class: 'btn pri' }, 'Copy text');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; } catch { copy.textContent = 'Copy failed: select the text'; }
  });
  const close = el('button', { type: 'button', class: 'sd-back', 'aria-label': 'Close' }, '\u00d7');
  const box = el('div', { id: 'share-preview', class: 'share-preview card', role: 'dialog', 'aria-label': 'Share this outing' },
    el('div', { class: 'q-top' }, el('b', {}, 'Share this outing'), close),
    ...(url ? [el('img', { src: url, alt: 'Outing card' })] : []),
    el('pre', { class: 'share-text' }, text),
    el('div', { class: 'sd-buttons' }, copy, ...(url ? [el('a', { class: 'btn', href: url, download: 'herping-today.png' }, 'Save picture')] : [])));
  close.addEventListener('click', () => { box.remove(); if (url) URL.revokeObjectURL(url); });
  document.body.append(box);
}

// Leave the spot view: put the map back to the ranked pins.
function leaveSpot() {
  openSpotId = null;
  linesFailed = null;
  spotBox = null;
  document.getElementById('zone-toast')?.remove();
  recce?.clear();
  mapCtl?.clearSite();
  if (location.hash.startsWith('#spot=')) history.pushState(null, '', location.pathname + location.search);
}

function closeSpot() {
  leaveSpot();
  showTab(spotReturnTab === 'spot' ? 'tonight' : spotReturnTab);
  backToTop(document.body.dataset.view);
  if (fromSearch) spotSearch.back();
  fromSearch = false;
}

let picked = [];
// Filters, start point and radius survive a refresh for the rest of the day, so
// reopening the app shows the same list (Lucas, 22 Dec). A new day starts clean,
// apart from a start point you picked, which stays until you change it.
const FILTER_KEY = 'hf.mapFilter.v1';
function loadFilter() {
  try {
    const kept = JSON.parse(localStorage.getItem(FILTER_KEY));
    const o = kept?.filter?.origin;
    // Dusk became Day on 26 Dec 2026.
    if (kept?.filter?.time === 'dusk') kept.filter.time = 'day';
    // Day and night together went on 28 Dec 2026: it starts on night.
    if (kept?.filter && !['day', 'night'].includes(kept.filter.time)) kept.filter.time = DEFAULT_FILTER.time;
    // So did the animal names: Geckos is part of Lizards.
    if (kept?.filter) { kept.filter.group = newKind(kept.filter.group ?? 'all'); if (!KIND_CHOICES.some(([id]) => id === kept.filter.group)) kept.filter.group = 'all'; }
    // Walks and cruises are searched together since the same day: start there once.
    if (kept?.filter && !kept.modes) kept.filter.mode = DEFAULT_FILTER.mode;
    if (kept?.date === localDate()) return { ...DEFAULT_FILTER, ...kept.filter, origin: isHomeStart(o) ? home() : o };
    return { ...DEFAULT_FILTER, origin: nextDayStart(o, home()) };
  } catch { /* private mode or an old shape: defaults */ }
  return { ...DEFAULT_FILTER, origin: home() };
}
function keepFilter(f) {
  try { localStorage.setItem(FILTER_KEY, JSON.stringify({ date: localDate(), modes: 1, filter: f })); } catch { /* private mode */ }
}
let currentFilter = loadFilter();
let rankingText = 'ranked on habitat';
let speciesById = new Map();
let starred = loadTargets();
let intelApi = null;
let logApi = null;
let meApi = null;
let homeBox = null;
let keptIntel = null; // Intel's search and filters from before a refresh
// Live scores (weather and local records). Test fixtures stay offline.
let scorer = null;
// Live park closures by spot id (src/closures.js) and when the feeds were read.
let closures = new Map();
let alertsChecked = null;
let alertStates = {};
let sightingsChecked = null;
// Posts newer than the daily file (null until read, or with no signal). They
// join the daily feed before anything is scored, so a load has one answer.
let newSightings = null;
const askNew = () => (location.hostname.endsWith('github.io') && dataDir() === 'data' ? fetchJson(NEW_URL).then(readNew, () => null) : Promise.resolve(null));
let offlineApi = null;
// What offline mode saves: today's picks, starred spots and the spots nearest the start
// point, wherever that is, as many as fit. Worked out again only when either changes.
let toSave = { key: null, spots: [] };
function offlineSpots() {
  const origin = currentFilter.origin || START;
  const all = (tonightData?.spots || []).filter((s) => !isLight(s));
  const stars = new Set(loadSaved());
  const key = JSON.stringify([origin.lat, origin.lng, picked.map((p) => p.spot.id), [...stars]]);
  if (key !== toSave.key) toSave = { key, spots: picked.length || scorer ? spotsToSave(picked.slice(0, 20).map((p) => p.spot), all, origin, spotRoutes, all.filter((s) => stars.has(s.id))) : [] };
  return toSave.spots;
}
let clearCruise = null;
let cruiseScoring = false;

// Cruise loop (option A, Lucas 20 Dec): tonight's best night cruise roads in
// range, linked into one drive from the start point.
function cruiseLoopCard(data) {
  const origin = currentFilter.origin || START;
  const inRange = spotsInReach().filter((s) => !isClosed(s.id) && gateFits(s));
  const accessById = new Map(data.access.map((a) => [a.id, a]));
  const missing = [];
  const roads = cruiseRoads(inRange, (s) => spotRoutes.get(s.id), (s) => accessById.get(s.accessId),
    (s) => {
      if (!scorer) return 1; // fixtures: no live scores, habitat only
      const row = scorer.rows.get(s.id);
      if (!row && !scorer.unscored.has(s.id)) missing.push(s);
      return row ? siteRank(scorer.site(s.id, kmBetween(origin, s.location))) : 0;
    },
    (t) => targetFits(t, 'night'));
  // Cruise roads are not on the map in Walk mode, so score them here once.
  if (missing.length && !cruiseScoring) {
    cruiseScoring = true;
    scorer.scoreAll(missing).then(() => drawTonight(), (err) => console.warn('[habitat-finder] cruise scores', err.message));
  }
  const card = cruiseCard(origin, roads, (loop) => {
    showTab('map');
    clearCruise?.();
    if (mapCtl?.map) clearCruise = showLoop(mapCtl.map, origin, loop, () => { clearCruise = null; });
  });
  if (!card) {
    // Keep the section so cruising never just vanishes: say why it is empty.
    const any = cruiseRoads(inRange, (s) => spotRoutes.get(s.id), (s) => accessById.get(s.accessId), () => 1, (t) => targetFits(t, 'night'));
    if (!any.length) return null;
    return el('section', { class: 'tonight-cruise' }, el('h3', { class: 'q-section' }, 'Road cruising'),
      el('div', { class: 'meta' }, missing.length ? "Working out tonight's chances on the cruise roads..." : any.every((r) => scorer?.unscored.has(r.spot?.id ?? r.id)) ? 'No forecast right now, so the roads can\u2019t be scored. Try again soon.' : `No cruise road has a real chance tonight (${any.length} in range). Check Plan for a better night.`));
  }
  // A couple of the best roads on their own, each with its score (Lucas, 20 Dec).
  // Roads already in the list above are not said twice.
  const listed = new Set(currentFilter.savedOnly ? [] : picked.map((p) => p.spot.id));
  const rows = roads.slice(0, 3).filter((r) => !listed.has(r.spot.id)).map((r) => {
    const km = Math.round(kmBetween(origin, r.spot.location) * 10) / 10;
    // A night drive, coloured on the same scale as the list above it.
    const night = scorer ? scorer.site(r.spot.id, km) : null;
    const site = night && { ...night, outings: partsNow() };
    return el('li', { class: 'row', 'data-spot-id': r.spot.id },
      el('div', { class: 'q-top' }, el('span', { class: 'name' }, ...[savedMark(r.spot.id)].filter(Boolean), r.spot.name, placeKm(r.spot, km)),
        site ? el('b', { class: `q-pct go-${siteGo(site).level}` }, String(hundred(site.ten)), outOfTen(site)) : el('span', {}, '')));
  });
  return el('section', { class: 'tonight-cruise' }, el('h3', { class: 'q-section' }, 'Road cruising'), card, el('ul', { class: 'spot-list' }, ...rows));
}
const isClosed = (id) => closures.get(id)?.status === 'closed';

function pressOne(group, btn) {
  group.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === btn)));
}

/**
 * How many species could turn up within the search distance (Lucas, 30 Dec 2026):
 * the small number under the place name and by the distance slider, the same as
 * Intel's My range list. It follows the ring while it is dragged.
 */
let speciesReach = { key: null, at: null };
function speciesInReach(km = currentFilter.radiusKm) {
  const o = currentFilter.origin || START;
  const key = `${o.lat},${o.lng}`;
  if (speciesReach.key !== key) speciesReach = { key, at: speciesWithin(appData, o, RADIUS_MAX) };
  return speciesReach.at?.(km) ?? null;
}
/** The start point's name inside a sentence. */
const startWord = (o) => ({ 'My location': 'you', Home: 'home' }[o.name] || shortName(o.name || 'your start point'));
function sayReach(km = currentFilter.radiusKm) {
  const n = speciesInReach(km)?.size;
  for (const [node, words] of [[document.querySelector('.place-species'), `${n} species`], [document.querySelector('.km-species'), `${n} species possible within ${km} km`]]) {
    if (!node) continue;
    node.hidden = !n; // not worked out this far from our spots
    node.textContent = n ? words : '';
  }
}

/** How you get around a spot: the length of the whole walk, or a drive. */
const wayIn = (s) => (matchesMode(s, 'walk') ? `${s.difficulty.distanceKm} km walk` : 'road cruise');

// Start point and radius: the place button in the top pill opens this panel.
let showRadius = () => {};
function startPanel(data) {
  const areas = ownAreas(data);
  const place = document.getElementById('place-btn');
  if (!place || document.getElementById('start-panel')) return;
  const input = el('input', { type: 'search', placeholder: 'Search a place', 'aria-label': 'Search a place' });
  const results = el('ul', { class: 'place-results' });
  // Any distance up to 100 km (Lucas, 26 Dec). The ring follows the thumb; spots
  // are ranked again once it is let go.
  const radius = el('input', { type: 'range', id: 'radius-slide', class: 'km-slide', min: RADIUS_MIN, max: RADIUS_MAX, step: 1 });
  // Or tap the number and type it (Lucas, 27 Dec).
  const radiusText = el('input', { type: 'text', id: 'radius-type', inputmode: 'numeric', maxlength: 3, autocomplete: 'off', enterkeyhint: 'done', 'aria-label': 'Distance in km' });
  let typing = false;
  showRadius = (km) => {
    radius.value = String(km);
    radius.style.setProperty('--fill', `${((km - RADIUS_MIN) / (RADIUS_MAX - RADIUS_MIN)) * 100}%`);
    radius.setAttribute('aria-valuetext', `${km} km`);
    if (!typing) radiusText.value = String(km);
  };
  showRadius(currentFilter.radiusKm);
  radius.addEventListener('input', () => { const km = Number(radius.value); showRadius(km); mapCtl?.previewRadius(km, { fit: true }); });
  radius.addEventListener('change', () => mapCtl?.setFilter({ radiusKm: Number(radius.value) }, { fit: true }));
  const typedKm = () => (/^\d+$/.test(radiusText.value) ? snapRadius(Number(radiusText.value)) : null);
  radiusText.addEventListener('focus', () => { typing = true; radiusText.select(); });
  radiusText.addEventListener('input', () => {
    radiusText.value = radiusText.value.replace(/\D/g, '');
    const km = typedKm();
    if (km) { showRadius(km); mapCtl?.previewRadius(km); }
  });
  // Done, a tap elsewhere or closing the panel uses what was typed. Left empty, nothing changes.
  radiusText.addEventListener('blur', () => {
    typing = false;
    const km = typedKm() ?? currentFilter.radiusKm;
    showRadius(km);
    if (km !== currentFilter.radiusKm) mapCtl?.setFilter({ radiusKm: km }, { fit: true });
    else mapCtl?.previewRadius(km);
  });
  radiusText.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') radiusText.value = '';
    if (e.key === 'Enter' || e.key === 'Escape') radiusText.blur();
  });
  // Only what this person has set or searched for (Lucas, 26 Dec): never a place of ours.
  const homeBtn = el('button', { type: 'button', class: 'chip', 'data-start': 'home' }, 'Home');
  const gps = el('button', { type: 'button', class: 'chip', 'data-start': 'gps' }, 'My GPS');
  homeBtn.addEventListener('click', () => { mapCtl?.setFilter({ origin: home() }); close(); });
  const start = (p) => { rememberPlace(p); mapCtl?.setFilter({ origin: p }); input.value = ''; results.replaceChildren(); close(); };
  const recent = el('span', { class: 'chips', 'data-start-recent': '' });
  function drawRecent() {
    const h = savedHome();
    homeBtn.hidden = !h;
    recent.replaceChildren(...recentPlaces().filter((p) => !h || kmBetween(p, h) > 0.1).map((p) => {
      const b = el('button', { type: 'button', class: 'chip', 'data-start': 'recent' }, shortName(p.name));
      b.addEventListener('click', () => start(p));
      return b;
    }));
  }
  // Back to where he is, from the panel or the round button beside the place name
  // (Lucas, 28 Dec 2026): the start point moves to GPS and the map to its radius.
  const gpsBtn = document.getElementById('gps-btn');
  const toGps = () => {
    close();
    if (!mapCtl || gpsBtn.getAttribute('aria-busy') === 'true') return;
    gpsBtn.setAttribute('aria-busy', 'true');
    mapNote('Finding your location...', 20000);
    mapCtl.locate().then(
      () => mapNote('Starting from your location.'),
      (err) => mapNote(err.code === 1
        ? 'Location is blocked for this site. Allow it in your browser settings, or search a place instead.'
        : 'Could not find your location. Try again outside, or search a place instead.', 6000))
      .finally(() => gpsBtn.removeAttribute('aria-busy'));
  };
  gps.addEventListener('click', toGps);
  gpsBtn.addEventListener('click', toGps);
  const panel = el('div', { id: 'start-panel', class: 'start-panel card', hidden: '' },
    el('div', { class: 'label' }, 'Start from'), input, results,
    el('div', { class: 'chips' }, homeBtn, gps, recent),
    el('div', { class: 'km-head' }, el('label', { class: 'label', for: 'radius-slide' }, 'Distance'), el('label', { class: 'km-type' }, radiusText, ' km')), radius, el('p', { class: 'meta km-species', hidden: '' }));
  document.body.append(panel);
  const close = closeStart;
  place.setAttribute('aria-expanded', 'false');
  place.setAttribute('aria-controls', 'start-panel');
  place.addEventListener('click', () => {
    closeTargets();
    closeFilters();
    panel.hidden = !panel.hidden;
    place.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) {
      // No focus on the search box: on a phone the keyboard would cover the map.
      drawRecent();
    }
  });
  let timer = null;
  const row = (p) => {
    const b = el('button', { type: 'button' }, placeLabel(p));
    b.addEventListener('click', () => start(p));
    return el('li', {}, b);
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    // Areas we have spots in come up at once, with or without signal.
    const mine = matchAreas(areas, input.value).map(row);
    results.replaceChildren(...mine);
    timer = setTimeout(async () => {
      try {
        const typed = input.value;
        const { places, note } = await placesNamed(typed);
        if (typed !== input.value) return;
        results.replaceChildren(...mine, ...places.map(row), ...(note && !mine.length ? [el('li', { class: 'muted', role: 'status' }, note)] : []));
      } catch (err) {
        results.replaceChildren(...mine, el('li', { class: 'muted' }, 'Place search is not reachable right now.'));
        console.warn('[habitat-finder] place search', err);
      }
    }, 350);
  });
}

/** Place search: only places with a spot in reach, closest to our spots first. */
const placesNamed = (name) => searchPlaces(name, { spots: appData?.spots });

// The key to the target's red heatmap (src/heat.js). Records show where people
// looked, so it never says this is how many live there.
let heatShown = null;
let heatState = null;
const HEAT_TEXT = { loading: 'Loading the red heatmap...', none: 'Too few records for a red heatmap.', failed: 'The red heatmap could not load.' };
function heatKey() {
  if (!heatShown && !HEAT_TEXT[heatState]) return el('div', { 'data-heat-key': '', hidden: '' });
  if (!heatShown) {
    const again = heatState === 'failed' ? el('button', { type: 'button', class: 'link' }, 'Try again') : null;
    again?.addEventListener('click', () => mapCtl?.retryHeat());
    return el('div', { class: 'heat-key', 'data-heat-key': '', role: 'status' }, HEAT_TEXT[heatState], ...(again ? [again] : []));
  }
  return el('div', { class: 'heat-key', 'data-heat-key': heatShown.id },
    el('span', {}, 'Reported less'), el('i', { 'aria-hidden': 'true' }), el('span', {}, 'more often'),
    ...(heatShown.broad ? [el('span', { class: 'broad' }, 'Broad areas only')] : []));
}

/** Why a target has no spots on the map, when the other filters are not to blame. */
function noSpotsForTarget(f, data) {
  const sp = f.speciesId && speciesById.get(f.speciesId);
  if (!sp) return null;
  const spots = data.spots.filter((s) => !isClosed(s.id) && hasTarget(s, sp.id));
  if (candidates(spots, { ...DEFAULT_FILTER, speciesId: sp.id, time: targetTime(sp), origin: f.origin, radiusKm: f.radiusKm }).length) return null;
  return spots.length ? `No spots for this one within ${f.radiusKm} km.` : 'No spots for this one yet.';
}

function targetHead(f) {
  const sp = f.speciesId && speciesById.get(f.speciesId);
  if (!sp) return el('div', { class: 'label' }, filtersText(f.targetsOnly ? { ...f, targetsInUse: targetsInUse(f).length, targetsAll: starred.length } : f));
  const change = el('button', { type: 'button', class: 'link', 'data-target-change': '' }, 'Change');
  change.addEventListener('click', openTargets);
  return el('div', {}, el('div', { class: 'target-head' },
    el('div', { class: 'label' }, filtersText(f, sp)),
    change), heatKey());
}

// Target chip: one chip beside the toggles opens a searchable species list, his targets on top.
// Clearing a target goes back to the filters you had before it (Lucas, 21 Dec).
let timeBeforeTarget = null;
function setTarget(species) {
  if (species && !currentFilter.speciesId) timeBeforeTarget = currentFilter.time;
  const patch = species
    ? { speciesId: species.id, time: targetTime(species) }
    : { speciesId: null, ...(timeBeforeTarget ? { time: timeBeforeTarget } : {}) };
  if (!species) timeBeforeTarget = null;
  mapCtl?.setFilter(patch);
  drawTargetChip(species?.id || null);
}

function drawTargetChip(id) {
  const chip = document.getElementById('target-chip');
  if (!chip) return;
  const sp = id && speciesById.get(id);
  chip.setAttribute('aria-pressed', String(Boolean(sp)));
  // Small chip: icon, one word, arrow (Lucas, 21 Dec). The spot cards say what is shown.
  chip.setAttribute('aria-label', sp ? `Target: ${sp.commonName}` : 'Target species');
  chip.title = sp ? `Target: ${sp.commonName}` : 'Target species';
  if (!sp) {
    chip.replaceChildren(el('span', { class: 'aim', 'aria-hidden': 'true' }), 'Target', el('span', { class: 'caret', 'aria-hidden': 'true' }));
    return;
  }
  const clear = el('span', { class: 'x', role: 'button', 'aria-label': 'Clear target', 'data-target-clear': '' }, '\u00d7');
  clear.addEventListener('click', (e) => { e.stopPropagation(); setTarget(null); });
  chip.replaceChildren(el('span', { class: 'aim', 'aria-hidden': 'true' }), 'Target', clear);
}

function speciesRow(r) {
  const s = r.species;
  const star = el('button', { type: 'button', class: 'star', 'aria-pressed': String(r.starred), 'aria-label': `${r.starred ? 'Remove' : 'Add'} ${s.commonName} ${r.starred ? 'from' : 'to'} your targets` }, targetIcon());
  star.addEventListener('click', () => {
    starred = r.starred ? starred.filter((x) => x !== s.id) : [...starred, s.id];
    saveTargets(starred);
    fillTargets();
    if (currentFilter.targetsOnly) setKeep('targetsOnly', true);
  });
  const count = r.spots ? `${r.spots} spot${r.spots === 1 ? '' : 's'}` : r.known ? 'none in range' : 'no spots yet';
  // With Targets only on: a tick says whether this target counts in this search.
  const inRange = r.starred && currentFilter.targetsOnly && targetsInRange().includes(s.id);
  const tick = !r.starred || !currentFilter.targetsOnly ? null : inRange
    ? el('label', { class: 'target-tick', title: 'Count this target in this search (it stays a target either way)' },
      el('input', { type: 'checkbox', 'data-in-search': s.id, ...(leftOut.has(s.id) ? {} : { checked: '' }) }), 'In this search')
    : el('span', { class: 'target-tick off', 'data-in-search-off': s.id }, 'Not in your area');
  tick?.querySelector?.('input')?.addEventListener('change', (e) => {
    if (e.target.checked) leftOut.delete(s.id); else leftOut.add(s.id);
    setKeep('targetsOnly', true);
    fillTargets();
  });
  // Any species can be picked, spots or not: the map still shows where it is
  // reported (Lucas, 27 Dec 2026). Escaped pets have no such map.
  const pick = el('button', { type: 'button', class: 'pick', 'data-species': s.id, ...(r.spots || !s.escapee ? {} : { disabled: '' }) },
    el('span', { class: 'nm' }, s.commonName, sciName(s.id, { block: true }), el('small', {}, describe(s))),
    el('span', { class: 'n' }, count));
  const on = currentFilter.speciesId === s.id;
  if (on) {
    pick.setAttribute('aria-pressed', 'true');
    pick.querySelector('.n').textContent = 'Selected, tap to clear';
  }
  // Tap the selected target again to clear it.
  pick.addEventListener('click', () => { setTarget(on ? null : s); closeTargets(); });
  const using = inRange && !leftOut.has(s.id);
  return el('li', { class: [r.starred ? 'mine' : '', on ? 'on' : '', using ? 'in-use' : '', r.starred && currentFilter.targetsOnly && !inRange ? 'out-of-area' : ''].filter(Boolean).join(' ') }, star, pick, ...(tick ? [tick] : []));
}

let targetData = { species: [], spots: [] };

function fillTargets() {
  const panel = document.getElementById('target-panel');
  if (!panel) return;
  const q = panel.querySelector('input').value;
  const rows = pickerRows(targetData.species, targetData.spots, currentFilter, starred, q);
  const list = panel.querySelector('.species-list');
  const section = (title, items) => (items.length ? [el('li', { class: 'label' }, title), ...items.map(speciesRow)] : []);
  // The current target is pinned at the top.
  const current = currentFilter.speciesId;
  const all = [...rows.targets, ...rows.all, ...rows.none];
  const pinned = current ? all.filter((r) => r.species.id === current).slice(0, 1) : [];
  const not = (list) => list.filter((r) => r.species.id !== current);
  list.replaceChildren(
    ...section('Current target', pinned),
    ...section('Your targets', not(rows.targets)),
    ...section(`In your ${currentFilter.savedOnly ? 'saved spots (' : `spots (${currentFilter.radiusKm} km, `}${MODE_TEXT[currentFilter.mode]}, ${EFFORT_TEXT[currentFilter.effort]})`, not(rows.all)),
    ...section('Not in any verified spot yet', not(rows.none)));
  if (!list.children.length) list.append(el('li', { class: 'muted' }, 'No species match that search.'));
}

function openTargets() {
  const panel = document.getElementById('target-panel');
  if (!panel) return;
  closeStart();
  closeFilters();
  panel.hidden = false;
  document.getElementById('target-chip')?.setAttribute('aria-expanded', 'true');
  fillTargets();
}

function closeStart() {
  const panel = document.getElementById('start-panel');
  if (panel?.contains(document.activeElement)) document.activeElement.blur(); // keeps a distance just typed
  if (panel) panel.hidden = true;
  document.getElementById('place-btn')?.setAttribute('aria-expanded', 'false');
}

// Short note over the map, eg when the phone will not share its location.
let noteTimer = null;
function mapNote(text, ms = 3000) {
  let note = document.getElementById('map-note');
  if (!note) {
    note = el('div', { id: 'map-note', class: 'map-note', role: 'status', 'aria-live': 'polite' });
    document.body.append(note);
  }
  note.textContent = text;
  note.hidden = false;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { note.hidden = true; }, ms);
}

// Escape, or a tap anywhere outside, closes the open panel.
function closePanelsOutside(e) {
  const inside = (id) => document.getElementById(id)?.contains(e.target);
  if (!inside('start-panel') && !inside('place-btn')) closeStart();
  if (!inside('target-panel') && !inside('target-chip')) closeTargets();
  if (!inside('filter-panel') && !inside('filter-btn')) closeFilters();
  if (!inside('layers-panel') && !inside('layers-btn')) closeLayers();
  if (!inside('basemap-panel') && !inside('basemap-btn')) closeBasemaps();
}
document.addEventListener('pointerdown', closePanelsOutside);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  closeStart();
  closeTargets();
  closeFilters();
  closeLayers();
  closeBasemaps();
});

// Species already seen (life list, seen not just heard).
function seenIds() {
  const life = intelApi?.getLife?.() || new Map();
  return [...life].filter(([, l]) => l.seen).map(([id]) => id);
}

// Unseen only and Targets only (Lucas, 21 Dec) both drop species from every
// score. Together they keep unseen targets.
// Targets only uses the targets found within the search (Lucas, 29 Dec 2026: a
// Queensland target must not change scores near home), less any he has unticked
// for this search. Unticking never untargets: it lasts until the app is closed.
const leftOut = new Set();
/** Targets on the list of at least one open spot within the search. */
function targetsInRange(f = currentFilter) {
  const spots = (targetData.spots || []).filter((s) => !isClosed(s.id) && kmFrom(f.origin || START, s) <= (f.radiusKm || 30));
  return starred.filter((id) => spots.some((s) => hasTarget(s, id)));
}
/** The targets Targets only is scoring now. */
const targetsInUse = (f = currentFilter) => targetsInRange(f).filter((id) => !leftOut.has(id));
let keptKey = '';
function applyKeep(f) {
  const drop = new Set(f.unseen ? seenIds() : []);
  let set = f.unseen ? { ids: null } : null;
  if (f.targetsOnly) {
    const keep = new Set(targetsInUse(f));
    for (const id of speciesById.keys()) if (!keep.has(id)) drop.add(id);
    set = { ids: [...keep].filter((id) => !drop.has(id)) };
  }
  keptKey = `${f.unseen} ${f.targetsOnly} ${set?.ids?.join() ?? ''}`;
  scorer?.setExclude([...drop], set);
  return drop.size;
}

function setKeep(key, on) {
  if (key === 'targetsOnly' && on && !starred.length) {
    if (!currentFilter.targetsOnly) { mapNote('No targets yet. Tap the target symbol beside a species in Intel first.', 5000); return; }
    on = false; // the last target was just removed
  }
  const f = { ...currentFilter, [key]: on };
  document.getElementById('unseen-only')?.setAttribute('aria-pressed', String(!!f.unseen));
  document.getElementById('targets-only')?.setAttribute('aria-pressed', String(!!f.targetsOnly));
  const n = applyKeep(f);
  const note = document.querySelector('[data-unseen-note]');
  if (note) {
    const using = f.targetsOnly ? targetsInUse(f).length : 0;
    const bits = [f.unseen ? 'species already seen' : null, f.targetsOnly ? `species that are not your targets in this search (${using} of ${starred.length} targets)` : null].filter(Boolean);
    note.textContent = bits.length ? `Leaving out ${n} species: ${bits.join(' and ')}. Colours compare what is left.` : '';
  }
  mapCtl?.setFilter({ [key]: on });
}
const setUnseen = (on) => setKeep('unseen', on);

// The same switches on Today and Plan.
function keepChip(key, label, title) {
  const b = el('button', { type: 'button', class: 'chip unseen-chip', 'aria-pressed': String(!!currentFilter[key]), title }, label);
  b.addEventListener('click', () => setKeep(key, !currentFilter[key]));
  return b;
}
function lateChip() {
  const b = el('button', { type: 'button', class: 'chip unseen-chip', 'data-late-filter': '', 'aria-pressed': String(lateOn(currentFilter)), title: LATE_TITLE }, 'Late night');
  b.addEventListener('click', () => setLate(!lateOn(currentFilter)));
  return b;
}
const keepChips = () => [lateChip(), keepChip('unseen', 'Unseen only', 'Score only species you have not seen yet'), keepChip('targetsOnly', 'Targets only', 'Score only your starred target species')];

// Filter sheet: the summary pill names the current picks.
const SUMMARY = { mode: { all: 'Walks and cruises', walk: 'Walk', cruise: 'Cruise' }, group: { ...Object.fromEntries(KIND_CHOICES), all: 'All animals' }, effort: { any: 'Any difficulty', easy: 'Easy', hard: 'Hard' } };
function drawSummary(f) {
  const btn = document.getElementById('filter-btn');
  if (!btn) return;
  const bits = ['mode', 'group', 'effort'].map((k) => SUMMARY[k][f[k]]);
  if (lateOn(f)) bits.push('Late night');
  if (f.savedOnly) bits.push('Saved');
  else if (f.top !== DEFAULT_FILTER.top) bits.push(`Top ${f.top}`);
  if (f.newOnly) bits.push('New');
  if (f.unseen) bits.push('Unseen');
  if (f.targetsOnly) bits.push('Targets');
  btn.replaceChildren(el('span', { class: 'tune', 'aria-hidden': 'true' }), 'Filter', el('span', { class: 'caret', 'aria-hidden': 'true' }));
  btn.setAttribute('aria-label', `Filters: ${bits.join(', ')}`);
  btn.title = bits.join(' \u00b7 ');
  btn.classList.toggle('changed', bits.join() !== 'Walks and cruises,All animals,Any difficulty');
  const when = document.getElementById('day-night');
  if (when) markWhen(when, f);
  document.getElementById('late-only')?.setAttribute('aria-pressed', String(lateOn(f)));
  const lateOut = document.querySelector('[data-late-note]');
  if (lateOut) lateOut.textContent = lateNote(f);
  // Saved shows them all, so there is no top 10 to choose.
  document.getElementById('filter-panel')?.toggleAttribute('data-saved', !!f.savedOnly);
  const done = document.querySelector('[data-filter-done]');
  if (done) done.textContent = picked.length ? `Show ${picked.length} spot${picked.length === 1 ? '' : 's'}` : 'No spots match: close';
}

function closeLayers() {
  const panel = document.getElementById('layers-panel');
  if (panel) panel.hidden = true;
  document.getElementById('layers-btn')?.setAttribute('aria-expanded', 'false');
}

function closeBasemaps() {
  const panel = document.getElementById('basemap-panel');
  if (panel) panel.hidden = true;
  document.getElementById('basemap-btn')?.setAttribute('aria-expanded', 'false');
}

function openFilters() {
  const panel = document.getElementById('filter-panel');
  if (!panel) return;
  closeStart();
  closeTargets();
  panel.hidden = false;
  document.getElementById('filter-btn')?.setAttribute('aria-expanded', 'true');
}

function closeFilters() {
  const panel = document.getElementById('filter-panel');
  if (panel) panel.hidden = true;
  document.getElementById('filter-btn')?.setAttribute('aria-expanded', 'false');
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

// Spots already walked: imported logs plus walks logged on this phone.
function refreshWalked(data) {
  const phone = readStore(globalThis.localStorage, LOGS_KEY, []);
  const ids = [...repoWalksFor(data), ...(Array.isArray(phone) ? phone : []), ...readJoined()].map((l) => l?.spotId).filter(Boolean);
  useWalked(ids);
  return new Set(ids).size;
}

// Online backup of the walk logs (src/backup.js). Nothing is sent until he signs in.
let backup = null;
let accountBox = null;
let sharing = null;
let shareBox = null;
function walkLabel(data, id) {
  const [, date, spotId] = id.match(/^(\d{4}-\d\d-\d\d)-(.+?)$/) || [null, '', id];
  const name = data.spots.find((s) => s.id === spotId)?.name || spotId.replace(/^place-/, '').replace(/-/g, ' ');
  return date ? `${name}, ${date}` : name;
}
function startBackup(data) {
  if (!backupReady() || dataDir() !== 'data') return;
  backup = createBackup({
    photos: photoStore,
    // Never swap a walk under an open edit form or route drawer.
    canApply: () => !document.querySelector('#tab-log .lg-field, .wk-panel'),
    onApplied: () => { refreshWalked(data); if (!document.querySelector('#tab-log .lg-field, .wk-panel')) logApi?.redraw(); meApi?.refresh(); },
    onProfile: () => profileChanged(data),
    // Another person's things are on the phone now: start again, on Me.
    onSwitch: () => {
      try { sessionStorage.setItem(REOPEN_KEY, 'me'); } catch { /* private mode */ }
      location.reload();
    }
  });
  const free = () => !document.querySelector('#tab-log .lg-field, .wk-panel, #tab-log [data-share-name]');
  sharing = createSharing({
    backup, photos: photoStore, canApply: free,
    titleOf: (l) => l.place?.name || data.spots.find((s) => s.id === l.spotId)?.name || l.spotId,
    onChange: () => {
      const badge = document.querySelector('[data-tab="me"]');
      if (badge) badge.dataset.asks = String(sharing.asks().length);
      intelApi?.lifeNodes?.(); // works the life list out again before Me shows its count
      shareBox?.draw();
      if (free()) logApi?.redraw();
      if (document.body.dataset.view === 'me' && !document.activeElement?.closest?.('input, textarea')) meApi?.refresh();
    }
  });
  // The frog listener (live for one evening, 27 Dec 2026) left a 57 MB download behind.
  globalThis.caches?.delete('hf-frog-sound-v1').catch(() => {});
  backup.onSynced(() => sharing.sync());
  document.querySelector('[data-tab="me"]')?.setAttribute('data-asks', String(sharing.asks().length));
  backup.settle().catch((err) => console.warn('[habitat-finder] photos', err));
  // The Log says where walks are kept, so redraw it when backup goes on or off.
  let on = backup.status().on;
  backup.onChange(() => {
    if (backup.status().on === on) return;
    on = !on;
    if (!document.querySelector('#tab-log .lg-field, .wk-panel')) logApi?.redraw();
  });
}

const toLogin = () => { showTab('me'); document.querySelector('[data-backup]')?.scrollIntoView({ block: 'center' }); };
const redrawSpot = () => openSpot(openSpotId, document.getElementById('tab-spot').dataset.route || undefined, false);
// Spot edits arrived or were decided. Never pull the page from under someone using it.
function redrawEdits() {
  const badge = document.querySelector('[data-tab="me"]');
  if (badge) badge.dataset.edits = String(spotEdits?.queue().length || 0);
  editsBox?.draw();
  if (document.body.dataset.view === 'me' && !document.activeElement?.closest?.('input, textarea')) meApi?.refresh();
  if (document.body.dataset.view === 'spot' && openSpotId && !recce?.isOpen()) {
    const shown = recce?.print(openSpotId);
    if (shown !== spotEditsShown) redrawSpot();
  }
}
// The database rules with Lucas's account filled in as the one who approves.
async function copyRules() {
  const res = await fetch('scripts/backup/firestore.rules');
  if (!res.ok) throw new Error('rules file missing');
  await navigator.clipboard.writeText((await res.text()).replaceAll('APPROVER_UID', backup.status().uid));
  return 'Copied. Open the Firebase rules page, replace everything there with this, then tap Publish.';
}

// Settings from the account changed on another phone: show them here too.
function profileChanged(data) {
  homeBox?.draw();
  if (isHomeStart(currentFilter.origin) && kmBetween(currentFilter.origin, home()) > 0.01) mapCtl?.setFilter({ origin: home() });
  starred = loadTargets();
  savedChanged();
  spotEdits?.reload();
  redrawEdits();
  fillTargets();
  refreshWalked(data);
  if (currentFilter.targetsOnly || currentFilter.unseen) setKeep('targetsOnly', !!currentFilter.targetsOnly);
  drawTonight();
  intelApi?.userChanged()?.then(() => meApi?.refresh());
  meApi?.refresh();
}

// Fill the map tile with the tapped zone, or the default text when nothing is tapped.
const LEVEL = { easy: 'easy', moderate: 'moderate', hard: 'hard' };

function spotCard(p) {
  const s = p.spot;
  const tonight = isRanked();
  const row = scorer?.rows.get(s.id);
  const focus = tonight && row ? focusOf(row.score) : null;
  const site = tonight && row ? siteAt(s.id, p.km) : null;
  const go = focus ? focusGo(focus, row.score) : site ? siteGo(site) : null;
  // The same number Today shows: site score out of 100, or the score and chance of
  // what the filter chases.
  const number = focus ? focusNumber(focus, row.score) : site ? [String(hundred(site.ten)), outOfTen(site)] : [tonight ? 'Not scored' : 'Habitat'];
  const unsafe = tonight && row ? unsafeNote(row.score, site) : null;
  const card = el('button', { type: 'button', class: 'spot-card', 'data-card': s.id },
    el('span', { class: 'rk' }, String(p.rank)),
    el('span', { class: 'body' },
      el('b', {}, ...[savedMark(s.id)].filter(Boolean), s.name),
      el('small', {}, `${p.km} km away \u00b7 ${wayIn(s)} \u00b7 ${LEVEL[s.difficulty.level] || s.difficulty.level}`),
      ...(unsafe ? [el('small', { class: 'unsafe', 'data-unsafe': '' }, unsafe.text)] : []),
      ...(go ? [el('span', { class: `bar go-${go.level}`, title: go.word }, el('i', { style: `width: ${focus ? (focusTen(focus, row.score) ?? wholePct(focus.chance) / 10) * 10 : hundred(site.ten)}%` }))] : [])),
    el('span', { class: 'end' }, el('span', { class: `pct${go ? ` go-${go.level}` : ''}` }, ...number)));
  card.addEventListener('click', () => openSpot(s.id));
  // On a laptop the mouse shows which pin a card is.
  card.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') mapCtl?.focusSpot(s.id, false); });
  return card;
}

let cardObserver = null;
// Fill the spot cards with today's picks, or the tapped zone.
function showZone(info, data) {
  if (!info) mapCtl?.dropZone();
  const box = document.getElementById('map-info');
  if (!box) return;
  box.classList.toggle('zone', Boolean(info));
  cardObserver?.disconnect();
  if (!info) {
    const f = currentFilter;
    // How they are ranked is only said when it isn't on the chances.
    const head = el('div', { class: 'cards-head' }, targetHead(f), ...(isRanked() ? [] : [el('div', { class: 'meta' }, `${rankingText[0].toUpperCase()}${rankingText.slice(1)}.`)]));
    if (!picked.length && rankingText.startsWith('working')) {
      head.querySelector('.meta').textContent = `${data.spots.length} spots.`;
      box.replaceChildren(head, el('div', { class: 'spot-card empty', 'data-map-loading': '' }, `Working out ${whenWord(f)}'s chances for every spot...`));
      return;
    }
    const none = !picked.length && noSpotsForTarget(f, data);
    if (none) {
      box.replaceChildren(head, el('div', { class: 'spot-card empty', 'data-no-target-spots': '' }, none,
        el('span', { 'data-heat-hint': '', ...(heatShown ? {} : { hidden: '' }) }, ' Zoom out to see where it is reported.')));
      return;
    }
    // A bigger radius can't help where even the furthest shows nothing: far western NSW.
    const nearest = !picked.length && !f.savedOnly && data.spots.length ? Math.round(Math.min(...data.spots.map((s) => kmBetween(f.origin, s.location)))) : 0;
    if (nearest > RADIUS_MAX) {
      box.replaceChildren(head, el('div', { class: 'spot-card empty' }, `The nearest spot is ${nearest} km away.`));
      return;
    }
    if (!picked.length) {
      box.replaceChildren(head, el('div', { class: 'spot-card empty' }, f.savedOnly ? noSavedText() : f.newOnly
        ? `No new spots match within ${f.radiusKm} km: you have walked them all. Turn off New spots, or try a bigger radius.`
        : noFrogsByDay(f) ?? `No spots match within ${f.radiusKm} km${f.targetsOnly || f.unseen ? ' with Targets only or Unseen only switched on' : lateOn(f) ? ' with Late night switched on' : ''}. Try a bigger radius or another filter.`));
      return;
    }
    const rough = isRanked() ? roughBox(picked.map((p) => ({ spot: p.spot, score: scorer?.rows.get(p.spot.id)?.score }))) : null;
    if (rough) head.append(rough);
    const strip = el('div', { class: 'spot-cards', role: 'list', 'aria-label': 'Best spots' });
    for (const p of picked) strip.append(spotCard(p));
    box.replaceChildren(head, strip);
    // Swiping lights up the pin of the card in the middle.
    if ('IntersectionObserver' in window) {
      // On a laptop several cards show at once, so none is the one meant: the mouse picks (spotCard).
      // The map only follows a real swipe: the cards also come into view when a
      // spot is closed, and the map must stay where it was left.
      let at = 0;
      let swiped = false;
      strip.addEventListener('scroll', () => {
        if (!strip.clientWidth || strip.scrollLeft === at) return;
        at = strip.scrollLeft;
        swiped = true;
      }, { passive: true });
      cardObserver = new IntersectionObserver((entries) => {
        if (!strip.clientWidth) { swiped = false; return; }
        const seen = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (seen && strip.scrollLeft > 4 && strip.clientWidth < 900) mapCtl?.focusSpot(seen.target.dataset.card, swiped);
      }, { root: strip, threshold: 0.75 });
      for (const c of strip.children) cardObserver.observe(c);
    }
    return;
  }
  const near = mapCtl?.nearestSpot(info.latlng);
  const rock = rockType(data, info.rock);
  if (!info.zone) {
    // Rock map on: name the rock under the tap and what it means for herps.
    const close = el('button', { type: 'button', class: 'link', 'aria-label': 'Close rock' }, '\u2715');
    close.addEventListener('click', () => showZone(null, data));
    box.replaceChildren(el('div', { class: 'spot-card zone-card rock-card' },
      el('span', { class: 'body' },
        el('span', { class: 'label' }, 'Rock type'),
        el('b', { class: 'name' }, el('i', { class: 'sw', style: `background: ${ROCK_COLOURS[info.rock]}` }), rock?.name || info.rock),
        rock ? el('span', { class: 'community' }, rock.ground) : '',
        ...rockNotes(rock)),
      close));
    return;
  }
  const close = el('button', { type: 'button', class: 'link', 'aria-label': 'Close zone' }, '\u2715');
  close.addEventListener('click', () => showZone(null, data));
  box.replaceChildren(el('div', { class: 'spot-card zone-card' },
    el('span', { class: 'body' },
      el('span', { class: 'label' }, 'Zone'),
      el('b', { class: 'name' }, el('i', { class: 'sw', style: `background: var(--zone-${info.zone})` }), info.zoneLabel),
      el('span', { class: 'community' }, info.community),
      info.swamp ? el('span', { class: 'swamp-note' }, SWAMP_TEXT) : '',
      info.check ? el('span', { class: 'check-note' }, el('b', {}, 'Check access first. '), CHECK_TEXT) : '',
      rock ? el('span', { class: 'rock-line' }, el('i', { class: 'sw', style: `background: ${ROCK_COLOURS[info.rock]}` }), `On ${rock.name}`) : '',
      el('span', { class: 'suits' }, suitsText(zoneResearch(data, info.zone))),
      ...Object.values(zoneResearch(data, info.zone)?.potential || {})
        .filter((v) => v.likelihood === 'likely').map((v) => el('small', { class: 'why' }, v.why)),
      el('small', {}, near ? `Nearest spot: ${near.spot.name}, ${near.km} km` : 'Potential habitat only, never a guarantee.')),
    close));
}

// Bush drawn with dots on the map. Walks in the app have their access looked up one by one.
const CHECK_TEXT = 'Small dots. Not confirmed as open to the public, or open only by day. Walks in the app have their own access notes.';

// In the spot view a tapped zone shows its community name in a small label.
function zoneToast(info) {
  let t = document.getElementById('zone-toast');
  if (!info) { t?.remove(); return; }
  if (!t) { t = el('div', { id: 'zone-toast', class: 'zone-toast' }); document.body.append(t); }
  t.replaceChildren(el('i', { class: 'sw', style: `background: var(--zone-${info.zone})` }), el('b', {}, info.zoneLabel), el('span', {}, info.community));
}

// Explore (Lucas, 27 Dec 2026): regions worth a trip. #region=<id> opens one, with &trip=<time> its trip plan.
let exploreApi = null;
let keptExplore;
const REGION_HASH = /^#region=([a-z0-9-]+)(?:&trip=([a-z0-9-]+))?$/;
function openRegionLink() {
  showTab('explore');
  const [, id, trip = null] = location.hash.match(REGION_HASH);
  exploreApi?.show(id, { push: false, trip });
}

const RENDERERS = {
  plan(root, data) {
    root.addEventListener('click', (e) => {
      const item = e.target.closest('[data-spot-id]');
      if (item) openSpot(item.dataset.spotId);
    });
    plannerRoot = root;
    plannerData = data;
  },
  map(root, data) {
    const legend = el('div', { class: 'legend' });
    for (const [key, label] of ZONES) {
      legend.append(el('span', { class: 'zone-key', 'data-key': key }, el('i', { style: `background: var(--zone-${key})` }),
        el('span', {}, el('b', {}, label), el('small', {}, suitsText(zoneResearch(data, key))))));
    }
    legend.append(el('span', { class: 'zone-key swamp', 'data-key': 'swamp' }, el('i', { class: 'swamp-sw' }),
      el('span', {}, el('b', {}, 'Swamp and soak hotspot'), el('small', {}, 'Dashed outline. ' + SWAMP_TEXT.replace('Hanging swamp or soak: p', 'P')))));
    legend.append(el('span', { class: 'zone-key private', 'data-key': 'private' }, el('i', { class: 'private-sw' }),
      el('span', {}, el('b', {}, 'Private or closed bush'), el('small', {}, 'Faint grey lines. Private, leased or closed to the public, or no map says who may go there.'))));
    legend.append(el('span', { class: 'zone-key check', 'data-key': 'check' }, el('i', { class: 'check-sw' }),
      el('span', {}, el('b', {}, 'Check access first'), el('small', {}, CHECK_TEXT))));
    const rockKey = el('div', { class: 'legend rock-key', hidden: '' }, el('div', { class: 'label' }, 'Rock type (NSW Seamless Geology)'));
    for (const [key, colour] of Object.entries(ROCK_COLOURS)) {
      rockKey.append(el('span', {}, el('i', { style: `background: ${colour}` }), rockType(data, key)?.name || key));
    }
    const noZones = el('div', { class: 'meta', 'data-no-zones': '', hidden: '' }, 'No habitat on this part of the map. Move it or zoom out to see some.');
    const zoneKey = el('div', { class: 'zone-keys' }, el('div', { class: 'label' }, 'Habitat on screen'), legend, noZones,
      el('div', { class: 'meta' }, 'Potential habitat only, never a guarantee.'));
    const bases = el('div', { id: 'basemap-panel', class: 'basemap-panel card', role: 'group', 'aria-label': 'Map style and layers', hidden: '' });
    const styles = el('div', { class: 'map-styles' });
    const style = BASEMAPS[readStyle()] ? readStyle() : 'dark'; // as last picked
    for (const [key, b] of Object.entries(BASEMAPS)) {
      const btn = el('button', { type: 'button', 'data-basemap': key, 'aria-pressed': String(key === style) }, b.label);
      btn.addEventListener('click', () => {
        pressOne(styles, btn);
        mapCtl?.setBasemap(key);
        saveStyle(key);
        fitStyle(key);
        closeBasemaps();
      });
      styles.append(btn);
    }
    // What our own map shows (Lucas, 28 Dec 2026): as busy or as clean as he likes.
    const layersOn = readLayers();
    const switches = el('div', { class: 'map-switches', role: 'group', 'aria-label': 'Show on the map' });
    for (const [name, label] of LAYERS) {
      const btn = el('button', { type: 'button', role: 'switch', 'data-layer': name, 'aria-checked': String(layersOn[name]) }, label, el('i', { class: 'knob', 'aria-hidden': 'true' }));
      btn.addEventListener('click', () => {
        layersOn[name] = !layersOn[name];
        hillsAsked = layersOn[name] && /shade|lines/.test(name);
        btn.setAttribute('aria-checked', String(layersOn[name]));
        saveLayers(layersOn);
        mapCtl?.setLayers(layersOn);
      });
      switches.append(btn);
    }
    // The rock map hides the habitat zones, so the legend swaps its key too.
    function fitStyle(key) {
      rockKey.hidden = !BASEMAPS[key].rock;
      zoneKey.hidden = Boolean(BASEMAPS[key].rock);
      switches.hidden = !BASEMAPS[key].credit;
    }
    fitStyle(style);
    bases.append(styles, switches);
    // Layout A (Lucas, 19 Dec 2026): spot cards float over the map; the sheet stays
    // out of the way on the Map view. The zone key sits behind Legend, and the map
    // styles behind their own round layers button beside it (Lucas, 27 Dec 2026).
    root.replaceChildren(el('h2', { class: 'sr-only' }, 'Map'));
    document.getElementById('map-cards')?.remove();
    document.getElementById('layers-btn')?.remove();
    document.getElementById('layers-panel')?.remove();
    document.getElementById('basemap-panel')?.remove();
    document.body.append(el('section', { id: 'map-cards', class: 'map-cards', 'aria-label': 'Today on the map' },
      el('div', { id: 'map-info' })));
    const layersBtn = el('button', { type: 'button', id: 'layers-btn', class: 'chip legend-chip', 'aria-expanded': 'false', 'aria-controls': 'layers-panel', 'aria-label': 'Legend' },
      el('span', { class: 'key', 'aria-hidden': 'true' }), 'Legend', el('span', { class: 'caret', 'aria-hidden': 'true' }));
    const layers = el('div', { id: 'layers-panel', class: 'layers-panel card', hidden: '' }, zoneKey, rockKey);
    // Only what is on the part of the map in view (Lucas, 31 Dec 2026). Everything when that can't be told.
    let keyAsk = 0;
    fitLegend = async () => {
      if (layers.hidden || zoneKey.hidden) return;
      const ask = ++keyAsk;
      const here = await mapCtl?.zonesInView().catch(() => null) ?? null;
      if (ask !== keyAsk) return;
      for (const k of legend.children) k.hidden = Boolean(here && !here.has(k.dataset.key));
      noZones.hidden = !here || here.size > 0;
      legend.dataset.fits = here ? 'view' : 'all';
    };
    layersBtn.addEventListener('click', () => {
      layers.hidden = !layers.hidden;
      layersBtn.setAttribute('aria-expanded', String(!layers.hidden));
      fitLegend();
    });
    const baseBtn = el('button', { type: 'button', id: 'basemap-btn', class: 'chip basemap-btn', 'aria-expanded': 'false', 'aria-controls': 'basemap-panel', 'aria-label': 'Map style and layers', title: 'Map style and layers' });
    baseBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 21 8 12 13 3 8Z"/><path d="M3 12.5 12 17.5 21 12.5"/><path d="M3 17 12 22 21 17"/></svg>';
    baseBtn.addEventListener('click', () => {
      bases.hidden = !bases.hidden;
      baseBtn.setAttribute('aria-expanded', String(!bases.hidden));
    });
    document.body.append(layers, bases);
    showZone(null, data);

    // Filters fold into one summary pill that opens a filter sheet (Lucas, 19 Dec:
    // the toggle row was too cluttered). The Target chip stays beside it.
    document.querySelector('.map-chips')?.remove();
    document.getElementById('filter-panel')?.remove();
    const chips = el('div', { class: 'map-chips', role: 'group', 'aria-label': 'Spot filters' });
    const summary = el('button', { type: 'button', id: 'filter-btn', class: 'chip summary', 'aria-expanded': 'false', 'aria-controls': 'filter-panel' });
    summary.addEventListener('click', () => (document.getElementById('filter-panel')?.hidden === false ? closeFilters() : openFilters()));
    const TOGGLES = [
      ['mode', 'How', [['all', 'All'], ['walk', 'Walk'], ['cruise', 'Road cruise']]],
      ['group', 'Animals', KIND_CHOICES],
      ['effort', 'Difficulty', [['any', 'All'], ['easy', 'Easy'], ['hard', 'Hard']]],
      ['top', 'Show', [[10, 'Top 10'], [20, 'Top 20']]]
    ];
    const body = el('div', { class: 'filter-body' });
    for (const [key, title, opts] of TOGGLES) {
      const tog = el('div', { class: 'tog', role: 'group', 'aria-label': title, 'data-toggle': key });
      for (const [value, label] of opts) {
        const btn = el('button', { type: 'button', 'data-value': String(value), 'aria-pressed': String(currentFilter[key] === value) }, label);
        btn.addEventListener('click', () => {
          pressOne(tog, btn);
          mapCtl?.setFilter({ [key]: value });
        });
        tog.append(btn);
      }
      body.append(el('div', { class: 'label', 'data-for': key }, title), tog);
    }
    const savedOnly = el('button', { type: 'button', id: 'saved-only', class: 'chip', 'aria-pressed': String(!!currentFilter.savedOnly), title: 'Show all your saved spots, at any distance' }, el('span', { class: 'mk mk-saved', 'aria-hidden': 'true' }, '\u2605'), 'Saved spots');
    savedOnly.addEventListener('click', () => setSaved(!currentFilter.savedOnly));
    const fresh = el('button', { type: 'button', id: 'new-only', class: 'chip', 'aria-pressed': String(!!currentFilter.newOnly), title: 'Hide spots you have already walked' }, 'New spots');
    fresh.addEventListener('click', () => {
      const on = fresh.getAttribute('aria-pressed') !== 'true';
      fresh.setAttribute('aria-pressed', String(on));
      if (on) refreshWalked(data); // pick up walks logged since the page loaded
      mapCtl?.setFilter({ newOnly: on });
    });
    // Unseen only (Lucas, 21 Dec): rescore Map, Today and Plan on species
    // not yet seen. Heard-only species stay in, since he has not seen them.
    const unseen = el('button', { type: 'button', id: 'unseen-only', class: 'chip', 'aria-pressed': String(!!currentFilter.unseen), title: 'Score only species you have not seen yet' }, 'Unseen species');
    const unseenNote = el('div', { class: 'meta', 'data-unseen-note': '' });
    unseen.addEventListener('click', () => setUnseen(unseen.getAttribute('aria-pressed') !== 'true'));
    const targetsOnly = el('button', { type: 'button', id: 'targets-only', class: 'chip', 'aria-pressed': String(!!currentFilter.targetsOnly), title: 'Score only your starred target species' }, 'Target species');
    targetsOnly.addEventListener('click', () => setKeep('targetsOnly', targetsOnly.getAttribute('aria-pressed') !== 'true'));
    const late = el('button', { type: 'button', id: 'late-only', class: 'chip', 'aria-pressed': String(lateOn(currentFilter)), title: LATE_TITLE }, 'Late night: no locked gates');
    late.addEventListener('click', () => setLate(!lateOn(currentFilter)));
    // These sit first, above How (Lucas, 26 Dec).
    body.prepend(el('div', { class: 'label' }, 'Only show'),
      el('div', { class: 'only-chips', role: 'group', 'aria-label': 'Only show' }, savedOnly, fresh, unseen, targetsOnly, late), el('div', { class: 'meta', 'data-late-note': '' }), unseenNote);
    const reset = el('button', { type: 'button', class: 'link', 'data-filter-reset': '' }, 'Reset');
    reset.addEventListener('click', () => {
      for (const [key] of TOGGLES) {
        const tog = body.querySelector(`[data-toggle="${key}"]`);
        pressOne(tog, tog.querySelector(`[data-value="${DEFAULT_FILTER[key]}"]`));
      }
      fresh.setAttribute('aria-pressed', 'false');
      if (currentFilter.savedOnly) setSaved(false);
      if (currentFilter.unseen) setKeep('unseen', false);
      if (currentFilter.targetsOnly) setKeep('targetsOnly', false);
      mapCtl?.setFilter({ mode: DEFAULT_FILTER.mode, group: DEFAULT_FILTER.group, effort: DEFAULT_FILTER.effort, top: DEFAULT_FILTER.top, newOnly: false, late: false });
    });
    const done = el('button', { type: 'button', class: 'done', 'data-filter-done': '' }, 'Show spots');
    done.addEventListener('click', closeFilters);
    document.body.append(el('div', { id: 'filter-panel', class: 'target-panel filter-panel card', role: 'dialog', 'aria-label': 'Filters', hidden: '' },
      el('div', { class: 'target-top' }, el('h3', {}, 'Filters'), reset), body, done));
    const target = el('button', { type: 'button', id: 'target-chip', class: 'chip target', 'aria-pressed': 'false', 'aria-expanded': 'false', 'aria-controls': 'target-panel' });
    target.addEventListener('click', () => (document.getElementById('target-panel')?.hidden === false ? closeTargets() : openTargets()));
    chips.append(summary, target, layersBtn, baseBtn);
    document.getElementById('day-night')?.remove();
    document.body.append(chips, dayNightSwitch({ id: 'day-night' }));
    targetPanel(data);
    drawTargetChip(currentFilter.speciesId);
    drawSummary(currentFilter);
    startPanel(data);
  },
  explore(root, data) {
    exploreApi = renderExplore(root, data, {
      kmTo: (at) => kmBetween(currentFilter.origin || START, at),
      near: () => ({ ids: speciesInReach(), words: `${currentFilter.radiusKm} km of ${startWord(currentFilter.origin || START)}` }),
      month: () => Number(localDate().slice(5, 7)) - 1,
      closures: () => closures,
      today: localDate,
      trips: () => fetchJson(TRIPS_URL).then((file) => readTrips(file, localDate()), () => null),
      findPlace: placesNamed,
      bring: (spots) => { const ids = areas?.waiting(areas.areasOf(spots.map((s) => s.id))) ?? []; return ids.length ? areas.bring(ids) : null; },
      openSpot: (id) => openSpot(id),
      openSpecies,
      scroller: document.getElementById('sheet'),
      place: keptExplore
    });
  },
  tonight(root, data) {
    root.addEventListener('click', (e) => {
      const item = e.target.closest('[data-spot-id]');
      if (item && !e.target.closest('summary')) openSpot(item.dataset.spotId);
    });
    // One drop-down at a time, so it reads as a temporary bubble.
    root.addEventListener('toggle', (e) => {
      if (!e.target.matches?.('details.q-item') || !e.target.open) return;
      for (const d of root.querySelectorAll('details.q-item[open]')) if (d !== e.target) d.open = false;
    }, true);
    tonightRoot = root;
    tonightData = data;
    drawTonight();
  },
  intel(root, data) {
    intelApi = renderIntel(root, data, {
      place: keptIntel,
      rangeMaps: dataDir() === 'data',
      lines: routeLines,
      openSpot: (id) => openSpot(id),
      monthChances: dataDir() === 'data' ? chancesThisMonth : null,
      today: () => scorer.date,
      kmTo,
      getStart: () => { const o = currentFilter.origin || START; return { lat: o.lat, lng: o.lng, radiusKm: currentFilter.radiusKm || 30, label: startWord(o) }; },
      // The state of the nearest spot; none when that is too far off to say.
      getState: () => { const near = nearestSpot(); return near && near.km <= 300 ? near.state ?? 'NSW' : null; },
      getTonight: (group) => scorer?.inputsNear?.(currentFilter.origin || START, group) ?? null,
      getTargets: () => starred,
      setTargets: (ids) => { starred = ids; saveTargets(ids); fillTargets(); meApi?.refresh(); if (currentFilter.targetsOnly) setKeep('targetsOnly', true); }
    });
  },
  // Me (layout B, 21 Dec): saved spots, walks (the old Log tab), targets,
  // life list and the iNaturalist username.
  me(root, data) {
    // The owner's setup tools have no button: they show only at the address ending in #setup.
    const account = () => (backup ? (accountBox ||= accountCard(backup, (id) => walkLabel(data, id), { onNew: () => meApi?.setUp(), setup: () => location.hash === '#setup' && isOwner(getInatUser()), copyRules })) : null);
    window.addEventListener('hashchange', () => { if (location.hash === '#setup') { accountBox?.draw(); showTab('me'); } });
    meApi = renderMe(root, data, {
      homeCard: () => (homeBox ||= homeCard({
        search: placesNamed,
        locate: () => (mapCtl ? mapCtl.locate() : Promise.reject(new Error('no map'))),
        here: () => currentFilter.origin,
        // A home just set is where you start now. Removing one leaves a picked place alone.
        onChange: (set) => { if (set || isHomeStart(currentFilter.origin)) mapCtl?.setFilter({ origin: home() }); dispatchEvent(new Event('hf-logs-changed')); }
      })).node,
      inatCard: () => logApi?.inatCard() ?? null,
      accountCard: () => account()?.node ?? null,
      olderWalks: () => account()?.older ?? null,
      editsCard: () => (spotEdits?.queue().length ? (editsBox ||= editsCard(spotEdits, { spotName: (id) => data.spots.find((s) => s.id === id)?.name || id, openSpot: (id) => openSpot(id) })).node : null),
      yearCard: () => logApi?.yearCard ?? null,
      shareCard: () => (sharing ? (shareBox ||= shareCard(sharing, backup)).node : null),
      isNewAccount: takeNewAccount,
      renderWalks: (box) => { logApi = renderLog(box, data, {
        getScorer: () => scorer, kmTo, walkMap: () => (mapCtl ? walkMap : null),
        getTargets: () => starred, lines: routeLines,
        openLog: () => meApi?.showPane('walks'),
        onFrogsPlaced: (walks) => meApi?.frogsPlaced(walks),
        onFrogid: () => intelApi?.lifeNodes(),
        onInat: () => { intelApi?.lifeNodes(); meApi?.refresh(); },
        get sharing() { return backup?.status().on ? sharing : null; },
        // Walks belong to an account (Lucas, 25 Dec). Looking around needs none.
        needsLogin: () => Boolean(backup) && !backup.status().on
      }); },
      getScorer: () => scorer,
      getTime: () => currentFilter.time,
      kmTo,
      getTargets: () => starred,
      getLife: () => intelApi?.getLife() || new Map(),
      lifeNodes: () => intelApi?.lifeNodes() || [],
      openSpot: (id) => openSpot(id),
      openSpecies: (id, from) => { if (from !== 'life') { openSpecies(id); return; } intelApi?.showLife(); intelApi?.open(id); showTab('intel'); },
      onSavedChange: () => { savedChanged(); drawTonight(); },
      // A new iNaturalist username swaps whose walks show (Lucas's repo walks are his phone only).
      onFrogid: () => intelApi?.lifeNodes(), // works the life list out again before Me shows its count
      onUserChange: () => {
        refreshWalked(data);
        meApi?.resetWalks();
        intelApi?.userChanged()?.then(() => meApi?.refresh());
      }
    });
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

/** What the phone's back button closes, topmost first (src/back.js). */
let checkBack = () => {}; // for a screen that opens later than the tap that asked for it
function mountBack() {
  const tap = (selector) => ({ open: () => Boolean(document.querySelector(selector)), close: () => document.querySelector(selector).click() });
  const panel = (id, close) => ({ open: () => document.getElementById(id)?.hidden === false, close });
  const guard = walkGuard(() => Boolean(readStore(localStorage, ACTIVE_KEY, null)), (ms) => {
    mapNote('Your walk is still recording. Go back again to leave the app.', ms);
    setTimeout(() => back.check(), ms + 50);
  });
  const back = watchBack([
    tap('#help .help-x'), tap('#spot-search .help-x'), tap('#best-screen .help-x'), tap('#how-went .help-x'), tap('#year .yr-back:not([hidden])'), tap('#year .help-x:not(.yr-back)'), { open: () => Boolean(logApi?.fromYear.open()), close: () => logApi.fromYear.close() }, tap('#offline-page .help-x'), tap('[data-wk-done]'), tap('.wk-back'), tap('[data-wk-close]'),
    panel('start-panel', closeStart), panel('filter-panel', closeFilters), panel('target-panel', closeTargets),
    panel('layers-panel', closeLayers), panel('basemap-panel', closeBasemaps),
    // A spot, species or region page goes back to where it was opened from.
    // The app keeps recording after it is left, so only a browser needs the guard.
    { open: () => !inApp() && !location.hash && guard.open(), close: guard.close }
  ], inApp() ? { Watcher: null } : {}); // the app hands over the back button itself
  onAppBack(back.closeTop);
  checkBack = back.check;
}

async function start() {
  setUpApp();
  const dropped = inApp() && await startPhoneCopy();
  watchTheme(() => mapCtl?.refreshTheme());
  const line = document.getElementById('loading-line');
  if (line) trackLoading(line);
  prefetchHabitat();
  if (dataDir() === 'data' && lastAreas().length) prefetchShared(undefined, lastAreas());
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const from = document.body.dataset.view;
      showTab(btn.dataset.tab);
      if (from !== btn.dataset.tab) backToTop(btn.dataset.tab);
    });
  });
  onSpeciesLink(openSpecies);
  window.addEventListener('popstate', () => {
    if (speciesFrom && !location.hash.startsWith('#species=') && document.body.dataset.view === 'intel') { backFromSpecies(); return; }
    if (!location.hash.startsWith('#species=')) speciesFrom = null;
    const m = location.hash.match(/^#spot=([a-z0-9-]+)$/);
    if (m) openSpot(m[1]);
    else if (document.body.dataset.view === 'spot') closeSpot();
    else if (REGION_HASH.test(location.hash)) openRegionLink();
    else if (document.body.dataset.view === 'explore' && exploreApi?.isOpen()) exploreApi.close();
  });
  // Lucas: a fresh start opens on the map (21 Dec), a refresh stays where you were (26 Dec).
  const back = lastPlace(dropped ? 'dropped' : howOpened());
  keptIntel = back.intel;
  keptExplore = back.explore;
  let first = VIEWS.includes(back.view) && back.view !== 'spot' ? back.view : 'map';
  if (back.view === 'spot' && TABS.includes(back.from)) first = back.from;
  if (typeof back.metric === 'string') planMetric = ['day', 'night'].includes(back.metric) ? 'all' : newKind(back.metric);
  if (typeof back.day === 'string') planDay = back.day;
  let reopened = null; // back after a long time away
  try { reopened = sessionStorage.getItem(REOPEN_KEY); sessionStorage.removeItem(REOPEN_KEY); } catch { /* private mode */ }
  first = reopened || first;
  // Opening the app starts on night (Lucas, 28 Dec 2026). A refresh or a quick look away stays as it was, and so does a target out by day.
  if (((!back.view && howOpened() !== 'refresh') || reopened) && currentFilter.time === 'day' && !currentFilter.speciesId) currentFilter = { ...currentFilter, time: 'night' };
  if (takeJoinLink()) first = 'me';
  window.addEventListener('hashchange', () => { if (takeJoinLink()) { showTab('me'); shareBox?.draw(); } });
  showTab(back.view ? first : /^#(species=|tips$)/.test(location.hash) ? 'intel' : location.hash === '#setup' ? 'me' : REGION_HASH.test(location.hash) ? 'explore' : first);
  onReturn(async (long, ms) => {
    if (long) { newDay(document.body.dataset.view, true); return; }
    const free = () => !busy() && ['map', 'tonight', 'plan'].includes(document.body.dataset.view);
    if (ms < NEW_VERSION_MS || !free()) return;
    let using = false; // already at it again: leave them be until next time
    const touched = () => { using = true; };
    document.addEventListener('pointerdown', touched, { capture: true, once: true });
    if (await newerVersion() && !using && free()) location.reload(); // comes back to the same screen (src/reopen.js)
    document.removeEventListener('pointerdown', touched, { capture: true });
  });
  mountMouse({ sheet: document.getElementById('sheet'), bars: [document.querySelector('.topbar'), document.querySelector('.dock')] });
  mountPull({ sheet: document.getElementById('sheet'), bar: document.querySelector('.topbar'), blocked: busy, refresh: () => location.reload() });

  let routesSchema = null;
  let data = { species: [], access: [], subareas: [], spots: [], roadmap: [] };
  try {
    const asked = askNew(); // side by side with the data
    const first = spotNow(location.hash.match(/^#spot=([a-z0-9-]+)$/)?.[1]);
    const result = await loadAll(dataDir(), {
      need: (all) => {
        areas = all;
        const ids = [...new Set([...wantedAreas(), ...all.areasOf(first ? [first] : [])])];
        prefetchShared(undefined, ids);
        return ids;
      },
      onIssues: renderIssues
    });
    data = result.data;
    appData = data;
    setSpeciesCounts(data.speciesCounts?.spots);
    alertsChecked = result.alertsChecked;
    alertStates = result.alertStates;
    sightingsChecked = result.sightingsChecked;
    // Weak signal must not hold the app up: after 3 seconds it goes on with the daily file.
    newSightings = await Promise.race([asked, new Promise((r) => setTimeout(r, 3000, null))]);
    if (newSightings) data.sightings = (data.sightings || []).map((f) => withNew(f, newSightings, sightingsChecked, localDate()));
    closures = closuresOf(data.spots.filter((s) => !isLight(s)));
    for (const s of data.spots) if (s.light?.closed) closures.set(s.id, { status: 'closed', alerts: [], others: [], reason: '' });
    scorer?.recolour();
    useSpecies(data.species);
    setScientificNames(data.species);
    refreshWalked(data);
    renderIssues(result.issues);
    routesSchema = result.routesSchema;
  } catch (err) {
    renderIssues([{ dataset: 'app', path: '$', message: err.message }]);
  }

  appData = data;
  setSpeciesCounts(data.speciesCounts?.spots);
  const spotById = new Map(data.spots.map((s) => [s.id, s]));
  const finish = (r) => withWalkStops(r, spotById.get(r.id), data.spots);
  for (const r of data.routes || []) spotRoutes.set(r.id, finish(r));
  routeLines = createRouteLines({ routes: spotRoutes, schema: routesSchema, get: fetchLine, finish,
    lightOf: (id) => spotById.get(id)?.light ?? null });
  areas?.onJoin(areaJoined);
  window.addEventListener('online', () => {
    if (!areas?.lost(wantedAreas()).length) return;
    areas.forget();
    mapCtl?.setFilter({});
  });
  window.addEventListener('online', () => { if (openSpotId && linesFailed === openSpotId) { linesFailed = null; bringLines(openSpotId); } });
  walkMap = createWalkMap({
    getMap: () => mapCtl,
    routeFor: (id) => spotRoutes.get(id) || null,
    loadLines: (id) => routeLines.load(id),
    speciesById: new Map(data.species.map((s) => [s.id, s])),
    drawOwn: (layer, spotId) => drawMyStops(layer, myStops.forSpot(spotId)),
    onEnter: () => { recce?.clear(); if (document.body.dataset.view !== 'me') showTab('me'); }
  });
  startBackup(data);
  let sendSoon = null;
  const saveSoon = () => { clearTimeout(sendSoon); sendSoon = setTimeout(() => backup?.sync(), 1500); };
  myStops = createMyStops({ changed: saveSoon });
  spotEdits = createSpotEdits({
    backup, spots: data.spots, species: data.species,
    isApprover: () => isOwner(getInatUser()),
    onChange: redrawEdits,
    changed: saveSoon
  });
  backup?.onSynced(() => spotEdits.sync());
  confirmRow = createConfirm({
    edits: spotEdits,
    // The row redraws itself, so the page can stay where it is.
    onSaved: (id) => { if (openSpotId === id) spotEditsShown = recce.print(id); }
  });
  const forEdits = {
    edits: spotEdits,
    onChange: (id) => { if (openSpotId === id) redrawSpot(); },
    decide: (fn) => fn().catch((err) => mapNote(explain(err), 6000))
  };
  reports = createReports({ ...forEdits, onLogin: toLogin });
  recce = createRecce({ ...forEdits, myStops });
  const rest = breather(30);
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
    await rest(); // a slow phone answers taps between tabs
  }
  try {
    if (dataDir() === 'data') scorer = createScorer(data, { repoWalks: repoWalksFor(data, localStorage), walks: readStore(localStorage, LOGS_KEY, []), learn: readStore(localStorage, LEARN_KEY, 'on') !== 'off', bring: (spots) => joinAreas(areas?.areasOf(spots.map((s) => s.id)) ?? []) });
    if (areas) for (const id of areas.here) scoredAreas.add(id);
    // Colours follow the same rating as Today's icon, for whichever outings are on.
    scorer?.setRating((day, parts) => betterRating(parts.map((part) => ratingFor(spotsInReach(), (s) => (day === scorer.date ? scorer.rows.get(s.id) : scorer.weekRows.get(`${s.id}|${day}`))?.score, part))));
    scorer?.setPlace(currentFilter.origin || START);
    if (currentFilter.speciesId && !speciesById.has(currentFilter.speciesId)) currentFilter = { ...currentFilter, speciesId: null };
    if (currentFilter.unseen || currentFilter.targetsOnly) applyKeep(currentFilter);
    useSaved(loadSaved());
    meApi?.refresh(); // Me renders before Intel and the scorer exist
    mapCtl = mountMap(document.getElementById('map'), {
      // Closed spots never reach the map, so they drop out of Today and Plan too.
      spots: data.spots.filter((s) => !isClosed(s.id)),
      filter: currentFilter,
      basemap: BASEMAPS[readStyle()] ? readStyle() : 'dark',
      heatDir: dataDir() === 'data' ? 'data/heat' : null,
      onHeat: (state, grid = null) => {
        heatState = state;
        heatShown = grid;
        document.querySelector('[data-heat-key]')?.replaceWith(heatKey());
        document.querySelector('[data-heat-hint]')?.toggleAttribute('hidden', !grid);
      },
      onNoHills: () => {
        if (hillsAsked) mapNote('That layer needs signal, or its download on the Offline page.', 6000);
        hillsAsked = false;
      },
      view: back.map,
      scorer,
      bring: (f) => (areas ? bringFor(f) : null),
      onSpotTap: (spot) => { if (!walkMap?.isOpen()) openSpot(spot.id); },
      onReach: sayReach,
      onView: () => fitLegend(),
      onZoneTap: (info) => {
        if (walkMap?.isOpen()) return;
        if (document.body.dataset.view === 'spot') { zoneToast(info); return; }
        if (info && document.body.dataset.view !== 'map') showTab('map');
        if (info) setSheet('half');
        showZone(info, data);
      },
      onPicked: (list, f, ranking) => {
        picked = list;
        rankingText = ranking === 'tonight' ? `ranked on ${whenWord(f)}'s chances` : ranking === 'loading' ? `working out ${whenWord(f)}'s chances` : scorer ? 'ranked on habitat: no forecast to score today' : 'ranked on habitat';
        currentFilter = f;
        keepFilter(f);
        const place = document.getElementById('place-btn');
        if (place) place.replaceChildren(el('span', { class: 'place-name' }, shortName(f.origin.name), el('span', { class: 'place-km' }, `, ${f.radiusKm} km`)), ' ', el('span', { class: 'place-species', hidden: '' }));
        sayReach();
        document.getElementById('gps-btn')?.classList.toggle('on', f.origin.name === 'My location');
        showRadius(f.radiusKm);
        if (!document.getElementById('map-info')?.classList.contains('zone')) showZone(null, data);
        if (document.getElementById('target-panel')?.hidden === false) fillTargets();
        // A new place or distance can bring targets into the search or take them out.
        if (f.targetsOnly && `${f.unseen} ${f.targetsOnly} ${targetsInUse(f).filter((id) => !(f.unseen && seenIds().includes(id))).join()}` !== keptKey) applyKeep(f);
        drawSummary(f);
        drawTonight();
        spotSearch?.refresh();
        if (ranking === 'tonight') { intelApi?.weatherIn(); intelApi?.chancesDue(); }
        // A spot opened from a link before scoring finished gets its score now.
        if (openSpotId && ranking === 'tonight' && scorer?.rows.has(openSpotId) && !document.querySelector('#tab-spot [data-spot-scores]') && !recce?.isOpen()) openSpot(openSpotId, document.getElementById('tab-spot').dataset.route || undefined, false);
        offlineApi?.spotsChanged();
        if (document.body.dataset.view === 'plan') drawPlanner();
        if (ranking === 'tonight') { readyAlerts(data); readyPlan(data); readyLines(); areas?.remember(wantedAreas()); }
      },
      onIssue: (m) => console.warn('[habitat-finder] map', m)
    });
    window.__hfMap = mapCtl;
    mountSplit(document.getElementById('sheet'), document.querySelector('.dock'), (share) => mapCtl.setSplit(share));
    // Offline mode B (Lucas, 20 Dec): keep today's spots saved on the phone.
    offlineApi = mountOffline({ getSpots: offlineSpots, routesById: spotRoutes, habitatDir: 'data/habitat',
      files: (spots) => (dataDir() === 'data' ? [PARK_SPECIES, ...spots.filter((s) => spotRoutes.has(s.id)).map((s) => [packedName(routeFile(s.id)), (signal) => fetchLineBlob(s.id, signal)])] : []),
      near: () => ({ first: wantedAreas(), from: currentFilter.origin || START }) });
    window.__hfOffline = Object.assign(offlineApi, { near: () => ({ first: wantedAreas(), from: currentFilter.origin || START }) });
    offlineApi.spotsChanged();
  } catch (err) {
    console.warn('[habitat-finder] map failed', err);
  }
  spotSearch = mountSearch({
    button: document.getElementById('search-btn'), data, get: areas ? fetchJson : null, kmTo,
    // Results far away get their scores too, a few areas at a time.
    onShown: areas ? (list) => {
      const ids = areas.waiting(areas.areasOf(list.map((s) => s.id))).slice(0, 6);
      if (ids.length) joinAreas(ids).then(() => spotSearch.refresh());
    } : undefined,
    row: searchRow, onOpen: (id) => { openSpot(id); fromSearch = true; } });
  const deep = location.hash.match(/^#spot=([a-z0-9-]+)$/);
  if (!back.view && REGION_HASH.test(location.hash)) openRegionLink();
  if (deep) openSpot(deep[1], spotRoutes.get(deep[1])?.options?.some((o) => o.id === back.route) ? back.route : undefined);
  if (back.search) spotSearch?.open(back.search);
  if (back.view === document.body.dataset.view) restoreScroll(document.getElementById('sheet'), back.scroll);
  keepPlace(() => {
    const view = document.body.dataset.view;
    return {
      view, from: spotReturnTab, route: document.getElementById('tab-spot')?.dataset.route || null,
      scroll: document.getElementById('sheet')?.scrollTop || 0, metric: planMetric, day: planDay,
      search: spotSearch?.text() || '', intel: intelApi?.place(), explore: exploreApi?.place(),
      map: (['map', 'spot'].includes(view) && mapCtl?.browseView()) || null
    };
  });
  // A reload in the middle of a walk goes straight back to the live map.
  // It must never stop the app from starting.
  if (mapCtl && readStore(localStorage, ACTIVE_KEY, null)) {
    try { meApi?.showPane('walks'); logApi?.resume(); } catch (err) { console.warn('[habitat-finder] could not reopen the walk', err); walkMap?.close(); }
  }
  document.body.dataset.ready = 'true';
  // FrogID, like iNaturalist: on opening and after a long time away, at most every 6 hours.
  const checkFrogid = () => syncFrogid().then((r) => {
    if (r?.changed) { intelApi?.lifeNodes(); dispatchEvent(new Event('hf-frogid')); } // the Log puts them on walks
    if (r && !document.activeElement?.closest?.('input, textarea')) meApi?.refresh();
  });
  checkFrogid();
  onReturn((long) => { if (long) checkFrogid(); });
  appOpenedLink((hash) => {
    const [, kind, id] = hash.match(/^#(species|spot)=([a-z0-9-]+)$/) || [];
    if (kind === 'species') { if (data.species.some((s) => s.id === id)) openSpecies(id); } else if (kind === 'spot') { if (data.spots.some((s) => s.id === spotNow(id))) openSpot(id); } else if (REGION_HASH.test(hash)) { history.pushState(null, '', hash); openRegionLink(); } else location.hash = hash;
  });
  onNoticeTapped(() => showTab('tonight')); // a great-night alert
  onOpenedFile((file) => { showTab('me'); meApi?.openFile(file); });
  if (backup) {
    watchBackup(backup);
    if (!backup.status().on && navigator.onLine !== false) spotEdits.refresh().catch((err) => console.info('[habitat-finder] spot edits', err.code || err.message));
  }
  mountBack();
  mountHelp({ spotCount: data.spots.length, speciesCount: data.species.filter((s) => !s.escapee).length, warnings: warningsPage });
  if (askWelcome && dataDir() === 'data' && mapCtl) {
    showWelcome({
      search: placesNamed,
      locate: () => mapCtl.locate(),
      here: () => currentFilter.origin,
      onPick: (place) => { mapCtl.setFilter({ origin: saveHome(place) }); homeBox?.draw(); mapNote('Home saved. Tap ? at the top for a quick guide.', 6000); }
    });
  }
}

start();
