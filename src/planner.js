// Planner (Lucas, 20 Dec): the next 7 days from the forecast, scored by the
// same engine as Today. Pure functions here; drawing lives in main.js.
// Layout chosen 20 Dec: a day strip on top with the best outings underneath.

import { hundred } from './scoring/scale.js';
import { siteRank } from './scoring/site.js';
import { goFor, siteGo } from './scoring/go.js';
import { findChance } from './scoring/model.js';
import { pct } from './scoring/view.js';
import { DAY_GROUP, partsOf, partVetoes } from './scoring/day.js';
import { spanText } from './scoring/clock-text.js';
import { kindOf } from './animals.js';

/** Things to chase that are scored out of 10, not as a chance. */
export const TIMES = ['all', 'day', 'night'];

const anyOf = (ps) => 1 - ps.reduce((m, p) => m * (1 - p), 1);

/**
 * Value of one spot-night for what is being chased.
 * @param {object} row  { spot, date, score }
 * @param {string} metric  'all' | 'day' | 'night' | a kind of animal (animals.js) | a species id
 * @param {(row, time) => object} siteFor  site score for the row and Day / Night / All
 * @param {(row, metric) => object|null} kindFor  kindChance() for the row, on the outings it covers
 * @returns {{ value: number, label: string }}  value 0 to 1, label for display
 */
export function metricValue(row, metric, siteFor, kindFor) {
  if (TIMES.includes(metric)) {
    const s = siteFor(row, metric);
    return { value: siteRank(s), label: String(hundred(s.ten)), go: siteGo(s), part: s.part };
  }
  if (kindOf(metric)) {
    const k = kindFor(row, metric);
    return k ? { value: k.chance, label: `${pct(k.chance)}%`, go: goFor(k.chance, { ...k.who, spotBest: k.best }, row.score.night), part: k.part } : { value: 0, label: '0%' };
  }
  const ps = Object.values(row.score.groups).flatMap((g) => g.species).filter((s) => s.speciesId === metric).map((s) => s.today);
  const p = anyOf(ps);
  const best = anyOf(Object.values(row.score.groups).flatMap((g) => g.species).filter((s) => s.speciesId === metric).map((s) => s.bestDay));
  return { value: p, label: `${pct(p)}%`, go: goFor(p, { speciesId: metric, spotBest: best }, row.score.night) };
}

/**
 * The same night as if no safety veto applied (gusts, storm, heavy rain).
 * Lets the Planner say "if the wind drops, this is what it would be": vetoes
 * days ahead rest on forecasts that often change.
 */
export function withoutVeto(score) {
  const hit = score.vetoes?.length || Object.values(score.groups).some((g) => g.conditions?.vetoes?.length);
  if (!hit) return score;
  const groups = {};
  for (const [id, g] of Object.entries(score.groups)) {
    const species = g.species.map((s) => ({ ...s, today: findChance(s.presence, s.p2, s.season * s.weather, score.hours) }));
    groups[id] = { ...g, species, today: anyOf(species.map((s) => s.today)), expected: species.reduce((a, s) => a + s.today, 0) };
  }
  const night = ['frogs', 'snakes', 'geckos'].filter((id) => groups[id]).flatMap((id) => groups[id].species);
  return { ...score, groups, vetoes: [], dayVetoes: [], today: anyOf(night.map((s) => s.today)), expected: night.reduce((a, s) => a + s.today, 0) };
}

/** The safety limits that zero what is being chased: a group, a species, or (neither) the night. */
export function vetoesFor(score, { group, speciesId, part = 'night' } = {}) {
  if (speciesId) return Object.values(score.groups).filter((g) => g.species.some((s) => s.speciesId === speciesId)).flatMap((g) => g.conditions?.vetoes ?? []);
  return (group ? score.groups[group]?.conditions?.vetoes : partVetoes(score, part)) ?? [];
}

/** A tripped safety limit in a few words, with the forecast figure. */
export function vetoText(v) {
  if (/gust/i.test(v.id) && Number.isFinite(v.value)) return `gusts to ${Math.round(v.value)} km/h`;
  if (/storm/i.test(v.id)) return 'storms likely';
  if (/flood/i.test(v.id) && Number.isFinite(v.value)) return `${Math.round(v.value)} mm of rain in an hour`;
  if (/heat/i.test(v.id) && Number.isFinite(v.value)) return `${Math.round(v.value)} degrees`;
  return v.label.toLowerCase();
}

/**
 * One entry per date: every spot ranked for that night, best first. `time` is
 * the Day / Night / All the metric is ranked on, for the safety limits named.
 * @returns {{ date: string, ranked: {row, value, label}[], best: object|null }[]}
 */
export function planDays(rows, dates, metric, siteFor, kindFor, time = 'all') {
  return dates.map((date) => {
    const night = rows.filter((r) => r.date === date);
    const ranked = night
      .map((row) => ({ row, ...metricValue(row, metric, siteFor, kindFor) }))
      .filter((x) => x.value > 0)
      .sort((a, b) => b.value - a.value);
    // A vetoed night scores 0. Keep what it would be if the forecast eases,
    // greyed, so a windy forecast days out does not hide a good night.
    const vetoes = [...new Map(night.flatMap((r) => (metric === 'all' ? ['night'] : partsOf(time)).flatMap((part) => partVetoes(r.score, part))).map((v) => [v.id, v])).values()];
    const ifCalm = ranked.length || !vetoes.length ? [] : night
      .map((r) => ({ row: { ...r, score: withoutVeto(r.score) } }))
      .map((x) => ({ ...x, ...metricValue(x.row, metric, siteFor, kindFor) }))
      .filter((x) => x.value > 0)
      .sort((a, b) => b.value - a.value);
    return { date, ranked, best: ranked[0] || null, vetoes, ifCalm };
  });
}

/**
 * The best `n` days by their own rating (scoring/day-rating.js), each with the
 * best spot for the outing the rating is for.
 */
export function bestOutings(days, n = 3) {
  return days
    .filter((d) => d.best && d.rating)
    .map((d) => ({ ...d, best: d.ranked.find((x) => !x.part || x.part === d.rating.part) ?? d.best }))
    .sort((a, b) => b.rating.ten - a.rating.ten || b.best.value - a.best.value)
    .slice(0, n);
}

/** The best hours by day for a scored spot, eg "9am to 12pm". */
export function daySpan(score) {
  const w = score?.groups?.[DAY_GROUP]?.window;
  return w ? spanText({ from: w.startMin, to: w.endMin }) : 'by day';
}

/** Search hours for a day or a night out. */
export const windowText = (part, score = null) => (part === 'day' ? daySpan(score) : '8 to 11pm');

/** Gusts from here up are named on the day strip; the app's safety limit is the same number. */
const GUSTY = 40;
const RAIN_MM_H = 0.2; // matched rain reported at airports best (docs/research/forecast-check.md)
const PAST_MM = 5; // three days' rain worth a mention

/**
 * The day strip's few words: what the weather does while out, and rain already
 * on the ground, kept apart so a rainless night after rain never reads as wet.
 * @param {object|null} w  nightInputs for the hours out
 * @param {{ storm?: number }} o  storms likely (2) or possible (1) near some spots; a night they rule out says so itself
 * @returns {{ temp: string, word: string, past: string }}
 */
export function dayWords(w, { storm = 0 } = {}) {
  if (!w) return { temp: '', word: 'no forecast', past: '' };
  const wet = w.rainDuring != null && w.rainDuring >= RAIN_MM_H;
  const word = storm ? 'storm risk' : wet ? 'rain' : w.gustMax >= GUSTY ? 'gusty' : 'dry';
  return { temp: w.tempWindow != null ? `${Math.round(w.tempWindow)}\u00b0` : '', word, past: w.rain72 >= PAST_MM ? `${Math.round(w.rain72)} mm lately` : '' };
}

/** Weather for the hours out, in words that say what each number is. w: nightInputs. */
export function weatherLine(w, { day = false } = {}) {
  if (!w) return 'No forecast';
  const bits = [];
  const deg = (t) => `${Math.round(t)}\u00b0`;
  if (w.tempWindow != null) bits.push(`${deg(w.tempWindow)} ${day ? 'while out' : 'after dark'}${w.dayMax != null ? ` (${deg(w.dayMax)} at its hottest)` : ''}`);
  if (w.rainDuring != null) bits.push(w.rainDuring >= RAIN_MM_H ? `rain up to ${w.rainDuring} mm an hour` : 'dry while out');
  if (w.rain72 != null && w.rain72 >= PAST_MM) bits.push(`${Math.round(w.rain72)} mm in the 3 days before`);
  if (w.gustMax != null) bits.push(`gusts ${Math.round(w.gustMax)} km/h`);
  if (w.rhWindow != null && w.rhWindow >= 80) bits.push('humid');
  return bits.join(', ');
}

/** Day label like "Wed 23". */
export function dayLabel(date, today) {
  if (date === today) return { day: 'Today', num: '' };
  const d = new Date(`${date}T12:00:00Z`);
  return { day: d.toLocaleDateString('en-AU', { weekday: 'short', timeZone: 'UTC' }), num: String(d.getUTCDate()) };
}

/** How old a forecast is, in words. */
export function ageWords(ms) {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 50) return min < 2 ? 'just now' : `${min} minutes ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} hour${h === 1 ? '' : 's'} ago` : `${Math.round(h / 24)} days ago`;
}
