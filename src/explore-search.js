// Region search on Explore (Lucas, 28 Dec 2026): find a region by its name, a
// town, its state, an animal recorded there, a park or walk in it, or words
// about it. Pure functions, tested in Node.
import { kmBetween } from './data.js';
import { searchText } from './spot-search.js';

const STATE_NAMES = {
  NSW: 'New South Wales', ACT: 'Australian Capital Territory', VIC: 'Victoria', QLD: 'Queensland',
  SA: 'South Australia', WA: 'Western Australia', TAS: 'Tasmania', NT: 'Northern Territory'
};
/** Never the start of an animal's name: "frogs in Victoria" is not Geocrinia victoriana. */
const STATE_WORDS = new Set(['victoria', 'queensland', 'tasmania', 'australia', ...Object.keys(STATE_NAMES).map((id) => id.toLowerCase())]);
/** What people call each family, on top of the names in the species list. */
const FAMILY_WORDS = {
  Varanidae: 'goanna monitor', Elapidae: 'elapid snake', Pythonidae: 'python snake', Colubridae: 'snake', Typhlopidae: 'blind snake',
  Scincidae: 'skink', Agamidae: 'dragon', Carphodactylidae: 'gecko', Diplodactylidae: 'gecko', Gekkonidae: 'gecko', Pygopodidae: 'legless lizard'
};
/** Joining words, as in "frogs near Cairns". */
const SKIP = new Set(['a', 'an', 'and', 'around', 'at', 'by', 'for', 'in', 'near', 'of', 'on', 'the', 'to', 'with']);

/** What a match was on, the surest first. The last kind is loose: words about a region, matched whole. */
const KINDS = ['name', 'state', 'town', 'suburb', 'species', 'park', 'walk', 'about'];
const SPECIES = KINDS.indexOf('species');
const LOOSE = KINDS.indexOf('about');
/** From here on a match may only share a word with what was typed. */
const UNSURE = KINDS.indexOf('park');
/** A match on loose words is worth less than two sure ones. */
const costOf = (part) => (part.kind === 'about' ? 2.5 : 1);
const PLACES = ['name', 'state', 'town', 'suburb'];
/** Text to compare, with "Mt" and "Mount" the same. */
const clean = (t) => searchText(t).replace(/\bmt\b/g, 'mount');

/**
 * Everything each region can be found by.
 * @param {object[]} regions
 * @param {Map<string, object[]>} found  spotsByRegion()
 * @param {{ species: object[], access?: object[] }} data
 */
export function buildRegionIndex(regions, found, data) {
  const species = new Map(data.species.map((s) => [s.id, s]));
  const access = new Map((data.access || []).map((a) => [a.id, a]));
  return regions.map((region) => {
    const entries = new Map();
    const add = (kind, label, text = label) => {
      const own = clean(text);
      const key = `${kind} ${own}`;
      if (own && !entries.has(key)) entries.set(key, { rank: KINDS.indexOf(kind), label, text: own, words: own.split(' ') });
    };
    add('name', region.name);
    if (region.state) { add('state', region.state); add('state', STATE_NAMES[region.state] ?? region.state); }
    add('state', region.country);
    for (const t of region.towns) add('town', t);
    for (const id of region.speciesFound) {
      const s = species.get(id);
      if (s) add('species', s.commonName, `${s.commonName} ${s.scientificName} ${s.taxon} ${s.family} ${FAMILY_WORDS[s.family] ?? ''} ${s.threatened ? 'threatened' : ''}`);
    }
    for (const spot of found.get(region.id) || []) {
      if (spot.suburb) add('suburb', spot.suburb);
      const park = access.get(spot.accessId);
      if (park) add('park', park.name);
      add('walk', spot.name, [spot.name, ...(spot.formerNames || [])].join(' '));
      for (const z of spot.zones || []) add('about', z.name);
    }
    for (const text of [region.summary, region.stay, ...region.photos.map((p) => p.caption)]) add('about', null, text);
    return { region, entries: [...entries.values()] };
  });
}

/** A typed word against a word of ours: its start, plural or not; the whole word where the text is loose. */
function wordFits(typed, own, loose) {
  if (loose) return own === typed || own === `${typed}s` || `${own}s` === typed;
  return own.startsWith(typed) || (typed.length > 3 && typed.endsWith('s') && own.startsWith(typed.slice(0, -1)));
}

/** The surest entries holding all of these words, or null. */
function matchPart(entries, words) {
  const text = words.join(' ');
  let best = null;
  for (const e of entries) {
    const rank = e.text === text && e.rank !== LOOSE ? -1 : e.rank;
    if (best && rank > best.rank) continue;
    if (!words.every((w) => e.words.some((own) => wordFits(w, own, e.rank === LOOSE || (e.rank === SPECIES && STATE_WORDS.has(w)))))) continue;
    if (!best || rank < best.rank) best = { rank, kind: KINDS[e.rank], labels: [] };
    best.labels.push(e.label);
  }
  return best;
}

/** The words split into runs that each match, as few and as sure as can be: "death adder" + "qld". */
function matchAll(entries, words) {
  const best = [{ cost: 0, parts: [] }];
  for (let end = 1; end <= words.length; end++) {
    for (let start = 0; start < end; start++) {
      if (!best[start] || (best[end] && best[end].cost <= best[start].cost + 1)) continue;
      const part = matchPart(entries, words.slice(start, end));
      if (!part) continue;
      const cost = best[start].cost + costOf(part);
      if (!best[end] || cost < best[end].cost) best[end] = { cost, parts: [...best[start].parts, part] };
    }
  }
  return best[words.length] ?? null;
}

/** Why a region came up, when its own name and state don't say so. */
function reasonFor(parts, region) {
  return parts.filter((p) => !['name', 'state'].includes(p.kind)).map((p) => {
    const names = [...new Set(p.labels.filter((l) => l && !region.name.includes(l)))];
    return names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ');
  }).filter(Boolean).join('. ');
}

const wordsOf = (query) => {
  const all = clean(query).split(' ').filter(Boolean).slice(0, 8);
  const kept = all.filter((w) => !SKIP.has(w));
  return kept.length ? kept : all;
};

/**
 * @param {ReturnType<typeof buildRegionIndex>} index
 * @param {string} query
 * @returns {{ hits: { region: object, rank: number, reason: string }[], sure: boolean }}
 *   `sure` is false when what was typed may be a town we hold no name for.
 */
export function searchRegions(index, query) {
  const words = wordsOf(query);
  if (!words.length) return { hits: [], sure: true };
  const all = [];
  for (const { region, entries } of index) {
    const match = matchAll(entries, words);
    if (!match) continue;
    const { cost, parts } = match;
    // Bits of several walk names or descriptions put together mean nothing.
    if (parts.length > 1 && parts.every((p) => p.rank >= UNSURE)) continue;
    all.push({ region, parts, rank: cost * 10 + parts.reduce((n, p) => n + p.rank, 0), placed: parts.some((p) => PLACES.includes(p.kind)), reason: reasonFor(parts, region) });
  }
  if (!all.length) return { hits: [], sure: false };
  const best = all.reduce((a, b) => (b.rank < a.rank ? b : a));
  // "Green tree frog" means that frog, not a green snake and some other frog,
  // and "Blue Mountains gecko" the place, not the Blue Mountains Tree Frog.
  const hits = all.filter((h) => h.parts.length === 1 || (h.parts.length === best.parts.length && h.placed === best.placed))
    .map(({ region, rank, reason }) => ({ region, rank, reason }));
  return { hits, sure: best.parts.every((p) => p.rank < UNSURE) };
}

/** How far a town may be from a region and still bring it up (judgement call). */
const NEAR_KM = 200;
/**
 * Regions for a town: those it is in, or else the three nearest.
 * @param {object[]} regions
 * @param {{lat: number, lng: number, name: string}} place
 */
export function regionsNear(regions, place) {
  const rows = regions.map((region) => ({ region, km: kmBetween(region.centre, place) })).sort((a, b) => a.km - b.km);
  const inside = rows.filter((r) => r.km <= r.region.radiusKm);
  return (inside.length ? inside : rows.filter((r) => r.km <= NEAR_KM).slice(0, 3)).map((r) => r.region);
}
/** The place found is the one typed, not only a longer name that starts the same. */
export const samePlace = (place, query) => {
  const town = searchText(place.name.split(',')[0]);
  const typed = searchText(query);
  return typed === town || typed.startsWith(`${town} `);
};
