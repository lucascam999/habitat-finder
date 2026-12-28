// Search every verified spot (Lucas, 21 and 28 Dec 2026): by name, suburb, park,
// area, state, animal or habitat, however far away. Pure functions, tested in
// Node; the page is src/search-page.js. What was typed is split into runs that
// each match one thing, so "death adder west head" is an animal and a place,
// and "tree frog" is never one animal's Tree with another's Frog.
import { kmBetween } from './data.js';
import { spotsByRegion } from './explore-core.js';
import { foundHere } from './found-here.js';

const ZONE_WORDS = {
  'wet-forest-gully': 'wet forest gully rainforest moist',
  'woodland-ridge': 'woodland ridge dry forest',
  'grassy-woodland': 'grassy woodland grassland box gum grass',
  'mallee-woodland': 'mallee dry inland woodland cypress pine bimble box semi-arid',
  'saltbush-mulga': 'saltbush bluebush mulga shrubland arid desert outback',
  spinifex: 'spinifex triodia hummock grass desert outback arid',
  'heath-rock': 'heath rock sandstone outcrop',
  'wetland-creek': 'wetland creek swamp stream water'
};
const METHOD_WORDS = {
  trail: 'walk trail track bushwalk', creek: 'creek walk stream', 'rock-wall': 'rock wall sandstone',
  listening: 'listen frog calls', 'road-cruise': 'road cruise drive driving car'
};

/** Text as it is compared: lower case, no accents or punctuation. */
export const searchText = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Text to compare, with "Mt" and "Mount" the same. */
export const plainText = (t) => searchText(t).replace(/\bmt\b/g, 'mount');

export const STATE_NAMES = {
  NSW: 'New South Wales', ACT: 'Australian Capital Territory', VIC: 'Victoria', QLD: 'Queensland',
  SA: 'South Australia', WA: 'Western Australia', TAS: 'Tasmania', NT: 'Northern Territory'
};
/** Never the start of an animal's name: "frogs in Victoria" is not Geocrinia victoriana. */
export const STATE_WORDS = new Set(['victoria', 'queensland', 'tasmania', 'australia', ...Object.keys(STATE_NAMES).map((id) => id.toLowerCase())]);
/** What people call each family, on top of the names in the species list. */
export const FAMILY_WORDS = {
  Varanidae: 'goanna monitor', Elapidae: 'elapid snake', Pythonidae: 'python snake', Colubridae: 'snake', Typhlopidae: 'blind snake',
  Scincidae: 'skink', Agamidae: 'dragon', Carphodactylidae: 'gecko', Diplodactylidae: 'gecko', Gekkonidae: 'gecko', Pygopodidae: 'legless lizard'
};
/** Another everyday name the species list does not carry: Sydney's Broad-tailed Gecko is also the Southern Leaf-tailed Gecko. */
const GENUS_WORDS = { Phyllurus: 'leaf tailed', Saltuarius: 'leaf tailed' };
/** Joining words, as in "frogs near Cairns". */
const SKIP = new Set(['a', 'an', 'and', 'around', 'at', 'by', 'for', 'in', 'near', 'of', 'on', 'the', 'to', 'with']);
const STATE_FULL = new Set(Object.values(STATE_NAMES).map((n) => n.toLowerCase()));
/** The words typed, without the joining ones. */
export function typedWords(query) {
  const all = plainText(query).split(' ').filter(Boolean).slice(0, 8);
  const kept = all.filter((w) => !SKIP.has(w));
  return kept.length ? kept : all;
}

/** What the short list of spots (src/spot-index.js) leaves out, for every spot: made by scripts/records/areas.mjs, read when search opens. */
export const SEARCH_FILE = 'data/spot-search.json';
const LIKELIHOODS = [null, 'likely', 'possible', 'occasional'];

/** What a match was on, the surest first. */
const KINDS = ['name', 'suburb', 'park', 'area', 'state', 'target', 'record', 'habitat', 'about'];
const RANK = Object.fromEntries(KINDS.map((k, i) => [k, i]));
/** Puts a name with the words apart after a park with them together. */
const SCATTERED = 2.5;
/** Kinds whose text many spots have in common. */
const SHARED = new Set(['park', 'area', 'habitat']);
const PLACES = new Set(['name', 'suburb', 'park', 'area', 'state']);
/** The spots no Explore region holds are mostly Sydney's (judgement call on how far that goes). */
const SYDNEY = { lat: -33.87, lng: 151.21, km: 60 };

/**
 * Words, and the run of letters from each word on, so "westhead" and "lesueurs" are found too.
 * Each is one string with a space before every word: looking in that is many times
 * quicker than going through a list, which counts with thousands of spots.
 */
function wordsIn(text, whole = false) {
  const words = plainText(text).split(' ').filter(Boolean);
  return { words: ` ${words.join(' ')} `, runs: whole ? '' : ` ${words.map((_, i) => words.slice(i, i + 5).join('')).join(' ')}` };
}
/** A typed word in each form it is looked for, made once for all the spots. */
const lookFor = (typed) => ({ long: typed.length, start: ` ${typed}`, whole: ` ${typed} `, many: ` ${typed}s `, one: typed.endsWith('s') ? ` ${typed.slice(0, -1)} ` : null });
function wordFits(w, { words, runs }, whole) {
  if (w.one && (whole || w.long > 3) && words.includes(w.one)) return true;
  if (whole) return words.includes(w.whole) || words.includes(w.many);
  return words.includes(w.start) || (w.long > 4 && runs.includes(w.start));
}

/**
 * Everything each spot can be found by.
 * @param {object} data
 * @param {{ records?: Map<string, object>, park?: object|null, more?: Map<string, object>|null }} [o]
 *   records: localRecords(data). park: data/park-species.json, once it is here.
 *   more: readMore(SEARCH_FILE), for spots with only the short copy here. Until it
 *   is, those are found by name, suburb, park, area and state.
 */
export function buildSpotIndex(data, o) {
  const making = startSpotIndex(data, o);
  while (making.step()) { /* to the end */ }
  return making.index;
}
/** The same in small steps, so a slow phone never stops while it is made. step() is false once done. */
export function startSpotIndex(data, { records = new Map(), park = null, more = null } = {}) {
  const byId = (set) => new Map((data[set] || []).map((x) => [x.id, x]));
  const [sub, acc] = [byId('subareas'), byId('access')];
  const areas = new Map();
  const regions = data['explore-regions'] || [];
  for (const [id, spots] of spotsByRegion(regions, data.spots || [])) {
    const region = regions.find((r) => r.id === id);
    for (const s of spots) areas.set(s.id, [region.name, ...region.towns]);
  }
  // Parks, areas and habitats are shared by many spots: split into words once.
  const split = new Map();
  const moreOf = searchMore(data, { records, park });
  const wordsOnce = (text) => split.get(text) ?? split.set(text, wordsIn(text)).get(text);
  const rowOf = (spot) => {
    const access = acc.get(spot.accessId);
    const own = more?.get(spot.id) ?? (spot.light ? SHORT : moreOf(spot));
    const entries = [];
    const add = (kind, label, ...text) => { if (label) entries.push({ kind, label, on: wordsOnce([label, ...text].filter(Boolean).join(' ')) }); };
    add('name', spot.name);
    for (const old of spot.formerNames || []) add('name', old);
    add('suburb', spot.suburb);
    add('park', access?.name);
    add('park', own.manager);
    add('area', sub.get(spot.subareaId)?.name);
    for (const a of areas.get(spot.id) ?? (spot.location && kmBetween(SYDNEY, spot.location) <= SYDNEY.km ? ['Sydney'] : [])) add('area', a);
    (spot.zones || []).forEach((z, i) => add('habitat', own.zones[i] ?? z.habitat.replace(/-/g, ' '), ZONE_WORDS[z.habitat] || z.habitat));
    for (const m of spot.methods || []) add('habitat', m.replace(/-/g, ' '), METHOD_WORDS[m]);
    entries.push({ kind: 'about', label: 'about', on: wordsIn(`about ${own.about ?? ''}`, true) });
    return { spot, state: spot.state || 'NSW', entries, animals: own.animals };
  };
  const species = (data.species || []).filter((s) => !s.escapee)
    .map((s) => ({ id: s.id, name: s.commonName, ...wordsIn(`${s.commonName} ${s.scientificName} ${s.taxon} ${FAMILY_WORDS[s.family] ?? ''} ${GENUS_WORDS[s.scientificName?.split(' ')[0]] ?? ''}`) }));
  const spots = data.spots || [];
  const rows = [];
  return {
    index: { rows, species, names: new Map(species.map((s) => [s.id, s.name])) },
    step(count = 60) {
      for (const spot of spots.slice(rows.length, rows.length + count)) rows.push(rowOf(spot));
      return rows.length < spots.length;
    }
  };
}

const SHORT = { manager: null, zones: [], about: null, animals: new Map() };
/** For a spot that is all here: the parts of it search needs and the short list leaves out. */
function searchMore(data, { records, park }) {
  const byId = (set) => new Map((data[set] || []).map((x) => [x.id, x]));
  const [sub, speciesById] = [byId('subareas'), byId('species')];
  return (spot) => ({
    manager: spot.tenure?.landManager ?? null,
    zones: (spot.zones || []).map((z) => z.name),
    about: [spot.parking?.name, spot.route?.name, sub.get(spot.subareaId)?.notes, ...(spot.howTo || [])].filter(Boolean).join(' '),
    animals: animalsAt(spot, { record: records.get(spot.id) || null, speciesById, park })
  });
}
/** That for every spot, to publish: SEARCH_FILE. Animals are runs of five numbers. */
export function packMore(data, o) {
  const of = searchMore(data, o);
  const number = new Map((data.species || []).map((s, i) => [s.id, i]));
  return {
    species: (data.species || []).map((s) => s.id),
    spots: data.spots.map((spot) => {
      const { manager, zones, about, animals } = of(spot);
      return [spot.id, manager, zones, plainText(about), [...animals].flatMap(([id, a]) => [number.get(id), LIKELIHOODS.indexOf(a.target ?? null), a.records, a.listed ? 1 : 0, a.area ? 1 : 0])];
    })
  };
}
/** @returns {Map<string, object>} spot id to its parts */
export function readMore({ species, spots }) {
  return new Map(spots.map(([id, manager, zones, about, runs]) => {
    const animals = new Map();
    for (let i = 0; i < runs.length; i += 5) animals.set(species[runs[i]], { target: LIKELIHOODS[runs[i + 1]], records: runs[i + 2], listed: Boolean(runs[i + 3]), area: Boolean(runs[i + 4]) });
    return [id, { manager, zones, about, animals }];
  }));
}

/**
 * The animals a spot page lists, and on what: { target: likelihood or null,
 * records, listed, area }. The rules are the page's own (foundHere): a
 * threatened animal is only ever known from the wider area, with no count.
 */
function animalsAt(spot, { record, speciesById, park }) {
  const out = new Map();
  const at = (id) => out.get(id) ?? out.set(id, { target: null, records: 0, listed: false, area: false }).get(id);
  const order = ['likely', 'possible', 'occasional'];
  for (const t of (spot.zones || []).flatMap((z) => z.targets || [])) {
    if (!speciesById.has(t.speciesId)) continue;
    const a = at(t.speciesId);
    if (!a.target || order.indexOf(t.likelihood) < order.indexOf(a.target)) a.target = t.likelihood;
  }
  const f = foundHere({ spot, record, speciesById, park, suited: [] });
  for (const r of [...f.night, ...f.day]) at(r.id).records = r.records;
  for (const r of f.park) if (!r.doubt) at(r.id).listed = true;
  for (const r of f.threatened) at(r.id).area = true;
  return out;
}

const cost = (kind) => (kind === 'about' ? 2.5 : 1);

/**
 * Every spot that matches all of what was typed, the surest first, then the nearest.
 * @param {ReturnType<typeof buildSpotIndex>} index
 * @param {string} query
 * @param {(spot: object) => number} [kmTo]
 * @returns {{ spot: object, km: number, animals: { id: string, name: string }[] }[]}
 *   animals: the ones that brought it up, those it suits first, with what animalsAt() says of each.
 */
export function findSpots(index, query, kmTo = () => 0) {
  const words = typedWords(query);
  if (!words.length) return [];
  // Which animals each run of words means, worked out once for all the spots.
  const runs = [];
  for (let end = 1; end <= words.length; end++) {
    for (let start = 0; start < end; start++) {
      const typed = words.slice(start, end);
      const text = typed.join(' ');
      const looks = typed.map(lookFor);
      runs.push({
        start, end, looks, text, lead: ` ${text}`,
        fits: new Map(), // the many spots that share a park, area or habitat share the answer
        ids: index.species.filter((s) => looks.every((w, i) => wordFits(w, s, STATE_WORDS.has(typed[i])))).map((s) => s.id),
        named: words.length > typed.length && STATE_FULL.has(text), // "frogs in victoria" is the state, not Victoria Falls
        states: new Set(Object.entries(STATE_NAMES).filter(([id, name]) => id.toLowerCase() === text || (text.length > 2 && name.toLowerCase().startsWith(text))).map(([id]) => id))
      });
    }
  }
  const hits = [];
  for (const row of index.rows) {
    const best = [{ cost: 0, parts: [] }];
    for (const run of runs) {
      const from = best[run.start];
      if (!from || (best[run.end] && best[run.end].cost <= from.cost + 1)) continue;
      const part = matchRun(row, run);
      if (!part) continue;
      const total = from.cost + cost(part.kind);
      if (!best[run.end] || total < best[run.end].cost) best[run.end] = { cost: total, parts: [...from.parts, part] };
    }
    const match = best[words.length];
    if (!match) continue;
    const ids = [...new Set(match.parts.flatMap((p) => p.ids ?? []))];
    hits.push({
      spot: row.spot, km: kmTo(row.spot), parts: match.parts.length, placed: match.parts.some((p) => PLACES.has(p.kind)),
      rank: match.cost * 100 + match.parts.reduce((n, p) => n + p.rank, 0),
      animals: ids.map((id) => ({ id, name: index.names.get(id), ...row.animals.get(id) })).sort((a, b) => Boolean(b.target) - Boolean(a.target) || b.records - a.records)
    });
  }
  if (!hits.length) return [];
  hits.sort((a, b) => a.rank - b.rank || a.km - b.km || a.spot.name.localeCompare(b.spot.name));
  // "Green tree frog" means that frog, not a green snake and some other frog.
  const [top] = hits;
  return hits.filter((h) => h.parts === top.parts && (h.parts === 1 || h.placed === top.placed)).map(({ spot, km, animals }) => ({ spot, km, animals }));
}

/** The surest thing at this spot holding all of a run's words, or null. */
function matchRun(row, { looks, lead, ids, states, named, fits }) {
  if (named && states.has(row.state)) return { kind: 'state', rank: -2 };
  let best = null;
  for (const e of row.entries) {
    const rank = RANK[e.kind];
    if (best && rank >= best.rank) continue;
    let fit = SHARED.has(e.kind) ? fits.get(e.on) : undefined;
    if (fit === undefined) {
      fit = true;
      for (const w of looks) if (!wordFits(w, e.on, e.kind === 'about')) { fit = false; break; }
      if (SHARED.has(e.kind)) fits.set(e.on, fit);
    }
    if (!fit) continue;
    // Words side by side are surer: "blue mountains" is the park before "Blue Gum Walk, Joes Mountain".
    const found = e.kind === 'name' && e.on.words.startsWith(lead) ? -1 : looks.length > 1 && !e.on.words.includes(lead) ? rank + SCATTERED : rank;
    if (!best || found < best.rank) best = { kind: e.kind, rank: found };
  }
  if (states.has(row.state) && !(best && PLACES.has(best.kind))) best = { kind: 'state', rank: RANK.state };
  if (best && PLACES.has(best.kind)) return best;
  const here = ids.filter((id) => row.animals.has(id));
  if (!here.length) return best;
  const kind = here.some((id) => row.animals.get(id).target) ? 'target' : 'record';
  return { kind, rank: RANK[kind], ids: here };
}

/** Why an animal brought a spot up. Expected from the habitat, on record, or both are never mixed up. */
export function animalLine(a) {
  if (a.area) return a.target ? `habitat suits it (${a.target}), known from the wider area` : 'known from the wider area only';
  const seen = a.records ? `${a.records} record${a.records === 1 ? '' : 's'} nearby` : a.listed ? 'on the park\u2019s list' : '';
  if (a.target) return `habitat suits it (${a.target}), ${seen || 'no records yet'}`;
  return seen;
}

/**
 * Spots matching every word of the query, name matches first: the short list
 * for a walk's place (src/trail-picker.js), searched on its name and suburb.
 * @returns {object[]} spots
 */
export function searchSpots(index, query, limit = 30) {
  const words = searchText(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  const hits = [];
  for (const row of index) {
    if (!words.every((w) => row.text.includes(w))) continue;
    const inName = words.filter((w) => row.name.includes(w)).length;
    const startsName = row.name.startsWith(words[0]) ? 1 : 0;
    hits.push({ spot: row.spot, rank: inName * 2 + startsName });
  }
  hits.sort((a, b) => b.rank - a.rank || a.spot.name.localeCompare(b.spot.name));
  return hits.slice(0, limit).map((h) => h.spot);
}
