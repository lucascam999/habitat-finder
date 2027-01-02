// "Your year in herping", opened from the Log: a page to tap around in (Lucas,
// 30 Dec 2026, layout "Photos to swipe, number tiles", with the months under
// them). Photos of the year's finds, then the year's numbers. Every number and
// every month opens the list it was counted from, and a row there opens the
// animal in Intel or the walk's review.
//
// Everything is counted on the phone from the person's own walks, iNaturalist
// and FrogID. It is their own page and nothing here is sent anywhere.
import { KINDS } from './animals.js';
import { frogidRows } from './frogid.js';
import { inatLifeRows, kindIn } from './inat-life.js';
import { lifeList } from './intel.js';
import { keepTrying } from './photo-credit.js';
import { dayText, localTime, nightDate } from './sydney-time.js';
import { sciName } from './species-link.js';
import { photoUrl } from './species-photos.js';
import { coveredKm } from './walk-core.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const FRONT_PHOTOS = 6;

const yearOf = (date) => Number(String(date).slice(0, 4));

/** Over before 6 pm, having started after 5 am: a day walk. With no times it counts as a night. */
function byDay(log) {
  if (!log.startedAt || !log.endedAt) return false;
  const [a, b] = [localTime(log.startedAt), localTime(log.endedAt)];
  return a >= '05:00' && a < b && b <= '18:00';
}

/** The park or reserve by name, without the gate or road an access note is about. */
export const parkName = (name) => name.replace(/\s*\([^)]*\)/g, '').split(/[:;,]/)[0]
  .replace(/\bNP\b/g, 'National Park').replace(/\bSCA\b/g, 'State Conservation Area').replace(/\bNR\b/g, 'Nature Reserve').trim();

/** Years with a walk or a find, newest first. */
export function yearsWith({ logs, observations = [], frogid = {} }) {
  const all = [...logs.map((l) => l.date), ...observations.map((o) => o.observed_on), ...Object.values(frogid).filter((c) => c.names.length).map((c) => nightDate(c.at))];
  return [...new Set(all.filter(Boolean).map(yearOf))].sort((a, b) => b - a);
}

/** The year to open on: this one, or in January the one just finished. */
export function firstYear(years, today) {
  const last = yearOf(today) - 1;
  return today.slice(5, 7) === '01' && years.includes(last) ? last : years[0];
}

const kmOf = (log) => (log.method === 'cruise' ? 0 : coveredKm(log).walk || log.km || 0);
const roundKm = (km) => (km < 10 ? Math.round(km * 10) / 10 : Math.round(km));
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const finds = (log) => [...new Set((log.found || []).filter((f) => !f.guess).map((f) => f.speciesId))]; // an unsure call is not a find

/** The app's own walks and FrogID are all in Australia. A sighting brings its country from iNaturalist. */
const HOME = 'Australia';

/** Every find as { date, id, name, country }, whichever of the three it came from. */
function allFinds({ logs, observations = [], frogid = {}, speciesByTaxon, frogOf = () => null }) {
  const out = logs.flatMap((l) => finds(l).map((id) => ({ date: l.date, id, country: HOME })));
  // A photo from after midnight belongs to the walk that was still going, not to another day.
  const late = logs.filter((l) => l.endedAt && nightDate(l.endedAt) === l.date).map((l) => [l.date, new Date(Date.parse(`${l.date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10), new Set(finds(l)), localTime(l.endedAt) < '05:00']).filter((x) => x[3]);
  const extras = new Map(); // scientific name -> id, for animals not in our list
  for (const o of observations) {
    const [row] = inatLifeRows([o], speciesByTaxon);
    if (!row) continue;
    const id = row.id || `inat-${row.taxonId}`;
    if (!row.id) extras.set(row.name, id);
    const walk = late.find(([, next, ids]) => next === row.first && ids.has(id));
    out.push({ date: walk ? walk[0] : row.first, id, name: row.commonName, latin: row.name, kind: kindIn(o.taxon), country: o.country });
  }
  for (const [key, c] of Object.entries(frogid)) for (const row of frogidRows({ [key]: c }, frogOf)) out.push({ date: row.first, id: row.id || extras.get(row.name) || `frogid-${row.name}`, name: row.name, kind: 'frog', country: HOME });
  return out;
}

/**
 * One year, counted. Pure.
 * @param {number} year
 * @param {object} o
 * @param {object[]} o.logs  Every walk the person was on, any year.
 * @param {object[]} [o.observations]  Their iNaturalist list (cachedInatLife).
 * @param {object} [o.frogid]  readFrogid()
 * @param {Map<number, string>} o.speciesByTaxon
 * @param {(name: string) => string|null} [o.frogOf]  frogMatcher()
 * @param {Map<string, object>} o.speciesById
 * @param {(spotId: string) => string|null} o.parkOf  The spot's park or reserve.
 */
export function yearSummary(year, o) {
  const { speciesById, parkOf } = o;
  const inYear = (date) => yearOf(date) === year;
  const newest = (a, b) => b.date.localeCompare(a.date) || (b.startedAt || '').localeCompare(a.startedAt || '');
  const walks = o.logs.filter((l) => inYear(l.date)).sort(newest);
  const ever = lifeList(o.logs, inatLifeRows(o.observations, o.speciesByTaxon), frogidRows(o.frogid ?? {}, o.frogOf ?? (() => null)));
  // Everything is new in someone's first year, which says nothing.
  const before = [...ever.values()].some((l) => yearOf(l.first) < year);

  const byId = new Map();
  for (const f of allFinds(o)) {
    if (!inYear(f.date)) continue;
    const cur = byId.get(f.id) ?? byId.set(f.id, { id: f.id, name: speciesById.get(f.id)?.commonName || f.name || f.id, taxon: speciesById.get(f.id)?.taxon ?? f.kind ?? null, latin: f.latin ?? null, profile: speciesById.has(f.id), dates: new Set(), countries: new Set() }).get(f.id);
    if (typeof f.country === 'string') cur.countries.add(f.country);
    cur.dates.add(f.date);
  }
  const species = [...byId.values()].map((s) => { const dates = [...s.dates].sort(); const countries = [...s.countries].sort((a, b) => Number(b === HOME) - Number(a === HOME) || a.localeCompare(b)); return { ...s, dates, countries, abroad: countries.length > 0 && !countries.includes(HOME), isNew: before && inYear(ever.get(s.id)?.first ?? dates[0]) }; })
    .sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.dates.length - a.dates.length || a.name.localeCompare(b.name));

  const nights = new Map(); // date -> { ids, day }
  for (const l of walks) {
    const n = nights.get(l.date) ?? nights.set(l.date, { ids: new Set(), day: true }).get(l.date);
    for (const id of finds(l)) n.ids.add(id);
    n.day &&= byDay(l);
  }
  const dates = [...nights].sort(([a], [b]) => a.localeCompare(b));
  const top = [...dates].sort((a, b) => b[1].ids.size - a[1].ids.size)[0];

  const visits = new Map();
  for (const l of walks) {
    const park = l.spotId && parkOf(l.spotId);
    if (park) visits.set(park, [...(visits.get(park) || []), l]);
  }
  const [first, second] = [...visits].sort((a, b) => b[1].length - a[1].length);
  const onFoot = walks.filter((l) => l.method !== 'cruise');
  const month = (date) => Number(date.slice(5, 7)) - 1;

  return {
    year, walks, species,
    fresh: species.filter((s) => s.isNew),
    abroad: species.filter((s) => s.abroad),
    nights: dates.length,
    anyDay: dates.some(([, n]) => n.day),
    km: roundKm(sum(onFoot.map(kmOf))),
    noKm: onFoot.filter((l) => !kmOf(l)).length, // so it was more than this
    best: dates.length > 1 && top[1].ids.size > 1 ? { date: top[0], ids: top[1].ids, day: top[1].day } : null,
    park: first?.[1].length > 1 && first[1].length !== second?.[1].length ? { name: first[0], walks: first[1] } : null,
    months: MONTHS.map((_, m) => ({
      species: species.filter((s) => s.dates.some((d) => month(d) === m)).length,
      nights: dates.filter(([d]) => month(d) === m).length,
      km: roundKm(sum(onFoot.filter((l) => month(l.date) === m).map(kmOf)))
    }))
  };
}

/** What a time out is called: "nights out", or "days out" once one of them was a day walk. */
const outWord = (s, n) => `${s.anyDay ? 'day' : 'night'}${n === 1 ? '' : 's'} out`;
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The number tiles as [page, number, words]. Nothing to count, no tile. */
export function yearTiles(s) {
  return [
    ['species', s.species.length, 'species'],
    ['fresh', s.fresh.length, 'new to you'],
    ['nights', s.nights, outWord(s, s.nights)],
    ['km', s.km, s.noKm ? 'km tracked' : 'km walked']
  ].filter(([, n]) => n);
}

/** When an animal was found this year, in words. */
export function foundWords(dates) {
  return dates.length === 1 ? `Once, ${dayText(dates[0])}` : `${dates.length === 2 ? 'Twice' : `${dates.length} times`}, first ${dayText(dates[0])}`;
}

/**
 * The list split by country, Australia first, when some of it is from overseas
 * (Lucas, 2 Jan 2027). Each animal is in one part only: one seen in Australia
 * too stays there. Null when it is all from one place.
 * @returns {{ name: string, species: object[] }[]|null}
 */
export function byCountry(species) {
  if (!species.some((s) => s.abroad)) return null;
  const parts = new Map();
  for (const s of species) { const k = s.abroad ? s.countries.find(Boolean) ?? 'Overseas' : HOME; parts.set(k, [...(parts.get(k) ?? []), s]); }
  return [...parts].map(([name, list]) => ({ name, species: list })).sort((a, b) => Number(b.name === HOME) - Number(a.name === HOME) || b.species.length - a.species.length || a.name.localeCompare(b.name));
}

/** "Thailand", "Thailand and Cambodia", "Thailand, Cambodia and 2 more". */
export function countryWords(species) {
  const names = byCountry(species).map((p) => p.name).filter((n) => n !== HOME);
  return names.length < 3 ? names.join(' and ') : `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/** The animals for the front: ones with a photo of their own, then targets, then new this year, then found least. */
export function frontFinds(species, { targets = new Set(), ownPhoto = () => false, photo = () => true } = {}) {
  const order = (s) => [ownPhoto(s.id) ? 0 : 1, targets.has(s.id) ? 0 : 1, s.isNew ? 0 : 1, s.dates.length];
  return species.filter((s) => photo(s.id)).map((s) => [s, order(s)]).sort(([a, x], [b, y]) => {
    const i = x.findIndex((v, k) => v !== y[k]);
    return i < 0 ? b.dates.at(-1).localeCompare(a.dates.at(-1)) || a.name.localeCompare(b.name) : x[i] - y[i];
  }).slice(0, FRONT_PHOTOS).map(([s]) => s);
}

/**
 * The photo for a species: the person's own newest from that year, or one from the app.
 * @param {object[]} own  cachedFindObs()
 * @returns {{ photoId: number, ext: string, by?: string, closed?: boolean, mine?: boolean }|null}
 */
export function photoFor(id, year, { own = [], speciesByTaxon, library = [] }) {
  const idOf = (t) => speciesByTaxon.get(t.id) ?? t.up.map((a) => speciesByTaxon.get(a)).filter(Boolean).at(-1);
  // One from overseas is not in our list, so it goes by iNaturalist's number.
  const other = /^inat-(\d+)$/.exec(id)?.[1];
  const same = (t) => (other ? [t.id, ...t.up].includes(Number(other)) : idOf(t) === id);
  const mine = own.filter((o) => o.photo && o.on && yearOf(o.on) === year && same(o.taxon)).sort((a, b) => a.on.localeCompare(b.on)).at(-1);
  if (mine) return { ...mine.photo, mine: true };
  const first = ['head', 'side', 'whole', 'front', 'above'];
  const rank = (p) => (first.indexOf(p.view) + 1) || 99;
  // Cropped to fit, so never one whose licence forbids changes.
  return library.filter((p) => !/-nd/.test(p.licence) && !p.shows).sort((a, b) => rank(a) - rank(b))[0] ?? null;
}
/** A photo with all rights kept sits on iNaturalist's other server. Its owner can still see it here. */
const srcOf = (p, size) => (p.closed ? `https://static.inaturalist.org/photos/${p.photoId}/${size}.${p.ext}` : photoUrl(p, size));

// ---- The page ----------------------------------------------------------------

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  node.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return node;
}
const go = () => el('span', { class: 'yr-go', 'aria-hidden': 'true' }, '\u203a');

let shown = null;
/** Where the open page is ({ year, page, ... }), or null: kept while an animal or a walk opened from it is on screen. */
export const yearShown = () => (shown ? { ...shown, top: document.getElementById('year').scrollTop } : null);
export const closeYear = () => document.querySelector('#year .help-x:not(.yr-back)')?.click();

/**
 * @param {object} o  What yearSummary() takes, plus:
 * @param {string} o.today
 * @param {object[]} o.own  cachedFindObs()
 * @param {Map<string, object[]>} o.photos  The app's photos by species.
 * @param {Set<string>} o.targets
 * @param {(log: object) => string} o.whereName
 * @param {(id: string, back: object) => void} o.openWalk
 * @param {object|null} [start]  yearShown() from before, to come back to the same place.
 */
export function openYear(o, start = null) {
  if (document.getElementById('year')) return;
  const from = document.activeElement;
  const years = yearsWith(o);
  shown = { year: firstYear(years, o.today), page: null, kind: 'all', chart: null, frontTop: 0, ...start };
  let s = null;
  let photos = new Map();
  const photo = (id) => photos.get(id) ?? photos.set(id, photoFor(id, shown.year, { ...o, library: o.photos.get(id) })).get(id);

  const back = el('button', { type: 'button', class: 'help-x yr-back', 'aria-label': 'Back to your year', hidden: true }, '\u2039');
  const title = el('h2', { tabindex: '-1' });
  const close = el('button', { type: 'button', class: 'help-x', 'aria-label': 'Close' }, '\u00d7');
  const body = el('div', { class: 'help-body' });
  const box = el('div', { id: 'year', class: 'help yr', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Your year in herping' },
    el('div', { class: 'help-top' }, el('div', { class: 'yr-title' }, back, title), close), body);

  /** Go to a list, or to the front with null. */
  function show(page) {
    if (!shown.page) shown.frontTop = box.scrollTop;
    const was = shown.page;
    Object.assign(shown, { page, kind: 'all' });
    draw();
    box.scrollTop = page ? 0 : shown.frontTop;
    if (page) title.focus({ preventScroll: true });
    else body.querySelector(`[data-yr="${was}"]`)?.focus({ preventScroll: true });
  }
  const opens = (page, cls, ...kids) => { const b = el('button', { type: 'button', class: cls, 'data-yr': page }, ...kids); b.addEventListener('click', () => show(page)); return b; };

  // A tag on nearly every row says nothing: "new to you" has its own list.
  const mostNew = () => s.fresh.length * 2 > s.species.length;
  function speciesRow(x) {
    const p = photo(x.id);
    const pic = el('span', { class: 'yr-thumb', 'aria-hidden': 'true' }, p ? keepTrying(el('img', { src: srcOf(p, 'small'), alt: '', loading: 'lazy', decoding: 'async' })) : x.name[0]);
    const words = el('span', { class: 'yr-words' }, el('b', {}, x.name), x.profile ? sciName(x.id, { block: true }) : x.latin && x.latin !== x.name ? el('i', { class: 'sp-sci own-line', lang: 'la' }, x.latin) : null,
      el('span', { class: 'meta' }, foundWords(x.dates), x.abroad || x.countries.length < 2 ? null : `, also in ${x.countries.filter((c) => c !== HOME).map((c) => c || 'another country').join(' and ')}`));
    return el('li', {}, el(x.profile ? 'button' : 'div', { class: 'yr-row', ...(x.profile ? { type: 'button', 'data-open-species': x.id } : {}) }, pic, words, x.isNew && !mostNew() ? el('span', { class: 'yr-new' }, 'New') : null, x.profile ? go() : null));
  }
  function walkRow(l) {
    const n = finds(l).length;
    const km = kmOf(l);
    const b = el('button', { type: 'button', class: 'yr-row', 'data-yr-walk': l.id },
      el('span', { class: 'yr-date' }, el('b', {}, String(Number(l.date.slice(8)))), el('span', { class: 'meta' }, MONTHS[Number(l.date.slice(5, 7)) - 1].slice(0, 3))),
      el('span', { class: 'yr-words' }, el('b', {}, o.whereName(l)), el('span', { class: 'meta' }, [n ? `${n} species` : 'Nothing found', l.method === 'cruise' ? 'road cruise' : km ? `${roundKm(km)} km` : null].filter(Boolean).join(', '))), go());
    b.addEventListener('click', () => { const place = yearShown(); shut(); o.openWalk(l.id, place); });
    return el('li', {}, b);
  }
  const list = (rows) => el('ul', { class: 'yr-list' }, ...rows);
  /** Rows under a heading for each country, when some are from overseas. */
  const places = (all) => byCountry(all)?.flatMap((p) => [el('h3', {}, `${p.name}, ${p.species.length} species`),
    p.name !== HOME && p.species.some((x) => !x.profile) ? el('p', { class: 'meta' }, 'The app only covers Australia, so the ones with no arrow have no page to open.') : null,
    list(p.species.map(speciesRow))].filter(Boolean)) ?? [list(all.map(speciesRow))];
  const part = (words, rows) => (rows.length ? [el('h3', {}, words), list(rows)] : []);

  function byKind(all) {
    const kinds = KINDS.map((k) => [k.taxon, k.label, all.filter((x) => x.taxon === k.taxon).length]).filter(([, , n]) => n);
    const rows = el('div', {});
    const fill = () => rows.replaceChildren(...places(all.filter((x) => shown.kind === 'all' || x.taxon === shown.kind)));
    fill();
    if (kinds.length < 2) return [rows];
    const bar = el('div', { class: 'seg yr-seg', role: 'group', 'aria-label': 'Kind of animal' }, ...[['all', 'All', all.length], ...kinds].map(([id, label, n]) => {
      const b = el('button', { type: 'button', 'aria-pressed': String(shown.kind === id) }, `${label} ${n}`);
      b.addEventListener('click', () => { shown.kind = id; for (const x of bar.children) x.setAttribute('aria-pressed', String(x === b)); fill(); });
      return b;
    }));
    return [bar, rows];
  }

  /** What each page is called and holds. A month's page is "month-" and its number. */
  function page(name) {
    const m = /^month-(\d+)$/.exec(name)?.[1];
    if (m !== undefined) {
      const at = `${s.year}-${String(Number(m) + 1).padStart(2, '0')}`;
      const inMonth = s.species.map((x) => ({ ...x, dates: x.dates.filter((d) => d.startsWith(at)) })).filter((x) => x.dates.length)
        .map((x) => ({ ...x, isNew: x.isNew && s.species.find((y) => y.id === x.id).dates[0].startsWith(at) })).sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.dates.length - a.dates.length || a.name.localeCompare(b.name));
      const { nights, km } = s.months[m];
      return [`${MONTHS[m]} ${s.year}`, [...part([many(nights, s.anyDay ? 'day' : 'night'), ' out', km ? `, ${km} km` : ''].join(''), s.walks.filter((l) => l.date.startsWith(at)).map(walkRow)), ...part(`${inMonth.length} species`, inMonth.map(speciesRow))]];
    }
    if (name === 'fresh') return [`${s.fresh.length} new to you`, [el('p', { class: 'meta' }, `Found for the first time in ${s.year}, going by your walks, iNaturalist and FrogID.`), ...byKind(s.fresh)]];
    if (name === 'abroad') return [`${s.abroad.length} species overseas`, byKind(s.abroad)];
    if (name === 'nights') return [`${s.nights} ${outWord(s, s.nights)}`, [list(s.walks.map(walkRow))]];
    if (name === 'km') {
      const far = s.walks.filter(kmOf).sort((a, b) => kmOf(b) - kmOf(a));
      return [`${s.km} ${s.noKm ? 'km tracked' : 'km walked'}`, [s.noKm ? el('p', { class: 'meta' }, `${many(s.noKm, 'walk')} ${s.noKm === 1 ? 'has' : 'have'} no distance saved, so it was more than this.`) : null, el('p', { class: 'meta' }, 'Longest first.'), list(far.map(walkRow))]];
    }
    if (name === 'best') {
      const { date, ids, day } = s.best;
      return [`Best ${day ? 'day' : 'night'}, ${dayText(date)}`, [...part(`${ids.size} species`, s.species.filter((x) => ids.has(x.id)).map(speciesRow)), ...part('Where you went', s.walks.filter((l) => l.date === date).map(walkRow))]];
    }
    if (name === 'park') return [s.park.name, [el('p', { class: 'meta' }, `You went ${s.park.walks.length} times.`), list(s.park.walks.map(walkRow))]];
    return [`${s.species.length} species`, byKind(s.species)];
  }

  function strip() {
    const front = frontFinds(s.species, { targets: o.targets, photo: (id) => Boolean(photo(id)), ownPhoto: (id) => Boolean(photo(id)?.mine) });
    if (!front.length) return [];
    const cards = front.map((x, i) => {
      const p = photo(x.id);
      return el('button', { type: 'button', class: 'yr-photo', 'data-open-species': x.id, 'aria-label': `${x.name}, open its profile` },
        keepTrying(el('img', { src: srcOf(p, 'medium'), alt: '', loading: i > 1 ? 'lazy' : 'eager', decoding: 'async' })),
        el('span', { class: 'yr-name' }, el('b', {}, x.name), p.mine ? null : el('span', {}, p.by)));
    });
    const row = el('div', { class: `yr-strip${front.length === 1 ? ' one' : ''}` }, ...cards);
    const dots = el('div', { class: 'yr-dots', 'aria-hidden': 'true' }, ...front.map((_, i) => el('i', { class: i ? '' : 'on' })));
    row.addEventListener('scroll', () => {
      const end = row.scrollLeft >= row.scrollWidth - row.clientWidth - 2;
      const i = end ? front.length - 1 : Math.round(row.scrollLeft / (cards[0].offsetWidth + 10));
      [...dots.children].forEach((d, n) => d.classList.toggle('on', n === i));
    }, { passive: true });
    return [row, front.length > 1 ? dots : null];
  }

  function months() {
    const kinds = [['species', 'Species', s.species.length], ['nights', s.anyDay ? 'Days out' : 'Nights out', s.nights], ['km', 'Km', s.km]].filter(([, , n]) => n);
    if (!kinds.some(([k]) => k === shown.chart)) shown.chart = kinds[0]?.[0] ?? null;
    if (!shown.chart) return null;
    const chart = el('div', { class: 'yr-bars' });
    const fill = () => {
      const v = s.months.map((m) => m[shown.chart]);
      const most = Math.max(...v);
      const unit = { species: () => 'species', nights: (n) => outWord(s, n), km: () => 'km' }[shown.chart];
      chart.replaceChildren(...v.map((n, i) => {
        const any = s.months[i].species || s.months[i].nights;
        const b = opens(`month-${i}`, 'yr-bar', el('span', { class: 'n' }, n ? String(n >= 100 ? Math.round(n) : n) : ''), el('i', {}), el('span', { class: 'm' }, MONTHS[i][0]));
        b.style.setProperty('--h', String(n / most));
        b.setAttribute('aria-label', `${MONTHS[i]}: ${n} ${unit(n)}`);
        b.disabled = !any;
        return b;
      }));
    };
    fill();
    const bar = kinds.length < 2 ? null : el('div', { class: 'seg yr-seg', role: 'group', 'aria-label': 'What the months show' }, ...kinds.map(([id, label]) => {
      const b = el('button', { type: 'button', 'aria-pressed': String(shown.chart === id) }, label);
      b.addEventListener('click', () => { shown.chart = id; for (const x of bar.children) x.setAttribute('aria-pressed', String(x === b)); fill(); });
      return b;
    }));
    return el('section', { class: 'card yr-months', 'aria-label': 'Month by month' }, el('h3', {}, 'Month by month'), bar, chart, el('p', { class: 'meta' }, 'Tap a month to see just that one.'));
  }

  function front() {
    const pick = years.length > 1 ? el('select', { 'aria-label': 'Year' }, ...years.map((y) => el('option', { value: y }, String(y)))) : null;
    if (pick) {
      pick.value = String(shown.year);
      pick.addEventListener('change', () => { shown.year = Number(pick.value); shown.frontTop = 0; count(); draw(); body.querySelector('select')?.focus({ preventScroll: true }); });
    }
    const wide = (name, label, words) => opens(name, 'yr-tile wide', el('span', {}, el('span', { class: 'meta' }, label), el('b', {}, words)), go());
    return [pick, ...strip(),
      el('div', { class: 'yr-tiles' }, ...yearTiles(s).map(([name, n, words], i, all) => opens(name, `yr-tile${i === all.length - 1 && i % 2 === 0 ? ' last' : ''}`, el('span', {}, el('b', {}, String(n)), el('span', { class: 'meta' }, words)), go())),
        s.abroad.length ? wide('abroad', 'Seen overseas', `${countryWords(s.abroad)}, ${s.abroad.length}\u00a0species`) : null,
        s.best ? wide('best', s.best.day ? 'Best day' : 'Best night', `${dayText(s.best.date)}, ${s.best.ids.size} species`) : null,
        s.park ? wide('park', 'Most visited', `${s.park.name}, ${s.park.walks.length}\u00a0times`) : null),
      months()];
  }

  function count() { s = yearSummary(shown.year, o); photos = new Map(); }
  function draw() {
    const [words, nodes] = shown.page ? page(shown.page) : [years.length > 1 ? 'Your year in herping' : `Your ${shown.year} in herping`, front()];
    title.textContent = words;
    back.hidden = !shown.page;
    body.replaceChildren(...nodes.filter(Boolean));
  }

  function shut() { box.remove(); shown = null; document.removeEventListener('keydown', onKey); from?.focus?.({ preventScroll: true }); }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); if (shown.page) show(null); else shut(); return; }
    if (e.key !== 'Tab') return;
    // Keep the keyboard inside the page while it covers the app.
    const all = [...box.querySelectorAll('button:not(:disabled), select')].filter((n) => n.offsetParent);
    const end = e.shiftKey ? all[0] : all.at(-1);
    if (document.activeElement === end) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0]).focus(); }
  }
  back.addEventListener('click', () => show(null));
  close.addEventListener('click', shut);
  document.addEventListener('keydown', onKey);
  document.body.append(box);
  count();
  draw();
  if (start) box.scrollTop = start.top;
  close.focus({ preventScroll: true });
}
