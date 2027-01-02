// What each find was like: the ground, water, plants, weather and light at
// that spot and minute, plus the quick taps for what no map can know.
// Pure, no DOM. Everything stays on the phone; microExport() is what may leave.
import { moonAltitude, moonIllumination, sunAltitude } from './scoring/astro.js';
import { pinError } from './terrain.js';
import { localTime, minutesInto } from './walk-core.js';

/**
 * Quick taps. Only what is seen without touching anything. Keys and values are
 * the names saved in the log and in schemas/walk-logs.schema.json, agreed with
 * the scoring work, so keep them stable.
 */
export const TAPS = [
  { key: 'substrate', label: 'It was on', many: true, options: { 'rock-face': 'Rock face or wall', 'rock-platform': 'Flat rock', crevice: 'Rock crevice', 'leaf-litter': 'Leaf litter', track: 'Bare track', road: 'Road', log: 'Log', tree: 'Tree trunk', vegetation: 'Leaves or branches', bank: 'Creek bank', water: 'In water', burrow: 'Burrow' } },
  { key: 'heightBand', label: 'How high up', options: { ground: 'On the ground', 'under-1m': 'Under 1 m', '1-to-3m': '1 to 3 m', 'over-3m': 'Over 3 m' } },
  { key: 'behaviour', label: 'Doing', options: { still: 'Sitting still', moving: 'Moving', calling: 'Calling', sheltering: 'Half hidden', foraging: 'Feeding', basking: 'Basking' } },
  { key: 'waterType', label: 'Water you could see nearby', options: { none: 'None', 'fresh-flowing': 'Flowing creek', 'fresh-still': 'Pool', soak: 'Soak or seep', tidal: 'Tidal' } },
  { key: 'ground', label: 'The ground was', options: { wet: 'Wet', damp: 'Damp', dry: 'Dry' } }
];
const labelOf = (key, v) => TAPS.find((t) => t.key === key).options[v];

/** Change one tap: a set for substrate, a single choice for the rest. */
export function tap(tags = {}, key, value) {
  const t = TAPS.find((x) => x.key === key);
  const next = { ...tags };
  if (t.many) {
    const had = next[key] || [];
    next[key] = had.includes(value) ? had.filter((x) => x !== value) : [...had, value];
    if (!next[key].length) delete next[key];
  } else if (next[key] === value) delete next[key];
  else next[key] = value;
  return next;
}
export const tagText = (tags = {}) => TAPS.flatMap((t) => [tags[t.key] ?? []].flat().map((v) => labelOf(t.key, v))).join(', ');

/** Minutes since sunset at a time and place (negative before it), or null by day. */
export function sinceSunset(iso, lat, lng) {
  const t = Date.parse(iso);
  const up = (ms) => sunAltitude(new Date(ms), lat, lng) > -0.833;
  if (up(t)) { for (let m = 1; m <= 90; m++) if (!up(t + m * 60000)) return -m; return null; }
  for (let m = 5; m <= 960; m += 5) {
    if (!up(t - m * 60000)) continue;
    let k = m;
    while (k > m - 5 && up(t - k * 60000)) k--;
    return k;
  }
  return null;
}

/**
 * Everything known about each find: [{ speciesId, how, count, tags, via, at,
 * place (from walk-place.js), sunset, moon, wx }], one per pin, or one for the
 * species when it has no pin. With several pins each is one animal, or a find
 * of two read as two at every pin.
 */
export function microOf(log, loc) {
  return (log.found || []).flatMap((f) => {
    const pins = (log.where?.finds || []).filter((x) => x.speciesId === f.speciesId);
    return (pins.length ? pins : [null]).map((place) => {
      const at = place?.at || (pins.length > 1 ? null : f.at) || null;
      const hour = at ? Math.floor(minutesInto(log.date, at) / 60) : null;
      return {
        speciesId: f.speciesId, how: f.how, ...(f.guess ? { guess: true } : {}), count: pins.length > 1 ? 1 : f.count ?? 1, tags: f.tags || {}, via: place?.via ?? null, at, place,
        sunset: at && loc ? sinceSunset(at, loc.lat, loc.lng) : null,
        moon: at && loc ? { up: moonAltitude(new Date(at), loc.lat, loc.lng) > 0, lit: Math.round(moonIllumination(new Date(at)) * 100) } : null,
        wx: hour === null ? null : log.hourly?.find((r) => r.hour === hour) ?? null
      };
    });
  });
}

/**
 * The same with nothing that gives a place away. Threatened species keep the
 * habitat, rock, conditions and taps, but no distances, heights, slope, plant
 * community or fire, which could be matched back to a map.
 */
export function microExport(m, { threatened = false } = {}) {
  const p = m.place || {};
  const out = {
    ...m.tags, pin: m.via ?? undefined, pinErrorM: m.via ? pinError(m.via) : undefined, time: m.at ? localTime(m.at) : undefined, afterSunsetMin: m.sunset ?? undefined,
    tempC: m.wx?.temp ?? undefined, rh: typeof m.wx?.rh === 'number' ? Math.round(m.wx.rh) : undefined, moonUp: m.moon?.up, moonLit: m.moon?.lit, rock: p.rock ?? undefined
  };
  if (!threatened) {
    Object.assign(out, {
      elevM: p.land ? Math.round(p.land.elevM / 5) * 5 : undefined, slopeDeg: p.land?.slope, aspect: p.land?.faces ?? undefined, landform: p.land?.land, cliffM: p.wallM ?? undefined,
      community: p.community ?? undefined, streamOrder: p.water?.order ?? undefined, mappedWater: p.water?.kind ?? undefined, aboveCreekM: p.water?.above ?? undefined, lastFire: p.fire?.last ?? undefined
    });
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}
