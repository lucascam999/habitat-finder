// Saved spots (starred), kept on this phone only. Lucas (21 Dec): star spots
// to check out next and keep an eye on their scores in the Me tab.

const KEY = 'hf.savedSpots.v1';

/** Spots that turned out to be the same walk as another: old id -> the one kept. Stars, logged walks, own stops and links follow. */
export const SAME_WALK = {
  'arkstone-bush-track': 'abercrombie-fire-trail-arkstone',
  'baldy-billy-peak-track': 'baldy-billy-track-guula-ngurra',
  'baraba-link-track': 'barraba-lane-track',
  'bedford-to-waipori-west': 'darri-track',
  'beta-place-track-engadine': 'beta-place-trail-engadine',
  'beta-place-track-heathcote': 'beta-place-trail-engadine',
  'blood-filly-firetrail': 'blood-filly-fire-trail',
  'boundary-trail-dalmorton': 'fossickers-ridge-trail-trail',
  'bruces-walk': 'mount-hay-road-swamp-track',
  'castle-rocks-track': 'castle-rocks-track-munghorn-gap',
  'central-mines-trail-ophir-rd': 'central-mines-trail',
  'colongra-wetland-and-swamp': 'colongra-wetland-track-doyalson',
  'conga-road-cruise': 'conga-rd',
  'cpt-167-1-road-mogo': 'runnyford-road-track-mogo',
  'cpt-3117-3-road-dampier': 'swamp-creek-road-trail-dampier',
  'cpt-3152-1-road-dampier': 'cpt-3152-2-road-dampier',
  'cross-creek-track': 'glenrock-dudley-beach-trail',
  'darri-track-upstream': 'darri-track',
  'drovers-fire-trail-wyangala': 'drovers-fire-trail-mount-mcdonald',
  'elbourn-firetrail': 'elbourn-fire-trail-nangar',
  'eskdale-gulf-trail': 'eskdale-gulf-trail-winburndale',
  'flannel-flower-walk-rumbalara': 'flannel-flower-walk',
  'fossickers-ridge-trail': 'fossickers-ridge-trail-trail',
  'fossickers-ridge-trail-cruise': 'fossickers-ridge-trail-trail',
  'gees-arm-north-from-comleroy-rd': 'gees-arm-north-trail',
  'gerty-rd': 'gerty-road-track-wyangala',
  'griffiths-trail': 'griffiths-trail-barren-grounds',
  'gully-road-south-bolaro': 'gully-road-trail-bolaro',
  'harper-rd-track-basin-view': 'corramy-track-st-georges-basin',
  'hayes-road-cruise': 'laings-rd-track-nungatta',
  'herons-creek-bush-track-6': 'herons-creek-bush-track',
  'kanangra-bush-track': 'colong-ridge-fire-trail',
  'kanangra-walls-rd-track': 'morong-creek-fire-trail-kanangra',
  'lilyvale-rainforest-track': 'lilyvale-bush-track',
  'little-river-trail': 'little-river-trail-mount-werong',
  'luthers-trail': 'luthers-trail-kanangra-boyd',
  'maitland-bay-to-bouddi-coast': 'maitland-bay-track-bouddi',
  'major-west-rd-track-bumbaldry': 'major-west-fire-trail-conimbla',
  'mangrove-track-lake-conjola': 'mangrove-track-narrawallee',
  'mondayong-bush-track-2': 'mondayong-road-trail',
  'mount-arthur-reserve': 'waterloo-trail-mount-arthur',
  'mount-dunn-trail-gingkin': 'mount-dunn-trail',
  'mount-emperor-firetrail': 'mount-emperor-fire-trail',
  'mount-werong-bush-track': 'mount-werong-crossroads-trail',
  'norah-creek-rd-track-gumble': 'killonbutta-forest-track',
  'okeefe-rd-track-annangrove': 'okeefe-rd-track',
  'old-north-rd-mogo-creek': 'old-north-road',
  'oyster-cove-bush-track': 'oyster-cove-rd-track',
  'palm-grove-ridge-track': 'great-north-walk-palm-grove',
  'parklands-trail-goarra': 'parklands-trail-royal-dusk',
  'pourmalong-creek-bush-track': 'morisset-park-rd-track',
  'redhills-rd-track': 'gunrock-creek-fire-trail',
  'sandy-point-rd-track-lower-boro': 'sunset-mountain-trail-nadgigomar',
  'schlink-pass-rd-track-munyang': 'munyang-bush-track',
  'sheehys-creek-and-rockbarton': 'sheehys-creek-firetrail-nattai',
  'shoal-bay-bore-line': 'tomaree-bore-line-shoal-bay',
  'silvertop-ash-trail': 'silvertop-ash-trail-nadgigomar',
  'smiths-creek-east-san-martin-dr': 'smiths-creek-east-trail-terrey-hills',
  'spring-creek-firetrail': 'spring-creek-fire-trail-goobang',
  'spring-glade-track-canobolas': 'spring-glade-track-mount-canobolas',
  'staffords-farm-kembla-heights': 'staffords-farm-trail-mount-kembla',
  'stockrington-bush-track-3': 'george-booth-drive-track',
  'the-ridge-track': 'wilsons-creek-dam-helensburgh',
  'tolbar-bush-track-2': 'tolbar-bush-track',
  'tolwong-rd-track-bulee': 'tolwong-rock-heath-track-morton',
  'w3-maneveland-trail': 'maneveland-trail-the-range',
  'walkers-gully-road-trail': 'walkers-gully-road-dons-road',
  'warrimoo-track-to-bobbin-head': 'warrimoo-track-st-ives-chase',
  'warrimoo-track-to-cowan-creek': 'warrimoo-track-st-ives-chase',
  'waterline-trail': 'waterline-trail-werakata',
  'waterworks-gully-trail-cruise': 'mudgee-bush-track',
};
export const spotNow = (id) => (Object.hasOwn(SAME_WALK, id) ? SAME_WALK[id] : id);
/** The same for anything kept as JSON text. Only a whole id in quotes changes, so a walk keeps its own id, which has the spot's in it. */
export const spotsNow = (text) => Object.entries(SAME_WALK).reduce((t, [old, now]) => t.replaceAll(`"${old}"`, `"${now}"`), text);

/** Saved spot ids, newest first. */
export function loadSaved(store = globalThis.localStorage) {
  try {
    const v = JSON.parse(spotsNow(store?.getItem(KEY) || '[]'));
    return Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string'))] : [];
  } catch { return []; }
}

export function saveSaved(ids, store = globalThis.localStorage) {
  try { store?.setItem(KEY, JSON.stringify([...new Set(ids)])); globalThis.dispatchEvent?.(new Event('hf-logs-changed')); } catch { /* storage full */ }
}

/** Star or unstar a spot. Returns true when it is now saved. */
export function toggleSaved(id, store = globalThis.localStorage) {
  const ids = loadSaved(store);
  const on = !ids.includes(id);
  saveSaved(on ? [id, ...ids] : ids.filter((x) => x !== id), store);
  return on;
}
