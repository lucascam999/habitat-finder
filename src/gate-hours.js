// Roads that can only be driven while a gate is open (openHoursOnly, such as
// West Head Rd): when to be out by, and whether a drive still fits today.
// Pure functions, no DOM.
import { CRUISE_KMH, cruiseOption } from './cruise.js';
import { stateOf } from './states.js';

/** Is daylight saving on in Sydney at this moment? */
export function sydneyDst(now = new Date()) {
  const name = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', timeZoneName: 'shortOffset' })
    .formatToParts(now).find((x) => x.type === 'timeZoneName')?.value || '';
  return name.includes('+11');
}

/** Minutes after midnight the car must be out by today, or null. */
export function outByMin(spot, access, now = new Date()) {
  const close = access?.hours?.[sydneyDst(now) ? 'daylightSaving' : 'standard']?.close;
  if (!spot.openHoursOnly || !close) return null;
  const [h, m] = close.split(':').map(Number);
  return h * 60 + m - (spot.openHoursOnly.outByMinutes || 0);
}

/** Minutes to drive the road once at cruising pace, there and back where it is the same way. */
export function driveMin(route) {
  const o = cruiseOption(route);
  return o ? (o.lengthKm * (o.return === 'same-way' ? 2 : 1) / CRUISE_KMH) * 60 : 0;
}

const localMin = (now, timeZone) => {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now).split(':').map(Number);
  return h * 60 + m;
};

/**
 * What is left of today for a road behind a gate, from the last half hour to
 * the time to be out by; null once one drive no longer fits.
 * @returns {{ startMin: number, endMin: number } | null}
 */
export function timeLeft(spot, access, route, now = new Date()) {
  const end = outByMin(spot, access, now);
  const at = localMin(now, stateOf(spot).timeZone);
  return end !== null && at + driveMin(route) <= end ? { startMin: Math.floor(at / 30) * 30, endMin: end } : null;
}
