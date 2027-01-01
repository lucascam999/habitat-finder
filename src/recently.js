// Recently, on Today (Lucas, 29 and 30 Dec 2026): the last 7 dates within the
// search distance, one row each: the weather, the best score and the few coolest
// or rarest native finds for around there, with "See all" for the rest. Score and finds follow the animal filter. The score and weather
// are for the outing picked (day or night), the finds are always both, each with
// its time, place and distance. Closed it is one line.
//
// Three honest limits, all said on the card:
// - Scores are the ones kept before each night (scripts/recently.mjs), never
//   changed afterwards. A night from before we kept them has one worked out later
//   from its recorded weather (Lucas, 30 Dec 2026), and says so. Without that
//   weather it shows none.
// - Finds are what people chose to post. About 7 in 10 are up the same day and 9
//   in 10 within 3 days (1,200 Sydney records of Nov 2026), so the newest two
//   nights say they are still coming in.
// - A threatened animal is given by its park only, and one iNaturalist hides
//   by no place at all: where it seems to be is up to 20 km off. Neither gets a
//   distance, and a hidden one no exact time.
import { sunAltitude } from './scoring/astro.js';
import { isStray } from './scoring/local.js';
import { NOTABLE, isNotable } from './scoring/notable.js';
import { novelty, worthOf } from './scoring/site.js';
import { timeIndex } from './scoring/weather.js';
import { goForTen } from './scoring/scale.js';
import { addDays, dayText, localIso } from './sydney-time.js';
import { sciName, speciesLink } from './species-link.js';
import { stateOf } from './states.js';

export const NIGHTS = 7;
/** The newest nights whose finds are still being posted. */
export const COMING_IN = 2;
/** The most animals named on a date that is still closed. */
export const BEST = 3;
/**
 * What makes a find worth picking out (judgement calls; none touches a score).
 * `from`: how rarely it is reported in its region and how hard it is to find,
 * together, for an animal that is not exciting in itself. `plain`: how much such
 * an animal counts against an exciting one. `unsure`: the same for an ID nobody has confirmed.
 */
export const COOL = Object.freeze({ from: 0.9, plain: 0.5, unsure: 0.7 });
/** Animals people brought to Australia and that live wild here: never picked out, however rarely one is reported. */
const BROUGHT_HERE = /^(Rhinella|Hemidactylus|Indotyphlops)\b/;
/** The kinds with a score of their own, in the order the kept files list them. By day there is none for frogs. */
export const SCORED_KINDS = ['frogs', 'lizards', 'snakes'];
/** Kept scores and past weather, by area (.github/workflows/recently.yml). */
export const RECENTLY_URL = 'https://raw.githubusercontent.com/lucascam999/habitat-finder/recently/';

/** First and last hour read for the weather of an outing: 8 to 11pm, or the daylight hours people walk in. */
const HOURS = { night: [20, 23], day: [8, 18] };

/**
 * The weather an outing had, from a forecast's past hours on the spot's own
 * clock: [degrees, % humid, strongest gust, mm of rain], whole numbers but for
 * rain. By day it is the warmest hour. Null unless every hour is there.
 */
export function pastWeather(om, date, part) {
  if (!om) return null;
  const [from, to] = HOURS[part];
  const at = [];
  for (let h = from; h <= to; h++) at.push(timeIndex(om.hourly.time, `${date}T${String(h).padStart(2, '0')}:00`));
  const read = (name, hours) => hours.map((i) => (i < 0 ? null : om.hourly[name]?.[i]));
  const temp = read('temperature_2m', at);
  const humid = read('relative_humidity_2m', at);
  // Gusts and rain are for the hour before each time.
  const gust = read('wind_gusts_10m', at.slice(1));
  const rain = read('precipitation', at.slice(1));
  if (![...temp, ...humid, ...gust, ...rain].every(Number.isFinite)) return null;
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return [Math.round(part === 'day' ? Math.max(...temp) : mean(temp)), Math.round(mean(humid)), Math.round(Math.max(...gust)), Math.round(rain.reduce((a, b) => a + b, 0) * 10) / 10];
}

/**
 * Kept files (one per area) as one lookup.
 * @returns {{ since: string|null, at: (id: string, date: string, part: string, kind?: string) => { score: number|null, unsafe: boolean, later: boolean, weather: number[]|null } }}
 */
export function readKept(files) {
  const good = files.filter((f) => f?.schemaVersion === 1 && Array.isArray(f.days) && f.spots);
  return {
    since: good.map((f) => f.since).filter(Boolean).sort()[0] ?? null,
    /** @param {string} [kind]  'all', or one of SCORED_KINDS. */
    at(id, date, part, kind = 'all') {
      const f = good.find((x) => x.spots[id]);
      const i = f ? f.days.indexOf(date) : -1;
      const of = i < 0 ? null : f.spots[id][part];
      const k = SCORED_KINDS.indexOf(kind);
      const before = kind === 'all' ? of?.s?.[i] : of?.ks?.[i]?.[k];
      const later = kind === 'all' ? of?.b?.[i] : of?.kb?.[i]?.[k]; // worked out afterwards
      const s = Number.isFinite(before) ? before : later;
      const w = of?.w?.[i];
      // Below 0: the score, on a night over a safety limit.
      return { score: Number.isFinite(s) ? Math.abs(s) : null, unsafe: s < 0, later: Number.isFinite(s) && !Number.isFinite(before), weather: Array.isArray(w) && w.length === 4 && w.every(Number.isFinite) ? w : null };
    }
  };
}

/** The date a find goes under: before 6am is the night before. */
export const dateOf = (r) => (r.time && Number(r.time.slice(0, 2)) < 6 ? addDays(r.observed, -1) : r.observed);

/** When a find was: its time, or only by day or at night when iNaturalist hides the place. Never a guess. */
export function timeWords(r, spot) {
  if (!r.time) return 'no time given';
  if (r.obscured) return sunAltitude(new Date(localIso(r.observed, r.time, stateOf(spot).timeZone)), spot.location.lat, spot.location.lng) > 0 ? 'by day' : 'at night';
  const [h, m] = r.time.split(':');
  return `${Number(h) % 12 || 12}:${m}${Number(h) < 12 ? 'am' : 'pm'}`;
}

/** Where a find was, in as much detail as may be said, and how far that walk is. */
export function placeWords(r, sp, spot, beside, parkOf, km = null) {
  if (r.obscured) return 'place hidden';
  if (sp?.threatened) { const park = parkOf(spot); return park ? `around ${park}` : 'place not shown'; }
  const far = Number.isFinite(km) ? `, ${km < 0.5 ? 'under 1' : Math.round(km)}\u00a0km\u00a0away` : '';
  return `${beside ? `beside ${spot.name}` : `near ${spot.suburb ?? spot.name}`}${far}`;
}

/** Compare two lists of numbers, first difference first. */
const order = (a, b) => { const i = a.findIndex((x, j) => x !== b[j]); return i < 0 ? 0 : a[i] - b[i]; };

/**
 * The finds posted near these spots on each date, each once, at the walk it is
 * beside or looks nearest to.
 * @returns {Map<string, Map<string, { r: object, sp: object|null, spot: object, near: number[], ids: Set<string> }>>}
 *   date -> record url -> find. `ids`: every spot it was near.
 */
export function findsOn({ dates, spots, feeds, speciesById, want = () => true }) {
  const byId = new Map(spots.map((s) => [s.id, s]));
  const finds = new Map(dates.map((d) => [d, new Map()]));
  const first = [...dates].sort()[0];
  for (const feed of feeds) {
    const spot = byId.get(feed.id);
    if (!spot) continue;
    for (const r of feed.records) {
      if (r.observed < first) continue;
      const sp = r.speciesId ? speciesById.get(r.speciesId) ?? null : null;
      if (sp?.escapee || isStray(sp, spot.location.lat, spot.location.lng) || !want(sp)) continue;
      const of = finds.get(dateOf(r));
      if (!of) continue;
      // Several spots can have the same record: the one it is beside, then the one that looks least far.
      const near = [r.nearWalk ? 0 : 1, spot.methods?.includes('road-cruise') ? 1 : 0, feed.radiusKm];
      const had = of.get(r.url);
      const ids = had?.ids ?? new Set();
      ids.add(spot.id);
      if (!had || order(near, had.near) < 0) of.set(r.url, { r, sp, spot, near, ids });
    }
  }
  return finds;
}

/**
 * The last dates, newest first.
 * @param {object} o
 * @param {string} o.today  Local YYYY-MM-DD: the first row is the one before it.
 * @param {'day'|'night'} o.part  The outing the score and weather are for. Finds are always both.
 * @param {string} [o.kind]  Whose score: 'all', or one of SCORED_KINDS.
 * @param {(spot: object) => number} [o.kmTo]  Km from the starting point.
 * @param {object[]} o.spots  Spots in the search.
 * @param {object[]} o.feeds  data.sightings, with the newest joined in.
 * @param {Map<string, object>} o.speciesById
 * @param {(spot: object) => Map<string, object>} o.profilesAt
 * @param {Set<string>} o.targets
 * @param {(sp: object|null) => boolean} o.want  The filter: which species count.
 * @param {(spot: object) => string|null} o.parkOf
 * @param {object} o.kept  readKept()
 * @param {(spot: object, date: string, part: string) => number[]|null} [o.weatherAt]  For nights not kept yet.
 * @param {((spot: object) => boolean)|null} o.scored  Which spots' scores to compare; null shows no scores.
 */
export function recentNights({ today, part, kind = 'all', kmTo = () => null, spots, feeds, speciesById, profilesAt, targets, want = () => true, parkOf = () => null, kept, weatherAt = () => null, scored = () => true }) {
  const dates = Array.from({ length: NIGHTS }, (_, i) => addDays(today, -1 - i));
  const finds = findsOn({ dates, spots, feeds, speciesById, want });
  // Worth picking out first (0), then the everyday ones, then the ones people brought here, then what has no species. Rarest first in each.
  const rank = ({ r, sp, spot }) => {
    if (!sp) return [3, 0, 0, 0, 0]; // only narrowed down to a genus, or has no profile
    const profile = profilesAt(spot).get(sp.id);
    const interest = novelty(profile) * Math.sqrt(worthOf(sp, profile));
    const exciting = isNotable(sp, profile) || targets.has(sp.id);
    const cool = interest * (exciting ? 1 : COOL.plain) * (targets.has(sp.id) ? NOTABLE.target : 1) * (r.grade === 'research' ? 1 : COOL.unsure);
    return [BROUGHT_HERE.test(sp.scientificName) ? 2 : exciting || sp.threatened || interest >= COOL.from ? 0 : 1, -cool, r.obscured ? 1 : 0, r.nearWalk ? 0 : 1, 0];
  };
  return dates.map((date, i) => {
    const all = [...finds.get(date).values()].map((f) => ({ ...f, name: f.sp?.commonName ?? f.r.commonName ?? f.r.name, rank: rank(f) })).sort((a, b) => order(a.rank, b.rank));
    const words = ({ r, sp, spot, near }) => ({ when: timeWords(r, spot), place: placeWords(r, sp, spot, near[0] === 0, parkOf, kmTo(spot)), unsure: Boolean(sp) && r.grade === 'needs_id' });
    const byName = new Map();
    for (const f of all) byName.has(f.name) ? byName.get(f.name).push(f) : byName.set(f.name, [f]);
    const firsts = [...byName.values()].map((fs) => fs[0]);
    // Only everyday animals that date: the least common one, never a row of them.
    const cool = firsts.filter((f) => f.rank[0] === 0);
    const best = bothTimes(cool.length ? cool : firsts.slice(0, 1)).map((f) => ({ id: f.sp?.id ?? null, name: f.name, ...words(f), rank: f.rank }));
    // Every find by animal, rarest first, only worked out when asked for.
    const everything = () => [...byName.values()].map((fs) => ({ id: fs[0].sp?.id ?? null, name: fs[0].name, finds: [...fs].sort(byClock).map(words) }));
    let top = null;
    const sum = [0, 0, 0, 0];
    let n = 0;
    // One given before the night always stands ahead of one worked out later.
    for (const spot of spots) {
      const k = kept.at(spot.id, date, part, kind);
      if (scored?.(spot) && k.score !== null && (!top || (k.later === top.later ? k.score > top.score : top.later))) top = { score: k.score, unsafe: k.unsafe, later: k.later, spot };
      const w = k.weather ?? weatherAt(spot, date, part);
      if (w) { w.forEach((x, j) => { sum[j] += x; }); n += 1; }
    }
    return { date, count: all.length, best, everything, top, weather: n ? sum.map((x) => x / n) : null, comingIn: i < COMING_IN };
  });
}

/** Earliest first from 6am round to 6am. A hidden find goes last, so its place in the list never gives its time away. */
function byClock(a, b) {
  const at = ({ r }) => (r.obscured || !r.time ? 9999 : ((Number(r.time.slice(0, 2)) + 18) % 24) * 60 + Number(r.time.slice(3, 5)));
  return at(a) - at(b);
}

/** The best few, with one by day and one after dark whenever there are both. */
function bothTimes(sorted) {
  const dark = ({ r }) => (r.time ? Number(r.time.slice(0, 2)) < 6 || Number(r.time.slice(0, 2)) >= 18 : null);
  const best = sorted.slice(0, BEST);
  for (const side of [true, false]) {
    if (best.length < BEST || best.some((f) => dark(f) === side)) continue;
    const other = sorted.find((f) => dark(f) === side);
    if (other) best[BEST - 1] = other;
  }
  return best;
}

/** "21\u00b0, 76% humid, gusts 35 km/h, dry" */
export function weatherWords(w) {
  if (!w) return null;
  const [t, rh, gust, rain] = w;
  return `${Math.round(t)}\u00b0, ${Math.round(rh)}% humid, gusts ${Math.round(gust)} km/h, ${rain < 0.1 ? 'dry' : rain < 1 ? 'a little rain' : `${Math.round(rain)} mm rain`}`;
}

const finds = (n) => `${n} find${n === 1 ? '' : 's'}`;
const dayName = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-AU', { weekday: 'short', timeZone: 'UTC' });

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of kids) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

const about = (f) => [f.when, f.place, f.unsure ? 'ID\u00a0not\u00a0confirmed' : null].filter(Boolean).join(', ');

/** Every find of a date by animal, rarest first. */
const allFinds = (r, mark) => el('ul', { class: 'l7-finds', 'data-all-finds': '' }, ...r.everything().map((g) => el('li', {}, mark(g.id), speciesLink(g.id, g.name), ' ', sciName(g.id),
  ...(g.finds.length === 1 ? [el('div', { class: 'meta' }, about(g.finds[0]))]
    : [el('span', { class: 'meta' }, `, ${g.finds.length}\u00a0finds`), el('ul', {}, ...g.finds.map((f) => el('li', { class: 'meta' }, about(f))))]))));

/**
 * One date. Closed it is its score and a few names; a tap anywhere on it opens
 * the weather and every find in full, and another shuts it (Lucas, 31 Dec 2026).
 * A name in an open one opens that animal. `open`: the dates left open, kept through redraws.
 */
function dayRow(r, { word, kind, read, mark, open }) {
  const top = r.top;
  const level = top ? `go-${goForTen(top.score / 10, { vetoed: top.unsafe, unit: word }).level}` : '';
  const Word = word === 'day' ? 'Day' : 'Night';
  const weather = weatherWords(r.weather);
  const count = !read ? null : r.count > 0 ? finds(r.count) : 'No finds posted';
  const row = el('div', { class: 'l7-row', 'data-date': r.date });
  const head = el('button', { type: 'button', class: 'l7-top' });
  const draw = () => {
    const on = open.has(r.date);
    head.setAttribute('aria-expanded', String(on));
    head.replaceChildren(el('b', {}, `${dayName(r.date)} ${dayText(r.date)}`),
      el('span', { class: `meta${top && !on ? ` l7-score ${level}` : ''}` }, ...(on ? [count, count && r.comingIn ? ', still coming in' : null]
        : [count, count && top ? ', ' : null, top ? el('b', {}, String(top.score)) : null, top ? '/100' : null]).filter(Boolean)));
    row.replaceChildren(...[head,
      ...(on ? [
        weather ? el('div', { class: 'meta' }, `${Word}: ${weather}`) : null,
        top ? el('div', { class: `meta l7-score ${level}` }, `${Word} ${kind ? `${kind.toLowerCase().replace(/s$/, '')} ` : ''}score `, el('b', {}, String(top.score)), `/100, ${top.spot.name}${top.later ? ', worked\u00a0out\u00a0later' : ''}`) : null,
        r.count ? allFinds(r, mark) : null
      ] : [r.best.length ? el('div', { class: 'l7-names' }, ...r.best.flatMap((b, i) => [i ? ', ' : null, mark(b.id), b.name]).filter(Boolean)) : null])
    ].filter(Boolean));
  };
  row.addEventListener('click', (e) => {
    if (e.target.closest('a, [data-open-species]')) return;
    const picked = getSelection(); // words being selected with a mouse
    if (picked?.type === 'Range' && row.contains(picked.anchorNode)) return;
    if (!open.delete(r.date)) open.add(r.date);
    draw();
    // A long list shut from its end would leave the reader far down the page.
    if (!open.has(r.date)) row.scrollIntoView({ block: 'nearest' });
  });
  draw();
  return row;
}

/** Where the scores come from, for the ones on the card. */
function scoreNote(rows, word, kind) {
  const tops = rows.map((r) => r.top).filter(Boolean);
  return [!tops.length ? (kind === 'Frogs' && word === 'day' ? 'Frogs are scored by night only.' : 'No scores are kept for these yet.') : 'The score is the best of your spots.',
    tops.some((t) => !t.later) ? `It is what we gave before the ${word}, never changed afterwards.` : null,
    tops.some((t) => t.later) ? `\u201cWorked out later\u201d means we had not kept one then, so it comes from that ${word}'s weather and today's scoring, leaving out what was found from then on.` : null].filter(Boolean).join(' ');
}

/**
 * @param {object} o
 * @param {object[]} o.rows  recentNights()
 * @param {'day'|'night'} o.part
 * @param {number} o.spots  Spots in the search.
 * @param {number} o.read  How many of them have had their sightings read: a new spot waits for its turn, and that is never "no finds".
 * @param {boolean} o.scores  False for one species, targets only and unseen only: no scores are kept for those.
 * @param {string|null} [o.kind]  The kind of animal picked, in words.
 * @param {string} o.checked  When iNaturalist was last read, in words.
 * @param {(id: string) => Node|null} o.mark  Target symbol.
 * @param {{ open: boolean, all?: Set<string> }} o.state  Open or not, and the dates that are. Kept through redraws.
 * @param {(() => void)|null} [o.onHow]  Opens "How did we go?" (src/how-went.js).
 */
export function recentlyCard({ rows, part, spots, read, scores, checked, mark, state, kind = null, onHow = null }) {
  const word = part === 'day' ? 'day' : 'night';
  const total = rows.reduce((a, r) => a + r.count, 0);
  const lead = rows.flatMap((r) => r.best.slice(0, 1).map((b) => ({ ...b, date: r.date })))
    .sort((a, b) => order(a.rank, b.rank))[0];
  const line = !read ? 'Finds are not read here yet'
    : !total ? 'No finds posted near these spots'
    : [`${finds(total)}${lead ? '. Best: ' : ''}`, ...(lead ? [mark(lead.id), el('b', {}, lead.name), `, ${lead.place}, ${dayName(lead.date)}`] : [])].filter(Boolean);
  const how = el('button', { type: 'button', class: 'l7-how', 'data-how': '' }, 'How did we go?', el('small', {}, 'What we said against what people found'));
  how.addEventListener('click', () => onHow());
  const card = el('details', { class: 'card l7', 'data-recently': part },
    el('summary', {}, el('b', {}, `Last ${NIGHTS} days`), el('span', { class: 'meta' }, ...[line].flat())),
    onHow ? how : null,
    ...rows.map((r) => dayRow(r, { word, kind, read, mark, open: (state.all ??= new Set()) })),
    read < spots ? el('p', { class: 'meta', 'data-unread': String(spots - read) }, `Finds have been read near ${read} of your ${spots} spots so far. The rest were added lately and are still to come.`) : null,
    el('p', { class: 'meta' }, 'Finds are from ', el('a', { href: 'https://www.inaturalist.org/', target: '_blank', rel: 'noopener' }, 'iNaturalist'), `, posted near your spots. ${checked} The few picked out are the ones reported least often in their region or hardest to find. More people are out on weekends, so few finds does not mean a bad night. Distances are straight lines from your starting point to the walk.`),
    el('p', { class: 'meta' }, `Weather is ${part === 'day' ? 'the warmest hour, with the strongest gust and all the rain from 8am to 6pm' : 'for 8 to 11pm'}, averaged over your spots, from weather models. `,
      scores ? scoreNote(rows, word, kind) : 'Scores show for all animals, frogs, lizards or snakes, not for this filter.'));
  card.open = Boolean(state.open);
  // On the tap itself: a redraw before the later toggle event would shut it again.
  card.firstChild.addEventListener('click', () => { state.open = !card.open; });
  return card;
}
