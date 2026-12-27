// Tonight search (Lucas, 21 Dec): find any verified spot by its name,
// suburb, park, habitat, method or target species, not just tonight's top
// few. Every word typed must match somewhere in the spot's text.

const ZONE_WORDS = {
  'wet-forest-gully': 'wet forest gully rainforest moist',
  'woodland-ridge': 'woodland ridge dry forest',
  'grassy-woodland': 'grassy woodland grassland box gum grass',
  'mallee-woodland': 'mallee dry inland woodland cypress pine bimble box semi-arid',
  'saltbush-mulga': 'saltbush bluebush mulga shrubland arid desert outback',
  'heath-rock': 'heath rock sandstone outcrop',
  'wetland-creek': 'wetland creek swamp stream water'
};
const METHOD_WORDS = {
  trail: 'walk trail track bushwalk', creek: 'creek walk stream', 'rock-wall': 'rock wall sandstone',
  listening: 'listen frog calls', 'road-cruise': 'road cruise drive driving car'
};

/** Text as it is compared: lower case, no accents or punctuation. */
export const searchText = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** One searchable text per spot. */
export function buildSpotIndex(data) {
  const sub = new Map((data.subareas || []).map((s) => [s.id, s]));
  const acc = new Map((data.access || []).map((a) => [a.id, a]));
  const sp = new Map((data.species || []).map((s) => [s.id, s]));
  return (data.spots || []).map((spot) => {
    const s = sub.get(spot.subareaId);
    const parts = [
      spot.name, ...(spot.formerNames || []), spot.suburb, s?.name, s?.notes, acc.get(spot.accessId)?.name, spot.tenure?.landManager,
      spot.parking?.name, spot.route?.name, ...(spot.howTo || []),
      ...(spot.methods || []).map((m) => METHOD_WORDS[m] || m),
      ...(spot.zones || []).flatMap((z) => [z.name, ZONE_WORDS[z.habitat] || z.habitat,
        ...(z.targets || []).map((t) => `${sp.get(t.speciesId)?.commonName || ''} ${t.group}`)])
    ];
    return { spot, name: searchText(spot.name), text: searchText(parts.join(' ')) };
  });
}

/**
 * Spots matching every word of the query, name matches first.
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
