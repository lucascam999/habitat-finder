// Walk stops on cruise routes (Lucas, 23 Dec): places along a cruise where you can
// park and do a walk that is already in the app. Worked out at load time from each
// walk's own parking and the cruise line, so they follow the data as it changes.
import { kmBetween } from './data.js';

/** A walk's parking this far from the cruise line counts as on the way. */
export const WALK_STOP_M = 450;
/** Degrees, about 1 km: a walk this far outside the box round a cruise line can't be on the way. */
const BOX = 0.01;

/**
 * Add walk stops to every cruise option of a route. Returns a new route; the input is left alone.
 * Stops are renumbered in driving order.
 * @param {object} route   Route record (options with path [[lat, lng]] and stops).
 * @param {object} spot    The cruise spot.
 * @param {object[]} spots All spots.
 */
export function withWalkStops(route, spot, spots) {
  if (!route || !spot?.methods?.includes('road-cruise')) return route;
  const walks = spots.filter((w) => w.id !== spot.id && !w.methods.includes('road-cruise') && w.parking);
  const options = route.options.map((o) => {
    if (o.mode !== 'cruise' || !o.path?.length) return o;
    const at = (p) => {
      let best = { i: 0, m: Infinity };
      o.path.forEach(([lat, lng], i) => { const m = kmBetween({ lat, lng }, p) * 1000; if (m < best.m) best = { i, m }; });
      return best;
    };
    const lats = o.path.map((q) => q[0]);
    const lngs = o.path.map((q) => q[1]);
    const [south, north, west, east] = [Math.min(...lats) - BOX, Math.max(...lats) + BOX, Math.min(...lngs) - BOX, Math.max(...lngs) + BOX];
    const added = [];
    for (const w of walks) {
      const { lat, lng } = w.parking;
      if (lat < south || lat > north || lng < west || lng > east) continue;
      const near = at(w.parking);
      if (near.m > WALK_STOP_M) continue;
      const off = near.m < 60 ? 'beside the road' : `${Math.round(near.m / 10) * 10} m off the route`;
      added.push({
        kind: 'walk', walkId: w.id, i: near.i, at: o.path[near.i],
        title: `Walk: ${w.name}`,
        text: `Park at ${w.parking.name} (${off}) and walk the track. Check the walk's own page for its route and parking notes.`
      });
    }
    if (!added.length) return o;
    const old = (o.stops || []).map((st) => ({ ...st, i: at({ lat: st.at[0], lng: st.at[1] }).i }));
    const stops = [...old, ...added].sort((a, b) => a.i - b.i).map(({ i, ...st }, k) => ({ ...st, n: k + 1 }));
    return { ...o, stops };
  });
  return { ...route, options };
}
