// Great-night alert on the phone (Lucas, 29 Dec 2026), Android and iPhone app
// only. Each time the app has scored the days ahead, it leaves the phone one
// notice for the afternoon of every great night, and takes back those the
// forecast no longer calls great. Pure functions; main.js hands in the scores
// and native.js talks to the phone.
//
// Great means the same as on Plan: the night is rated Definitely go within the
// search distance of home, every animal counted. A night that is not advised
// for weather never gets that word (goLevel in scoring/go.js), so it never gets
// an alert. The phone can't check the forecast by itself, so the notice says
// how old its forecast is.
import { dayRating } from './scoring/day-rating.js';
import { GO_LEVELS } from './scoring/go.js';
import { clockText } from './sydney-time.js';

/** 3pm, about when the email goes. On the phone's own clock. */
export const ALERT_HOUR = 15;
/** Each date has its own number, so a new forecast replaces the notice instead of adding one. */
export const alertId = (date) => Number(date.replaceAll('-', ''));
const isAlert = (id) => id >= 20200101 && id <= 20991231;

const dayName = (iso) => new Intl.DateTimeFormat('en-AU', { weekday: 'short', timeZone: 'Australia/Sydney' }).format(new Date(iso));
const listOf = (names) => names.join(' and ');

/**
 * @param {object} o
 * @param {{ id: string, name: string, km: number }[]} o.spots  open spots with night animals, within the search distance
 * @param {string[]} o.dates  today first
 * @param {(spot, date) => ({ score: object, ten: number }|null)} o.scoreOf
 * @param {string|null} o.asOf  when the forecast was made
 * @returns {{ id: number, date: string, great: boolean|null, notice: object|null }[]}  great is null when too few spots have a score to say
 */
export function nightAlerts({ spots, dates, scoreOf, radiusKm, asOf, now = Date.now() }) {
  return dates.map((date) => {
    const rows = spots.map((spot) => ({ spot, km: spot.km, ...scoreOf(spot, date) })).filter((r) => r.score);
    const rating = spots.length && rows.length * 2 >= spots.length ? dayRating(rows, { part: 'night', within: radiusKm }) : null;
    const great = rating ? rating.go.level === GO_LEVELS.length - 1 && !rating.go.warn : null;
    const id = alertId(date);
    const [y, m, d] = date.split('-').map(Number);
    const at = new Date(y, m - 1, d, ALERT_HOUR);
    if (!great || at.getTime() <= now) return { id, date, great, notice: null };
    const best = rows.filter((r) => !r.score.night?.overallVetoed).sort((a, b) => b.ten - a.ten).slice(0, 2).map((r) => r.spot.name);
    const from = asOf ? ` Forecast from ${dayName(asOf)} ${clockText(asOf)}, so check it before you go.` : ' Check the forecast before you go.';
    const body = `Best spots: ${listOf(best)}.${from}`;
    return { id, date, great, notice: {
      id, body, largeBody: body,
      title: date === dates[0] ? 'Great night tonight' : 'Tonight looks like a great night',
      schedule: { at: at.toISOString(), allowWhileIdle: true }
    } };
  });
}

/**
 * Make the phone's notices match. A night that could not be rated keeps what it
 * has. One for a day that has passed goes too, so "tonight" is never old news.
 * @param {{ waiting: () => Promise<number[]>, set: (notices: object[]) => Promise, remove: (ids: number[]) => Promise }} phone
 */
export async function tellPhone(phone, nights) {
  const today = nights[0]?.id;
  const known = new Map(nights.map((n) => [n.id, n]));
  const gone = (await phone.waiting()).filter((id) => isAlert(id) && (id < today || known.get(id)?.great === false));
  if (gone.length) await phone.remove(gone);
  const notices = nights.map((n) => n.notice).filter(Boolean);
  if (notices.length) await phone.set(notices);
}
