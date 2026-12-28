// "Usually found here" on a spot page (Lucas, 27 Dec 2026): which species turn
// up at this spot all year, on real records, apart from the scores for today.
//
// Kept apart on purpose:
// - on record around the spot (iNaturalist, FrogID and the wildlife atlases, src/frogid-records.js), ranked;
// - on a published list for the park or reserve (data/park-species.json), which
//   says somewhere in the park and never this walk;
// - threatened species, area or reserve level only: no counts, no distance;
// - expected from the habitat with no record yet, labelled an estimate.
// Records follow people, so a short list is worded as unknown, never as empty.
import { ATLAS_PAGE, FROGID_SOURCE } from './frogid-records.js';
import { targetMark } from './marks.js';
import { levelOf, levelTag } from './status.js';
import { photoUrl } from './species-photos.js';

export const PARK_SPECIES = 'data/park-species.json';
/** Rows shown before "Show all". */
const FIRST = 6;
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
    park: inPark,
    threatened: [...threatened.values()].sort(byName),
    expected
  };
}

/** How much looking the list rests on, in a sentence or two. */
export function effortLine(f) {
  if (f.total === null) return 'Nearby records have not been looked up for this spot yet.';
  const calls = [
    f.frogid ? ` Frog calls were also recorded with FrogID here on ${plural(f.frogid, 'night')}, 2017 to 2024.` : '',
    f.atlas ? ` Wildlife surveys and museums recorded reptiles or frogs here on ${plural(f.atlas, 'day')} since 2000.` : ''
  ].join('');
  if (!f.total) return calls ? `Nobody has put a reptile or frog on iNaturalist within ${f.radiusKm} km yet.${calls}` : `Nobody has logged a reptile or frog within ${f.radiusKm} km yet. That means unknown, not empty.`;
  const count = `${plural(f.total, 'reptile and frog record')} within ${f.radiusKm} km, all years.`;
  if (f.total < THIN) return `Only ${count} Few people have looked here, so plenty more could live here.${calls}`;
  if (f.total < WELL) return `${count} A fair start, but animals missing from the list may still live here.${calls}`;
  return `${count} Well looked at, so the top of the list is a good guide.${calls}`;
}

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

/** A nested dropdown, like the ones under Water and Rock. */
const fold = (key, title, note, ...body) => el('details', { class: 'sd-zone', 'data-found': key },
  el('summary', {}, el('span', { class: 'name' }, title), el('span', { class: 'meta' }, note)), ...body);

/**
 * The section for a spot page. `park` is loadParkSpecies or null; the park
 * lists come a moment later and the section is drawn again with them.
 */
export function foundCard({ spot, record, speciesById, park = null, suited = null, zones = null, photosOf = () => [], onOpenSpecies }) {
  const beside = spot.route.kind === 'public-road' && spot.methods.includes('road-cruise') ? 'road' : 'walk';
  const body = el('div', {});
  const name = (r) => {
    const b = el('button', { type: 'button', class: 'linkish fh-go' }, targetMark(r.id), r.name);
    b.addEventListener('click', () => onOpenSpecies?.(r.id));
    return r.level ? el('span', { class: 'fh-tagged' }, b, levelTag(r.level)) : b;
  };
  const row = (r) => {
    const b = el('button', { type: 'button', class: 'fh-row', 'data-found-species': r.id },
      picture(r.name, photosOf(r.id)[0]),
      el('span', { class: 'fh-text' }, el('span', { class: 'fh-name' }, targetMark(r.id), r.name, r.level && levelTag(r.level)), el('small', {}, closeLine(r, beside))),
      el('span', { class: 'fh-n' }, el('b', {}, String(r.records)), el('small', {}, r.records === 1 ? 'record' : 'records')));
    b.addEventListener('click', () => onOpenSpecies?.(r.id));
    return el('li', {}, b);
  };
  const ranked = (key, title, rows) => (rows.length ? el('div', { 'data-found': key },
    el('div', { class: 'label fh-label' }, title),
    el('ul', { class: 'fh-list' }, ...rows.slice(0, FIRST).map(row)),
    rows.length > FIRST ? el('details', { class: 'sc-more' }, el('summary', {}, `Show all ${rows.length}`), el('ul', { class: 'fh-list' }, ...rows.slice(FIRST).map(row))) : null) : null);
  // One list entry with the source's own words and a link to it.
  const sourced = (r, note) => el('li', {},
    el('div', { class: 'fh-top' }, name(r), el('span', { class: 'lk' }, note)),
    r.text ? el('div', { class: 'meta' }, `${r.text} `, el('a', { href: r.source.url, target: '_blank', rel: 'noopener' }, 'Source')) : null);

  const draw = (lists, failed = false) => {
    const f = foundHere({ spot, record, speciesById, park: lists, suited });
    // One block a source, so its name and place are said once. A doubted record keeps the source's words.
    const bySource = new Map();
    for (const r of f.park) {
      if (r.doubt) continue;
      const key = `${r.source.url}|${r.place}`;
      bySource.set(key, [...(bySource.get(key) ?? []), r]);
    }
    const blocks = [...bySource.values()].sort((x, y) => y.length - x.length);
    const doubted = f.park.filter((r) => r.doubt);
    const inat = `https://www.inaturalist.org/observations?lat=${spot.location.lat}&lng=${spot.location.lng}&radius=${f.radiusKm}&taxon_ids=20978,26036&quality_grade=research`;
    body.replaceChildren(...[
      el('div', { class: 'meta' }, 'What people have recorded around here, all year round. Tonight\u2019s weather makes no difference to this list.'),
      el('p', { class: 'fh-effort', 'data-found': 'effort' }, effortLine(f)),
      ranked('night', 'After dark', f.night),
      ranked('day', 'By day', f.day),
      el('div', { class: 'sd-zones fh-more' }, ...[
        f.park.length ? fold('park', 'Also known from the park', String(f.park.length),
          el('div', { class: 'meta' }, `On a survey or park list, with none logged close by. Somewhere in the park or reserve, not always near this ${beside}.`),
          ...blocks.map((rows) => el('div', { class: 'fh-block' },
            el('div', { class: 'meta' }, `${rows[0].place}, from `, el('a', { href: rows[0].source.url, target: '_blank', rel: 'noopener' }, rows[0].source.title)),
            el('ul', { class: 'fh-listed' }, ...rows.map((r) => el('li', {}, el('div', { class: 'fh-top' }, name(r), el('span', { class: 'lk' }, yearWords(r)))))))),
          doubted.length ? el('div', { class: 'fh-block' }, el('div', { class: 'label' }, 'Older records in doubt'), el('ul', { class: 'fh-listed' }, ...doubted.map((r) => sourced(r, yearWords(r))))) : null) : null,
        f.threatened.length ? fold('threatened', 'Threatened species in the area', String(f.threatened.length),
          el('div', { class: 'meta' }, `Known from the wider area only. Exact places are kept hidden to protect them, so this does not mean they are on this ${beside}.`),
          el('ul', { class: 'fh-listed' }, ...f.threatened.map((r) => sourced(r, r.text ? yearWords(r) : 'wider area')))) : null,
        f.expected.length ? fold('expected', 'Expected, but no record yet', 'estimate',
          el('div', { class: 'meta' }, 'The habitat suits them, but nobody has logged one nearby. An estimate, not a sighting.'),
          el('ul', { class: 'fh-listed' }, ...f.expected.map((r) => el('li', {}, el('div', { class: 'fh-top' }, name(r), el('span', { class: 'lk' }, `${r.likelihood}${r.threatened ? ', threatened' : ''}`)))))) : null,
        zones ? fold('zones', 'What suits each habitat zone', 'estimate', el('div', { class: 'meta' }, 'Potential, never a guarantee.'), zones) : null
      ].filter(Boolean)),
      failed ? el('div', { class: 'meta' }, 'No signal to load the park survey lists.') : null,
      el('div', { class: 'meta' }, 'People log most finds near houses, roads and trails, and animals that are easy to photograph get logged more. So the numbers show what turns up most, not exactly what is most common.'),
      f.frogid ? el('div', { class: 'meta' }, 'Frog calls: ', el('a', { href: FROGID_SOURCE.url, target: '_blank', rel: 'noopener' }, FROGID_SOURCE.title), ', named by its experts.') : null,
      f.atlas ? el('div', { class: 'meta' }, 'Wildlife surveys: ', el('a', { href: ATLAS_PAGE, target: '_blank', rel: 'noopener' }, 'state wildlife atlases and museums'), ', shared through the Atlas of Living Australia.') : null,
      f.total ? el('a', { class: 'fh-inat', href: inat, target: '_blank', rel: 'noopener' }, 'See the records on iNaturalist') : null
    ].filter(Boolean));
  };
  const got = park?.() ?? null;
  if (got && typeof got.then === 'function') {
    draw(null);
    got.then((d) => draw(d, !d));
  } else draw(got);
  return el('div', { class: 'card sd-section', 'data-found-here': '' }, el('div', { class: 'label' }, 'Usually found here'), body);
}
