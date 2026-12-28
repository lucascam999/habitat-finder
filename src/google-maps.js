// Links that open Google Maps (the app on a phone, the website otherwise).
// Links only: no Google data is read, copied or kept. How they are written:
// https://developers.google.com/maps/documentation/urls/get-started
import { optionBounds } from './route-lines.js';

const at = (lat, lng) => `${Number(lat.toFixed(5))},${Number(lng.toFixed(5))}`;

/** Driving directions to a parking point, from wherever the phone is. */
export const directionsUrl = (p) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=driving`;

/** A pin on one exact point. */
export const pinUrl = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${at(lat, lng)}`;

// Google leaves walking tracks off the map further out than this (looked at 28 Dec 2026).
const TRACKS_SHOW = 15;
const ROADS_SHOW = 11; // a drive: its roads are drawn from much further out
const CLOSEST = 17;
const SCREEN = [340, 480]; // the part of a phone's map with nothing over it

/**
 * Google's own map of the ground a route covers, close enough to show its tracks.
 * Never a name search or walking directions: Google may not know the name, and
 * its directions leave the track for a main road where it is missing one.
 * A route too long to fit is centred on the middle of its own line.
 */
export function routeMapUrl(o) {
  const box = optionBounds(o);
  if (!box) return null;
  const [[s, w], [n, e]] = box;
  let [lat, lng] = [(s + n) / 2, (w + e) / 2];
  const perDegree = 256 / 360; // screen dots per degree of longitude at zoom 0
  const wide = Math.max(e - w, 1e-5) * perDegree;
  const high = (Math.max(n - s, 1e-5) * perDegree) / Math.cos((lat * Math.PI) / 180);
  const fits = Math.floor(Math.log2(Math.min(SCREEN[0] / wide, SCREEN[1] / high)));
  const furthest = o.mode === 'cruise' ? ROADS_SHOW : TRACKS_SHOW;
  if (fits < furthest && o.path?.length) [lat, lng] = o.path[Math.floor(o.path.length / 2)];
  const zoom = Math.min(CLOSEST, Math.max(furthest, fits));
  return `https://www.google.com/maps/@?api=1&map_action=map&center=${at(lat, lng)}&zoom=${zoom}`;
}
