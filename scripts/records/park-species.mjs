// What each spot's own park or reserve is known to hold, from published surveys
// and park plans (data/park-species.json, made by sync.mjs and not in git). The
// spot page loads it when "Species expected at this site" is drawn (src/found-here.js).
// It is a small cut of data/published-records.json, which is too big for a phone.
//
// Park or reserve level only. A species list for a big park means the animal
// lives somewhere in it, so the app always names the place and says so.

/** Places that cover more than one access record, or have none of their own. */
export const PLACE_ACCESS = {
  'Royal National Park, Heathcote National Park and Garawarra State Conservation Area': ['royal-np', 'heathcote-np', 'garawarra-sca'],
  'Nattai and Bargo reserves (Nattai NP, Nattai SCA, Bargo SCA)': ['nattai-np', 'bargo-sca'],
  'Dharawal National Park, Dharawal Nature Reserve and Dharawal State Conservation Area': ['dharawal-np'],
  'Yengo National Park and Parr State Conservation Area': ['yengo-np', 'parr-sca'],
  'Berowra Valley National Park and Berowra Valley Regional Park': ['berowra-valley-np'],
  "Marramarra NP, Muogamarra NR, Maroota and Wiseman's Ferry historic sites": ['marramarra-np'],
  'Marramarra National Park, Muogamarra Nature Reserve and Maroota Historic Site': ['marramarra-np'],
  'Ku-ring-gai Chase National Park': ['kcnp', 'kcnp-west-head'],
  'Heathlands in the East Gippsland parks': ['croajingolong-np', 'cape-conran-cp']
};

/** Council reserves: one access record covers many, so these are matched to the spot in that reserve. */
export const PLACE_SPOTS = {
  'Blue Gum Reserve': ['blue-gum-creek-chatswood-west'],
  'Blue Gum Reserve and surrounding areas': ['blue-gum-creek-chatswood-west'],
  'Explosives Reserve': ['north-arm-track-castle-cove'],
  'North Arm Reserve': ['north-arm-track-castle-cove'],
  'Field of Mars Reserve': ['field-of-mars-kunzea-track'],
  'Hunts Creek bushland corridor (including Lake Parramatta Reserve)': ['upper-lake-track-lake-parramatta'],
  'Lake Parramatta Reserve': ['upper-lake-track-lake-parramatta'],
  'Irrawong Reserve': ['irrawong-reserve-mullet-creek'],
  'Lime Kiln Bay Wetland': ['lime-kiln-bay-wetlands-oatley'],
  'Lime Kiln Bay Wetlands': ['lime-kiln-bay-wetlands-oatley'],
  'Oatley Park and Lime Kiln Bay Reserve': ['lime-kiln-bay-wetlands-oatley'],
  'Middle Harbour bushland reserves (H.D. Robb, Explosives, North Arm, Willis Park, Harold Reid, Castlecrag Northern Escarpment)': ['north-arm-track-castle-cove', 'harold-reid-foreshore-track'],
  'Harold Reid Reserve': ['harold-reid-foreshore-track'],
  'Lovers Jump Creek Reserve': ['lovers-jump-creek-clissold'],
  'Moores Creek Reserve': ['little-digger-track-moores-creek'],
  'Terrys Creek bushland corridor (City of Parramatta)': ['terrys-creek-epping'],
  'Twin Creek Reserve': ['twin-creeks-browns-field'],
  'Warriewood Wetlands': ['warriewood-wetlands']
};

/** The source itself doubts the animal is still there. */
const DOUBT = /no longer|locally extinct|historically occurred|not found|not detected|but not in the|failed to find|unsure whether|status there is uncertain/i;

/** Keys a published record counts for: access ids and spot ids. */
function keysOf(r) {
  if (PLACE_ACCESS[r.place]) return PLACE_ACCESS[r.place];
  if (PLACE_SPOTS[r.place]) return PLACE_SPOTS[r.place];
  // A council's access record is every reserve it runs, far too wide to say "this reserve".
  return r.accessId && !r.accessId.endsWith('-council-bushland') ? [r.accessId] : [];
}

/** The file's text, from the text of data/published-records.json. */
export function parkSpecies(text) {
  const sources = [];
  const at = new Map();
  const places = {};
  const records = JSON.parse(text).records.filter((r) => r.read !== 'snippet');
  // A list we have only a summary of says so: any record from it not read in full.
  const part = new Set(records.filter((r) => r.read !== 'full').map((r) => r.source.url));
  const whole = new Set(records.map((r) => r.source.url).filter((u) => !part.has(u)));
  for (const r of records) {
    for (const key of keysOf(r)) {
      const old = (places[key] ??= {})[r.speciesId];
      // The newest word on each species. A year the animal was found beats a year of printing.
      const newer = !old || (r.year ?? 0) > (old.year ?? 0) || ((r.year ?? 0) === (old.year ?? 0) && r.yearIs === 'record' && !old.found);
      if (!newer) continue;
      if (!at.has(r.source.url)) { at.set(r.source.url, sources.length); sources.push({ title: r.source.title, url: r.source.url, ...(whole.has(r.source.url) ? {} : { summaryOnly: true }) }); }
      places[key][r.speciesId] = {
        place: r.place,
        ...(r.year ? { year: r.year } : {}),
        ...(r.yearIs === 'record' ? { found: true } : {}),
        ...(DOUBT.test(r.summary) ? { doubt: true } : {}),
        text: r.summary,
        source: at.get(r.source.url)
      };
    }
  }
  return `${JSON.stringify({ schemaVersion: 1, sources, places })}\n`;
}
