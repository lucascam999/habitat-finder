// Planner (Lucas, 20 Dec): the next 7 nights from the forecast, scored by the
// same engine as Tonight. Pure functions here; drawing lives in main.js.
// Layout chosen 20 Dec: a day strip on top with the best outings underneath.

const GROUPS = ['snakes', 'frogs', 'geckos', 'dusk'];

const anyOf = (ps) => 1 - ps.reduce((m, p) => m * (1 - p), 1);

/**
 * Value of one spot-night for what is being chased.
 * @param {object} row  { spot, date, score }
 * @param {string} metric  'all' | a group id | a species id
 * @param {(row) => object} siteFor  site score for the row
 * @returns {{ value: number, label: string }}  value 0 to 1, label for display
 */
export function metricValue(row, metric, siteFor) {
  if (metric === 'all') {
    const s = siteFor(row);
    return { value: s.value, label: s.ten.toFixed(1) };
  }
  if (GROUPS.includes(metric)) {
    const p = row.score.groups[metric]?.today ?? 0;
    return { value: p, label: `${Math.round(p * 100)}%` };
  }
  const ps = Object.values(row.score.groups).flatMap((g) => g.species).filter((s) => s.speciesId === metric).map((s) => s.today);
  const p = anyOf(ps);
  return { value: p, label: `${Math.round(p * 100)}%` };
}

/**
 * One entry per date: every spot ranked for that night, best first.
 * @returns {{ date: string, ranked: {row, value, label}[], best: object|null }[]}
 */
export function planDays(rows, dates, metric, siteFor) {
  return dates.map((date) => {
    const ranked = rows
      .filter((r) => r.date === date)
      .map((row) => ({ row, ...metricValue(row, metric, siteFor) }))
      .filter((x) => x.value > 0)
      .sort((a, b) => b.value - a.value);
    return { date, ranked, best: ranked[0] || null };
  });
}

/** The best `n` nights, one spot each, best first. */
export function bestOutings(days, n = 3) {
  return days
    .filter((d) => d.best)
    .sort((a, b) => b.best.value - a.best.value)
    .slice(0, n);
}

/** Night window text for what is being chased. */
export function windowText(metric) {
  return metric === 'dusk' ? 'around sunset' : '8 to 11pm';
}

/** Short weather line for a night, from nightInputs (frogs window). */
export function weatherLine(w) {
  if (!w) return 'No forecast';
  const bits = [];
  if (w.tempWindow != null) bits.push(`${Math.round(w.tempWindow)} C`);
  if (w.rhWindow != null && w.rhWindow >= 80) bits.push('humid');
  if (w.rainDuring != null && w.rainDuring >= 0.5) bits.push(`rain ${w.rainDuring} mm/h`);
  if (w.rain72 != null && w.rain72 >= 5) bits.push(`${Math.round(w.rain72)} mm in 3 days`);
  if (w.gustMax != null && w.gustMax >= 40) bits.push(`gusts ${Math.round(w.gustMax)} km/h`);
  return bits.join(', ');
}

/** Day label like "Wed 23". */
export function dayLabel(date, today) {
  if (date === today) return { day: 'Tonight', num: '' };
  const d = new Date(`${date}T12:00:00Z`);
  return { day: d.toLocaleDateString('en-AU', { weekday: 'short', timeZone: 'UTC' }), num: String(d.getUTCDate()) };
}
