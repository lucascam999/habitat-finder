// One temperature and rain chart for a whole night (Lucas, 24 Dec 2026): a
// numbered, coloured bubble at each species' ideal, and the night he had. The
// colours behind come from the same curves as the scores and the Intel chart.
import { RAIN72, TEMP, shade, strip } from './scoring/conditions.js';

const COLS = 21;
const ROWS = 17;
const CELL = 10;
const W = COLS * CELL;
const H = ROWS * CELL;
const GAP = 8;
const LANE = 20; // for species with no rain preference: no height, no claim
const R = 6.6;
/** Told apart in pairs, colour blind or not, and from the red to green behind (src/themes.css). The rest go grey. */
const COLOURS = 8;
const colourOf = (i) => (i < COLOURS ? `var(--bub-${i + 1})` : 'var(--bub-rest)');

/** Where a species is at its best: coolest and driest among equals, like Intel's ring. rain null = no preference found. */
export function idealPoint(cond) {
  const top = (axis) => { const pts = strip(cond, axis, 81); return pts.find(([, v]) => v > 1 - 1e-6)[0]; };
  const wet = strip(cond, RAIN72, 41).map(([, v]) => v);
  return { temp: top(TEMP), rain: cond.factor(RAIN72.input) && Math.min(...wet) < 0.97 ? top(RAIN72) : null };
}

/** Chart value 0 to 1 per cell, most rain first: one species, or the average of several. */
export function blend(conds) {
  const each = conds.map((c) => ({ t: strip(c, TEMP, COLS).map(([, v]) => v), r: strip(c, RAIN72, ROWS).map(([, v]) => v).reverse() }));
  return Array.from({ length: ROWS }, (_, i) => Array.from({ length: COLS }, (__, j) => each.reduce((a, s) => a + s.t[j] * s.r[i], 0) / (each.length || 1)));
}

/** Move bubbles that would cover each other to the nearest free spot beside. */
export function spread(points, { width, height, gap = R * 2 + 1.2 }) {
  const put = [];
  return points.map((p) => {
    const free = (x, y) => x >= R && x <= width - R && y >= R && y <= height - R && put.every((q) => Math.hypot(q.x - x, q.y - y) >= gap);
    const cx = Math.max(R, Math.min(width - R, p.x));
    const cy = Math.max(R, Math.min(height - R, p.y));
    let at = { x: cx, y: cy };
    search: for (let d = 0; d < 160; d += 2) {
      const n = d ? Math.max(8, Math.round(d)) : 1;
      for (let k = 0; k < n; k++) {
        const x = cx + d * Math.cos((k / n) * Math.PI * 2);
        const y = cy + d * Math.sin((k / n) * Math.PI * 2);
        if (free(x, y)) { at = { x, y }; break search; }
      }
    }
    put.push(at);
    return at;
  });
}

const gapText = (p, low, high, unit) => {
  if (p.any) return null;
  const [under, over] = [Math.round(p.from - p.now), Math.round(p.now - p.to)];
  return under > 0 ? `${under}${unit} ${low}` : over > 0 ? `${over}${unit} ${high}` : null;
};
/** "2 degrees too cool, 30 mm short of its ideal rain", from the ideal ranges in the list below. */
export function shortfall(row) {
  const [temp, rain, humid, wind] = row.parts;
  const off = [
    gapText(temp, 'too cool', 'too warm', '\u00b0'),
    gapText(rain, `short on ${rain.axis.input === 'rain24' ? '24-hour' : '3-day'} rain`, `too much ${rain.axis.input === 'rain24' ? '24-hour' : '3-day'} rain`, ' mm'),
    gapText(humid, 'too dry in the air', 'too humid', '%'),
    wind.v === 0 ? 'gusts over the safety limit' : gapText(wind, '', 'too windy', ' km/h')
  ].filter(Boolean);
  return off.length ? off.join(', ') : 'in its ideal range on every count';
}

const SVG = 'http://www.w3.org/2000/svg';
function make(doc, tag, attrs, kids) {
  const node = doc(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of kids) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const el = (tag, attrs = {}, ...kids) => make((t) => document.createElement(t), tag, attrs, kids);
const svg = (tag, attrs = {}, ...kids) => make((t) => document.createElementNS(SVG, t), tag, attrs, kids);

export const SORTS = [['targets', 'Targets first'], ['common', 'Most common'], ['ideal', 'Closest to ideal']];
/** Rows in the chosen order. Common = sighting records near the spots, so it leans to what people report. */
export function sortRows(rows, sort, common = new Map()) {
  const by = {
    targets: (r) => (r.how || r.target ? 1 : 0),
    common: (r) => common.get(r.id) ?? 0,
    ideal: () => 0
  }[sort];
  return [...rows].sort((a, b) => by(b) - by(a) || b.fit - a.fit || a.id.localeCompare(b.id));
}

const PAST = { had: 'You had', lines: 'the weather you had', x: 'Temperature while you were out' };

/**
 * @param {object[]} rows  nightFit() rows.
 * @param {(id: string) => string} name
 * @param {object} [o] { words: how to speak of the night, common: Map id -> records, state: { sort, focus, extra } kept by the caller across redraws, mark(id): Node|null }
 */
export function matrixNodes(rows, name, { words = PAST, common = new Map(), state = {}, mark: markOf = () => null } = {}) {
  let items = [];
  let first = new Set();
  let on = new Set();
  let focus = rows.some((r) => r.id === state.focus) ? state.focus : null;
  // Numbers and colours follow the chosen order, so the leading species always have a colour.
  function order(sort) {
    state.sort = sort;
    items = sortRows(rows, sort, common).map((r, i) => ({ ...r, n: i + 1, colour: colourOf(i), ideal: idealPoint(r.cond) }));
    const yours = items.filter((r) => r.how || r.target);
    first = new Set((sort !== 'targets' ? items.slice(0, COLOURS) : yours.length >= 3 ? yours : items.slice(0, 5)).map((r) => r.id));
    on = new Set([...first, ...items.slice(0, state.extra ?? 0).map((r) => r.id), ...(focus ? [focus] : [])]);
  }
  const px = (t) => ((Math.max(TEMP.min, Math.min(TEMP.max, t)) - TEMP.min) / (TEMP.max - TEMP.min)) * (W - CELL) + CELL / 2;
  const py = (r) => (1 - (Math.max(RAIN72.min, Math.min(RAIN72.max, r)) - RAIN72.min) / (RAIN72.max - RAIN72.min)) * (H - CELL) + CELL / 2;
  const box = el('div', { class: 'wm', 'data-wm': '' });
  const sorter = el('select', { class: 'q-sort', 'aria-label': 'Which species to show first' }, ...SORTS.filter(([k]) => k !== 'common' || common.size).map(([k, label]) => el('option', { value: k }, label)));
  sorter.value = state.sort ?? 'targets';
  if (!sorter.value) sorter.value = 'targets';
  sorter.addEventListener('change', () => { state.extra = 0; focus = state.focus = null; order(sorter.value); draw(); });

  function draw() {
    const shown = items.filter((r) => on.has(r.id));
    const f = items.find((r) => r.id === focus) ?? null;
    // Day animals are judged on the daylight hours, so they get their own lines.
    const night = shown.find((r) => r.group !== 'dusk')?.wx;
    const dusk = shown.find((r) => r.group === 'dusk')?.wx;
    const had = [night, dusk].filter((w) => w && Number.isFinite(w.tempWindow) && Number.isFinite(w.rain72)).map((w) => ({ w, x: px(w.tempWindow), y: py(w.rain72) }));
    const cells = blend((f ? [f] : shown).map((r) => r.cond)).flatMap((row, i) => row.map((v, j) => svg('rect', { x: j * CELL, y: i * CELL, width: CELL + 0.5, height: CELL + 0.5, style: `fill:${shade(v)}` })));
    const flat = shown.filter((r) => r.ideal.rain === null);
    const wet = shown.filter((r) => r.ideal.rain !== null);
    const lane = LANE * Math.max(1, Math.ceil(flat.length / 11));
    const at = new Map();
    spread(wet.map((r) => ({ x: px(r.ideal.temp), y: py(r.ideal.rain) })), { width: W, height: H }).forEach((p, i) => at.set(wet[i].id, p));
    spread(flat.map((r) => ({ x: px(r.ideal.temp), y: lane / 2 })), { width: W, height: lane }).forEach((p, i) => at.set(flat[i].id, { x: p.x, y: p.y + H + GAP }));
    const pick = (id) => { focus = state.focus = focus === id ? null : id; on.add(id); draw(); };
    const bubble = (r) => {
      const p = at.get(r.id);
      const g = svg('g', { class: `wm-bub${f && f !== r ? ' dim' : ''}`, 'data-bubble': r.id, transform: `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})` },
        svg('title', {}, name(r.id)), svg('circle', { r: 11, class: 'wm-hit' }), svg('circle', { r: R, class: 'wm-dot', style: `fill:${r.colour}` }), svg('text', { y: 2.7 }, String(r.n)));
      g.addEventListener('click', () => pick(r.id));
      return g;
    };
    // Lines only: a marker or a label here would hide the bubbles near his night.
    const mark = (h) => svg('g', { class: `wm-cross${h.w === dusk && night ? ' dusk' : ''}` },
      svg('path', { d: `M${h.x} 0V${H}M0 ${h.y}H${W}` }), svg('path', { d: `M${h.x} ${H + GAP}v${lane}`, class: 'wm-cross-lane' }));
    const plot = svg('svg', { class: 'wm-grid', viewBox: `0 0 ${W} ${H + GAP + lane}`, role: 'img', 'aria-label': `Ideal temperature and rain for ${shown.map((r) => name(r.id)).join(', ')}, and ${words.lines}` },
      ...cells, svg('rect', { x: 0, y: H + GAP, width: W, height: lane, rx: 4, class: 'wm-lane' }), svg('text', { x: 5, y: H + GAP + lane / 2 + 2.6, class: 'wm-lane-text' }, 'Any rain'),
      ...had.map(mark), ...shown.filter((r) => r !== f).map(bubble), f ? bubble(f) : null);
    const chip = (r) => {
      const b = el('button', { type: 'button', class: `chip wm-key${on.has(r.id) ? '' : ' off'}`, 'data-wm-species': r.id, 'aria-pressed': String(focus === r.id) },
        el('i', { style: `background:${r.colour}`, 'aria-hidden': 'true' }, String(r.n)), markOf(r.id), el('span', {}, name(r.id)));
      b.addEventListener('click', () => pick(r.id));
      return b;
    };
    // A long list comes in steps, so the chart is not buried in bubbles at once.
    const all = on.size === items.length;
    const next = items.length <= 20 ? items.length : Math.min(items.length, Math.max(first.size, state.extra ?? 0) + COLOURS);
    const more = el('button', { type: 'button', class: 'chip', 'data-wm-all': '' }, all ? 'Show fewer' : next === items.length ? `Show all ${items.length}` : `Show more (${items.length - on.size})`);
    more.addEventListener('click', () => {
      state.extra = all ? 0 : next;
      on = new Set([...first, ...items.slice(0, state.extra).map((r) => r.id)]);
      if (focus && !on.has(focus)) focus = state.focus = null;
      draw();
    });
    const rainText = (r) => (r.ideal.rain === null ? 'any 3-day rain' : `${Math.round(r.ideal.rain)} mm`);
    const wants24 = f?.parts[1].axis.input === 'rain24' ? f.parts[1] : null;
    box.style.setProperty('--wm-lane', String((GAP + lane) / W));
    box.replaceChildren(
      el('label', { class: 'q-sortbar wm-sort' }, el('span', {}, 'Show'), sorter),
      el('div', { class: 'cc-matrix' },
        el('div', { class: 'cc-y wm-y' }, el('span', {}, `${RAIN72.max} mm`), el('span', { class: 'cc-ylab' }, 'Rain, 3 days'), el('span', {}, '0')),
        el('div', { class: 'cc-plot' }, plot, el('div', { class: 'cc-x' }, el('span', {}, `${TEMP.min}\u00b0`), el('span', {}, words.x), el('span', {}, `${TEMP.max}\u00b0`)))),
      el('p', { class: 'wm-say', role: 'status' }, ...(f
        ? [el('b', {}, name(f.id)), `: best from ${Math.round(f.ideal.temp)}\u00b0, ${rainText(f)}${wants24 ? `, and ${Math.round(wants24.from)} mm or more in the last day` : ''}. ${words.had} ${Math.round(f.wx.tempWindow)}\u00b0 and ${Math.round(f.wx.rain72)} mm: ${shortfall(f)}.`]
        : ['Tap a species to see its best weather. Green is best.'])),
      el('div', { class: 'wm-keys', role: 'group', 'aria-label': 'Species' }, ...items.filter((r) => on.has(r.id)).map(chip), items.length > first.size ? more : null),
      el('details', { class: 'wm-read' }, el('summary', { class: 'meta' }, 'How to read this chart'), el('p', { class: 'meta' }, `${had.length > 1 ? `Dashed lines are ${words.lines} after dark, dotted lines before dark.` : `The dashed lines cross at ${words.lines}.`} Each bubble is a species at its best.${flat.length ? ' No clear rain preference was found for the ones in the strip underneath, so go by temperature.' : ''} Bubbles that would overlap sit side by side.${state.sort === 'common' ? ' Most common means most sighting records near the spots.' : ''}`)));
  }
  order(sorter.value);
  draw();
  return box;
}
