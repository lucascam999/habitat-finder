// Best times chart on Today (Lucas, 24 Dec 2026, sketched on a screenshot
// under the night's verdict; 26 Dec: one line across nearly the whole day, day
// and night together): the score as one line, what is behind it at any time,
// and which species are out when.
import { bestStretch, clockText, runs, spanText, STEP } from './scoring/times.js';
import { metricValue, TIMES, vetoText } from './planner.js';
import { DAY_GROUP } from './scoring/day.js';

const W = 340;
const H = 150;
const PAD = { left: 24, right: 8, top: 12, bottom: 18 };
const MAX_SPECIES = 10;
const FEW_RECORDS = 30;

const SVG = 'http://www.w3.org/2000/svg';
function make(node, attrs, kids) {
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of kids) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const el = (tag, attrs = {}, ...kids) => make(document.createElement(tag), attrs, kids);
const svg = (tag, attrs = {}, ...kids) => make(document.createElementNS(SVG, tag), attrs, kids);

/** A smooth line through the points that never overshoots them (monotone cubic). */
export function smoothPath(pts) {
  if (pts.length < 2) return '';
  const d = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (p[0] - pts[i][0]));
  const m = pts.map((_, i) => (i === 0 ? d[0] : i === pts.length - 1 ? d.at(-1) : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  const n = (x) => x.toFixed(1);
  return `M${n(pts[0][0])} ${n(pts[0][1])}${pts.slice(1).map((p, i) => {
    const a = pts[i];
    const t = (p[0] - a[0]) / 3;
    return `C${n(a[0] + t)} ${n(a[1] + m[i] * t)} ${n(p[0] - t)} ${n(p[1] - m[i + 1] * t)} ${n(p[0])} ${n(p[1])}`;
  }).join('')}`;
}

/** Top of the scale: the first round number with room above the peak. */
export const scaleTop = (v) => [0.02, 0.04, 0.1, 0.2, 0.4, 0.6, 0.8, 1].find((x) => v <= x * 0.96) ?? 1;

/** Season tonight in words, from the species' own curve (judgement call on the cuts). */
export const seasonWord = (s) => (s >= 0.8 ? 'peak season' : s >= 0.5 ? 'in season' : s >= 0.25 ? 'quiet season' : 'off season');

/** Values for what is being charted: 0 over a safety limit, and `calm` without it. */
export function series(points, metric, valueOf) {
  return points.map((p) => {
    const group = metric === 'day' ? DAY_GROUP : TIMES.includes(metric) ? null : p.groupVetoes[metric] ? metric : Object.keys(p.score.groups).find((g) => p.score.groups[g].species.some((s) => s.speciesId === metric));
    const vetoes = p.groupVetoes[group] ?? p.vetoes;
    const v = valueOf(p.score, p);
    return { min: p.min, value: vetoes.length ? 0 : v.value, calm: v.value, label: v.label, vetoes, point: p };
  });
}

/**
 * Headline and the line under it. On a night over a safety limit it leads with
 * that, never with a time to go.
 */
export function headline(rows, { nightUnsafe = false, floor = 0, when = 'tonight' } = {}) {
  const unsafe = runs(rows, (r) => r.vetoes.length > 0);
  const best = bestStretch(rows, floor);
  const worst = [...new Map(rows.flatMap((r) => r.vetoes).sort((a, b) => a.value - b.value).map((v) => [v.id, v])).values()].map(vetoText).join(', ');
  const spans = unsafe.map(spanText).join(' and ');
  if (!best) {
    if (!unsafe.length) return { title: `Nothing likely ${when}`, line: `No time ${when === 'tonight' ? 'this evening' : 'today'} gives a real chance.`, best };
    return { title: `No safe time ${when}`, line: `Over a safety limit ${spans}: ${worst}. The dashed line is the score if it eases.`, best };
  }
  if (unsafe.length && nightUnsafe) return { title: `Not safe ${spans}`, line: `${worst[0].toUpperCase()}${worst.slice(1)}. The dashed line is the score if it eases. Forecasts shift, so check warnings before trusting the calmer hours.`, best };
  const peak = best.flat ? `Much the same all ${when === 'tonight' ? 'evening' : 'day'}` : `Best ${spanText(best)}`;
  const after = rows.filter((r) => r.min >= best.to);
  const low = after.reduce((a, r) => (!a || r.calm < a.calm ? r : a), null);
  const line = unsafe.length ? `Not safe ${spans}: ${worst}.` : best.flat || !low ? `Peaks at ${best.peak.label}.` : `Peaks at ${best.peak.label}, down to ${low.label} by ${clockText(low.min)}.`;
  return { title: peak, line, best };
}

/**
 * Headline when day and night are both on the chart: the better outing still
 * ahead leads, and the line under it gives the best hours of each.
 * @param {{part: 'day'|'night', rows: object[], floor: number, unsafe: boolean}[]} outings
 */
export function bothHeadline(rows, outings, nowMin = null) {
  const list = outings.map((o) => ({ ...o, best: o.unsafe ? null : bestStretch(o.rows, o.floor) }));
  const good = list.filter((o) => o.best);
  const bests = good.map((o) => o.best);
  if (!good.length) return { ...headline(rows, { nightUnsafe: true, when: 'today' }), bests };
  const ahead = good.filter((o) => nowMin === null || o.best.to > nowMin);
  const lead = (ahead.length ? ahead : good).reduce((a, b) => (b.best.peak.value > a.best.peak.value ? b : a));
  const word = { day: 'By day', night: 'After dark' };
  const line = list.map((o) => (o.best ? `${word[o.part]}: ${spanText(o.best)}, ${o.best.peak.label}/10.` : `${word[o.part]}: ${o.unsafe ? 'not safe' : 'nothing likely'}.`)).join(' ');
  const over = runs(rows, (r) => r.vetoes.length > 0);
  return { title: `Best ${spanText(lead.best)}`, line: over.length ? `${line} Over a safety limit ${over.map(spanText).join(' and ')}.` : line, best: lead.best, bests };
}

function weatherText(w) {
  const rain = w.rainDuring === null ? null : w.rainDuring >= 0.1 ? `rain ${w.rainDuring} mm/h` : 'dry';
  return [w.tempWindow !== null && `${Math.round(w.tempWindow)}\u00b0`, w.rhWindow !== null && `${Math.round(w.rhWindow)}% humid`, w.gustMax !== null && `gusts ${Math.round(w.gustMax)} km/h`, rain, w.dayPart > 0 && w.dayPart < 1 && w.cloudWindow !== null ? `${Math.round(w.cloudWindow)}% cloud` : null, w.thunder ? 'storms' : null].filter(Boolean).join(', ');
}

/** The species that carry the score at one time, best first. */
function leaders(point, metric, siteFor, name, chase) {
  const all = Object.entries(point.score.groups).flatMap(([g, x]) => x.species.map((s) => ({ ...s, g })));
  if (TIMES.includes(metric)) return siteFor(point.score, metric).top.filter((t) => t.today >= 0.005).map((t) => `${name(t.speciesId)} ${pct(t.today)}`);
  return all.filter((s) => (chase ? chase.test(s.speciesId) : s.g === metric || s.speciesId === metric) && s.today >= 0.005).sort((a, b) => b.today - a.today).slice(0, 3).map((s) => `${name(s.speciesId)} ${pct(s.today)}`);
}
const pct = (p) => `${p < 0.01 ? '<1' : Math.round(p * 100)}%`;

/**
 * @param {object} o
 * @param {{sunrise: number, sunset: number, points: object[]}} o.evening  scorer.eveningAt()
 * @param {string} o.place
 * @param {'day'|'night'|'all'} o.time  the Day / Night / All choice
 * @param {string} o.metric   that choice, a group or a species id, from the filter
 * @param {{value: (score) => {value: number, label: string}, test: (id: string) => boolean}|null} o.chase  a kind of animal charted day and night, in place of metric
 * @param {boolean} o.choose  show the buttons that chart one group
 * @param {(score, time) => object} o.siteFor  site score of a score at this spot
 * @param {(id: string) => string} o.name
 * @param {Map<string, object>} o.profiles
 * @param {string[]} o.targets
 * @param {(id: string) => Node|null} o.mark
 * @param {number|null} o.nowMin  minutes after the day's midnight, for the "now" line
 * @param {{day?: boolean, night?: boolean}} o.unsafe  outings whose own score is 0 on a safety limit
 * @param {object} o.state  { metric, at, open } kept across redraws
 */
export function bestTimesCard({ evening, place, time = 'night', metric: asked, chase = null, choose, siteFor, name, profiles, targets = [], mark = () => null, nowMin = null, unsafe: over = {}, state = {} }) {
  if (!evening) return null;
  const { points, sunset } = evening;
  const from = points[0].min;
  const to = points.at(-1).min + STEP;
  const x = (min) => PAD.left + ((min - from) / (to - from)) * (W - PAD.left - PAD.right);
  const card = el('section', { class: 'card bt', 'data-best-times': '', 'aria-label': 'Best times today' });
  const has = (g) => points.some((p) => p.score.groups[g]);
  const when = time === 'night' ? 'tonight' : 'today';
  const byDay = has(DAY_GROUP);
  const byNight = ['snakes', 'geckos', 'frogs'].some(has);
  const choices = choose ? [[time, { all: 'All', day: 'All day', night: 'All night' }[time]], ...(byDay && byNight ? [['day', 'Day reptiles']] : []), ...[['snakes', byDay ? 'Night snakes' : 'Snakes'], ['geckos', 'Geckos'], ['frogs', 'Frogs']].filter(([k]) => has(k))] : [];
  // The site score with nothing active: its place part, the same at any hour.
  const idle = (score) => ({ ...score, groups: Object.fromEntries(Object.entries(score.groups).map(([g, v]) => [g, { ...v, species: v.species.map((s) => ({ ...s, today: 0 })) }])) });
  const inPart = (part) => points.filter((p) => (part === 'day' ? p.score.groups[DAY_GROUP] : Object.keys(p.score.groups).some((g) => g !== DAY_GROUP)));

  function draw() {
    const metric = choices.some(([k]) => k === state.metric) ? state.metric : asked;
    const value = (m) => (score) => (chase ? chase.value(score) : metricValue({ score }, m, (_, t) => siteFor(score, t)));
    // One group is charted over its own hours only; the axis stays the same.
    const own = metric === 'all' || chase ? points : TIMES.includes(metric) ? inPart(metric) : points.filter((p) => p.score.groups[metric] || p.active.has(metric));
    const rows = series(own.length > 2 ? own : points, metric, value(metric));
    const floorOf = (part) => { const p = inPart(part)[0]; return p ? siteFor(idle(p.score), part).value : 0; };
    const both = metric === 'all' && byDay && byNight;
    const dayMetric = metric === 'day' || metric === DAY_GROUP || points.every((p) => !p.score.groups.snakes && !p.score.groups.frogs && !p.score.groups.geckos);
    const nightUnsafe = both ? over.day && over.night : dayMetric ? over.day : over.night;
    const head = both
      ? bothHeadline(rows, ['day', 'night'].map((part) => ({ part, rows: series(inPart(part), part, value(part)), floor: floorOf(part), unsafe: Boolean(over[part]) })), nowMin)
      : headline(rows, { nightUnsafe, floor: TIMES.includes(metric) ? floorOf(dayMetric ? 'day' : 'night') : 0, when });
    const marks = nightUnsafe ? [] : (head.bests ?? [head.best]).filter((b) => b && !b.flat);
    const top = scaleTop(Math.max(...rows.map((r) => r.calm)));
    const y = (v) => PAD.top + (1 - v / top) * (H - PAD.top - PAD.bottom);
    const base = y(0);
    const tick = (v) => (TIMES.includes(metric) ? String(Math.round(v * 100) / 10) : `${Math.round(v * 100)}%`);
    const xy = (r) => [x(r.min + STEP / 2), y(r.calm)];
    // Solid where it is safe to be out, dashed where a limit is crossed.
    const pieces = [];
    for (const r of rows) {
      const bad = r.vetoes.length > 0;
      const last = pieces.at(-1);
      if (last && last.bad === bad && last.rows.at(-1).min + STEP === r.min) last.rows.push(r);
      else pieces.push({ bad, rows: [r] });
    }
    // The dashed line reaches to its neighbours, so no solid line starts inside an unsafe hour.
    const beside = (r) => (r ? [r] : []);
    const lines = pieces.flatMap((p) => {
      const first = rows.indexOf(p.rows[0]);
      const pts = (p.bad ? [...beside(rows[first - 1]), ...p.rows, ...beside(rows[first + p.rows.length])] : p.rows).map(xy);
      if (pts.length < 2) return [];
      const d = smoothPath(pts);
      return [
        p.bad ? null : svg('path', { class: 'bt-area', d: `${d}L${pts.at(-1)[0].toFixed(1)} ${base}L${pts[0][0].toFixed(1)} ${base}Z` }),
        svg('path', { class: p.bad ? 'bt-line bt-calm' : 'bt-line', d })
      ];
    });
    const unsafe = runs(rows, (r) => r.vetoes.length > 0);
    const hours = [];
    const long = to - from > 10 * 60;
    for (let h = Math.ceil(from / 60); h * 60 < to; h++) if (!long || h % 3 === 0) hours.push(h);
    const cursor = svg('line', { class: 'bt-cursor', y1: PAD.top, y2: base });
    const dot = svg('circle', { class: 'bt-dot', r: 4.5 });
    // Near the edge or just before now, the sunset label sits left of its line; now's label keeps clear of it.
    const gap = nowMin === null ? Infinity : x(nowMin) - x(sunset);
    const sunLeft = x(sunset) > W - 60 || (gap >= 0 && gap < 50);
    const nowAnchor = Math.abs(gap) >= 50 ? 'middle' : gap >= 0 ? 'start' : 'end';
    const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bt-svg', 'aria-hidden': 'true' },
      ...[0, top / 2, top].flatMap((v) => [svg('line', { class: 'bt-grid', x1: PAD.left, x2: W - PAD.right, y1: y(v), y2: y(v) }), svg('text', { class: 'bt-tick', x: PAD.left - 4, y: y(v) + 3, 'text-anchor': 'end' }, tick(v))]),
      ...unsafe.map((u) => svg('rect', { class: 'bt-unsafe', x: x(u.from), y: PAD.top, width: x(u.to) - x(u.from), height: base - PAD.top })),
      long ? svg('rect', { class: 'bt-dark', x: x(sunset), y: PAD.top, width: x(to) - x(sunset), height: base - PAD.top }) : null,
      ...marks.map((b) => svg('rect', { class: 'bt-best', x: x(b.from), y: PAD.top, width: x(b.to) - x(b.from), height: base - PAD.top })),
      ...hours.map((h) => svg('text', { class: 'bt-tick', x: x(h * 60), y: H - 5, 'text-anchor': 'middle' }, long ? clockText(h * 60).replace('midnight', '12am') : h === 24 ? '12' : clockText(h * 60).replace(/m$/, '').replace(/[ap]$/, ''))),
      svg('line', { class: 'bt-sun', x1: x(sunset), x2: x(sunset), y1: PAD.top, y2: base }),
      svg('text', { class: 'bt-tick', x: x(sunset) + (sunLeft ? -3 : 3), y: PAD.top - 3, 'text-anchor': sunLeft ? 'end' : 'start' }, 'sunset'),
      ...lines,
      nowMin !== null && nowMin > from && nowMin < to ? svg('g', { class: 'bt-now' }, svg('line', { x1: x(nowMin), x2: x(nowMin), y1: PAD.top, y2: base }), svg('text', { class: 'bt-tick', x: x(nowMin), y: PAD.top - 3, 'text-anchor': nowAnchor }, 'now')) : null,
      cursor, dot);

    const read = el('div', { class: 'bt-read', 'data-bt-read': '', 'aria-live': 'polite' });
    // A real slider over the plot: drag, tap or arrow keys, no scripted touch handling.
    const slider = el('input', { type: 'range', class: 'bt-slide', min: 0, max: rows.length - 1, step: 1, 'aria-label': 'Time of day' });
    const peak = head.best?.peak ?? rows.reduce((a, r) => (r.calm > a.calm ? r : a));
    const start = rows.findIndex((r) => r.min === (state.at ?? peak.min));
    slider.value = String(start < 0 ? rows.indexOf(peak) : start);
    const show = () => {
      const r = rows[Number(slider.value)];
      const [cx, cy] = xy(r);
      cursor.setAttribute('x1', cx);
      cursor.setAttribute('x2', cx);
      dot.setAttribute('cx', cx);
      dot.setAttribute('cy', cy);
      const bad = r.vetoes.length > 0;
      const who = leaders(r.point, metric, siteFor, name, chase);
      const score = TIMES.includes(metric) ? `${r.label}/10` : r.label;
      slider.setAttribute('aria-valuetext', `${clockText(r.min)}, ${bad ? `not safe, ${score} if it eases` : score}`);
      read.replaceChildren(
        el('div', { class: 'bt-now-row' }, el('b', {}, clockText(r.min)), bad ? el('span', { class: 'bt-bad' }, `Not safe: ${r.vetoes.map(vetoText).join(', ')}. ${score} if it eases`) : el('b', { class: 'bt-val' }, score)),
        el('div', { class: 'meta' }, weatherText(r.point.inputs)),
        el('div', { class: 'meta' }, who.length ? `${TIMES.includes(metric) ? 'Lifting the score most' : 'Most likely'}: ${who.join(', ')}` : 'Nothing likely at this time'));
    };
    slider.addEventListener('input', () => { state.at = rows[Number(slider.value)].min; show(); });
    show();

    const chips = choices.length > 1 ? el('div', { class: 'plan-chips bt-chips', role: 'group', 'aria-label': 'What to chart' }, ...choices.map(([k, label]) => {
      const b = el('button', { type: 'button', 'aria-pressed': String(k === metric), 'data-bt-metric': k }, label);
      b.addEventListener('click', () => { state.metric = k; delete state.at; draw(); });
      return b;
    })) : null;

    const table = el('details', { class: 'bt-more', 'data-bt-species': '' }, el('summary', {}, 'Which species are out, and when'), speciesRows(metric));
    table.open = state.open ?? false;
    table.addEventListener('toggle', () => { state.open = table.open; });
    card.replaceChildren(
      el('div', { class: 'bt-head' }, el('span', { class: 'meta' }, `Best times at ${place.replace(/\s*\(.*\)$/, '')}`), el('b', { 'data-bt-title': '', class: /safe/i.test(head.title) ? 'bt-warn' : null }, head.title), el('span', { class: 'meta' }, head.line)),
      ...(chips ? [chips] : []),
      el('div', { class: 'bt-plot' }, chart, slider),
      read, table);

  }

  /** One row per species: a strip of the evening, darker = more active, with its best time and season. */
  function speciesRows(metric) {
    const list = [];
    const all = new Map(points.flatMap((p) => Object.entries(p.score.groups).flatMap(([g, x]) => x.species.map((q) => [q.speciesId, { q, g }]))));
    for (const [id, { q, g }] of all) {
      if (chase ? !chase.test(id) : !TIMES.includes(metric) && metric !== g && metric !== id) continue;
      if ((metric === 'day' && g !== DAY_GROUP) || (metric === 'night' && g === DAY_GROUP)) continue;
      const run = points.map((p) => ({ min: p.min, value: p.active.get(id) ?? 0, chance: p.score.groups[g]?.species.find((o) => o.speciesId === id)?.today ?? 0 }));
      const rec = profiles.get(id)?.records;
      list.push({ id, season: q.season, run, best: bestStretch(run), chance: Math.max(...run.map((o) => o.chance)), target: targets.includes(id), few: ((g === DAY_GROUP ? rec?.timed : rec?.evening) ?? 0) < FEW_RECORDS });
    }
    list.sort((a, b) => b.target - a.target || b.chance - a.chance);
    const row = (r) => el('li', { 'data-bt-row': r.id },
      el('div', { class: 'bt-sp' }, el('span', {}, mark(r.id), name(r.id)), el('small', {}, `${r.best ? (r.best.flat ? `all ${when === 'tonight' ? 'evening' : 'day'}` : spanText(r.best)) : `not ${when}`}${r.few ? '*' : ''}, ${seasonWord(r.season)}`)),
      el('div', { class: 'bt-strip', 'aria-hidden': 'true' }, ...r.run.map((p) => el('i', { style: `opacity:${(0.08 + 0.92 * Math.sqrt(p.value)).toFixed(2)}` }))));
    const ends = el('div', { class: 'bt-ends' }, el('span', {}, clockText(from)), el('span', {}, `darker = more active ${when}`), el('span', {}, clockText(to)));
    const rest = list.slice(MAX_SPECIES);
    return el('div', {},
      ends, el('ul', { class: 'bt-list' }, ...list.slice(0, MAX_SPECIES).map(row)),
      rest.length ? el('details', { class: 'bt-more' }, el('summary', {}, `${rest.length} more species`), el('ul', { class: 'bt-list' }, ...rest.map(row))) : null,
      el('p', { class: 'meta bt-note' }, 'An estimate for a 2-hour search at each time.'),
      list.some((r) => r.few) ? el('p', { class: 'meta bt-note' }, `* Under ${FEW_RECORDS} timed records, so the time leans on similar species.`) : null);
  }

  draw();
  return card;
}
