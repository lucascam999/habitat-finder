// The search window is 8 to 11pm where the spot is. Every forecast is asked for
// in Sydney time (forecast.js), so one for a place on another clock is relabelled
// with that clock's hours before it is scored: 8pm in Perth is 11pm in Sydney in
// summer. Pure functions, no DOM.
import { offset } from '../states.js';

const shift = (iso, min) => (iso ? new Date(Date.parse(`${iso}:00Z`) + min * 60000).toISOString().slice(0, 16) : iso);
const done = new WeakMap(); // forecast -> itself in a zone
const lists = new WeakMap(); // places share one list of hours, so it is relabelled once

function relabel(times, min) {
  if (!lists.has(times)) lists.set(times, new Map());
  const kept = lists.get(times);
  if (!kept.has(min)) kept.set(min, times.map((t) => shift(t, min)));
  return kept.get(min);
}

/** Whole hours from Sydney's clock to `timeZone`'s in the middle of a forecast; a half hour left over stays (states.js clockNote says so). */
export function hoursOff(om, timeZone) {
  if (timeZone === 'Australia/Sydney') return 0;
  const at = new Date(`${om.daily.time[Math.floor(om.daily.time.length / 2)]}T10:00:00Z`);
  return Math.trunc((offset(timeZone, at) - offset('Australia/Sydney', at)) / 3600000);
}

/**
 * The same forecast on the clock of `timeZone`. A last day whose evening the
 * forecast does not reach is dropped, so it is never scored on part of a night.
 */
export function onLocalClock(om, timeZone) {
  if (!om) return om;
  if (!done.has(om)) done.set(om, new Map());
  const zones = done.get(om);
  if (!zones.has(timeZone)) zones.set(timeZone, make(om, hoursOff(om, timeZone) * 60));
  return zones.get(timeZone);
}

function make(om, min) {
  if (!min) return om;
  const time = relabel(om.hourly.time, min);
  const days = om.daily.time.length - (time.at(-1) < `${om.daily.time.at(-1)}T22:00` ? 1 : 0);
  const daily = Object.fromEntries(Object.entries(om.daily).map(([k, v]) => [k, Array.isArray(v) ? v.slice(0, days) : v]));
  return { ...om, utc_offset_seconds: (om.utc_offset_seconds ?? 0) + min * 60, hourly: { ...om.hourly, time }, daily: { ...daily, sunset: daily.sunset.map((t) => shift(t, min)) } };
}
