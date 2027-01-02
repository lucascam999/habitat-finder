// Intel tab (layout A, field guide list, built overnight 19 Dec 2026 from
// mockups/log-intel/intel-a.png; Lucas can swap to B or C in the morning).
//
// A searchable, filterable list of every species in data/species.json with
// its active months, and a full overview from data/species-profiles.json on
// tap. Photos come from iNaturalist with their licence and observer shown;
// without a network the app falls back to a coloured initial.

import { onReturn } from './away.js';
import { frogMatcher, frogidRows, readFrogid } from './frogid.js';
import { photoGallery, photoUrl } from './species-photos.js';
import { lookalikeCards, lookalikeRow } from './lookalikes.js';
import { CLEAN_BOOTS } from './cautions.js';
import { speciesTips, tipsLink, tipsPage } from './field-tips.js';
import { allSources, longestFang, venomGuide, venomNote } from './venom.js';
import { lifeGroups, lifeSources } from './species-life.js';
import { speciesNear, speciesWithin } from './species-range.js';
import { RADIUS_MAX } from './spot-filter.js';
import { STATES } from './states.js';
import { rangeBox, loadRangeMaps } from './range-map.js';
import { mountSwipe } from './pull.js';
import { FAMILY_WORDS, plainText } from './spot-search.js';
import { taxonMap } from './scoring/local.js';
import { LOGS_KEY, readStore } from './log-core.js';
import { readJoined } from './shared-core.js';
import { LEARN_KEY, learnFromWalks, mergeLogs } from './scoring/learn.js';
import { speciesFromWalks } from './walk-species.js';
import {
  LOCAL_COUNTS_SOURCE, cachedFindObs, cachedInatLife, cachedLocalCounts, familyCommon, getInatUser, inatLifeRows,
  ownPhotoUrl, refreshInatLife, refreshLocalCounts, repoWalksFor
} from './inat-life.js';
import { loadTargets, saveTargets } from './targets.js';
import { toolFold } from './fold.js';
import { foundMark, targetIcon, targetMark } from './marks.js';
import { LEVELS, LEVEL_NAME, levelOf, levelTag, listings, statusTag } from './status.js';
import { FIRST, newForYou, nextWords } from './next-new.js';
import { PEAK_AT, peakingList, seasonSource, seasonStage } from './peaking.js';
import { RAIN24, RAIN72, WIND, along, chartChoices, choiceBasis, choiceText, defaultPair, matrix, shade, sizeOf, speciesConditions, strip } from './scoring/conditions.js';
import { localDate } from './scoring/live.js';
import { regionalContext, regionFor } from './scoring/regions.js';
import { addFinds, fillFindWeather, findSummary, placedFinds, spotsNearFinds } from './inat-finds.js';
import { LOGGED_WINDOW } from './scoring/day.js';
import { RIGHT, WRONG, fitOf, loadWalkWeather, tally, walkRows } from './walk-conditions.js';

// Browse by animal type (Lucas's pick, 19 Dec): all snakes together, with a
// nocturnal or diurnal tag on each species instead of a separate tab.
/** Spots listed on a species page before the fold. */
const NEAREST = 8;
const GROUPS = [['all', 'All'], ['frog', 'Frogs'], ['snake', 'Snakes'], ['lizard', 'Lizards'], ['turtle', 'Turtles']];
const TAXON = { frog: 'Frog', snake: 'Snake', lizard: 'Lizard', turtle: 'Turtle', crocodile: 'Crocodile' };
// The proper word on the label, and what it means on the species page (Lucas, 30 Dec 2026).
const ACTIVITY = { nocturnal: ['Nocturnal', 'active at night'], crepuscular: ['Crepuscular', 'active around dusk and dawn'], diurnal: ['Diurnal', 'active by day'], 'day-and-night': ['Day and night', 'active at both'] };
/** Which of those a species gets, or none when no source says. `activity` only picks its scoring group. */
export const activeWhen = (sp) => (sp.activeWhen === 'unknown' ? null : sp.activeWhen || sp.activity);
const METHOD = {
  'spotlight-walk': 'Spotlight walk', listen: 'Listen', 'dusk-scan': 'Dusk scan', 'road-cruise': 'Road cruise',
  'creek-search': 'Creek search', 'rock-wall': 'Rock wall scan'
};
const ZONE = { 'wet-forest-gully': 'Wet forest / gully', 'woodland-ridge': 'Woodland / ridge', 'heath-rock': 'Heath and rock', 'wetland-creek': 'Wetland / creek', 'grassy-woodland': 'Grassy woodland / grassland', 'mallee-woodland': 'Mallee / dry inland woodland', 'saltbush-mulga': 'Saltbush / mulga', spinifex: 'Spinifex' };
// Plain names for the families in the list (sort by family).
const FAMILY_NAME = {
  Scincidae: 'Skinks', Elapidae: 'Elapid snakes', Pelodryadidae: 'Tree frogs', Myobatrachidae: 'Ground frogs',
  Limnodynastidae: 'Marsh and burrowing frogs', Agamidae: 'Dragons', Chelidae: 'Side-necked turtles',
  Cheloniidae: 'Sea turtles', Colubridae: 'Colubrid snakes', Gekkonidae: 'Typical geckos', Pythonidae: 'Pythons',
  Diplodactylidae: 'Velvet geckos', Varanidae: 'Monitors', Carphodactylidae: 'Leaf-tailed geckos',
  Pygopodidae: 'Legless lizards', Bufonidae: 'Toads', Typhlopidae: 'Blind snakes', Dermochelyidae: 'Leatherback turtle',
  Emydidae: 'Pond turtles'
};
/** The main measure only, for the small tile: the whole sentence is under Identification. */
export const shortSize = (text) => {
  const first = text?.split(/ \(|; |\. |, (?=[a-z])/)[0].replace(/^(Usually )?[Aa]bout /, '$1').replace(/\.$/, '');
  return first && /\d/.test(first) && first.length <= 60 ? first.replace(' snout to vent', '').replace(' snout-vent', '') : null;
};
const SORTS = [['az', 'A to Z'], ['season', 'Peaking this month'], ['rare', 'Rarest first'], ['common', 'Most recorded'], ['family', 'Family and genus']];
const genus = (sp) => sp.scientificName.split(' ')[0];
/** Family, then genus, then species; no family goes last. */
export const byFamily = (a, b) => !a.family - !b.family || (a.family || '').localeCompare(b.family || '') || genus(a).localeCompare(genus(b)) || a.scientificName.localeCompare(b.scientificName);

const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Extra filters, combined with AND. Lucas asked for group, active tonight
// and "as many other relevant filters" (19 Dec 2026).
const FILTERS = [
  ['active', 'Peaking now'], ['targets', 'My targets'], ['life', 'On my life list'],
  ['notseen', 'Not seen']
];
// When it is about, from the same sourced hours as the label on its page. One
// about day and night is in both; one with no sourced hours is in none.
const ACTIVE = [['', 'Day or night'], ['nocturnal', 'Active at night'], ['diurnal', 'Active by day'], ['crepuscular', 'Active at dusk and dawn']];
const STATE_SHORT = { VIC: 'Vic', QLD: 'Qld', TAS: 'Tas' };
// Conservation status, on a row of its own that is also the key to the tags.
// Any of the levels picked will do; "threatened" is the first three together.
const THREATENED = ['V', 'E', 'CE'];
const STATUS_FILTERS = [['threatened', 'All threatened'], ...[...THREATENED, ...LEVELS.filter((l) => !THREATENED.includes(l))].map((l) => [`status-${l}`, LEVEL_NAME[l], l])];

/**
 * Life list from walk logs and iNaturalist: every species found (heard or
 * seen), with the first date and whether it has ever been seen. iNat
 * observations count as seen. Species outside our list are kept as extras
 * (key inat-<taxon id>) so the count matches iNaturalist.
 * @param {object[]} logs  walk logs
 * @param {object[]} inatRows  from inatLifeRows()
 * @param {object[]} frogs  from frogidRows()
 */
export function lifeList(logs, inatRows = [], frogs = []) {
  const out = new Map();
  const ordered = [...logs].sort((a, b) => a.date.localeCompare(b.date));
  for (const log of ordered) {
    for (const f of log.found || []) {
      if (f.guess) continue; // the phone's guess from a call is not a find until it is confirmed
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
      if (!r.heard) cur.seen = true;
      if (r.first < cur.first) { cur.first = r.first; cur.firstFrom = 'inat'; }
    } else {
      out.set(key, { first: r.first, seen: !r.heard, walks: 0, inat: r.count, firstFrom: 'inat', extra: !r.id, taxonId: r.taxonId, name: r.name, commonName: r.commonName, ...(r.family ? { family: r.family } : {}) });
    }
  }
  for (const r of frogs) {
    const key = r.id || [...out].find(([, l]) => l.extra && l.name === r.name)?.[0] || `frogid-${r.name}`;
    const cur = out.get(key);
    if (!cur) out.set(key, { first: r.first, seen: false, walks: 0, inat: 0, frogid: r.count, firstFrom: 'frogid', extra: !r.id, name: r.name, commonName: r.name });
    else {
      cur.frogid = r.count;
      if (r.first < cur.first) { cur.first = r.first; cur.firstFrom = 'frogid'; }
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

/** The line above each family in a list sorted by family. */
const familyHead = (family) => {
  const plain = FAMILY_NAME[family] || familyCommon(family);
  return el('li', { class: 'in-fam label' }, plain || family || 'Family not known', plain ? el('span', {}, ` ${family}`) : null);
};

const SVG = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) node.setAttribute(k, v);
  for (const c of children) if (c) node.append(c);
  return node;
}
const GROUP_NAME = { frogs: 'frog', snakes: 'night snake', geckos: 'gecko', dusk: 'day reptile' };
const fmt = (x, unit) => `${Math.round(x)}${unit === '%' ? '%' : ` ${unit}`}`;

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Chart marks, drawn the same on the chart and in its key. Perfect is a thick
// ring, tonight a thin one, so they read apart by weight and not by colour.
const MARK = {
  best: (x, y) => svg('circle', { class: 'cc-best', cx: x, cy: y, r: 5 }),
  now: (x, y) => svg('circle', { class: 'cc-now', cx: x, cy: y, r: 7.5 }),
  walk: (x, y) => svg('circle', { class: 'cc-walk', cx: x, cy: y, r: 3 }),
  found: (x, y) => svg('path', { class: 'cc-walk found', d: `M${x} ${y - 5.5}l5.5 5.5l-5.5 5.5l-5.5 -5.5z` }),
  away: (x, y) => svg('circle', { class: 'cc-walk away', cx: x, cy: y, r: 2.5 }),
  find: (x, y) => svg('path', { class: 'cc-walk find', d: `M${x} ${y - 6}l6 10.5h-12z` }),
  dayfind: (x, y) => svg('path', { class: 'cc-walk find day', d: `M${x} ${y - 6}l6 10.5h-12z` })
};
const keyItem = (mark, text) => el('li', { 'data-key': mark }, svg('svg', { viewBox: '0 0 18 18', 'aria-hidden': 'true' }, MARK[mark](9, 9)), el('span', {}, text));

/**
 * Conditions chart (option C): a grid of any two conditions, picked from a list of one strip per
 * condition, drawn from the same curves as the scores. tonight: that group's
 * inputs for tonight near home, or null. past: the past-walks layer, off until
 * asked for: { on, onToggle(on), pair: { across, up, next } kept by the caller, load(matrix) -> { rows, finds, missing: { failed, noPlace, notOut, noReading, noTime, noWeather } }, where(log), when(date) }.
 * said: what to call `tonight` when it is a past walk (the night review).
 */
export function conditionsChart(groupModel, sp, tonight = null, past = null, said = { title: 'Tonight', place: ' near home' }) {
  const nowWord = said.title.toLowerCase();
  const cond = speciesConditions(groupModel, sp.id);
  const group = GROUP_NAME[groupModel.id] || groupModel.id;
  const choices = chartChoices(cond, groupModel.id);
  const choice = (input) => choices.find((c) => c.axis.input === input);
  const reading = (wx, c) => (wx && Number.isFinite(wx[c.axis.input]) ? wx[c.axis.input] : null);
  const word = (c) => (c.axis.input === 'dayPart' ? 'time of day' : c.name.toLowerCase());
  const say = (wx, c) => (reading(wx, c) === null ? null : c.full(wx[c.axis.input]));

  // Any two conditions go on it, picked from the list under it (layout C, Lucas, 31 Dec 2026). It opens on what matters most.
  const opening = defaultPair(cond, groupModel.id);
  // An older logged walk has no reading for some conditions: rain is always there.
  if (tonight && reading(tonight, choice(opening.up)) === null) opening.up = [RAIN72.input, RAIN24.input].find(choice) ?? opening.up;
  const pair = past?.pair ?? opening;
  if (!choice(pair.across) || !choice(pair.up)) Object.assign(pair, opening);

  const matrixBox = el('div', { class: 'cc-matrix' });
  const key = el('ul', { class: 'cc-key' });
  const legend = el('div', { class: 'cc-legend' });
  const how = el('dl', { class: 'cc-how', role: 'status' });
  let walkLayer; let put; let m; let blank;

  function drawChart() {
    const [x, y] = [choice(pair.across), choice(pair.up)];
    m = matrix(cond, { across: x.axis, up: y.axis });
    blank = x.known !== 'curve' && y.known !== 'curve';
    const cw = 10; const ch = 10;
    const W = m.xs.length * cw; const H = m.ys.length * ch;
    const cells = blank ? [svg('rect', { class: 'cc-blank', width: W, height: H })]
      : m.cells.flatMap((row, i) => row.map((v, j) => svg('rect', { x: j * cw, y: i * ch, width: cw + 0.5, height: ch + 0.5, style: `fill: ${shade(v)}` })));
    // Marks near an edge move in just enough to show whole.
    const inside = (v, max, r) => Math.max(r, Math.min(max - r, v));
    const px = (v) => along(x.axis, v) * (W - cw) + cw / 2;
    const py = (v) => (1 - along(y.axis, v, true)) * (H - ch) + ch / 2;
    put = (mark, wx, r) => MARK[mark](inside(px(wx[x.axis.input]), W, r), inside(py(wx[y.axis.input]), H, r));
    const tv = reading(tonight, x) !== null && reading(tonight, y) !== null ? tonight : null;
    // A condition that makes no difference is as good anywhere, so the ring sits in the middle of it.
    const middle = (c) => (c.axis.min + c.axis.max) / 2;
    const best = blank ? null : put('best', { [x.axis.input]: x.known === 'curve' ? m.best.x : middle(x), [y.axis.input]: y.known === 'curve' ? m.best.y : middle(y) }, 8.5);
    walkLayer = svg('g', { class: 'cc-walks' });
    const across = x.axis.input === 'tempWindow' ? (said.past ? 'Temperature while you were out' : groupModel.id === 'dusk' ? 'Temperature, best hours by day' : 'Temperature, 8 to 11pm') : x.name;
    const grid = svg('svg', { class: 'cc-grid', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': blank ? 'Not enough evidence on either condition to colour this chart' : `Chance by ${word(x)} and ${word(y)}` }, ...cells, walkLayer, best, tv ? put('now', tv, 8.5) : null);
    const top = y.axis.flip ? y.ends : [...y.ends].reverse();
    matrixBox.replaceChildren(
      el('div', { class: 'cc-y' }, el('span', {}, top[0]), el('span', { class: 'cc-ylab' }, y.name), el('span', {}, top[1])),
      el('div', { class: 'cc-plot' }, grid,
        el('div', { class: 'cc-x' }, el('span', {}, x.ends[0]), el('span', {}, across), el('span', {}, x.ends[1]))));
    legend.replaceChildren(...(blank ? [el('p', { class: 'meta' }, 'No colours, because neither of these is known to change the chance of finding it.')]
      : [el('i', { class: 'cc-ramp', style: `background: linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map(shade).join(', ')})` }), el('div', { class: 'cc-ends' }, el('span', {}, 'Not worth going'), el('span', {}, 'Perfect'))]));
    const ideal = (c, v) => (c.known === 'curve' ? c.full(v) : `any ${({ rainDuring: 'rain while out', dayMax: 'day before it' })[c.axis.input] ?? word(c)}`);
    key.replaceChildren(...[
      blank ? null : keyItem('best', `Perfect: ${ideal(x, m.best.x)}, ${ideal(y, m.best.y)}`),
      tv ? keyItem('now', `${said.title}${said.place}: ${say(tv, x)}, ${say(tv, y)}`) : null].filter(Boolean));
    how.replaceChildren(...[x, y].flatMap((c) => [
      el('dt', {}, c.name),
      el('dd', {}, choiceText(cond, c), choiceBasis(cond, c, group) ? el('span', { class: 'meta' }, ` ${choiceBasis(cond, c, group)}`) : null)]));
    for (const [c, { row }] of strips) row.setAttribute('aria-pressed', String(c === x || c === y));
  }

  // Two are always on. One tap changes what runs up the side, a second the bottom,
  // so two taps show the two tapped. Tapping one that is on turns the chart round.
  function pick(input) {
    const other = { up: 'across', across: 'up' };
    const side = pair.next ?? 'up';
    if (input === pair.up || input === pair.across) Object.assign(pair, { up: pair.across, across: pair.up, next: other[side] });
    else Object.assign(pair, { [side]: input, next: other[side] });
    drawChart();
    if (toggle?.getAttribute('aria-pressed') === 'true') showWalks();
  }
  const strips = new Map();
  const tickAt = (axis, x, cls, title) => el('i', { class: cls, style: `left: ${Math.max(0, Math.min(100, ((x - axis.min) / (axis.max - axis.min)) * 100))}%`, title });
  const rowOf = (c) => {
    const windy = c.axis.input === WIND.input;
    const axis = windy ? WIND : c.axis;
    const pts = strip(cond, axis);
    // Nothing known stays grey, but for the safety limit on wind.
    const colour = (v) => (c.known === 'none' && v > 0 ? 'var(--line)' : shade(v));
    const bg = `linear-gradient(90deg, ${pts.map(([, v], i) => `${colour(v)} ${Math.round((i / (pts.length - 1)) * 100)}%`).join(', ')})`;
    const now = reading(tonight, c);
    const bar = el('span', { class: 'cc-strip', style: `background: ${bg}` }, now === null ? null : tickAt(axis, now, 'cc-tick', `${said.title} ${c.say(now)}`));
    // The red end of the wind strip is a gust limit, so gusts get their own tick
    // (24 Dec: a steady 23 km/h looked fine on a night gusts ruled out).
    const gust = windy && now !== null && Number.isFinite(tonight.gustMax) ? tonight.gustMax : null;
    if (gust !== null) bar.append(tickAt(axis, gust, 'cc-tick cc-gust', `${said.title}, gusts ${c.say(gust)}`));
    const size = c.known === 'curve' ? `${sizeOf(c.effect)} effect` : c.known === 'flat' ? 'no difference found' : windy ? 'safety limit only' : 'not known';
    const row = el('button', { type: 'button', class: 'cc-row', 'data-cond': c.axis.input },
      el('span', { class: 'cc-name' }, c.name, el('small', {}, size)),
      el('span', { class: 'cc-track' }, bar,
        el('span', { class: 'cc-ends' }, el('span', {}, c.ends[0]), el('span', {}, windy ? c.say(axis.max) : c.ends[1]))),
      gust !== null && cond.gustVeto !== null && gust > cond.gustVeto ? el('span', { class: 'cc-src' }, `${said.title}: steady ${c.say(now)}, gusts ${c.say(gust)} (dashed), over the safety limit`) : null);
    row.addEventListener('click', () => pick(c.axis.input));
    strips.set(c, { axis, bar, row });
    return row;
  };
  // Wind is always in the list, for the safety limit on gusts. The rest only where something is known.
  const listed = (c) => c.known !== 'none' || c.axis.input === WIND.input;
  const rows = choices.filter(listed).map(rowOf);
  const others = choices.filter((c) => !listed(c)).map(rowOf);
  const rest = others.length ? el('details', { class: 'cc-rest' }, el('summary', {}, `${others.length} more, not enough evidence`), ...others) : null;
  if (rest) rest.open = [...strips].some(([c]) => !listed(c) && [pair.up, pair.across].includes(c.axis.input));
  drawChart();
  // Most species have no weather study or enough records of their own, so they
  // share their group's curves and look alike here: say so (Lucas, 27 Dec).
  const shared = !cond.guild
    ? `Uses the shared ${group} pattern: no study or enough records yet to give it its own, so it looks the same as other ${group}s without one.`
    : cond.guild.species.length > 1 ? `Shares its curves with the other ${cond.guild.label.toLowerCase()}.` : null;
  const notes = [shared, cond.gustVeto !== null ? `Wind turns red past ${cond.gustVeto} km/h gusts: not safe to be out, whatever the score says.` : null,
    'Curves are estimates from Sydney records and papers. Season is separate.'].filter(Boolean).join(' ');
  const tickNote = el('p', { class: 'meta' });
  const sayTicks = (walks) => { tickNote.textContent = [tonight ? `${walks ? 'Thick tick' : 'Tick'}: ${nowWord}${said.place}.` : null, walks ? 'Thin ticks: your past walks where we expect it, and your finds.' : null].filter(Boolean).join(' '); };
  sayTicks(false);

  // ---- Past walks, only while the button is on ----
  const walksOut = el('div', { class: 'cc-past', role: 'status' });
  let showing = 0;
  function clearMarks() {
    walkLayer.replaceChildren();
    key.querySelectorAll('[data-past]').forEach((x) => x.remove());
    for (const { bar } of strips.values()) bar.querySelectorAll('.cc-tick-walk').forEach((x) => x.remove());
  }
  function hideWalks() {
    showing++;
    clearMarks();
    walksOut.replaceChildren();
    sayTicks(false);
  }
  async function showWalks() {
    const turn = ++showing;
    // Changing a side keeps what is there until the new counts are in, so the page does not jump.
    if (!walksOut.childNodes.length) walksOut.replaceChildren(el('p', { class: 'meta' }, 'Looking up the weather on your walks and finds...'));
    const drawn = m;
    const { rows: list, finds = [], missing } = await past.load(drawn);
    if (turn !== showing) return; // switched off or changed while loading
    clearMarks();
    const kind = (r) => (r.how ? 'found' : r.lives ? 'walk' : 'away');
    const order = { away: 0, walk: 1, found: 2 };
    // iNaturalist finds with no walk behind them. The colours are for this
    // animal's search hours, so a daytime find is shown but not rated.
    const rated = finds.filter((f) => !f.day);
    const byDay = finds.filter((f) => f.day);
    walkLayer.replaceChildren(...byDay.map((f) => put('dayfind', f.wx, 7)), ...rated.map((f) => put('find', f.wx, 7)), ...[...list].sort((a, b) => order[kind(a)] - order[kind(b)]).map((r) => put(kind(r), r.wx, 6.5)));
    const has = (k) => list.some((r) => kind(r) === k);
    const addKey = (on, mark, text) => { if (on) { const k = keyItem(mark, text); k.dataset.past = ''; key.append(k); } };
    addKey(has('found'), 'found', 'Past walk, found it');
    addKey(has('walk'), 'walk', 'Past walk, not found');
    addKey(has('away'), 'away', 'Past walk at a spot where we do not expect it (not counted)');
    addKey(rated.length, 'find', 'Your iNaturalist find, no walk logged');
    addKey(byDay.length, 'dayfind', 'Your iNaturalist find, by day (not rated)');
    const here = list.filter((r) => r.lives);
    for (const [c, { axis, bar }] of strips) for (const r of [...here, ...finds]) if (reading(r.wx, c) !== null) bar.prepend(tickAt(axis, r.wx[axis.input], 'cc-tick-walk', `${past.when(r.date)} ${c.say(r.wx[axis.input])}`));
    sayTicks(here.length + finds.length > 0);
    const t = tally(list);
    const FIT = { right: 'Right', between: 'In between', wrong: 'Poor' };
    const gaps = [
      missing.failed ? `Could not look up the weather for ${plural(missing.failed, 'walk')}. Try again with a connection.` : null,
      missing.noPlace ? `${plural(missing.noPlace, 'walk')} left out: no place saved.` : null,
      missing.notOut ? `${plural(missing.notOut, 'walk')} left out: you were not out in this species' hours.` : null,
      missing.noReading ? `${plural(missing.noReading, 'walk')} left out: no reading for one of these two conditions.` : null,
      missing.noTime ? `${plural(missing.noTime, 'iNaturalist find')} left out: no time on the observation.` : null,
      missing.noWeather ? `${plural(missing.noWeather, 'iNaturalist find')} left out: no public position, or the weather has not been looked up yet.` : null
    ].filter(Boolean).join(' ');
    const lost = gaps ? el('p', { class: 'meta' }, gaps) : null;
    if (!list.length && !finds.length) { walksOut.replaceChildren(lost ?? el('p', {}, 'No walks or finds yet.')); return; }
    // With nothing known about either side there is no right or wrong to count.
    const rate = !blank;
    const dot = (v, on = true) => el('i', { class: 'cc-dot', style: rate && on ? `background: ${shade(v)}` : false, 'aria-hidden': 'true' });
    const line = (wx) => [...new Set(['tempWindow', drawn.across.input, drawn.up.input, 'rhWindow'])].map(choice).filter(Boolean).map((c) => say(wx, c)).concat(Number.isFinite(wx.gustMax) ? `gusts ${fmt(wx.gustMax, 'km/h')}` : null).filter(Boolean).join(', ');
    const count = (fit) => el('div', { class: `cc-count ${fit}`, 'data-fit': fit }, el('b', {}, String(t[fit])), el('span', {}, FIT[fit]));
    walksOut.replaceChildren(...[
      t.walks ? el('p', {}, `${plural(t.walks, 'walk')} where we expect it. ${t.found ? `Found on ${t.found}${rate ? `, ${t.foundRight} of them in the right conditions` : ''}.` : 'Not found yet.'}`) : list.length ? el('p', {}, 'None of your logged walks were at a spot where we expect this animal, so they are not counted.') : null,
      t.walks && rate ? el('div', { class: 'cc-counts' }, count('right'), count('between'), count('wrong')) : null,
      rated.length ? el('p', { 'data-finds': '' }, `${plural(rated.length, 'more iNaturalist find')} with no walk logged${rate ? `: ${['right', 'between', 'wrong'].map((k) => [rated.filter((f) => f.fit === k).length, FIT[k].toLowerCase()]).filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(', ')}` : ''}.`) : null,
      byDay.length ? el('p', { 'data-day-finds': '' }, `${plural(byDay.length, 'iNaturalist find')} by day. The colours are for after dark, so these are shown but not rated.`) : null,
      finds.length ? el('details', { class: 'cc-each' }, el('summary', {}, 'See each iNaturalist find'), el('ul', {}, ...finds.map((f) => el('li', { 'data-find-id': f.id },
        dot(f.v, !f.day),
        el('div', {}, el('b', {}, el('a', { href: f.url, target: '_blank', rel: 'noopener' }, `${past.when(f.at)}, ${past.clock(f.at)}`)),
          el('div', { class: 'meta' }, line(f.wx)),
          el('div', { class: 'meta' }, [f.hidden ? 'Position hidden by iNaturalist, so the weather is for the wider area' : f.spot?.id ? `At ${past.spotName(f.spot.id)}` : f.spot?.near ? `Could be ${f.spot.near.map(past.spotName).join(' or ')}` : 'Not at one of our spots', f.day ? 'by day' : rate ? `${FIT[f.fit].toLowerCase()} conditions` : null].filter(Boolean).join(', '))))))) : null,
      list.length ? el('details', { class: 'cc-each' }, el('summary', {}, 'See each walk'), el('ul', {}, ...list.map((r) => el('li', { 'data-walk': r.id },
        dot(r.v),
        el('div', {}, el('b', {}, `${past.when(r.date)}, ${past.where(r.log)}`),
          el('div', { class: 'meta' }, line(r.wx)),
          el('div', { class: 'meta' }, [r.how ? `${r.how === 'seen' ? 'Seen' : 'Heard'}${r.inat ? ' (iNaturalist)' : ''}` : r.lives ? 'Not found' : 'Not expected at this spot, so not counted', r.lives && rate ? `${FIT[r.fit].toLowerCase()} conditions` : null, r.findTime ? `weather at the time you found it, ${past.clock(r.findTime)}` : r.timed ? null : 'usual hours used, no times logged'].filter(Boolean).join(', '))))))) : null,
      el('p', { class: 'meta' }, `${rate ? `Right is ${RIGHT * 100}% of perfect or better on the two conditions picked, poor is under ${WRONG * 100}%. Those cut-offs are our own judgement. ` : ''}Weather is modelled for the area, not measured on the track. Finds show where you had luck, not how often you looked.`),
      lost
    ].filter(Boolean));
  }
  let toggle = null;
  if (past) {
    toggle = el('button', { type: 'button', class: 'chip cc-toggle', 'aria-pressed': String(past.on), 'data-past-walks': '' }, 'Show my walks and finds');
    toggle.addEventListener('click', () => {
      const on = toggle.getAttribute('aria-pressed') !== 'true';
      toggle.setAttribute('aria-pressed', String(on));
      past.onToggle(on);
      if (on) showWalks(); else hideWalks();
    });
    if (past.on) showWalks();
  }
  return [
    el('div', { class: 'cc-box' }, el('div', { class: 'cc-top' }, matrixBox, el('div', { class: 'cc-under' }, legend, toggle ? el('div', { class: 'cc-head' }, toggle) : null, key),
      el('div', { class: 'cc-list', role: 'group', 'aria-label': 'Conditions on the chart' }, el('div', { class: 'label in-sub' }, 'Tap two to compare, strongest first'), ...rows, rest)), how, walksOut,
      el('details', { class: 'cc-each-axis' }, el('summary', {}, 'About these bars'), tickNote, el('p', { class: 'meta' }, notes)))
  ];
}

/**
 * A species' year as 12 bars: bright near its own best month, mid at half or
 * more. The one season answer in Intel, from seasonStage() in peaking.js.
 */
function monthStrip(stage, month, { large = false } = {}) {
  if (!stage) return null;
  const best = stage.rel.map((v, i) => (v >= PEAK_AT ? MONTH_NAMES[i] : null)).filter(Boolean).join(', ');
  const strip = el('span', { class: `in-months${large ? ' large' : ''}`, role: 'img', 'aria-label': `Best months: ${best}` });
  stage.rel.forEach((v, i) => {
    const cell = el('i', { class: `${v >= PEAK_AT ? 'on' : v >= 0.5 ? 'mid' : ''}${i === month ? ' now' : ''}` });
    if (large) cell.style.setProperty('--h', `${Math.max(8, Math.round(v * 100))}%`);
    strip.append(cell);
  });
  if (!large) return strip;
  return el('div', {}, strip, el('div', { class: 'in-month-labels', 'aria-hidden': 'true' }, ...MONTHS.map((m, i) => el('span', { class: i === month ? 'now' : '' }, m))));
}

// Offline or blocked photo: fall back to the coloured initial.
function thumbImg(src, letter) {
  const img = el('img', { src, alt: '', loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => { const box = img.parentElement; if (box) box.textContent = letter; });
  return img;
}

function thumb(sp, photo) {
  const box = el('span', { class: `in-thumb g-${sp.group}`, 'aria-hidden': 'true' });
  if (photo) box.append(thumbImg(photoUrl(photo, 'square'), sp.commonName[0]));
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
  const lifeText = new Map((data['species-life'] || []).map((r) => [r.id, r]));
  const photosFor = new Map((data['species-photos'] || []).map((r) => [r.id, r.photos]));
  const groupModels = new Map((data['scoring-model'] || []).map((g) => [g.id, g]));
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
  const state = { q: '', group: 'all', sort: 'az', open: null, listScroll: 0, pushed: false, filters: new Set(), area: 'range', areaBefore: '', active: '', habitat: '' };
  // After a refresh: the same search, group, filters and sorting.
  const kept = ctx.place || {};
  for (const k of ['q', 'group', 'sort', 'lifeView', 'area', 'areaBefore', 'active', 'habitat']) if (typeof kept[k] === typeof (state[k] ?? false)) state[k] = kept[k];
  if (Array.isArray(kept.filters)) state.filters = new Set(kept.filters.filter((k) => k !== 'spots')); // 'spots' was the old Near start point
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
  // The life list also counts walks he joined, since he was there.
  const lifeLogs = () => [...readLogs(), ...readJoined(ctx.storage || globalThis.localStorage)];
  // His own walks beside the research, worked out on the phone.
  function fromWalks(sp, p) {
    const logs = readLogs();
    const learnt = readStore(store, LEARN_KEY, 'on') === 'off' ? null : learnFromWalks(mergeLogs([], logs), { baseP2: (id) => baseP2.get(id) ?? null });
    const w = speciesFromWalks(sp.id, mergeLogs([], logs), { learnt, locOf: (l) => data.spots.find((x) => x.id === l.spotId)?.location || l.place || null, profileZones: p.where?.zones || [] });
    if (!w) return [];
    return [section('From your walks', el('p', {}, w.summary), w.rows.length ? el('dl', { class: 'rv-dl' }, ...w.rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])) : null,
      w.differs ? el('p', {}, w.differs) : null, el('p', { class: 'meta' }, w.effect))];
  }
  // Seasons and condition curves for the start point's region, as its scores
  // use (scoring/regions.js): a mountain frog's year and nights, not Sydney's.
  const baseOf = new Map((data['activity-profiles'] || []).map((x) => [x.id, x]));
  const regional = regionalContext(data['regional-profiles'] || [], baseOf, groupModels);
  const regionNow = () => regional.regionOf(ctx.getStart?.() ?? null);
  const seasonsNow = () => regional.profilesFor(regionNow());
  const modelNow = (group) => regional.modelsFor(regionNow(), localDate()).get(group);
  const stageOf = (id) => seasonStage(seasonsNow().get(id), nowMonth);
  const peakingNow = (sp) => { const s = stageOf(sp.id); return s?.stage === 'peak' && !s.borrowed; };
  const baseP2 = new Map((data['activity-profiles'] || []).map((x) => [x.id, x.p2]));
  const byTaxon = taxonMap(data.species);
  const store = ctx.storage || globalThis.localStorage;
  const inatRows = () => inatLifeRows(cachedInatLife(store)?.observations, byTaxon);
  const frogOf = frogMatcher(data.species);
  const allLife = (rows) => lifeList(lifeLogs(), rows, frogidRows(readFrogid(store), frogOf));
  let life = allLife(inatRows());
  // Refresh from iNaturalist in the background; redraw if anything changed.
  const syncInat = (force = false) => refreshInatLife({ store, force }).then((c) => {
    if (c && JSON.stringify(inatLifeRows(c.observations, byTaxon)) !== JSON.stringify(inatRows.last)) draw();
    if (!c) return;
    globalThis.dispatchEvent?.(new Event('hf-finds')); // the Log's "To assign" list
    fillFinds();
  });
  syncInat();
  globalThis.addEventListener?.('hf-inat-update', () => syncInat()); // the Update button on Me has just fetched them
  // The app is often left open for days: look for new sightings on coming back to it.
  onReturn((long) => { if (long) syncInat(); });
  inatRows.last = inatRows();
  const lifeWhere = (l) => ({ inat: 'iNaturalist', frogid: 'FrogID' }[l.firstFrom] || l.placeName || spotName(l.spotId));
  const lifeCounts = (l) => [l.walks ? `${l.walks} walk${l.walks === 1 ? '' : 's'}` : null, l.inat ? `${l.inat} iNaturalist observation${l.inat === 1 ? '' : 's'}` : null, l.frogid ? `${l.frogid} FrogID recording${l.frogid === 1 ? '' : 's'}` : null].filter(Boolean).join(', ');

  function toggleTarget(id) {
    targets = getTargets();
    if (targets.has(id)) targets.delete(id); else targets.add(id);
    setTargets([...targets]);
  }

  // What lives near the start point. Null where the ranges don't reach, and
  // then every species is listed.
  let near = null;
  function findNear() {
    const start = ctx.getStart?.();
    near = speciesWithin(data, start, start?.radiusKm)?.(start.radiusKm) ?? null;
    findAreas(start);
  }
  // Where to list animals from (Lucas, 30 Dec 2026): his range, the region or
  // the state round the start point, or everywhere. Only the ones that can be
  // worked out for that start point are offered.
  let areas = [];
  let stateMaps = null; // data/range-maps.json, fetched the first time a state is picked
  const noFallback = (data['regional-profiles'] || []).map((r) => ({ ...r, reference: false }));
  function findAreas(start) {
    areas = [];
    if (near) areas.push({ id: 'range', label: 'My range', words: `near ${start.label}`, has: (id) => near.has(id) });
    const region = start && regionFor(start, noFallback);
    const there = region && speciesNear(data['species-ranges'], region.centre, region.radiusKm);
    if (there) areas.push({ id: 'region', label: region.label, words: `${region.label} region`, has: (id) => there.has(id) });
    const code = ctx.rangeMaps ? ctx.getState?.() : null;
    if (code) {
      const label = STATE_SHORT[code] || code;
      areas.push({ id: 'state', label, words: `in ${label}`, needsMaps: true, has: (id) => stateIds(code).has(id) });
    }
    areas.push({ id: 'all', label: 'Australia', words: '', has: () => true });
  }
  const idsByState = new Map();
  function stateIds(code) {
    if (!idsByState.has(code)) idsByState.set(code, new Set(stateMaps.ranges.filter((x) => x.states.includes(code)).map((x) => x.id)));
    return idsByState.get(code);
  }
  const areaNow = () => areas.find((a) => a.id === state.area) ?? areas.at(-1);
  // Typing a name looks through every species.
  const areaOn = () => !state.q && areaNow().id !== 'all';

  function matches(sp) {
    if (state.group !== 'all' && sp.taxon !== state.group) return false;
    const f = state.filters;
    if (f.has('active') && !peakingNow(sp)) return false;
    if (f.has('targets') && !targets.has(sp.id)) return false;
    if (f.has('life') && !life.has(sp.id)) return false;
    if (f.has('notseen') && life.get(sp.id)?.seen) return false; // heard-only still counts as not seen
    if (areaOn() && !areaNow().has(sp.id)) return false;
    const when = activeWhen(sp);
    if (state.active && when !== state.active && !(when === 'day-and-night' && state.active !== 'crepuscular')) return false;
    if (state.habitat && !profiles.get(sp.id)?.where?.zones?.includes(state.habitat)) return false;
    const picked = STATUS_FILTERS.flatMap(([id, , level]) => (f.has(id) ? level ?? THREATENED : []));
    if (picked.length && !picked.includes(levelOf(sp))) return false;
    if (!state.q) return true;
    const q = state.q.toLowerCase();
    return sp.commonName.toLowerCase().includes(q) || sp.scientificName.toLowerCase().includes(q);
  }

  function sorted(list) {
    const byName = (a, b) => a.commonName.localeCompare(b.commonName);
    if (state.sort === 'season') {
      // Species with too few records for their own curve go last: theirs is mostly borrowed.
      const score = (sp) => { const s = stageOf(sp.id); return s ? s.now - (s.borrowed ? 1 : 0) : -2; };
      return [...list].sort((a, b) => score(b) - score(a) || byName(a, b));
    }
    if (state.sort === 'rare' || state.sort === 'common') {
      const n = (sp) => localCounts?.counts[sp.id] || 0;
      const dir = state.sort === 'rare' ? 1 : -1;
      return [...list].sort((a, b) => dir * (n(a) - n(b)) || byName(a, b));
    }
    if (state.sort === 'family') {
      return [...list].sort(byFamily);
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
    const when = activeWhen(sp);
    const tags = [TAXON[sp.taxon] || sp.group, ...(when ? [ACTIVITY[when][0].toLowerCase()] : [])];
    const status = [targets.has(sp.id) ? 'your target' : null, life.has(sp.id) ? (life.get(sp.id).seen ? 'on your life list' : 'heard only') : null, LEVEL_NAME[levelOf(sp)]?.toLowerCase()].filter(Boolean);
    const btn = el('button', { type: 'button', class: 'in-row', 'data-species-id': sp.id, 'aria-label': `${sp.commonName}, ${tags.join(', ')}${status.length ? `, ${status.join(', ')}` : ''}. Open overview.` },
      thumb(sp, photosFor.get(sp.id)?.[0]),
      el('span', { class: 'in-row-body' },
        el('span', { class: 'in-row-top' },
          el('span', { class: 'name' }, targetMark(sp.id, [...targets]), sp.commonName),
          life.has(sp.id) ? foundMark(life.get(sp.id)) : null,
          statusTag(sp)),
        el('span', { class: 'meta in-sci' }, sp.scientificName),
        el('span', { class: 'in-row-tags' },
          when ? el('span', { class: `in-when ${when}` }, ACTIVITY[when][0]) : null,
          el('span', { class: 'meta' }, tags[0]),
          (state.sort === 'rare' || state.sort === 'common') && localCounts ? el('span', { class: 'meta in-recs' }, `${localCounts.counts[sp.id] || 0} local records`) : null),
        monthStrip(stageOf(sp.id), nowMonth)));
    btn.addEventListener('click', () => { listed('data-species-id', listEl); open(sp.id); });
    return el('li', {}, btn);
  }

  // What to find this month, in one box (layout A, Lucas, 30 Dec 2026): animals
  // not seen yet, and what is at its best. Shut until tapped so the list stays
  // uncluttered; the summary has the answer.
  const month = MONTH_NAMES[nowMonth];
  let chances = null; // { key, rows } from the last time they were worked out
  let boxEl = null;
  /** Work out this month's chances when Intel is on screen; the box is drawn again once they are in. */
  function askChances() {
    if (!ctx.monthChances || document.body.dataset.view !== 'intel' || state.open) return;
    const ask = ctx.monthChances();
    if (!ask) return;
    if (ask.key === chances?.key) {
      // The forecast can land after the list: put its nights in.
      if (chances.rows?.some((r) => nights.has(r.id) && nights.get(r.id) !== r.next())) redrawBox();
      return;
    }
    chances = { key: ask.key, rows: null };
    ask.work().catch((err) => { console.warn('[habitat-finder] new for you', err); return { rows: [], lost: true }; }).then((got) => {
      if (chances.key !== ask.key) return; // the start point moved meanwhile
      chances = { key: got.lost ? null : ask.key, ...got }; // tried again next time if some walks were missing
      redrawBox();
    });
  }
  function redrawBox() {
    if (boxEl?.isConnected) { const was = boxEl; boxEl = findBox(); was.replaceWith(boxEl); }
  }
  const nights = new Map(); // animal in New for you -> its next good night, as drawn
  const notSought = (id) => (profiles.get(id)?.how?.methods || []).includes('not-a-field-target');
  function newParts() {
    const got = chances?.rows ? newForYou(chances.rows, { life, targets, skip: (id) => !byId.has(id) || Boolean(byId.get(id).escapee) || notSought(id) }) : null;
    const start = ctx.getStart?.();
    const within = start ? `within ${start.radiusKm} km of ${start.label}` : 'near you';
    if (!got) return { lead: 'Working out your best chance of a new animal.', nodes: [el('p', { class: 'meta', role: 'status' }, 'Working out the chances on every walk near you.')] };
    const lost = chances.lost ? el('p', { class: 'meta' }, 'Some walks could not load, so they are not counted. They need signal.') : null;
    const [first] = got.likely;
    if (!first && !got.targets.length) {
      const why = chances.lost && !chances.walks ? 'The walks near you could not load. They need signal.' : chances.walks ? `You have seen every animal we expect on the walks ${within}.` : `No walks ${within} yet. Try a longer distance.`;
      return { lead: why, nodes: [el('p', { class: 'meta' }, why), chances.walks ? lost : null] };
    }
    const pct = (c) => (c < 0.01 ? 'Under 1%' : `${Math.round(c * 100)}%`);
    nights.clear();
    for (const r of [...got.likely, ...got.targets]) nights.set(r.id, r.next());
    const item = (r) => {
      const sp = byId.get(r.id);
      const next = nights.get(r.id);
      const heard = life.has(r.id);
      const b = el('button', { type: 'button', class: 'nx-open', 'data-new-id': r.id, 'aria-label': `${sp.commonName}, ${pct(r.chance)}${heard ? ', heard but not seen' : ''}. Open overview.` },
        targetMark(r.id, [...targets]), sp.commonName);
      b.addEventListener('click', () => { listed('data-new-id', boxEl); open(r.id); });
      const walk = r.walk ? el('button', { type: 'button', class: 'nx-walk', 'data-new-walk': r.spotId }, `${r.walk}, ${r.km < 1 ? 'under 1' : Math.round(r.km)}\u00a0km`) : null;
      walk?.addEventListener('click', () => ctx.openSpot?.(r.spotId));
      return el('li', { class: 'in-row nx-row' }, thumb(sp, photosFor.get(r.id)?.[0]),
        el('span', { class: 'in-row-body' },
          el('span', { class: 'in-row-top' }, b, heard ? el('span', { class: 'in-life heard' }, 'Heard') : null, statusTag(sp)),
          el('span', { class: 'meta in-sci' }, sp.scientificName),
          walk ?? el('span', { class: 'nx-park' }, r.park ?? `Somewhere ${within}`),
          el('span', { class: 'meta' }, r.wait),
          next ? el('span', { class: 'nx-when' }, `Next good ${r.day ? 'day' : 'night'}: ${nextWords(next, ctx.today(), r.day)}`) : null),
        el('b', { class: 'nx-pct' }, pct(r.chance)));
    };
    const list = el('ul', { class: 'in-list' }, ...got.likely.slice(0, state.newMore ? undefined : FIRST).map(item));
    const more = got.likely.length - FIRST;
    const moreBtn = more > 0 && !state.newMore ? el('button', { type: 'button', class: 'nx-more' }, `Show ${more} more`) : null;
    moreBtn?.addEventListener('click', () => {
      state.newMore = true;
      list.append(...got.likely.slice(FIRST).map(item));
      moreBtn.remove();
      list.children[FIRST].querySelector('button').focus({ preventScroll: true });
    });
    return {
      lead: first ? `${byId.get(first.id).commonName} is your best chance of a new one, ${pct(first.chance)} on a good ${first.day ? 'day' : 'night'}.` : 'Only your targets are left to find here.',
      nodes: [
        ...(first ? [el('h3', { class: 'label' }, 'Most likely'), list, moreBtn] : []),
        ...(got.targets.length ? [el('h3', { class: 'label' }, 'Your targets'), el('ul', { class: 'in-list' }, ...got.targets.map(item))] : []),
        got.missing.length ? el('p', { class: 'meta' }, `Not on any walk ${within}: ${got.missing.filter((id) => byId.has(id)).map((id) => byId.get(id).commonName).join(', ')}.`) : null,
        lost,
        [...nights.values()].includes(null) ? el('p', { class: 'meta' }, 'No date means nothing in the next 7 days suits it.') : null,
        el('p', { class: 'meta' }, `An estimate: your chance of finding it in 2 hours there, in the best weather ${month} really gets.`)
      ]
    };
  }
  function peakParts() {
    const list = peakingList(near ? all.filter((sp) => near.has(sp.id) || targets.has(sp.id)) : all, seasonsNow(), {
      month: nowMonth, targets, atSpots: spotsFor, skip: (sp) => notSought(sp.id)
    });
    if (!list.targets.length && !list.night.length && !list.dusk.length) return null;
    const stageText = (r) => {
      if (r.stage === 'peak') return 'At its best now';
      const pct = `${Math.round(r.now * 100)}% of its ${MONTH_NAMES[r.best]} best`;
      return `${pct}, ${r.stage === 'quiet' ? 'quiet now' : r.stage}`;
    };
    // Only targets need a status line: the other parts are all at their best.
    const item = (r) => {
      const b = el('button', { type: 'button', class: 'in-row pk-row', 'data-peak-id': r.sp.id },
        thumb(r.sp, photosFor.get(r.sp.id)?.[0]),
        el('span', { class: 'in-row-body' },
          el('span', { class: 'in-row-top' }, el('span', { class: 'name' }, targetMark(r.sp.id, [...targets]), r.sp.commonName), statusTag(r.sp)),
          el('span', { class: 'meta in-sci' }, r.sp.scientificName),
          targets.has(r.sp.id) && el('span', { class: `meta${r.stage === 'peak' ? ' pk-now' : ''}` }, `${stageText(r)}${r.sp.group === 'dusk' ? ' (by day)' : ''}${r.borrowed ? ', estimated from similar species' : ''}`),
          monthStrip(r, nowMonth)));
      b.addEventListener('click', () => { listed('data-peak-id', boxEl); open(r.sp.id); });
      return el('li', {}, b);
    };
    const part = (title, rows) => (rows.length ? [el('h3', { class: 'label' }, title), el('ul', { class: 'in-list' }, ...rows.map(item))] : []);
    const n = list.night.length + list.dusk.length + list.targets.filter((r) => r.stage === 'peak').length;
    return {
      lead: n ? `${plural(n, 'animal')} ${n === 1 ? 'is at its' : 'are at their'} best.` : 'Nothing is at its best.',
      nodes: [
        ...part('Your targets', list.targets),
        ...part('Also at their best, by night', list.night),
        ...part('Also at their best, by day', list.dusk),
        el('p', { class: 'meta' }, 'An estimate: each animal\'s page says what its months come from. Season only, not tonight\'s weather.')
      ]
    };
  }
  function findBox() {
    const fresh = ctx.monthChances ? newParts() : null;
    const peak = peakParts();
    if (!fresh && !peak) return null;
    const pane = el('div', { class: 'nx-pane' });
    const tabs = [['new', 'New for you', fresh], ['peak', 'Peaking now', peak]].filter(([, , p]) => p);
    const show = () => {
      const [id, , p] = tabs.find(([t]) => t === state.findTab) ?? tabs[0];
      for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.find === id));
      pane.replaceChildren(...p.nodes.filter(Boolean));
    };
    const seg = el('div', { class: 'seg nx-seg', role: 'group', 'aria-label': 'Which animals' }, ...tabs.map(([id, label]) => {
      const b = el('button', { type: 'button', 'data-find': id }, label);
      b.addEventListener('click', () => { state.findTab = id; show(); });
      return b;
    }));
    show();
    const card = el('details', { class: 'card pk-card', open: state.peakOpen },
      el('summary', {}, el('b', {}, `What to find in ${month}`), el('span', { class: 'meta' }, tabs.map(([, , p]) => p.lead).join(' '))),
      tabs.length > 1 ? seg : null, pane);
    card.addEventListener('toggle', () => { state.peakOpen = card.open; });
    // Noted on the tap too: the page can be drawn again before the box says it has opened.
    card.querySelector('summary').addEventListener('click', () => { state.peakOpen = !card.open; });
    return card;
  }

  // Swiping goes through the list a species was opened from, in the order it was
  // on screen. It is noted on the tap, so taking an animal off the targets on its
  // own page does not lose the place.
  function listed(attr, box) {
    state.order = [...box.querySelectorAll(`[${attr}]`)].map((b) => b.getAttribute(attr));
    state.orderAttr = attr;
  }
  /** The species on that side of the open one, or undefined at the end of the list. */
  function beside(dir) {
    // Opened from another page or a lookalike: the list as it is filtered, or every species if it is not on that.
    if (!state.order?.includes(state.open)) {
      findNear();
      const known = !areaOn() || !areaNow().needsMaps || stateMaps; // a state's list may not have been fetched yet
      const now = known ? sorted(all.filter(matches)).map((sp) => sp.id) : [];
      state.order = now.includes(state.open) ? now : sorted(all).map((sp) => sp.id);
      state.orderAttr = 'data-species-id';
    }
    // Back already leads to the animal this one was opened from.
    const order = state.order.filter((id) => id === state.open || id !== history.state?.from);
    return order[order.indexOf(state.open) + dir];
  }
  /** After swiping, the list opens where the last animal is. */
  function showLast() {
    const id = state.swiped;
    state.swiped = null;
    const at = id && root.querySelector(`[${state.orderAttr}="${id}"]`);
    const sheet = root.closest('.sheet');
    if (!at || !sheet) return;
    const box = at.getBoundingClientRect();
    const page = sheet.getBoundingClientRect();
    if (box.top < page.top + 90 || box.bottom > page.bottom - 90) at.scrollIntoView({ block: 'center' });
  }

  const filtersOn = () => state.filters.size + (areaNow().id !== areas[0].id && !state.areaBefore ? 1 : 0) + (state.active ? 1 : 0) + (state.habitat ? 1 : 0);
  let listEl = null;
  let countEl = null;
  /** The state lists come with the range maps, so a state picked with no signal says so. */
  function waitForState() {
    const { label } = areaNow();
    const say = (...words) => { countEl.textContent = ''; listEl.replaceChildren(el('li', { class: 'card empty muted' }, ...words)); };
    say(`Loading the ${label} list.`);
    loadRangeMaps().then((file) => {
      stateMaps = file;
      if (!areaOn() || !areaNow().needsMaps) return; // something else was picked meanwhile
      if (file) return fillList();
      const again = el('button', { type: 'button', class: 'linkish' }, 'Try again');
      again.addEventListener('click', fillList);
      say(`The ${label} list needs a connection. `, again);
    });
  }
  function fillList() {
    if (areaOn() && areaNow().needsMaps && !stateMaps) return waitForState();
    const shown = sorted(all.filter(matches));
    countEl.textContent = `${shown.length} of ${all.length} species${areaOn() ? `, ${areaNow().words}` : ''}`;
    const rows = [];
    let fam = null;
    for (const sp of shown) {
      if (state.sort === 'family' && sp.family !== fam) {
        fam = sp.family;
        rows.push(familyHead(fam));
      }
      rows.push(row(sp));
    }
    const why = state.q ? `No species match "${state.q}"` : 'No species match these filters';
    const empty = el('li', { class: 'card empty muted' }, `${why}.`);
    if (filtersOn() || state.group !== 'all') {
      const clear = el('button', { type: 'button', class: 'linkish' }, 'Clear filters');
      clear.addEventListener('click', () => { Object.assign(state, { filters: new Set(), group: 'all', area: 'range', areaBefore: '', active: '', habitat: '' }); draw(); });
      empty.append(' ', clear);
    }
    listEl.replaceChildren(...(shown.length ? rows : [empty]));
  }

  function listView() {
    findNear();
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
      ...SORTS.map(([id, label]) => el('option', { value: id, selected: state.sort === id }, id === 'season' ? `Peaking in ${MONTH_NAMES[nowMonth]}` : label)));
    const sortNote = el('p', { class: 'meta in-sortnote' });
    const note = () => {
      sortNote.textContent = state.sort === 'rare' || state.sort === 'common'
        ? `By ${LOCAL_COUNTS_SOURCE}${localCounts ? '' : ' (loading, needs a connection)'}. Record counts reflect where people look as much as how rare a species is.`
        : state.sort === 'family' ? 'Grouped by family (iNaturalist taxonomy), then genus.' : '';
      sortNote.hidden = !sortNote.textContent;
    };
    note();
    sortSel.addEventListener('change', () => { state.sort = sortSel.value; note(); sayFold(); fillList(); });
    const sort = el('label', { class: 'q-sortbar in-sortbar' }, el('span', {}, 'Sort by'), sortSel);
    const where = el('div', { class: 'in-groups in-filters', role: 'group', 'aria-label': 'Where' });
    for (const a of areas) {
      const b = el('button', { type: 'button', class: 'chip', 'data-area': a.id }, a.label);
      b.addEventListener('click', () => { state.area = a.id; state.areaBefore = ''; sayArea(); sayFold(); fillList(); });
      where.append(b);
    }
    function sayArea() {
      for (const b of where.children) {
        const on = b.dataset.area === areaNow().id;
        b.setAttribute('aria-pressed', String(on));
        // A long region name can push the picked one off the side.
        if (on && where.clientWidth) where.scrollLeft = b.offsetLeft - where.offsetLeft - (where.clientWidth - b.offsetWidth) / 2;
      }
    }
    sayArea();
    const wide = () => state.filters.has('targets') || state.filters.has('life');
    /** A drop-down whose first choice means no filter. */
    const pick = (key, label, options) => {
      const box = el('select', { class: 'q-sort in-pick', 'aria-label': label, 'data-pick': key }, ...options.map(([v, words]) => el('option', { value: v, selected: state[key] === v }, words)));
      const mark = () => box.classList.toggle('on', Boolean(state[key]));
      mark();
      box.addEventListener('change', () => { state[key] = box.value; mark(); sayFold(); fillList(); });
      return box;
    };
    const picks = el('div', { class: 'in-picks' }, pick('active', 'When it is active', ACTIVE), pick('habitat', 'Habitat', [['', 'Any habitat'], ...Object.entries(ZONE)]));
    const filters = el('div', { class: 'in-groups in-filters', role: 'group', 'aria-label': 'Filters' });
    const statuses = el('div', { class: 'in-groups in-filters in-status', role: 'group', 'aria-label': 'Conservation status' });
    for (const [id, label, level] of [...FILTERS, ...STATUS_FILTERS]) {
      const b = el('button', { type: 'button', class: 'chip', 'data-filter': id, 'aria-pressed': String(state.filters.has(id)) }, level ? levelTag(level, { silent: true }) : null, label);
      b.addEventListener('click', () => {
        const wasWide = wide();
        if (state.filters.has(id)) state.filters.delete(id); else state.filters.add(id);
        if (id === 'life') state.filters.delete('notseen');
        if (id === 'notseen') state.filters.delete('life');
        if (id === 'threatened') THREATENED.forEach((l) => state.filters.delete(`status-${l}`));
        if (THREATENED.includes(level)) state.filters.delete('threatened');
        for (const x of [...filters.children, ...statuses.children]) x.setAttribute('aria-pressed', String(state.filters.has(x.dataset.filter)));
        // Targets and the life list are looked for everywhere, until he picks a place
        // himself. Turning them off goes back to where he was looking.
        if (wide() && !wasWide && areaNow().id !== 'all') { state.areaBefore = areaNow().id; state.area = 'all'; }
        if (!wide() && state.areaBefore) { state.area = state.areaBefore; state.areaBefore = ''; }
        sayArea();
        pickedFirst(true);
        sayFold();
        fillList();
      });
      (id === 'threatened' || level ? statuses : filters).append(b);
    }
    // The row runs off the side of a phone, so the filters that are on come
    // first (Lucas, 30 Dec 2026). The rest keep their usual order after them.
    // The status row wraps, so all of it shows and it stays as it is.
    const usual = [...filters.children];
    function pickedFirst(slide) {
      const on = (b) => state.filters.has(b.dataset.filter);
      const order = [...usual.filter(on), ...usual.filter((b) => !on(b))];
      if (order.every((b, i) => b === filters.children[i])) return;
      const was = new Map(usual.map((b) => [b, b.getBoundingClientRect().left]));
      const focused = filters.contains(document.activeElement) ? document.activeElement : null;
      filters.replaceChildren(...order);
      focused?.focus({ preventScroll: true });
      filters.scrollLeft = 0;
      if (!slide || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      for (const b of usual) {
        const by = was.get(b) - b.getBoundingClientRect().left;
        if (by) b.animate([{ transform: `translateX(${by}px)` }, { transform: 'none' }], { duration: 200, easing: 'ease-out' });
      }
    }
    pickedFirst(false);
    const fold = toolFold('intel', 'Filter', 0, el('div', { class: 'label in-statuslabel' }, 'Where'), where, el('div', { class: 'label in-statuslabel' }, 'Show only'), filters, picks, el('div', { class: 'label in-statuslabel' }, 'Conservation status'), statuses, sort, sortNote);
    function sayFold() { fold.say(filtersOn() + (state.sort === 'az' ? 0 : 1)); }
    sayFold();
    countEl = el('span', { class: 'meta', role: 'status' });
    listEl = el('ul', { class: 'in-list' });
    fillList();
    return [
      el('div', { class: 'in-top' }, el('div', {}, el('h2', {}, 'Intel'), countEl), lifeLink()),
      tipsLink(data['field-tips'], openTips), quizLink(), (boxEl = findBox()), el('h3', { class: 'in-listhead' }, 'Species list'), search, groups, fold,
      listEl,
      el('p', { class: 'meta in-foot' }, 'Photos from iNaturalist, credited on each species page.')
    ];
  }

  /** Small headings with short bullets; our own estimates come last, set apart and labelled. */
  function howItLives(id, p) {
    // Headings that open one at a time (Lucas, 31 Dec 2026): they share a name, so the browser shuts the last one.
    return lifeGroups(p, lifeText.get(id)).map(({ key, title, points }) => el('details', { class: `in-life-group in-life-fold${key === 'estimate' ? ' est' : ''}`, name: 'how-it-lives' },
      el('summary', {}, el('h4', {}, title, key === 'estimate' ? el('span', { class: 'meta' }, ' our estimate') : null)),
      points.length > 1 ? el('ul', {}, ...points.map((t) => el('li', {}, t))) : el('p', {}, points[0])));
  }

  /** Type of venom, fangs (with their length beside the longest here) and how a bite works. */
  function venomAndFangs(id, g) {
    const list = (points) => el('ul', {}, ...points.map((t) => el('li', {}, t)));
    const part = (title, ...body) => el('div', { class: 'in-life-group' }, el('h4', {}, title), ...body.filter(Boolean));
    const [longestId, longest] = longestFang(data['venom-guide']) || [];
    const bar = (name, mm) => el('div', { class: 'in-fang' }, el('span', {}, name), el('i', { style: `width: ${Math.round((mm / longest) * 100)}%` }), el('span', { class: 'meta' }, `${mm} mm`));
    const mm = g.size?.mm?.[1];
    const bars = mm && id !== longestId ? el('div', { class: 'in-fangs' }, bar(byId.get(id).commonName, mm), bar(byId.get(longestId).commonName, longest)) : null;
    return [
      part('Type of venom', el('p', { class: 'in-venom-kind' }, g.type), list(g.venom)),
      part(/^No fangs/.test(g.fangType) ? 'Teeth' : 'Fangs', el('p', { class: 'in-venom-kind' }, g.fangType), g.size && el('p', { class: 'in-fang-size' }, el('b', {}, 'Length: '), g.size.text), bars, list(g.fangs)),
      part(g.type === 'No venom' ? 'How it catches food' : 'How a bite works', list(g.bite))
    ];
  }

  /** How long it gets, a line for each measurement: total, body without the tail, tail, or shell. */
  function lengthList(lengths, sp) {
    if (!lengths?.length) return null;
    const name = { total: 'Total length', body: sp.taxon === 'frog' ? 'Body length' : 'Body, without the tail', tail: 'Tail', shell: 'Shell length' };
    return el('dl', { class: 'in-lengths' }, ...lengths.map((l) => el('div', {}, el('dt', {}, name[l.of]), el('dd', {}, l.text))));
  }

  /** How males differ from females, or young from adults. Nothing shows when no source says. */
  const differences = (list) => (list?.length ? el('ul', { class: 'in-look' }, ...list.map((d) => el('li', {}, d.text))) : null);

  function section(title, ...body) {
    const content = body.filter(Boolean);
    if (!content.length) return null;
    return el('section', { class: 'card tile in-sec' }, el('h3', { class: 'label' }, title), ...content);
  }
  /** Long writing cut to its first sentences, the rest a tap away. */
  function shortPara(text, most = 220) {
    if (!text || text.length <= most + 80) return [para(text)];
    let at = -1;
    // A sentence ends where the next starts with a capital: never inside "et al. 2005" or "30.5 C".
    for (const m of text.matchAll(/[.;] (?=[A-Z])/g)) if (at < 60 || m.index <= most) at = m.index;
    if (at < 0 || text.length - at < 60) return [para(text)];
    return [para(`${text.slice(0, at)}.`), el('details', { class: 'in-rest' }, el('summary', {}, 'More on this'), para(text.slice(at + 2)))];
  }
  /** Which list says what, each with its own link and the day it was checked. */
  function statusLines(sp) {
    if (!sp.status) return null;
    const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
    return el('dl', { class: 'rv-dl st-lists' }, ...listings(sp).flatMap((l) => [el('dt', {}, l.name), el('dd', {}, el('b', {}, l.level), l.listedAs ? ` as ${l.listedAs}` : '',
      el('span', { class: 'meta' }, el('a', { href: l.source.url, target: '_blank', rel: 'noopener' }, l.source.title), `, checked ${day(l.source.checked)}`))]));
  }
  const para = (text) => (text ? el('p', {}, text) : null);

  // His whole iNaturalist history, worked through in the background after each
  // refresh. One run at a time: the chart waits for the one under way.
  let filling = null;
  function fillFinds() {
    filling ??= fillFindWeather(cachedFindObs(store), { today: localDate(), store }).finally(() => { filling = null; });
    return filling;
  }
  // Placing his finds takes the mapped lines near them, which come when asked for.
  const linesLeft = () => (ctx.lines && cachedFindObs(store).length ? [...readLogs().map((l) => l.spotId), ...spotsNearFinds(data.spots, ctx.lines.bounds, store)].filter((id) => !ctx.lines.has(id)) : []);
  let asking = false;
  /** Placed finds for the life list, or null while lines are on their way: the list is then drawn again. */
  function findsNow() {
    const want = linesLeft();
    if (!want.length) return myFinds();
    if (!asking) {
      asking = true;
      ctx.lines.loadAll(want).then(() => { asking = false; if (state.lifeView && want.some(ctx.lines.has)) draw(); });
    }
    return null;
  }
  function myFinds() {
    const paths = (id) => (ctx.lines?.whole(id)?.options || []).map((o) => o.path);
    const walks = readLogs().map((log) => ({ log, loc: data.spots.find((s) => s.id === log.spotId)?.location || log.place || null, trails: paths(log.spotId) }));
    return placedFinds({ speciesByTaxon: byTaxon, spots: data.spots.map((s) => ({ id: s.id, paths: paths(s.id) })), walks, store });
  }

  // Past walks on the conditions chart. Off by default, and off again as soon
  // as another species or the list is opened.
  function pastWalks(sp) {
    const spotOf = (log) => data.spots.find((s) => s.id === log.spotId) ?? null;
    const locOf = (log) => log.place ?? spotOf(log)?.location ?? null;
    const usual = { night: groupModels.get(sp.group === 'dusk' ? 'frogs' : sp.group)?.window ?? { start: '20:00', end: '23:00' }, dusk: LOGGED_WINDOW };
    if (state.pair?.id !== sp.id) state.pair = null; // each animal opens on what matters most to it
    let looked = null; // looked up once, however often a side of the chart is changed
    return {
      on: state.walksFor === sp.id,
      onToggle: (on) => { state.walksFor = on ? sp.id : null; looked = null; },
      get pair() { return (state.pair ??= { id: sp.id, ...defaultPair(speciesConditions(modelNow(sp.group), sp.id), sp.group) }); },
      where: (log) => log.place?.name || spotName(log.spotId),
      spotName,
      // The clock where the sighting was made, as iNaturalist wrote it.
      clock: (at) => { const [h, m] = at.slice(11, 16).split(':'); return `${h % 12 || 12}:${m}${h < 12 ? 'am' : 'pm'}`; },
      when: (d) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }),
      load: async (m) => {
        const lookUp = async () => {
          const logs = readLogs();
          const weather = await loadWalkWeather(logs, { locOf, usual, today: localDate(), store });
          await fillFinds();
          await ctx.lines?.loadAll(linesLeft());
          return { logs, weather, finds: myFinds() };
        };
        const { logs, weather, finds } = await (looked ??= lookUp());
        const dusk = sp.group === 'dusk';
        const chart = { speciesId: sp.id, inputs: [m.across.input, m.up.input], valueAt: m.at };
        const rows = walkRows(logs, weather, { ...chart, dusk, listedAt: (log) => Boolean(spotsFor.get(sp.id)?.has(log.spotId)) });
        const noPlace = logs.filter((l) => !locOf(l)).length;
        const out = [...weather.values()].filter((w) => w[dusk ? 'dusk' : 'night']).length;
        const all = addFinds(rows, finds, { ...chart, fitOf, dayAnimal: dusk });
        return { rows: all.rows, finds: all.finds, missing: { noPlace, failed: logs.length - noPlace - weather.size, notOut: weather.size - out, noReading: Math.max(0, out - rows.length), noTime: all.noTime, noWeather: all.noWeather } };
      }
    };
  }

  function detailView(id) {
    const sp = byId.get(id);
    const p = profiles.get(id) || {};
    const came = state.pushed && history.state?.species === state.open ? history.state : null;
    const from = came?.back || byId.get(came?.from)?.commonName;
    const back = el('button', { type: 'button', class: 'in-back', 'aria-label': `Back to ${from || 'all species'}` }, `‹ ${from || 'All species'}`);
    back.addEventListener('click', () => {
      if (state.pushed) { history.back(); return; }
      history.replaceState(null, '', location.pathname + location.search);
      state.open = null;
      draw({ focus: true });
    });
    const hero = photosFor.has(id)
      ? photoGallery(sp, photosFor.get(id))
      : el('div', { class: `in-hero none g-${sp.group}`, 'aria-hidden': 'true' }, el('span', {}, sp.commonName[0]));
    const noPhotos = sp.noOpenPhotos ? el('p', { class: 'meta' }, 'No photo yet: nobody has shared one with a licence that lets us show it.') : null;
    const facts = el('div', { class: 'in-facts' });
    const fact = (value, label) => value && facts.append(el('div', {}, el('b', {}, value), el('span', {}, label)));
    const long = shortSize(p.identification?.lengths?.find((l) => l.of === 'total')?.text);
    if (long) fact(long, 'total length');
    else fact(shortSize(p.identification?.size), /^[^(;.]*snout/.test(p.identification?.size || '') ? (sp.taxon === 'frog' ? 'body length' : 'body, without the tail') : 'size');
    if (activeWhen(sp)) fact(...ACTIVITY[activeWhen(sp)]);
    fact(p.triggers?.rain ? 'Rain' : null, p.triggers?.rain);
    fact(TAXON[sp.taxon], 'kind of animal');
    const stage = stageOf(id);
    const months = stage ? section('Best months', monthStrip(stage, nowMonth, { large: true }),
      el('p', { class: 'meta' }, `${seasonSource(baseOf.get(id), regionNow())} The scores use the same curve.`)) : null;
    const spots = [...(spotsFor.get(id)?.values() || [])];
    if (ctx.kmTo) spots.sort((a, b) => ctx.kmTo(a) - ctx.kmTo(b)); // nearest to the start point first
    const spotRows = spots.map((s) => {
      const b = el('button', { type: 'button', class: 'linkish' }, s.name);
      b.addEventListener('click', () => ctx.openSpot?.(s.id));
      return el('li', {}, b, ...(ctx.kmTo ? [el('span', { class: 'meta' }, ` ${ctx.kmTo(s)} km`)] : []));
    });
    // The nearest few: a common species is on hundreds, some of them states away.
    const spotList = spots.length ? el('ul', { class: 'in-spots' }, ...spotRows.slice(0, NEAREST)) : null;
    const spotRest = spots.length > NEAREST ? el('details', { class: 'in-rest' }, el('summary', {}, `${spots.length - NEAREST} more, further away`), el('ul', { class: 'in-spots' }, ...spotRows.slice(NEAREST))) : null;
    const look = (p.identification?.lookAlikes || []).length
      ? el('ul', { class: 'in-look' }, ...p.identification.lookAlikes.map((l) => el('li', {}, el('b', {}, l.name), ` ${l.howToTell}`)))
      : null;
    const byDay = sp.group === 'dusk';
    const weather = ctx.getTonight?.(sp.group) ?? null;
    state.sawWeather = Boolean(weather);
    const tips = speciesTips(id, data['field-tips'], { weather, day: byDay, place: ctx.getStart?.()?.label });
    // Some day-group lizards are also out around dark.
    const whenNow = sp.activity === 'nocturnal' ? 'tonight' : sp.activity === 'diurnal' ? 'today' : 'today or tonight';
    const pairs = lookalikeCards(sp, data.lookalikes, { byId, photosFor, open, venomOf: (other) => profiles.get(other)?.venom?.level });
    const ways = (p.how?.methods || []).filter((m) => m !== 'not-a-field-target');
    const methods = ways.length ? el('div', { class: 'in-tags' }, ...ways.map((m) => el('span', { class: 'chip' }, METHOD[m] || m))) : null;
    const zones = (p.where?.zones || []).length ? el('div', { class: 'in-tags' }, ...p.where.zones.map((z) => el('span', { class: 'chip' }, el('i', { class: 'sw', style: `background: var(--zone-${z})` }), ZONE[z] || z))) : null;
    const guide = venomGuide(id, data['venom-guide']);
    const venomPart = guide && section('Venom and fangs', ...venomAndFangs(id, guide));
    venomPart?.classList.add('in-venom-part');
    const sources = el('ul', { class: 'in-sources' }, ...lifeSources(p, allSources(p, sp, guide)).map((s) => el('li', {}, el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title), el('span', { class: 'meta' }, ` checked ${s.checked}`))));
    const isTarget = targets.has(id);
    const targetBtn = el('button', { type: 'button', class: `btn ${isTarget ? 'pri' : 'ghost'} in-target`, 'aria-pressed': String(isTarget) }, targetIcon(), ' Target');
    targetBtn.setAttribute('aria-label', isTarget ? 'Your target. Tap to take it off' : 'Make it a target');
    targetBtn.addEventListener('click', () => { toggleTarget(id); draw(); });
    const found = life.get(id);
    const lifeLine = found ? el('p', { class: 'in-lifeline on' }, `On your life list: first ${found.seen ? 'found' : 'heard'} ${new Date(`${found.first}T12:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' })}${found.firstFrom === 'walk' ? ` at ${lifeWhere(found)}` : ` (${lifeWhere(found)})`}${found.seen ? '' : ' (heard only so far)'}. ${lifeCounts(found)}.`) : null;
    const inat = sp.inatTaxonId ? el('a', { class: 'btn', href: `https://www.inaturalist.org/taxa/${sp.inatTaxonId}`, target: '_blank', rel: 'noopener' }, 'See on iNaturalist') : null;
    const range = ctx.rangeMaps && !sp.escapee ? section('Range', rangeBox(id, { threatened: sp.threatened }, () => range.remove())) : null;
    // About is first and the one a page opens on (Lucas, 31 Dec 2026).
    // Four tabs under the photo, so no page is one long scroll. A tab with nothing in it is left out.
    const panes = [
      ['about', 'About', [
        facts.childElementCount ? facts : null,
        range,
        section('Good to know', tips?.facts),
        section('Interesting facts', tips?.odd),
        section('How it lives', ...howItLives(id, p)),
        venomPart,
        section('Conservation', statusLines(sp), para(p.conservation), sp.threatened ? el('p', { class: 'meta' }, 'Locations are shown at area level only. Look, never handle or disturb.') : null),
        el('details', { class: 'card tile in-sec in-src' }, el('summary', {}, el('h3', { class: 'label' }, `Sources (${sources.childElementCount})`)), sources),
        inat]],
      ['find', 'Find it', [
        ...(tips?.look ? [
          section(`Where to look ${whenNow}`, tips.weather && el('p', { class: 'meta' }, tips.weather), tips.look),
          section('How to find it', methods, tips.spot),
          sp.taxon === 'frog' ? section('Clean boots', el('p', { 'data-clean-boots': '' }, `${CLEAN_BOOTS.text} `, el('a', { href: CLEAN_BOOTS.source.url, target: '_blank', rel: 'noopener' }, 'Official advice'))) : null
        ] : [section('How to find it', methods, para(p.how?.text))]),
        section('Where', zones, para(p.where?.text), p.where?.microhabitat ? el('p', { class: 'meta' }, `Microhabitat: ${p.where.microhabitat}`) : null),
        section('Spots that suit it', spotList, spotRest),
        ...fromWalks(sp, p)]],
      ['identify', 'Identify', [
        section('Identification', para(p.identification?.features), lengthList(p.identification?.lengths, sp)
          || (shortSize(p.identification?.size) && el('p', { class: 'meta' }, `Size: ${p.identification.size}`)), p.identification?.names && el('p', { class: 'meta' }, p.identification.names)),
        section('Males and females', differences(p.identification?.sexes)),
        section('Young and adults', differences(p.identification?.young)),
        pairs || look ? section('Easily confused with', ...(pairs || []), look && pairs ? el('div', { class: 'label in-sub' }, 'Also') : null, look) : null,
        section('Call', para(p.call))]],
      ['season', 'Season', [
        months,
        section('When', ...shortPara(p.when?.text), p.when?.timeOfDay ? para(p.when.timeOfDay) : null),
        section('Planning a trip', tips?.plan),
        section('Best conditions to find it', ...(modelNow(sp.group) ? conditionsChart(modelNow(sp.group), sp, ctx.getTonight?.(sp.group) ?? null, pastWalks(sp)) : []), ...shortPara(p.triggers?.text), p.triggers?.basis && p.triggers.basis !== 'species' ? el('p', { class: 'meta' }, p.triggers.basis === 'group' ? 'Based on evidence for the wider group, not this species.' : 'Based on a related species.') : null)]]
    ].map(([key, label, body]) => [key, label, body.filter(Boolean)]).filter(([, , body]) => body.length);
    const bar = el('div', { class: 'seg in-tabs', role: 'group', 'aria-label': `About ${sp.commonName}` });
    const nodes = panes.map(([key, , body]) => el('div', { 'data-pane': key }, ...body));
    const show = (want) => {
      const on = panes.some(([key]) => key === want) ? want : panes[0]?.[0];
      state.pane = want; // kept through an animal without that tab
      for (const b of bar.children) b.setAttribute('aria-pressed', String(b.dataset.intelPane === on));
      for (const n of nodes) n.hidden = n.dataset.pane !== on;
    };
    for (const [key, label] of panes) {
      const b = el('button', { type: 'button', 'data-intel-pane': key }, label);
      b.addEventListener('click', () => show(key));
      bar.append(b);
    }
    show(state.pane);
    const v = venomNote(p);
    const more = venomPart && el('button', { type: 'button', class: 'in-venom-more' }, 'Find out more');
    more?.addEventListener('click', () => {
      show('about');
      const head = venomPart.querySelector('h3');
      head.tabIndex = -1;
      head.focus({ preventScroll: true });
      venomPart.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    const alike = lookalikeRow(sp, data.lookalikes, { byId, photosFor, go: () => {
      show('identify');
      const part = pairs[0].closest('.in-sec');
      part.classList.add('in-alike');
      const head = part.querySelector('h3');
      head.tabIndex = -1;
      head.focus({ preventScroll: true });
      part.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } });
    // A dangerous snake says it all at once. Any other opens on a tap (Lucas, 31 Dec 2026).
    const full = v?.level === 'dangerous';
    const venom = v && el(full ? 'div' : 'details', { class: `in-venom ${v.level}`, ...(full ? { role: 'note' } : {}) },
      full ? el('p', {}, el('b', {}, v.title)) : el('summary', {}, el('span', {}, el('b', {}, v.title), el('small', {}, 'Bites and first aid'))),
      el('p', {}, el('b', {}, 'A bite: '), v.bite),
      el('p', { class: 'in-venom-aid' }, `${v.aid} `, el('button', { type: 'button', class: 'in-venom-first', 'data-help-part': 'bite' }, 'First aid steps')), more);
    return [
      back,
      hero, noPhotos,
      el('div', { class: 'in-title in-titled' }, el('div', {},
        el('div', { class: 'in-name' }, el('h2', { tabindex: '-1' }, sp.commonName), statusTag(sp)),
        el('div', { class: 'meta' }, el('i', {}, sp.scientificName), levelOf(sp) ? ` · ${LEVEL_NAME[levelOf(sp)]}` : '')), targetBtn),
      para(p.summary) && el('p', { class: 'in-summary' }, p.summary),
      lifeLine,
      alike, venom,
      bar, ...nodes
    ];
  }

  function tipsView() {
    const back = el('button', { type: 'button', class: 'in-back' }, '\u2039 Intel');
    back.addEventListener('click', () => {
      if (history.state?.tips) { history.back(); return; }
      history.replaceState(null, '', location.pathname + location.search);
      state.tipsView = false;
      draw({ focus: true });
    });
    return [back, el('div', { class: 'in-top' }, el('h2', { tabindex: '-1' }, 'Field tips')), ...tipsPage(data['field-tips'], state, store)];
  }
  function openTips() {
    const sheet = root.closest('.sheet');
    state.listScroll = sheet?.scrollTop || 0;
    state.tipsView = true;
    history.pushState({ tips: true }, '', '#tips');
    draw({ focus: true });
    if (sheet) sheet.scrollTop = 0;
  }

  // Name that herp (Lucas, 31 Dec 2026; quiz.js). One node for as long as it is
  // open, so a redraw, or a look at an animal's page, does not lose the question.
  const quizLink = () => {
    const b = el('button', { type: 'button', class: 'card ft-link' }, el('b', {}, 'Name that herp'), el('span', { class: 'meta' }, 'A photo quiz. Pick the place and the animals.'));
    b.addEventListener('click', openQuiz);
    return b;
  };
  let quizNode = null;
  let quizAgain = () => {}; // the start point may have moved while the quiz was being set up
  /** Where a quiz can be about. The same lists as the filters above the species list, so the numbers agree. */
  function quizPlaces() {
    const regions = (data['regional-profiles'] || []).map((r) => {
      // A region is in the state its nearest walk is in.
      let state = 'NSW';
      let best = Infinity;
      for (const s of data.spots) {
        const off = Math.abs(s.location.lat - r.centre.lat) + Math.abs(s.location.lng - r.centre.lng);
        if (off < best) { best = off; state = s.state ?? 'NSW'; }
      }
      return { id: r.id, label: r.label, state };
    }).sort((a, b) => a.label.localeCompare(b.label));
    return {
      start: () => ctx.getStart?.() ?? null,
      within: (start) => speciesWithin(data, start, RADIUS_MAX),
      regions,
      hereIn: () => { const start = ctx.getStart?.(); return { region: start ? regionFor(start, noFallback)?.id : null, state: ctx.getState?.() ?? null }; },
      inRegion: (id) => { const r = data['regional-profiles'].find((x) => x.id === id); return speciesNear(data['species-ranges'], r.centre, r.radiusKm); },
      states: ctx.rangeMaps ? [...Object.entries(STATES).map(([id, s]) => [id, s.name]), ...(STATES.NT ? [] : [['NT', 'the Northern Territory']])].map(([id, name]) => ({ id, label: STATE_SHORT[id] || id, name })) : [],
      /** Null with no signal: a state's list comes with the range maps. */
      inState: async (id) => { stateMaps ??= await loadRangeMaps(); return stateMaps ? stateIds(id) : null; }
    };
  }
  function quizView() {
    const back = el('button', { type: 'button', class: 'in-back' }, '\u2039 Intel');
    back.addEventListener('click', () => {
      if (history.state?.quiz) { history.back(); return; }
      history.replaceState(null, '', location.pathname + location.search);
      state.quizView = false;
      quizNode = null;
      draw({ focus: true });
    });
    if (!quizNode) {
      quizNode = el('div', {}, el('p', { class: 'meta', role: 'status' }, 'Getting the photos ready.'));
      const node = quizNode;
      import('./quiz.js').then(({ quizPage }) => {
        const page = quizPage({ animals: all, places: quizPlaces(), rare: notSought, photosFor, profiles, pairs: data.lookalikes || [], venomOf: (id) => profiles.get(id)?.venom?.level, store, open });
        quizAgain = page.startMoved;
        node.replaceChildren(page.node);
      }, () => {
        if (quizNode === node) quizNode = null; // asked for again next time
        node.replaceChildren(el('p', { class: 'card empty muted' }, 'The quiz needs signal the first time.'));
      });
    }
    return [el('div', { class: 'qz-top' }, back, el('h2', { tabindex: '-1' }, 'Name that herp')), quizNode];
  }
  function openQuiz() {
    const sheet = root.closest('.sheet');
    state.listScroll = sheet?.scrollTop || 0;
    state.quizView = true;
    quizNode = null;
    history.pushState({ quiz: true }, '', '#quiz');
    draw({ focus: true });
    if (sheet) sheet.scrollTop = 0;
  }

  const lifeEntries = () => [...life.entries()].filter(([id, l]) => byId.has(id) || l.extra);
  // Taken off in the tidy-up and asked for again (Lucas, 31 Dec 2026).
  const lifeLink = () => {
    const b = el('button', { type: 'button', class: 'btn in-lifelink' }, 'Life list', el('b', {}, String(lifeEntries().length)));
    b.addEventListener('click', openLife);
    return b;
  };
  function openLife() {
    const sheet = root.closest('.sheet');
    state.listScroll = sheet?.scrollTop || 0;
    Object.assign(state, { lifeView: true, lifeHere: true, lifeQ: '' });
    history.pushState({ life: true }, '', '#life');
    draw({ focus: true });
    if (sheet) sheet.scrollTop = 0;
  }

  // Full life list: every species found on a walk, newest first.
  function lifeView() {
    const back = el('button', { type: 'button', class: 'in-back', 'aria-label': 'Back to all species' }, '\u2039 All species');
    back.addEventListener('click', () => {
      if (history.state?.life) { history.back(); return; }
      if (location.hash === '#life') history.replaceState(null, '', location.pathname + location.search);
      Object.assign(state, { lifeView: false, lifeHere: false });
      draw({ focus: true });
    });
    const nameOf = ([id, l]) => byId.get(id)?.commonName || l.commonName || id;
    const entries = lifeEntries();
    if (entries.length < 2) state.lifeQ = ''; // no search box to clear it in
    // A frog only FrogID names has no family with it: one of our own in the same genus gives it.
    const familyOf = new Map(data.species.map((sp) => [genus(sp), sp.family]));
    const kin = new Map(entries.map(([id, l]) => { const sp = byId.get(id) ?? { scientificName: l.name || '', family: l.family }; return [id, { scientificName: sp.scientificName, family: sp.family || familyOf.get(genus(sp)) }]; }));
    const SORT = {
      recent: (a, b) => b[1].first.localeCompare(a[1].first) || nameOf(a).localeCompare(nameOf(b)),
      az: (a, b) => nameOf(a).localeCompare(nameOf(b)),
      family: (a, b) => byFamily(kin.get(a[0]), kin.get(b[0]))
    };
    const sort = el('div', { class: 'seg', role: 'group', 'aria-label': 'Sort life list' });
    for (const [id, label] of [['recent', 'Newest first'], ['az', 'A to Z'], ['family', 'Family and genus']]) {
      const b = el('button', { type: 'button', 'data-sort': id }, label);
      b.addEventListener('click', () => { state.lifeSort = id; fill(); });
      sort.append(b);
    }
    const search = el('input', { type: 'search', class: 'in-search', placeholder: 'Search your life list', 'aria-label': 'Search your life list', autocomplete: 'off', value: state.lifeQ || '' });
    search.addEventListener('input', () => { state.lifeQ = search.value.trim(); fill(); });
    const wordsOf = new Map(entries.map((e) => { const { scientificName, family } = kin.get(e[0]); return [e[0], plainText([nameOf(e), scientificName, family, FAMILY_NAME[family], familyCommon(family), FAMILY_WORDS[family]].filter(Boolean).join(' '))]; }));
    const seen = entries.filter(([, l]) => l.seen).length;
    const worked = findSummary(findsNow() || []);
    const fmt = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
    // Animals with no page here, such as ones from overseas, show the person's own iNaturalist photo.
    const mine = new Map();
    for (const f of cachedFindObs(store)) if (f.photo) for (const t of [f.taxon.id, ...f.taxon.up]) if (!mine.has(t)) mine.set(t, f.photo);
    const list = el('ul', { class: 'in-list in-lifelist' });
    const rows = new Map(entries.map(([id, l]) => {
      const sp = byId.get(id);
      const name = nameOf([id, l]);
      const body = el('span', { class: 'in-row-body' },
        el('span', { class: 'in-row-top' }, el('span', { class: 'name' }, targetMark(id, [...targets]), name),
          foundMark(l),
          l.inat ? el('span', { class: 'in-when nt' }, 'iNat') : null, l.frogid ? el('span', { class: 'in-when nt' }, 'FrogID') : null, statusTag(sp)),
        el('span', { class: 'meta in-sci' }, sp?.scientificName || l.name || ''),
        el('span', { class: 'meta' }, `First ${fmt(l.first)}, ${lifeWhere(l)}`),
        el('span', { class: 'meta' }, lifeCounts(l) + (l.extra ? '. No page in the app.' : '')));
      if (l.extra) {
        return [id, el('li', {}, el('a', { class: 'in-row', href: l.taxonId ? `https://www.inaturalist.org/taxa/${l.taxonId}` : `https://www.inaturalist.org/search?q=${encodeURIComponent(l.name)}`, target: '_blank', rel: 'noopener', 'data-inat-taxon': l.taxonId },
          el('span', { class: 'in-thumb g-snakes', 'aria-hidden': 'true' }, mine.has(l.taxonId) ? thumbImg(ownPhotoUrl(mine.get(l.taxonId)), name[0]) : name[0]), body))];
      }
      const b = el('button', { type: 'button', class: 'in-row', 'data-species-id': id, 'aria-label': `${name}, ${l.seen ? 'seen' : 'heard only'}, first ${fmt(l.first)}, ${lifeWhere(l)}. Open overview.` }, thumb(sp, photosFor.get(sp.id)?.[0]), body);
      b.addEventListener('click', () => { listed('data-species-id', list); open(id); });
      return [id, el('li', {}, b)];
    }));
    // Sorted and searched in place, so the keyboard stays up while someone types.
    function fill() {
      const order = SORT[state.lifeSort] ? state.lifeSort : 'recent';
      for (const b of sort.children) b.setAttribute('aria-pressed', String(b.dataset.sort === order));
      const words = plainText(state.lifeQ || '').split(' ').filter(Boolean);
      const shown = entries.filter(([id]) => words.every((w) => wordsOf.get(id).includes(w))).sort(SORT[order]);
      countEl.textContent = words.length ? `${shown.length} of ${entries.length} species` : `${entries.length} species: ${seen} seen, ${entries.length - seen} heard only`;
      list.replaceChildren(...shown.flatMap(([id], i) => {
        const { family } = kin.get(id);
        return order === 'family' && (!i || family !== kin.get(shown[i - 1][0]).family) ? [familyHead(family), rows.get(id)] : [rows.get(id)];
      }), ...(shown.length ? [] : [el('li', { class: 'card empty muted' }, `Nothing on your life list matches "${state.lifeQ}".`)]));
    }
    const countEl = el('span', { class: 'meta', 'aria-live': 'polite' });
    fill();
    return [
      back,
      el('div', { class: 'in-top' }, el('div', {}, el('h2', { tabindex: '-1' }, 'Life list'), countEl)),
      ...(entries.length > 1 ? [search, el('div', { class: 'in-sort' }, sort)] : []),
      entries.length ? list : el('div', { class: 'card empty muted' }, 'Nothing yet. Species you log on a walk, heard or seen, land here.'),
      worked.total ? el('p', { class: 'meta in-foot', 'data-find-summary': '' }, `Your iNaturalist history: ${plural(worked.total, 'separate find')} of animals in our list. Weather worked out for ${worked.weather}, ${worked.walk} matched to a logged walk, ${worked.spot} placed at one of our spots. The rest are left unplaced, not guessed. See them under Season on each species.`) : '',
      el('p', { class: 'meta in-foot' }, getInatUser(store)
        ? `Includes @${getInatUser(store)}'s reptile and frog observations on iNaturalist, checked again every 6 hours when you open the app. Times and places stay on this phone. The weather lookup gets a place rounded to about 1 km.`
        : 'Add your iNaturalist username in Me (tap Settings) to include your iNaturalist observations.'),
      el('p', { class: 'meta in-foot' }, 'Use FrogID? Load your captures file in Me, under Settings, and the frogs it confirmed land here.')
    ];
  }

  /** @param {{ focus?: boolean, page?: Node[] }} [o]  page: the open species' page, when it is made already */
  function draw({ focus = false, page = null } = {}) {
    targets = getTargets();
    inatRows.last = inatRows();
    life = allLife(inatRows.last);
    if (state.walksFor !== state.open) state.walksFor = null;
    const sheet = root.closest('.sheet');
    if (state.open && byId.has(state.open)) {
      root.replaceChildren(...(page ?? detailView(state.open).filter(Boolean)));
      if (sheet) sheet.scrollTop = 0;
      if (focus) root.querySelector('h2')?.focus({ preventScroll: true });
    } else if (state.tipsView) {
      root.replaceChildren(...tipsView());
      if (focus) root.querySelector('h2')?.focus({ preventScroll: true });
    } else if (state.quizView) {
      root.replaceChildren(...quizView());
      quizAgain();
      if (focus) root.querySelector('h2')?.focus({ preventScroll: true });
    } else if (state.lifeView) {
      root.replaceChildren(...lifeView());
      if (focus) { root.querySelector('h2')?.focus({ preventScroll: true }); showLast(); }
    } else {
      askChances();
      root.replaceChildren(...listView().filter(Boolean));
      if (sheet && focus) { sheet.scrollTop = state.listScroll; showLast(); }
    }
  }

  /** @param {string|null} [back]  the page it was opened from, when that is not Intel */
  function open(id, back = null) {
    const sheet = root.closest('.sheet');
    const from = state.open; // set when a lookalike is opened from another species
    if (!from || back) state.pane = 'about'; // a lookalike opens on the tab he was on
    if (!from && !back && !state.quizView) state.listScroll = sheet?.scrollTop || 0;
    state.open = id;
    state.swiped = null;
    history.pushState({ species: id, from: back ? null : from, back }, '', `#species=${id}`);
    state.pushed = true;
    draw({ focus: true });
  }

  window.addEventListener('popstate', () => {
    const m = location.hash.match(/^#species=([a-z0-9-]+)$/);
    const next = m && byId.has(m[1]) ? m[1] : null;
    const tipsNow = location.hash === '#tips';
    const quizNow = location.hash === '#quiz';
    const lifeNow = location.hash === '#life';
    if (next === state.open && lifeNow === Boolean(state.lifeHere) && tipsNow === Boolean(state.tipsView) && (next || quizNow === Boolean(state.quizView))) return;
    state.open = next;
    state.tipsView = tipsNow;
    if (!next) state.quizView = quizNow; // still there under an animal opened from it
    // Opened here it shuts on back; opened by way of Me it stays as it was.
    if (!next && lifeNow !== Boolean(state.lifeHere)) state.lifeView = state.lifeHere = lifeNow;
    if (!next) state.pushed = false;
    draw({ focus: true });
  });

  // Swipe between animals (Lucas, 30 Dec 2026). It takes the place of the page
  // it came from, so one back still leads to the list.
  const sheetEl = root.closest('.sheet');
  if (sheetEl) mountSwipe({
    box: root, sheet: sheetEl,
    on: () => document.body.dataset.view === 'intel' && byId.has(state.open),
    side: (dir) => { const id = beside(dir); return id ? { id, from: state.open, nodes: detailView(id).filter(Boolean) } : null; },
    turn: ({ id, from, nodes }) => {
      if (state.open !== from) return; // back was pressed while it slid
      const was = history.state;
      history.replaceState(was?.species ? { ...was, species: id } : { species: id }, '', `#species=${id}`);
      state.open = state.swiped = id;
      // Moving the page into place would put its photos back to the first one.
      const photos = nodes.map((n) => n.querySelector?.('.ph-track')).find(Boolean);
      const at = photos?.scrollLeft;
      draw({ focus: true, page: nodes });
      if (at) photos.scrollLeft = at;
    }
  });

  const deep = location.hash.match(/^#species=([a-z0-9-]+)$/);
  if (deep && byId.has(deep[1])) state.open = deep[1];
  if (location.hash === '#tips' && data['field-tips']?.length) state.tipsView = true;
  if (location.hash === '#quiz') state.quizView = true;
  if (location.hash === '#life') state.lifeView = state.lifeHere = true;
  draw();
  return {
    open,
    isOpen: () => !!state.open,
    place: () => ({ q: state.q, group: state.group, sort: state.sort, lifeView: !!state.lifeView, filters: [...state.filters], area: state.area, areaBefore: state.areaBefore, active: state.active, habitat: state.habitat }),
    refresh: () => draw(),
    chancesDue: askChances,
    // The forecast can land after a species page is open: redraw once, where they were reading.
    weatherIn: () => {
      if (document.body.dataset.view !== 'intel' || !state.open || state.sawWeather || !ctx.getTonight?.(byId.get(state.open)?.group)) return;
      const sheet = root.closest('.sheet');
      const at = sheet?.scrollTop || 0;
      draw();
      if (sheet) sheet.scrollTop = at;
    },
    // A new username: fetch that person's iNat list now, then redraw.
    userChanged: () => { draw(); return syncInat(true); },
    getLife: () => life,
    // The life list for the Me tab, without Intel's back button. Rows open
    // the species overview here in Intel.
    lifeNodes: () => { life = allLife(inatRows()); return lifeView().slice(1); },
    showLife: () => { state.open = null; state.tipsView = false; state.quizView = false; state.lifeView = true; state.lifeHere = false; draw(); }
  };
}
