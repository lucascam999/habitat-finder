// Life list entries from the phone owner's public iNaturalist observations
// (reptiles and amphibians only). The life list keeps only taxon and date. The
// time and public position go in a second list (inat-finds.js works out the
// weather and spot from it), which stays on this phone and is never shown as
// a place.
//
// Each phone keeps its own iNaturalist username (Intel > Personalise), so a
// friend who opens the app gets their own life list, not Lucas's.

export const OWNER_INAT_USER = 'lucascameron'; // Lucas's iNaturalist username (given 19 Dec 2026)
const KEY = 'hf.inatLife.v1';
/** Raise when a sighting keeps something new, so a list saved before is read again. 2: its country. */
const LIFE_V = 2;
const AUSTRALIA = 6744; // iNaturalist's id for the country
const FINDS_KEY = 'hf.inatFinds.v1';
const USER_KEY = 'hf.inatUser.v1';
const MAX_AGE_MS = 6 * 60 * 60 * 1000;
const LOGIN_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** Tidy what someone typed: trims spaces, a leading @ and a pasted profile link. */
export function cleanInatLogin(text) {
  let s = String(text || '').trim();
  const m = s.match(/inaturalist\.org\/(?:people|observations)\/([^/?#\s]+)/i);
  if (m) s = m[1];
  s = s.replace(/^@/, '');
  return LOGIN_RE.test(s) ? s : null;
}

/**
 * The iNaturalist username saved on this phone, or '' when none is set.
 * A phone that already held Lucas's cached iNat list from before this
 * setting existed keeps his username, so his own phone carries on as it was.
 */
export function getInatUser(store = globalThis.localStorage) {
  try {
    const saved = store?.getItem(USER_KEY);
    if (saved !== null && saved !== undefined) return saved;
    const legacy = JSON.parse(store?.getItem(KEY) || 'null');
    if (legacy && Array.isArray(legacy.observations) && !legacy.user) {
      store.setItem(USER_KEY, OWNER_INAT_USER);
      return OWNER_INAT_USER;
    }
  } catch { /* no storage */ }
  return '';
}

/** Save (or clear with '') this phone's iNaturalist username and drop the old list. */
export function setInatUser(login, store = globalThis.localStorage) {
  try {
    store?.setItem(USER_KEY, login || '');
    store?.removeItem(KEY);
    store?.removeItem(FINDS_KEY);
    store?.removeItem('hf.findWeather.v1');
    globalThis.dispatchEvent?.(new Event('hf-logs-changed'));
  } catch { /* no storage */ }
}

/** True when the phone belongs to Lucas, whose repo walk logs count toward the life list. */
export const isOwner = (login) => String(login || '').toLowerCase() === OWNER_INAT_USER;

/**
 * Check a username with iNaturalist. Resolves to { ok: true, login, name }
 * with the canonical login, { ok: false, reason: 'missing' } when no such
 * user exists, or { ok: false, reason: 'offline' } when it cannot check.
 */
export async function lookupInatUser(login, { fetcher = fetch } = {}) {
  try {
    const res = await fetcher(`https://api.inaturalist.org/v1/users/${encodeURIComponent(login)}`);
    if (res.status === 404) return { ok: false, reason: 'missing' };
    if (!res.ok) return { ok: false, reason: 'offline' };
    const u = (await res.json())?.results?.[0];
    if (!u?.login) return { ok: false, reason: 'missing' };
    return { ok: true, login: u.login, name: u.name || '' };
  } catch {
    return { ok: false, reason: 'offline' };
  }
}

// Every living family of reptiles and amphibians on iNaturalist: taxon id, name
// and common name (api.inaturalist.org/v1/taxa?taxon_id=26036,20978&rank=family,
// read 31 Dec 2026). A sighting lists the ids of the groups its animal is in,
// never their names, so an animal from overseas gets its family here, with no signal too.
const FAMILIES = new Map(("20980 Dendrobatidae Poison dart frogs|21218 Centrolenidae Glass frogs|21359 Bufonidae True toads|21864 Mantellidae Mantellas|"
  + "22026 Limnodynastidae Foam-nesting ground frogs|22085 Leptodactylidae Southern frogs|23269 Leiopelmatidae New Zealand primitive frogs|"
  + "23275 Hyperoliidae African reed frogs|24452 Hemisotidae Shovelnose frogs|24463 Heleophrynidae Ghost frogs|24485 Brachycephalidae Saddleback toads|"
  + "24493 Bombinatoridae Fire-bellied toads|24545 Arthroleptidae Squeakers|24601 Megophryidae Asian toads|24736 Microhylidae Narrow-mouthed frogs|"
  + "25222 Myobatrachidae Australian ground frogs|25308 Pelobatidae European spadefoot toads|25314 Pelodytidae Parsley frogs|25319 Petropedetidae African torrent frogs|"
  + "25437 Pipidae Clawed frogs|25473 Ranidae Typical frogs|26041 Crocodylidae Crocodiles|26164 Sphenodontidae Tuataras|26175 Acrochordidae Aquatic file snakes|"
  + "26279 Rhacophoridae Old World tree frogs|26504 Colubridae Colubrid snakes|26683 Rhinophrynidae Mexican burrowing toads|26688 Scaphiopodidae North American spadefoots|"
  + "26707 Sooglossidae Seychelles frogs|26720 Ambystomatidae Mole salamanders|26792 Amphiumidae Amphiumas|26802 Cryptobranchidae Giant salamanders|"
  + "26825 Hynobiidae Asian salamanders|26909 Plethodontidae Lungless salamanders|27675 Proteidae Mudpuppies and olms|27692 Rhyacotritonidae Torrent salamanders|"
  + "27701 Salamandridae True salamanders and newts|27855 Sirenidae Sirens|27882 Caeciliidae Common caecilians|28103 Ichthyophiidae Fish caecilians|"
  + "28175 Rhinatrematidae Beaked caecilians|30403 Elapidae Elapid snakes|30667 Viperidae Vipers|31096 Agamidae Dragons|31680 Amphisbaenidae Typical worm lizards|"
  + "31888 Anguidae Glass and alligator lizards|32071 Aniliidae False coral snakes|32076 Anomochilidae Dwarf pipe snakes|32080 Boidae Boas|32269 Bolyeriidae Round Island boas|"
  + "32274 Cylindrophiidae Asian pipe snakes|32288 Loxocemidae Mexican burrowing pythons|32291 Tropidophiidae Dwarf boas|32347 Uropeltidae Shield-tailed snakes|"
  + "32404 Xenopeltidae Sunbeam snakes|32435 Leptotyphlopidae Threadsnakes|32548 Typhlopidae Typical blind snakes|32805 Chamaeleonidae Chameleons|"
  + "33023 Cordylidae Girdle-tail lizards|33113 Corytophanidae Helmeted lizards|33133 Crotaphytidae Collared lizards|33156 Dibamidae Dibamids|33177 Gekkonidae Typical geckos|"
  + "34696 Gerrhosauridae Plated lizards|34742 Gymnophthalmidae Spectacled lizards|35001 Helodermatidae Beaded lizards|35011 Hoplocercidae Dwarf iguanas|"
  + "35278 Iguanidae Iguanas and chuckwallas|35360 Lacertidae Wall lizards|36060 Lanthanotidae Earless monitors|36063 Opluridae Madagascan iguanas|"
  + "36074 Phrynosomatidae Phrynosomatid lizards|36355 Polychrotidae Monkey lizards|36925 Pygopodidae Legless geckos|36982 Scincidae Skinks|38634 Teiidae Whiptails and tegus|"
  + "38950 Tropiduridae Neotropical ground lizards|39392 Varanidae Monitor lizards|39475 Xantusiidae Night lizards|39518 Xenosauridae Knob-scaled lizards|"
  + "39534 Carettochelyidae Pig-nosed turtles|39539 Trionychidae Softshell and flapshell turtles|39588 Chelidae Austro-American side-necked turtles|"
  + "39657 Cheloniidae Typical sea turtles|39675 Dermochelyidae Leatherback sea turtles|39680 Chelydridae Snapping turtles|39696 Dermatemydidae Central American river turtles|"
  + "39699 Kinosternidae American mud and musk turtles|39760 Emydidae Pond and box turtles|39886 Geoemydidae Eurasian pond, river, and Neotropical wood turtles|"
  + "40019 Testudinidae Tortoises|40118 Pelomedusidae African mud turtles|40142 Podocnemididae South American and Malagasy river turtles|"
  + "53463 Platysternidae Big-headed turtles|64721 Eleutherodactylidae Rain frogs|64722 Aromobatidae Cryptic forest frogs|64723 Dicroglossidae Fork-tongued frogs|"
  + "64724 Cycloramphidae Button frogs|64725 Alytidae Disc-tongued frogs|64726 Pyxicephalidae African box-headed frogs|64727 Ceratophryidae Common horned frogs|"
  + "64729 Brevicipitidae Rain frogs|64730 Ceratobatrachidae Triangle frogs|64731 Calyptocephalellidae Chilean toads|64733 Hylodidae Hylodid frogs|"
  + "64737 Hemiphractidae Neotropical horned frogs|64738 Ptychadenidae Grassland frogs|64739 Ranixalidae Leaping frogs|64740 Nyctibatrachidae Robust frogs|"
  + "64741 Micrixalidae Dancing frogs|64742 Phrynobatrachidae Puddle frogs|67532 Pythonidae Pythons|70420 Allophrynidae Tukeit Hill frogs|70761 Nasikabatrachidae Purple frogs|"
  + "71375 Liolaemidae South American lesser iguanas|85660 Carphodactylidae Australian thick-tailed geckos|85737 Diplodactylidae Australasian geckos|"
  + "85768 Eublepharidae Eyelid geckos|85829 Homalopsidae Mud snakes|85853 Lamprophiidae Lamprophiid snakes|85970 Pareidae Slug snakes|"
  + "85988 Phyllodactylidae Phyllodactylid geckos|86075 Sphaerodactylidae Sphaeros and allies|86135 Xenodermidae Xenodermid snakes|121033 Blanidae Mediterranean worm lizards|"
  + "121034 Bipedidae Two-legged worm lizards|121035 Cadeidae Cuban keel-headed worm lizards|121036 Rhineuridae North American worm lizards|"
  + "121038 Alligatoridae Alligators and caimans|121039 Gavialidae Gharials|121043 Psammophiidae Sand snakes|134227 Batrachylidae South American wood frogs|"
  + "134228 Typhlonectidae Aquatic caecilians|145738 Leiosauridae Smooth anoles|145739 Anomalepididae Dawn blind snakes|145740 Prosymnidae Shovel-snouts|"
  + "145821 Trogonophidae Shorthead worm lizards|145822 Gerrhopilidae Indo-Malayan blindsnakes|145823 Leiocephalidae Curly-tailed lizards|"
  + "145824 Shinisauridae Crocodile lizards|200152 Anolidae Anoles|200153 Xenophidiidae Spine-jawed snakes|200154 Xenotyphlopidae Madagascar blindsnakes|"
  + "336808 Chikilidae Chikilas|336809 Dermophiidae Neotropical and Afrotropical caecilians|476981 Alsodidae Patagonian frogs|476982 Ascaphidae Tailed frogs|"
  + "476983 Conrauidae Slippery frogs|476984 Odontobatrachidae Toothed frogs|476985 Odontophrynidae Escuerzos and smooth-horned frogs|476986 Rhinodermatidae Darwin's frogs|"
  + "476987 Telmatobiidae South American water frogs|476988 Herpelidae African caecilians|476990 Scolecomorphidae Buried-eyed caecilians|"
  + "476991 Siphonopidae South American caecilians|538157 Alopoglossidae Shade lizards|538158 Diploglossidae Galliwasps|554973 Pelodryadidae Australasian tree frogs|"
  + "554974 Phyllomedusidae Leaf frogs|1148890 Pseudoxyrhophiidae Madagascar brook snakes|1148891 Pseudaspididae Mole and Western keeled snakes|"
  + "1148893 Atractaspididae Atractaspidid snakes|1148894 Cyclocoridae Philippine water and burrowing snakes|1250315 Grandisoniidae Indo-African caecilians|"
  + "1281785 Ceuthomantidae|1403036 Micrelapidae Two-headed snakes|1530318 Neblinaphrynidae|1530319 Caligophrynidae|1557818 Ericabatrachidae|"
  + "1603094 Psammodynastidae Asian mock vipers|1628224 Craugastoridae Fleshbelly and terrestrial-breeding frogs|1658175 Hylidae Hylid tree frogs").split('|').map((x) => { const [id, name, ...common] = x.split(' '); return [Number(id), { name, common: common.join(' ') }]; }));
const COMMON = new Map([...FAMILIES.values()].map((f) => [f.name, f.common]));
/** What people call a family, or '' when iNaturalist has no common name for it. */
export const familyCommon = (name) => COMMON.get(name) || '';
/** Frog, snake, lizard or turtle from the groups an animal is in, for one that is not in our list. */
const KIND_OF_GROUP = [[20979, 'frog'], [85553, 'snake'], [39532, 'turtle'], [26172, 'lizard']];
export const kindIn = (t) => KIND_OF_GROUP.find(([id]) => t.id === id || (t.ancestor_ids || []).includes(id))?.[1] ?? null;
const familyIn = (t) => [t.id, ...(t.ancestor_ids || [])].map((id) => FAMILIES.get(id)?.name).find(Boolean);

/**
 * Turn iNaturalist observations into life list rows, earliest first per taxon.
 * A subspecies counts towards its species when the species is in our list.
 * @param {object[]} observations  iNat API results
 * @param {Map<number, string>} speciesByTaxon  iNat taxon id -> our species id
 * @returns {{id: string|null, taxonId: number, name: string, commonName: string, first: string, count: number, family?: string}[]} family only for animals outside our list
 */
export function inatLifeRows(observations, speciesByTaxon) {
  const rows = new Map();
  for (const o of observations || []) {
    const t = o?.taxon;
    if (!t || !o.observed_on || !['species', 'subspecies', 'variety', 'hybrid'].includes(t.rank)) continue;
    if (o.sound && !o.agreed) continue; // a call counts once someone on iNaturalist agrees
    let ourId = speciesByTaxon.get(t.id) || null;
    let taxonId = t.id;
    if (!ourId) {
      for (const a of t.ancestor_ids || []) if (speciesByTaxon.has(a)) { ourId = speciesByTaxon.get(a); taxonId = a; }
    }
    if (!ourId && t.rank !== 'species' && t.min_species_taxon_id) taxonId = t.min_species_taxon_id;
    const key = ourId || `inat-${taxonId}`;
    const cur = rows.get(key);
    const family = ourId ? null : familyIn(t);
    if (!cur) rows.set(key, { id: ourId, taxonId, name: t.name, commonName: t.preferred_common_name || t.name, first: o.observed_on, count: 1, ...(family ? { family } : {}), ...(o.sound ? { heard: true } : {}) });
    else { cur.count += 1; if (!o.sound) delete cur.heard; if (o.observed_on < cur.first) cur.first = o.observed_on; }
  }
  return [...rows.values()];
}

/** Cached rows from the last fetch for this phone's username (may be stale or empty). */
export function cachedInatLife(store = globalThis.localStorage) {
  try {
    const user = getInatUser(store);
    if (!user) return null;
    const c = JSON.parse(store?.getItem(KEY) || 'null');
    const owner = c?.user || OWNER_INAT_USER; // caches from before usernames were saved were Lucas's
    if (owner.toLowerCase() !== user.toLowerCase()) return null;
    return c && Array.isArray(c.observations) ? c : null;
  } catch { return null; }
}

/** The parts of an observation needed to work out its weather and spot. Captive animals are left out. */
function slimFind(o) {
  const t = o.taxon;
  if (!t || o.captive) return null;
  const [lat, lng] = o.location ? o.location.split(',').map(Number) : [];
  const ok = Number.isFinite(lat) && Number.isFinite(lng);
  // Their own photo, for Your year in herping (src/year.js). `closed`: all rights kept, so it is on iNaturalist's other server.
  const [, host, photoId, ext] = /^https:\/\/(inaturalist-open-data\.s3\.amazonaws\.com|static\.inaturalist\.org)\/photos\/(\d+)\/\w+\.(\w+)/.exec(o.photos?.[0]?.url || '') || [];
  return { id: o.id, ...(photoId ? { photo: { photoId: Number(photoId), ext, ...(host.startsWith('static') ? { closed: true } : {}) } } : {}), on: o.observed_on, at: o.time_observed_at || null, lat: ok ? lat : null, lng: ok ? lng : null, acc: (o.obscured ? null : o.positional_accuracy) ?? null, hidden: Boolean(o.obscured), ...(o.sounds?.length && !o.photos?.length ? { sound: true, grade: o.quality_grade } : {}), taxon: { id: t.id, up: t.ancestor_ids || [] } };
}

/** Address of the person's own photo as slimFind() keeps it. */
export const ownPhotoUrl = (p, size = 'square') => `https://${p.closed ? 'static.inaturalist.org' : 'inaturalist-open-data.s3.amazonaws.com'}/photos/${p.photoId}/${size}.${p.ext}`;

/** This phone's user's sightings with times and positions, or an empty list. */
export function cachedFindObs(store = globalThis.localStorage) {
  try {
    const c = JSON.parse(store?.getItem(FINDS_KEY) || 'null');
    return c && c.user?.toLowerCase() === getInatUser(store).toLowerCase() && Array.isArray(c.obs) ? c.obs : [];
  } catch { return []; }
}
const hasFinds = (store) => { try { return Boolean(store?.getItem(FINDS_KEY)); } catch { return true; } };

/**
 * Swaps each sighting's list of places for its `country`: a name, or '' for
 * somewhere overseas we could not name. Only the ids of places go to
 * iNaturalist, never who is asking. Names already known are not asked again.
 * @returns {Promise<Object<string, string>>} place id -> country
 */
async function nameCountries(list, known = {}, fetcher) {
  const names = { ...known, [AUSTRALIA]: 'Australia' };
  const find = (ids) => names[(ids || []).find((id) => names[id])] ?? null;
  const ask = [...new Set(list.filter((o) => o.places?.length && !find(o.places)).flatMap((o) => o.places))];
  try {
    for (let i = 0; i < ask.length; i += 200) {
      const res = await fetcher(`https://api.inaturalist.org/v2/places/${ask.slice(i, i + 200).join(',')}?admin_level=0&fields=(name:!t,admin_level:!t)`);
      if (!res.ok) break;
      for (const p of (await res.json())?.results || []) if (p.admin_level === 0) names[p.id] = p.name;
    }
  } catch { /* no signal: said as overseas, and named next time */ }
  for (const o of list) {
    if (o.places?.length) o.country = find(o.places) ?? '';
    delete o.places;
  }
  return names;
}

/**
 * Fetch the user's herp observations (up to 1000) unless the cache is fresh.
 * Resolves to the cache object { fetchedAt, observations } or null offline.
 */
export async function refreshInatLife({ fetcher = fetch, store = globalThis.localStorage, force = false } = {}) {
  const user = getInatUser(store);
  if (!user) return null;
  const cached = cachedInatLife(store);
  if (!force && cached && cached.v === LIFE_V && hasFinds(store) && Date.now() - cached.fetchedAt < MAX_AGE_MS) return cached;
  const keep = [];
  const finds = [];
  try {
    for (let page = 1; page <= 5; page++) {
      const res = await fetcher(`https://api.inaturalist.org/v1/observations?user_login=${encodeURIComponent(user)}&iconic_taxa=Reptilia,Amphibia&per_page=200&page=${page}&order_by=observed_on&order=asc&verifiable=any${force ? '&ttl=-1' : ''}`);
      if (!res.ok) return cached;
      const body = await res.json();
      const results = body?.results || [];
      for (const o of results) {
        const t = o.taxon;
        const f = slimFind(o);
        if (f) finds.push(f);
        if (t) keep.push({ observed_on: o.observed_on, places: o.place_ids, ...(o.sounds?.length && !o.photos?.length ? { sound: true, agreed: o.quality_grade === 'research' } : {}), taxon: { id: t.id, rank: t.rank, name: t.name, preferred_common_name: t.preferred_common_name, ancestor_ids: t.ancestor_ids, min_species_taxon_id: t.min_species_taxon_id } });
      }
      if (results.length < 200) break;
    }
  } catch {
    return cached;
  }
  if (getInatUser(store) !== user) return null; // username changed while loading
  const countries = await nameCountries(keep, cached?.countries, fetcher);
  const out = { v: LIFE_V, fetchedAt: Date.now(), user, countries, observations: keep };
  try { store?.setItem(KEY, JSON.stringify(out)); } catch { /* storage full: use in memory */ }
  try { store?.setItem(FINDS_KEY, JSON.stringify({ user, obs: finds })); } catch { /* full: no weather for finds */ }
  return out;
}

// Local record counts for the rarity sort: iNaturalist research-grade
// reptile and frog records within 50 km of Sydney. Cached for a day.
const COUNTS_KEY = 'hf.inatLocalCounts.v1';
export const LOCAL_COUNTS_SOURCE = 'iNaturalist research-grade records within 50 km of Sydney';

export function cachedLocalCounts(store = globalThis.localStorage) {
  try {
    const c = JSON.parse(store?.getItem(COUNTS_KEY) || 'null');
    return c && c.counts ? c : null;
  } catch { return null; }
}

/**
 * Records per species: subspecies roll up to the species in our list.
 * @returns {Promise<{fetchedAt: number, counts: Object<string, number>}|null>} counts keyed by our species id
 */
export async function refreshLocalCounts(speciesByTaxon, { fetcher = fetch, store = globalThis.localStorage } = {}) {
  const cached = cachedLocalCounts(store);
  if (cached && Date.now() - cached.fetchedAt < 24 * 60 * 60 * 1000) return cached;
  try {
    const res = await fetcher('https://api.inaturalist.org/v1/observations/species_counts?lat=-33.869&lng=151.209&radius=50&iconic_taxa=Reptilia,Amphibia&quality_grade=research&per_page=500');
    if (!res.ok) return cached;
    const body = await res.json();
    if (!Array.isArray(body?.results)) return cached;
    const counts = {};
    for (const r of body.results) {
      const t = r.taxon || {};
      const id = speciesByTaxon.get(t.id) || (t.ancestor_ids || []).map((a) => speciesByTaxon.get(a)).find(Boolean);
      if (id) counts[id] = (counts[id] || 0) + r.count;
    }
    const out = { fetchedAt: Date.now(), counts };
    try { store?.setItem(COUNTS_KEY, JSON.stringify(out)); } catch { /* full */ }
    return out;
  } catch {
    return cached;
  }
}

/**
 * Lucas's walks from data/walk-logs.json, only on his phone. A friend's
 * phone starts with an empty log and life list instead of his.
 */
export function repoWalksFor(data, store = globalThis.localStorage) {
  return isOwner(getInatUser(store)) ? (data['walk-logs'] || []) : [];
}
