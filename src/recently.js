// Recently, on Today (Lucas, 29 Dec 2026): the last 7 nights (or days) within the
// search distance, one row each: the weather, the best score the app gave
// beforehand, and the best finds posted since. Closed it is one line.
//
// Three honest limits, all said on the card:
// - Scores are the ones kept before each night (scripts/recently.mjs), never
//   worked out again afterwards. A night without one shows none.
// - Finds are what people chose to post. About 7 in 10 are up the same day and 9
//   in 10 within 3 days (1,200 Sydney records of Nov 2026), so the newest two
//   nights say they are still coming in.
// - A threatened animal is given by its park only, and one iNaturalist hides
//   by no place at all: where it seems to be is up to 20 km off.
import { isStray } from './scoring/local.js';
import { isNotable } from './scoring/notable.js';
import { novelty, worthOf } from './scoring/site.js';
import { timeIndex } from './scoring/weather.js';
import { goForTen } from './scoring/scale.js';
import { targetTime } from './targets.js';
import { addDays, dayText } from './sydney-time.js';
import { speciesLink } from './species-link.js';

export const NIGHTS = 7;
/** The newest nights whose finds are still being posted. */
export const COMING_IN = 2;
/** Finds shown for each night. */
export const BEST = 3;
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
 * @returns {{ since: string|null, at: (id: string, date: string, part: string) => { score: number|null, unsafe: boolean, weather: number[]|null } }}
 */
export function readKept(files) {
  const good = files.filter((f) => f?.schemaVersion === 1 && Array.isArray(f.days) && f.spots);
  return {
    since: good.map((f) => f.since).filter(Boolean).sort()[0] ?? null,
    at(id, date, part) {
      const f = good.find((x) => x.spots[id]);
      const i = f ? f.days.indexOf(date) : -1;
      const of = i < 0 ? null : f.spots[id][part];
      const s = of?.s?.[i];
      const w = of?.w?.[i];
      // Below 0: the score, on a night over a safety limit.
      return { score: Number.isFinite(s) ? Math.abs(s) : null, unsafe: s < 0, weather: Array.isArray(w) && w.length === 4 && w.every(Number.isFinite) ? w : null };
    }
  };
}

/** Which outing a find belongs to: day animals to the day, the rest to the night, and before 6am to the night before. */
export function outingOf(r, sp) {
  const hour = r.time ? Number(r.time.slice(0, 2)) : null;
  const part = sp ? targetTime(sp) : hour !== null && hour >= 6 && hour < 18 ? 'day' : 'night';
  return { part, date: part === 'night' && hour !== null && hour < 6 ? addDays(r.observed, -1) : r.observed, byDay: part === 'night' && hour !== null && hour >= 6 && hour < 18 };
}

/** Where a find was, in as much detail as may be said. */
export function placeWords(r, sp, spot, beside, parkOf) {
  if (r.obscured) return 'place hidden';
  if (sp?.threatened) { const park = parkOf(spot); return park ? `around ${park}` : 'place not shown'; }
  return beside ? `beside ${spot.name}` : `near ${spot.suburb ?? spot.name}`;
}

/** Compare two lists of numbers, first difference first. */
const order = (a, b) => { const i = a.findIndex((x, j) => x !== b[j]); return i < 0 ? 0 : a[i] - b[i]; };

/**
 * The last nights (or days), newest first.
 * @param {object} o
 * @param {string} o.today  Local YYYY-MM-DD: the first row is the one before it.
 * @param {'day'|'night'} o.part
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
export function recentNights({ today, part, spots, feeds, speciesById, profilesAt, targets, want = () => true, parkOf = () => null, kept, weatherAt = () => null, scored = () => true }) {
  const dates = Array.from({ length: NIGHTS }, (_, i) => addDays(today, -1 - i));
  const byId = new Map(spots.map((s) => [s.id, s]));
  const finds = new Map(dates.map((d) => [d, new Map()])); // date -> record url -> find
  for (const feed of feeds) {
    const spot = byId.get(feed.id);
    if (!spot) continue;
    for (const r of feed.records) {
      if (r.observed < dates.at(-1)) continue;
      const sp = r.speciesId ? speciesById.get(r.speciesId) ?? null : null;
      if (sp?.escapee || isStray(sp, spot.location.lat) || !want(sp)) continue;
      const out = outingOf(r, sp);
      const of = out.part === part ? finds.get(out.date) : null;
      if (!of) continue;
      // Several spots can have the same record: the one it is beside, then the one that looks least far.
      const near = [r.nearWalk ? 0 : 1, spot.methods?.includes('road-cruise') ? 1 : 0, feed.radiusKm];
      const had = of.get(r.url);
      if (!had || order(near, had.near) < 0) of.set(r.url, { r, sp, spot, near, byDay: out.byDay });
    }
  }
  const rank = ({ r, sp, spot }) => {
    if (!sp) return [4, 0, 0, 0, 0]; // only narrowed down to a genus, or has no profile
    const profile = profilesAt(spot).get(sp.id);
    const interest = novelty(profile) * Math.sqrt(worthOf(sp, profile));
    return [targets.has(sp.id) ? 0 : sp.family === 'Bufonidae' ? 3 : isNotable(sp, profile) ? 1 : 2, -interest, r.obscured ? 1 : 0, r.grade === 'research' ? 0 : 1, r.nearWalk ? 0 : 1];
  };
  return dates.map((date, i) => {
    const all = [...finds.get(date).values()];
    const seen = new Set();
    const best = all.map((f) => ({ ...f, name: f.sp?.commonName ?? f.r.commonName ?? f.r.name, rank: rank(f) })).sort((a, b) => order(a.rank, b.rank))
      .filter((f) => !seen.has(f.name) && seen.add(f.name))
      .map(({ r, sp, spot, near, byDay, name, rank: k }) => ({ id: sp?.id ?? null, name, place: placeWords(r, sp, spot, near[0] === 0, parkOf), byDay, unsure: Boolean(sp) && r.grade === 'needs_id', rank: k }));
    let top = null;
    const sum = [0, 0, 0, 0];
    let n = 0;
    for (const spot of spots) {
      const k = kept.at(spot.id, date, part);
      if (scored?.(spot) && k.score !== null && (!top || k.score > top.score)) top = { score: k.score, unsafe: k.unsafe, spot };
      const w = k.weather ?? weatherAt(spot, date, part);
      if (w) { w.forEach((x, j) => { sum[j] += x; }); n += 1; }
    }
    return { date, count: all.length, best, top, weather: n ? sum.map((x) => x / n) : null, comingIn: i < COMING_IN };
  });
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

/**
 * @param {object} o
 * @param {object[]} o.rows  recentNights()
 * @param {'day'|'night'} o.part
 * @param {string|null} o.since  The first date with kept scores.
 * @param {number} o.spots  Spots in the search.
 * @param {number} o.read  How many of them have had their sightings read: a new spot waits for its turn, and that is never "no finds".
 * @param {boolean} o.scores  False while a filter is on: the kept scores are for every animal.
 * @param {string} o.checked  When iNaturalist was last read, in words.
 * @param {(id: string) => Node|null} o.mark  Target symbol.
 * @param {{ open: boolean }} o.state  Kept through redraws.
 */
export function recentlyCard({ rows, part, spots, read, since, scores, checked, mark, state }) {
  const word = part === 'day' ? 'day' : 'night';
  const total = rows.reduce((a, r) => a + r.count, 0);
  const lead = rows.flatMap((r) => r.best.slice(0, 1).map((b) => ({ ...b, date: r.date })))
    .sort((a, b) => order(a.rank, b.rank))[0];
  const line = !read ? 'Finds are not read here yet'
    : !total ? 'No finds posted near these spots'
    : [`${finds(total)}${lead ? '. Best: ' : ''}`, ...(lead ? [mark(lead.id), el('b', {}, lead.name), `, ${lead.place}, ${dayName(lead.date)}`] : [])].filter(Boolean);
  const card = el('details', { class: 'card l7', 'data-recently': part },
    el('summary', {}, el('b', {}, `Last ${NIGHTS} ${word}s`), el('span', { class: 'meta' }, ...[line].flat())),
    ...rows.map((r) => {
      const weather = weatherWords(r.weather);
      return el('div', { class: 'l7-row', 'data-date': r.date },
        el('div', { class: 'l7-top' }, el('b', {}, `${dayName(r.date)} ${dayText(r.date)}`),
          el('span', { class: 'meta' }, ...(read ? [r.count > 0 ? finds(r.count) : 'No finds posted', r.comingIn ? ', still coming in' : null] : []))),
        weather ? el('div', { class: 'meta' }, weather) : null,
        r.top ? el('div', { class: `meta l7-score go-${goForTen(r.top.score / 10, { vetoed: r.top.unsafe, unit: part }).level}` }, 'Top score ', el('b', {}, String(r.top.score)), `/100, ${r.top.spot.name}`) : null,
        r.best.length ? el('ul', { class: 'l7-finds' }, ...r.best.slice(0, BEST).map((b) => el('li', {}, mark(b.id), speciesLink(b.id, b.name),
          el('span', { class: 'meta' }, ` ${[b.place, b.byDay ? 'by\u00a0day' : null, b.unsure ? 'ID\u00a0not\u00a0confirmed' : null].filter(Boolean).join(', ')}`)))) : null);
    }),
    read < spots ? el('p', { class: 'meta', 'data-unread': String(spots - read) }, `Finds have been read near ${read} of your ${spots} spots so far. The rest were added lately and are still to come.`) : null,
    el('p', { class: 'meta' }, 'Finds are from ', el('a', { href: 'https://www.inaturalist.org/', target: '_blank', rel: 'noopener' }, 'iNaturalist'), `, posted near your spots. ${checked} More people are out on weekends, so few finds does not mean a bad ${word}.`),
    el('p', { class: 'meta' }, `Weather is ${part === 'day' ? 'the warmest hour, with the strongest gust and all the rain from 8am to 6pm' : 'for 8 to 11pm'}, averaged over your spots, from weather models. `,
      scores ? `Top score is what we gave before the ${word}, never changed afterwards.${since && rows.some((r) => r.date < since) ? ` We began keeping them on ${dayText(since)}.` : !since ? ' None are kept yet.' : ''}` : 'Top scores show with every animal on.'));
  card.open = Boolean(state.open);
  // On the tap itself: a redraw before the later toggle event would shut it again.
  card.firstChild.addEventListener('click', () => { state.open = !card.open; });
  return card;
}
