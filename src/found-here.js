// "Species expected at this site" on a spot page (Lucas, 27 and 28 Dec 2026): which species turn
// up at this spot all year, on real records, apart from the scores for today.
//
// Three parts, each opening on a tap (Lucas, 28 Dec 2026): recorded here, one part
// a source; expected from the habitat; threatened. Kept apart on purpose:
// - on record around the spot (iNaturalist, FrogID and the wildlife atlases, src/frogid-records.js), ranked;
// - on a published list for the park or reserve (data/park-species.json), which
//   says somewhere in the park and never this walk;
// - threatened species, area or reserve level only: no counts, no distance;
// - expected from the habitat with no record yet, labelled an estimate.
// Records follow people, so a short list is worded as unknown, never as empty.
import { ATLAS_PAGE, FROGID_SOURCE } from './frogid-records.js';
import { targetMark } from './marks.js';
import { sciName } from './species-link.js';
import { levelOf, levelTag } from './status.js';
import { photoUrl } from './species-photos.js';

export const PARK_SPECIES = 'data/park-species.json';
/** Rows shown before "Show all". */
const FIRST = 5;
/** Judgement calls: from 100 records a spot counts as well surveyed (as in scoring/habitat-prior.js), under 20 the order means little. */
const WELL = 100;
const THIN = 20;
const LIKELY_ORDER = { likely: 0, possible: 1, occasional: 2 };

let cache = null;
let loaded = null;
/** The park lists: straight away once loaded, else a promise. Null when they can't be read; the next spot tries again. */
export function loadParkSpecies() {
  if (loaded) return loaded;
  cache ??= fetch(PARK_SPECIES).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => { loaded = d; if (!d) cache = null; return d; });
  return cache;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * What is known to live around a spot, whatever the day.
 * @param {{spot: object, record: object|null, speciesById: Map<string, object>, park?: object|null, suited?: object[]|null}} o
 *   record: the spot's data/local-records.json record. park: data/park-species.json.
 *   suited: [{speciesId, likelihood}] the scores work from, which adds what similar
 *   habitat holds; until they are ready, the spot's own zones.
 */
export function foundHere({ spot, record, speciesById, park = null, suited = null }) {
  const usable = (id) => speciesById.has(id) && !speciesById.get(id).escapee;
  const of = (id) => { const s = speciesById.get(id); return { id, name: s.commonName, night: s.activity !== 'diurnal', threatened: Boolean(s.threatened), level: levelOf(s) }; };
  const byName = (a, b) => a.name.localeCompare(b.name);
  const here = (record?.species ?? []).filter((r) => usable(r.id) && (r.allTime > 0 || r.visits > 0))
    .map((r) => ({ ...of(r.id), records: Math.max(r.allTime, r.visits ?? 0), last90: r.last90, visits: r.visits ?? 0, ...(speciesById.get(r.id).group === 'frogs' && (r.frogid || r.atlas) ? { heard: true } : {}), ...(r.frogid ? { frogid: r.frogid } : {}), ...(r.atlas ? { atlas: r.atlas } : {}) }));
  const seen = here.filter((r) => !r.threatened).sort((a, b) => b.records - a.records || b.visits - a.visits || byName(a, b));

  // The same animals, one list a source, each with that source's own count. Only one
  // seen on visits but missing from the totals has no count of its own: it is iNaturalist's.
  const from = (count) => seen.map((r) => ({ ...r, records: count(r) })).filter((r) => r.records > 0).sort((a, b) => b.records - a.records || byName(a, b));
  const allTime = new Map((record?.species ?? []).map((r) => [r.id, r.allTime]));
  const sources = {
    inat: from((r) => { const own = (allTime.get(r.id) ?? 0) - (r.frogid ?? 0) - (r.atlas ?? 0); return own > 0 || r.frogid || r.atlas ? own : r.visits; }),
    frogid: from((r) => r.frogid ?? 0),
    atlas: from((r) => r.atlas ?? 0)
  };

  // The spot's own reserve first, then its park.
  const lists = { ...(park?.places?.[spot.accessId] ?? {}), ...(park?.places?.[spot.id] ?? {}) };
  const listed = Object.entries(lists).filter(([id]) => usable(id)).map(([id, p]) => ({ ...of(id), ...p, source: park.sources[p.source] }));
  const onRecord = new Set(here.map((r) => r.id));
  const inPark = listed.filter((r) => !r.threatened && !onRecord.has(r.id)).sort((a, b) => Boolean(a.doubt) - Boolean(b.doubt) || byName(a, b));

  // Threatened: iNaturalist hides or shifts the place, so say only that it is known in the area.
  const threatened = new Map(here.filter((r) => r.threatened).map((r) => [r.id, of(r.id)]));
  for (const r of listed) if (r.threatened) threatened.set(r.id, r);

  const known = new Set([...onRecord, ...listed.map((r) => r.id)]);
  const best = new Map();
  for (const t of suited ?? spot.zones.flatMap((z) => z.targets)) {
    if (!usable(t.speciesId) || known.has(t.speciesId)) continue;
    const old = best.get(t.speciesId);
    if (!old || LIKELY_ORDER[t.likelihood] < LIKELY_ORDER[old]) best.set(t.speciesId, t.likelihood);
  }
  const expected = [...best].map(([id, likelihood]) => ({ ...of(id), likelihood }))
    .sort((a, b) => LIKELY_ORDER[a.likelihood] - LIKELY_ORDER[b.likelihood] || byName(a, b));
  return {
    total: record ? record.herpTotal : null,
    frogid: record?.frogidNights ?? 0,
    atlas: record?.atlasNights ?? 0,
    radiusKm: record?.radiusKm ?? null,
    night: seen.filter((r) => r.night),
    day: seen.filter((r) => !r.night),
    sources,
    recorded: seen.length + inPark.length,
    park: inPark,
    threatened: [...threatened.values()].sort(byName),
    expected,
    /** Every animal in the parts above, once each: the number shown for the spot. */
    count: seen.length + inPark.length + threatened.size + expected.length
  };
}

/** How much looking the list rests on, in a sentence or two. */
export function effortLine(f) {
  if (f.total === null) return 'Nearby records have not been looked up for this spot yet.';
  const heard = f.frogid || f.atlas;
  if (!f.total) return heard ? `Nobody has put a reptile or frog on iNaturalist within ${f.radiusKm} km yet.` : `Nobody has logged a reptile or frog within ${f.radiusKm} km yet. That means unknown, not empty.`;
  const count = `${plural(f.total, 'reptile and frog record')} within ${f.radiusKm} km, all years.`;
  if (f.total < THIN) return `Only ${count} Few people have looked here, so plenty more could live here.`;
  if (f.total < WELL) return `${count} A fair start, but animals missing from the list may still live here.`;
  return `${count} Well looked at, so the top of the list is a good guide.`;
}

/** How much a source of its own rests on: FrogID's nights, the wildlife atlases' days. */
export const nightsLine = (f, source) => (source === 'frogid' ? `Frog calls were recorded here on ${plural(f.frogid, 'night')}, 2017 to 2024.` : `Recorded here on ${plural(f.atlas, 'day')} since 2000.`);

/** The small line under a species: how close and how lately. */
export function closeLine(r, beside) {
  const parts = [];
  if (r.visits) parts.push(`${r.heard ? 'seen or heard' : 'seen'} beside the ${beside} on ${plural(r.visits, 'visit')} in 5 years`);
  if (r.last90) parts.push(`${r.last90} in the last 90 days`);
  const s = parts.join(', ');
  return s ? s[0].toUpperCase() + s.slice(1) : `None logged beside the ${beside} in 5 years`;
}

/** "found 2013" or "listed 2021": a list's own year is not when the animal was seen. */
export function yearWords(r) {
  if (r.doubt) return 'may be gone';
  if (!r.year) return 'on the list';
  return `${r.found ? 'found' : 'listed'} ${r.year}`;
}

// ---- DOM ------------------------------------------------------------------

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

function picture(name, photo) {
  const box = el('span', { class: 'fh-pic', 'aria-hidden': 'true' });
  if (!photo) { box.textContent = name[0]; return box; }
  const img = el('img', { src: photoUrl(photo, 'square'), alt: '', loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => { box.textContent = name[0]; });
  box.append(img);
  return box;
}

// Which parts are open, kept while the same spot is drawn again (a score or the park lists arriving).
const opened = { spot: null, keys: new Set() };

/** A part that opens on a tap: its name, a line on what it means, and how many animals. */
function fold(key, title, note, count, ...body) {
  const d = el('details', { class: 'fh-fold', 'data-found': key },
    el('summary', {}, el('span', { class: 'fh-text' }, el('b', {}, title), el('small', {}, note)), count === null ? null : el('b', { class: 'fh-count' }, String(count))),
    el('div', { class: 'fh-body' }, ...body));
  d.open = opened.keys.has(key);
  // On the tap itself, not the later toggle event: a redraw between the two shut it again.
  d.firstElementChild.addEventListener('click', () => { opened.keys[d.open ? 'delete' : 'add'](key); });
  return d;
}

const partOf = (r) => (r.night ? 'After dark' : 'By day');

/**
 * The section for a spot page. `park` is loadParkSpecies or null; the park
 * lists come a moment later and the section is drawn again with them.
 */
export function foundCard({ spot, record, speciesById, park = null, suited = null, zones = null, photosOf = () => [], count = null, lately = null, onOpenSpecies }) {
  if (opened.spot !== spot.id) { opened.spot = spot.id; opened.keys = new Set(); }
  const beside = spot.route.kind === 'public-road' && spot.methods.includes('road-cruise') ? 'road' : 'walk';
  const body = el('div', {});
  const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener' }, text);
  const meta = (...x) => el('div', { class: 'meta' }, ...x);
  /** One animal: photo, name, a small line, and what the source says of it on the right. */
  const row = (r, small, end, more = null) => {
    const b = el('button', { type: 'button', class: 'fh-row', 'data-found-species': r.id },
      picture(r.name, photosOf(r.id)[0]),
      el('span', { class: 'fh-text' }, el('span', { class: 'fh-name' }, targetMark(r.id), r.name, r.level && levelTag(r.level)), sciName(r.id, { block: true }), el('small', {}, small)),
      end);
    b.addEventListener('click', () => onOpenSpecies?.(r.id));
    return el('li', {}, b, more);
  };
  const word = (text) => el('span', { class: 'fh-word' }, text);
  const number = (n, one) => el('span', { class: 'fh-n' }, el('b', {}, String(n)), el('small', {}, n === 1 ? one : `${one}s`));
  const list = (items) => el('ul', { class: 'fh-list' }, ...items);
  const ranked = (items) => [list(items.slice(0, FIRST)), items.length > FIRST ? el('details', { class: 'sc-more' }, el('summary', {}, `Show all ${items.length}`), list(items.slice(FIRST))) : null];
  const quote = (r) => (r.text ? el('div', { class: 'meta fh-quote' }, `${r.text} `, link(r.source.url, 'Source')) : null);

  const draw = (lists, failed = false) => {
    const f = foundHere({ spot, record, speciesById, park: lists, suited });
    const { inat, frogid, atlas } = f.sources;
    // One block a park list, so its name and place are said once. A doubted record keeps the source's words.
    const byList = new Map();
    for (const r of f.park) {
      if (r.doubt) continue;
      const key = `${r.source.url}|${r.place}`;
      byList.set(key, [...(byList.get(key) ?? []), r]);
    }
    const blocks = [...byList.values()].sort((x, y) => y.length - x.length);
    const doubted = f.park.filter((r) => r.doubt);
    const inatUrl = `https://www.inaturalist.org/observations?lat=${spot.location.lat}&lng=${spot.location.lng}&radius=${f.radiusKm}&taxon_ids=20978,26036&quality_grade=research`;
    body.replaceChildren(...[
      fold('recorded', 'Recorded here', 'Seen or heard by real people, any time of year', f.recorded, ...[
        el('p', { class: 'fh-effort', 'data-found': 'effort' }, effortLine(f)),
        inat.length ? fold('inat', 'iNaturalist', `Sightings within ${f.radiusKm} km, all years`, inat.length,
          ...ranked(inat.map((r) => row(r, r.visits || r.last90 ? `${partOf(r)}. ${closeLine(r, beside)}` : partOf(r), number(r.records, 'record')))),
          meta('People log most finds near houses, roads and trails, so the numbers show what turns up most, not exactly what is most common.'),
          link(inatUrl, 'See the records on iNaturalist')) : null,
        frogid.length ? fold('frogid', 'FrogID', 'Frog calls, named by experts', frogid.length,
          ...ranked(frogid.map((r) => row(r, partOf(r), number(r.records, 'night')))),
          meta(`${nightsLine(f, 'frogid')} From the `, link(FROGID_SOURCE.url, FROGID_SOURCE.title), '.')) : null,
        atlas.length ? fold('atlas', 'Wildlife surveys and museums', 'From state wildlife records', atlas.length,
          ...ranked(atlas.map((r) => row(r, partOf(r), number(r.records, 'day')))),
          meta(`${nightsLine(f, 'atlas')} From `, link(ATLAS_PAGE, 'state wildlife atlases and museums'), ', shared through the Atlas of Living Australia.')) : null,
        f.park.length ? fold('park', 'Park and reserve lists', `Somewhere in the park, not always near this ${beside}`, f.park.length,
          ...blocks.map((rows) => el('div', { class: 'fh-block' },
            meta(`${rows[0].place}, from `, link(rows[0].source.url, rows[0].source.title)),
            list(rows.map((r) => row(r, partOf(r), word(yearWords(r))))))),
          doubted.length ? el('div', { class: 'fh-block' }, el('div', { class: 'label' }, 'Older records in doubt'), list(doubted.map((r) => row(r, partOf(r), word(yearWords(r)), quote(r))))) : null) : null,
        failed ? meta('No signal to load the park survey lists.') : null
      ].filter(Boolean)),
      f.expected.length ? fold('expected', 'Expected from the habitat', 'It suits them, but no record yet. An estimate', f.expected.length,
        list(f.expected.map((r) => row(r, `${partOf(r)}${r.threatened ? '. Threatened' : ''}`, word(r.likelihood))))) : null,
      f.threatened.length ? fold('threatened', 'Threatened, wider area', 'Exact places are kept hidden to protect them', f.threatened.length,
        meta(`Known from the wider area only, so this does not mean they are on this ${beside}.`),
        list(f.threatened.map((r) => row(r, r.text ? yearWords(r) : 'Wider area only', null, quote(r))))) : null,
      zones ? fold('zones', 'What suits each habitat', `By type of bush along the ${beside}. An estimate`, null, zones) : null
    ].filter(Boolean));
  };
  const got = park?.() ?? null;
  if (got && typeof got.then === 'function') {
    draw(null);
    got.then((d) => draw(d, !d));
  } else draw(got);
  // Finds of the last 90 days in here too, not a section of their own (Lucas, 31 Dec 2026).
  const recent = lately ? fold('lately', 'Seen nearby lately', `${plural(Number(lately.dataset.total), 'iNaturalist report')} in the last 90 days`, null, lately) : null;
  return el('div', { class: 'card sd-section', 'data-found-here': '', ...(count ? { 'data-count': count } : {}) }, el('div', { class: 'label' }, 'Species expected at this site'), recent, body);
}
