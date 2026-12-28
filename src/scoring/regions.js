// Fair in any climate (26 Dec). The activity profiles and temperature curves
// were fitted on Sydney records. Elsewhere, each region brings its own share
// of records (rarity) and best months (data/regional-profiles.json), and the
// cool side of every temperature curve moves by part of the gap between the
// region's normal evening temperature and Sydney's for that month.
//
// Why part, and why only the cool side: across ectotherms, cold tolerance
// falls about 4.2 C per km of elevation while air cools about 6.5 C per km,
// so animals track roughly two thirds of a colder climate; heat tolerance
// barely changes (Sunday et al. 2014, PNAS 111:5610). So a mountain frog is
// active on a night that would be cool for a Sydney one, but a hot night is
// judged the same everywhere. Docs: docs/research/scoring-model.md.
//
// Regions are fixed circles, so a spot's region never changes as new spots
// fill the gaps between areas (25 Dec: chaining spots 25 km apart merged
// Sydney and the Blue Mountains).

import { kmBetween } from '../data.js';

/** Share of the gap to Sydney's normal that animals track (Sunday et al. 2014: 4.22 / 6.5). */
export const CLIMATE_TRACKING = 0.65;
/** Largest shift applied, C (judgement call: beyond this the Sydney curves are too far from home). */
export const MAX_SHIFT = 6;

const MID = [15.5, 14, 15.5, 15, 15.5, 15, 15.5, 15.5, 15, 15.5, 15, 15.5];
/** A monthly value on a date, eased between month middles. */
export function monthlyOn(values, date) {
  const m = Number(date.slice(5, 7)) - 1;
  const d = Number(date.slice(8, 10));
  const len = MID[m] * 2;
  const pos = m + (d - 1 + 0.5) / len - 0.5;
  const i0 = Math.floor(pos);
  const f = pos - i0;
  const a = values[((i0 % 12) + 12) % 12];
  const b = values[(((i0 + 1) % 12) + 12) % 12];
  return a + (b - a) * f;
}

/** How far past a region's edge a place still belongs to it when no region holds it, km (a judgement call). */
const PAST_EDGE_KM = 30;

/**
 * The region a place belongs to: the closest centre relative to its radius,
 * among regions whose circle holds it. In a gap between circles: the region
 * whose edge is nearest, up to PAST_EDGE_KM away (the Bump Track near Port
 * Douglas sat 2 km outside the Daintree's and was scored as if in Sydney).
 * Further out: the reference region.
 */
export function regionFor(place, regions) {
  const ref = regions.find((r) => r.reference) ?? null;
  if (!place) return ref;
  let best = null;
  let bestRatio = Infinity;
  let near = null;
  let nearKm = PAST_EDGE_KM;
  for (const r of regions) {
    // Most are plainly too far north or south: a degree of latitude is more than 111 km.
    if (Math.abs(place.lat - r.centre.lat) * 111 > r.radiusKm + PAST_EDGE_KM) continue;
    const km = kmBetween(place, r.centre);
    const ratio = km / r.radiusKm;
    if (ratio <= 1 && ratio < bestRatio) { best = r; bestRatio = ratio; }
    if (km - r.radiusKm <= nearKm) { near = r; nearKm = km - r.radiusKm; }
  }
  return best ?? near ?? ref;
}

/** Temperature shifts (C) for a region on a date: how much cooler its animals are used to. */
export function climateShift(region, ref, date) {
  if (!region || !ref || region === ref || !region.climate || !ref.climate) return { temp: 0, warmth: 0 };
  const clamp = (x) => Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, x));
  const gap = (key) => monthlyOn(ref.climate[key], date) - monthlyOn(region.climate[key], date);
  const round1 = (x) => Math.round(x * 10) / 10;
  return { temp: round1(clamp(CLIMATE_TRACKING * gap('evening'))), warmth: round1(clamp(CLIMATE_TRACKING * gap('dailyMin'))) };
}

/**
 * Move the rising (cool) side of a curve by `shift` C toward the cold; the
 * peak and the hot side stay put. Order is kept when the shift is negative.
 */
export function shiftCurve(points, shift) {
  if (!shift) return points;
  const top = Math.max(...points.map((p) => p[1]));
  const peak = points.findIndex((p) => p[1] === top);
  const out = points.map((p) => [...p]);
  for (let i = peak - 1; i >= 0; i--) {
    const x = Math.round((points[i][0] - shift) * 10) / 10;
    out[i][0] = Math.min(x, out[i + 1][0] - 0.1);
  }
  return out;
}

const INPUT_SHIFT = { tempWindow: 'temp', meanMin10: 'warmth' };
const shiftFactors = (factors, shift) => factors.map((f) => (INPUT_SHIFT[f.input] && shift[INPUT_SHIFT[f.input]] ? { ...f, points: shiftCurve(f.points, shift[INPUT_SHIFT[f.input]]), climateShift: shift[INPUT_SHIFT[f.input]] } : f));

/** A group model with its temperature curves (and its guilds') moved for a local climate. */
export function shiftModel(gm, shift) {
  if (!shift.temp && !shift.warmth) return gm;
  return { ...gm, factors: shiftFactors(gm.factors, shift), guilds: gm.guilds?.map((g) => ({ ...g, factors: shiftFactors(g.factors, shift) })) };
}

/** Activity profiles with a region's own share and season laid over the Sydney ones. */
export function profilesIn(region, base) {
  if (!region || region.reference || !region.species?.length) return base;
  const out = new Map(base);
  for (const s of region.species) {
    const p = base.get(s.id);
    if (!p) continue;
    // A season of its own counts the region's records too, so a mountain
    // species thin in Sydney's records is not called borrowed there.
    const own = s.season ? { season: s.season, records: { ...p.records, total: Math.max(p.records?.total ?? 0, s.records) } } : {};
    out.set(s.id, { ...p, share: s.share, ...own, region: region.id });
  }
  return out;
}

/**
 * Everything a scorer needs per place, cached by region and date.
 * @param {object[]} regions  data/regional-profiles.json records
 * @param {Map} profiles      Sydney activity profiles
 * @param {Map} groupModels   Sydney group models
 */
export function regionalContext(regions = [], profiles, groupModels) {
  const ref = regions.find((r) => r.reference) ?? null;
  const prof = new Map();
  const models = new Map();
  return {
    regionOf: (place) => regionFor(place, regions),
    profilesFor(region) {
      if (region?.light) return profiles; // its own numbers are still on the way (src/areas.js)
      const key = region?.id ?? '';
      if (!prof.has(key)) prof.set(key, profilesIn(region, profiles));
      return prof.get(key);
    },
    modelsFor(region, date) {
      if (region?.light) return groupModels;
      const key = `${region?.id ?? ''}|${date}`;
      if (!models.has(key)) {
        const shift = climateShift(region, ref, date);
        models.set(key, new Map([...groupModels].map(([id, gm]) => [id, shiftModel(gm, shift)])));
      }
      return models.get(key);
    },
    shiftFor: (region, date) => climateShift(region, ref, date)
  };
}
