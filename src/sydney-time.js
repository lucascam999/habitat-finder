// Local time helpers for walk logs. The app's spots are all on Sydney time, so
// a phone set to another zone still shows the night as it was out there.
export const TZ = 'Australia/Sydney';
/** Nobody starts a herp night before 5am: earlier times belong to the evening before. */
export const NIGHT_ENDS = 5;

// ---- Times ----------------------------------------------------------------

function parts(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: Number(p.hour), utc: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) };
}
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** A local date and "HH:MM" as an ISO time. */
export function localIso(date, time, tz = TZ) {
  const want = Date.parse(`${date}T${time}:00Z`);
  let ms = want;
  for (let i = 0; i < 2; i++) ms = want - (parts(ms, tz).utc - Math.floor(ms / 1000) * 1000);
  return new Date(ms).toISOString();
}
/** Local "HH:MM" of an ISO time. */
export const localTime = (iso, tz = TZ) => parts(Date.parse(iso), tz).time;
/** The evening a time belongs to: 12:30am on the 24th is the night of the 23rd. */
export function nightDate(iso, tz = TZ) {
  const p = parts(Date.parse(iso), tz);
  return p.hour < NIGHT_ENDS ? addDays(p.date, -1) : p.date;
}
/** "9:05pm" */
export function clockText(iso, tz = TZ) {
  const [h, m] = localTime(iso, tz).split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
}
/** "9pm" for an hour of the day, counting past midnight (25 is 1am). */
export const hourText = (h) => `${(h % 12) || 12}${h % 24 < 12 ? 'am' : 'pm'}`;

/** A plain date for reading: "2026-12-20" as "20 Dec". */
export const dayText = (date) => new Date(`${String(date).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
