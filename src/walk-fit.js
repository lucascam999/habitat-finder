// How close a night came to each species' ideal weather, for the night review
// (Lucas, 24 Dec 2026). Read off the same curves as the scores and the Intel
// chart, so the three always agree.
import { CLOUD, DAY_MAX, HUMIDITY, RAIN_NOW, TEMP, TEMP_DAY, WIND, rainAxis, shade, speciesConditions, strip, stripAxes } from './scoring/conditions.js';
import { matrixNodes } from './walk-matrix.js';
import { speciesLink } from './species-link.js';

const GOOD = 0.9; // within a tenth of the best counts as ideal: judgement call
const SAMPLES = 61;

/** One condition: his value, the ideal range and how near it was (0 to 1). */
function part(cond, axis, wx) {
  const now = Number.isFinite(wx[axis.input]) ? wx[axis.input] : null;
  const pts = strip(cond, axis, SAMPLES);
  const ideal = pts.filter(([, v]) => v >= GOOD).map(([x]) => x);
  // The Intel strip drops to 0 past the wind limit: a match stays at the last real value.
  const max = axis === WIND && cond.gustVeto !== null ? Math.min(axis.max, cond.gustVeto - 1) : axis.max;
  const x = now === null ? null : Math.max(axis.min, Math.min(max, now));
  // Between two samples: a straight line, like the curves themselves.
  const k = x === null ? 0 : Math.min(SAMPLES - 2, Math.floor(((x - axis.min) / (axis.max - axis.min)) * (SAMPLES - 1)));
  const t = x === null ? 0 : (x - pts[k][0]) / (pts[k + 1][0] - pts[k][0]);
  return {
    axis, now, any: !cond.factor(axis.input), from: ideal[0], to: ideal[ideal.length - 1],
    v: x === null ? null : pts[k][1] + (pts[k + 1][1] - pts[k][1]) * t
  };
}

/**
 * @param {string[]} ids  Species listed at the spot, and anything found.
 * Gusts over the safety limit never make a match 0 (Lucas, 29 Dec 2026): it is the weather's real effect.
 * @param {object} o { groupOf(id), groupModels, wx: { night, dusk }, found: Map id -> how, targets: Set, common: Map id -> records at the site }
 * @returns {{ rows: object[] }}  his finds first, then the most recorded at the site (Lucas, 2 Jan 2027),
 *   then closest to ideal. A species he was not out for (a frog by day) is left out.
 */
export function nightFit(ids, { groupOf, groupModels, wx, found = new Map(), targets = new Set(), common = new Map() }) {
  const rows = [];
  for (const id of new Set(ids)) {
    const group = groupOf(id);
    const model = groupModels.get(group);
    if (!model) continue;
    const w = wx?.[group === 'dusk' ? 'dusk' : 'night'];
    if (!w) continue;
    const cond = speciesConditions(model, id);
    const temp = group === 'dusk' ? TEMP_DAY : TEMP;
    const parts = [temp, rainAxis(cond), HUMIDITY, WIND].map((a) => part(cond, a, w));
    if (parts.some((p) => p.v === null && !p.any)) continue;
    // Both rain curves count where a species has two, though the grid shows its main one.
    const all = stripAxes(cond).map((a) => part(cond, a === TEMP ? temp : a, w).v ?? 1);
    // What else counts for reptiles. Older logged walks may have no reading for these.
    const extra = group === 'frogs' ? [] : [CLOUD, DAY_MAX, RAIN_NOW].map((a) => part(cond, a, w)).filter((p) => !p.any && p.v !== null);
    all.push(...extra.map((p) => p.v));
    rows.push({ id, group, cond, wx: w, parts, extra, fit: all.reduce((m, v) => m * v, 1), curves: !cond.guild ? 'group curve' : cond.guild.species.length > 1 ? 'shared curve' : null, how: found.get(id) ?? null, target: targets.has(id) });
  }
  const first = (r) => (r.how ? 0 : 1);
  const seen = (r) => common.get(r.id) ?? 0;
  rows.sort((a, b) => first(a) - first(b) || seen(b) - seen(a) || b.fit - a.fit || a.id.localeCompare(b.id));
  return { rows };
}

const UNIT = { C: '\u00b0', mm: '', '%': '%', 'km/h': '' };
/** "20 to 26", "18+", "under 12" or "any". */
export function idealText({ axis, any, from, to }) {
  if (any || (from <= axis.min && to >= axis.max)) return 'any';
  const u = UNIT[axis.unit];
  const [a, b] = [Math.round(from), Math.round(to)];
  if (from <= axis.min) return `to ${b}${u}`;
  if (to >= axis.max) return `${a}${u}+`;
  return a === b ? `${a}${u}` : `${a}-${b}${u}`;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const SHOWN = 6;
const val = (x, u) => (Number.isFinite(x) ? `${Math.round(x)}${u}` : '-');

/**
 * The grid: what each species wants, coloured by how near the night came.
 * @param {{ rows: object[] }} fit
 * @param {object} o { name(id), chart(id, wx) -> Node[], common, kind and mark as in matrixNodes() }
 */
export function fitNodes({ rows }, { name, chart, common, kind, mark }) {
  const line = (r) => {
    const cell = (p) => el('span', { class: 'wf-cell' }, idealText(p), p.axis.input === 'rain24' ? el('small', {}, '24 h') : null,
      el('i', { style: `background:${p.any || p.v === null ? 'var(--line)' : shade(p.v)}` }));
    const more = el('div', { class: 'wf-more' });
    const box = el('details', { class: 'wf-row', 'data-fit': r.id },
      el('summary', {}, el('span', { class: 'wf-name' }, el('b', {}, name(r.id)), el('small', {}, [r.how ? r.how : r.target ? 'target' : null, r.curves].filter(Boolean).join(', '))),
        ...r.parts.map(cell), el('span', { class: 'wf-fit' }, `${Math.round(r.fit * 100)}%`)), more);
    box.addEventListener('toggle', () => { if (box.open && !more.childNodes.length) more.append(el('p', { class: 'meta' }, 'Profile: ', speciesLink(r.id, name(r.id))), ...chart(r.id, r.wx)); });
    return box;
  };
  const night = rows.find((r) => r.group !== 'dusk');
  const dusk = rows.find((r) => r.group === 'dusk');
  const yours = (label, w) => el('div', { class: 'wf-row wf-now' }, el('span', { class: 'wf-name' }, el('b', {}, label)),
    ...[val(w.tempWindow, '\u00b0'), val(w.rain72, ''), val(w.rhWindow, '%'), val(w.windMax, '')].map((t) => el('span', { class: 'wf-cell' }, t)), el('span', {}));
  const head = el('div', { class: 'wf-row wf-head' }, el('span', {}, 'Ideal for'), ...['Temp', 'Rain mm', 'Humid', 'Wind'].map((t) => el('span', { class: 'wf-cell' }, t)), el('span', { class: 'wf-fit' }, 'Match'));
  // His finds always show; the rest fill up to a handful.
  const shown = Math.max(SHOWN, rows.filter((r) => r.how).length);
  const rest = rows.slice(shown);
  return [
    matrixNodes(rows, name, { start: 'walk', common, kind, mark }),
    el('details', { class: 'rv-fold', 'data-fit-all': '' }, el('summary', {}, 'Condition by condition'), ...[
    el('div', { class: 'wf' }, head, night ? yours(dusk ? 'You had, after dark' : 'You had', night.wx) : null, dusk ? yours(night ? 'You had, before dark' : 'You had', dusk.wx) : null, ...rows.slice(0, shown).map(line)),
    rest.length ? el('details', { class: 'rv-fold' }, el('summary', {}, `${rest.length} more species, most recorded here first`), el('div', { class: 'wf' }, ...rest.map(line))) : null,
    el('p', { class: 'meta' }, 'Green under a number means the weather was near ideal for it, red means far off. Rain is over 3 days unless it says 24 h. Tap a species for its chart.'),
    el('p', { class: 'meta' }, `Match is weather only: season and habitat are left out, so a high match can still be a slim chance. "Shared" and "group" curves are used where there is not enough evidence for that species alone. The curves are estimates.`)
    ].filter(Boolean))
  ].filter(Boolean);
}
