// One chart of ideal weather for a whole day or night (Lucas, 24 Dec 2026): a
// numbered, coloured bubble at each species' ideal, and the weather there was.
// Temperature runs across; up the side is what matters most to the animals on
// it, so it changes with the filter or the species tapped (Lucas, 27 Dec 2026).
import { CLOUD, DAY_MAX, HUMIDITY, RAIN72, RAIN_NOW, TEMP, TEMP_DAY, WIND, effect, shade, sharedAxis, speciesAxis, strip } from './scoring/conditions.js';
import { speciesLink } from './species-link.js';

const COLS = 21;
const ROWS = 17;
const CELL = 10;
const W = COLS * CELL;
const H = ROWS * CELL;
const R = 6.6;
/** Told apart in pairs, colour blind or not, and from the red to green behind (src/themes.css). The rest go grey. */
const COLOURS = 8;
const colourOf = (i) => (i < COLOURS ? `var(--bub-${i + 1})` : 'var(--bub-rest)');

/** Where a species is at its best: the lowest among equals, like Intel's ring. up null = it doesn't mind. */
export function idealPoint(cond, up = RAIN72, across = TEMP) {
  const top = (axis) => { const pts = strip(cond, axis, 81); return pts.find(([, v]) => v > 1 - 1e-6)[0]; };
  // Calm air and clear sky are best across a band from zero, so the bubble sits in the middle of it, not on the edge.
  const middle = (axis) => strip(cond, axis, 81).filter(([, v]) => v > 0.97).at(-1)[0] / 2;
  return { temp: top(across), up: cond.factor(up.input) && effect(cond, up) > 0.03 ? (up.flip ? middle(up) : top(up)) : null };
}

/** Chart value 0 to 1 per cell, top row first: one species, or the average of several. */
export function blend(conds, up = RAIN72, across = TEMP) {
  const each = conds.map((c) => {
    const u = strip(c, up, ROWS).map(([, v]) => v);
    return { t: strip(c, across, COLS).map(([, v]) => v), u: up.flip ? u : u.reverse() };
  });
  return Array.from({ length: ROWS }, (_, i) => Array.from({ length: COLS }, (__, j) => each.reduce((a, s) => a + s.t[j] * s.u[i], 0) / (each.length || 1)));
}

/** How the side of the chart reads: its name, its two ends, and a value as part of a sentence. */
const SIDE = {
  [RAIN72.input]: { label: 'Rain, 3 days', ends: ['0', '40 mm'], ideal: (v) => `${v} mm`, now: (v) => `${v} mm`, any: 'any 3-day rain' },
  [CLOUD.input]: { label: 'Sun or cloud', ends: ['Clear', 'Cloudy'], ideal: () => 'mostly clear sky', now: (v) => `${v}% cloud`, any: 'any sky' },
  [WIND.input]: { label: 'Wind', ends: ['Calm', '30 km/h'], ideal: () => 'calm air', now: (v) => `${v} km/h wind`, any: 'any wind' },
  [HUMIDITY.input]: { label: 'Humidity', ends: ['40%', '100%'], ideal: (v) => `${v}% humidity`, now: (v) => `${v}% humidity`, any: 'any humidity' },
  [RAIN_NOW.input]: { label: 'Rain while out', ends: ['Dry', '2 mm/h+'], ideal: () => 'dry', now: (v) => (v < 0.1 ? 'dry' : `${Math.round(v * 10) / 10} mm/h of rain`), exact: true, any: 'rain or dry' },
  [DAY_MAX.input]: { label: 'Hottest that day', ends: ['15\u00b0', '40\u00b0'], ideal: (v) => `after a ${v}\u00b0 day`, now: (v) => `after a ${v}\u00b0 day`, any: 'after any day' }
};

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
  const more = (axis) => row.extra?.find((p) => p.axis.input === axis) ?? { any: true };
  const off = [
    gapText(temp, 'too cool', 'too warm', '\u00b0'),
    gapText(rain, `short on ${rain.axis.input === 'rain24' ? '24-hour' : '3-day'} rain`, `too much ${rain.axis.input === 'rain24' ? '24-hour' : '3-day'} rain`, ' mm'),
    gapText(humid, 'too dry in the air', 'too humid', '%'),
    gapText(wind, '', 'too windy', ' km/h'),
    gapText(more(CLOUD.input), '', 'too cloudy', '%'),
    gapText(more(DAY_MAX.input), 'short on heat through the day', 'too hot through the day', '\u00b0'),
    more('rainDuring').v < 0.9 ? 'rain falling' : null
  ].filter(Boolean);
  return off.length ? off.join(', ') : 'in its ideal range on every count';
}

/** Why this condition, for "How to read this chart". */
const WHY = {
  [RAIN72.input]: 'Up the side is rain over 3 days, which matters most to frogs.',
  [CLOUD.input]: 'Up the side is sun or cloud: day reptiles bask, and fewer are seen under cloud.',
  [WIND.input]: 'Up the side is wind: geckos and lizards show less as it picks up.',
  [HUMIDITY.input]: 'Up the side is humidity, which matters to this species.',
  [DAY_MAX.input]: 'Up the side is how hot the day got: on equally warm evenings, more of this species are seen after a hot day.',
  [RAIN_NOW.input]: 'Up the side is rain falling while you are out: fewer night snakes are seen in it. Rain on the days before makes no clear difference to most.'
};

const SVG = 'http://www.w3.org/2000/svg';
function make(doc, tag, attrs, kids) {
  const node = doc(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of kids) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const el = (tag, attrs = {}, ...kids) => make((t) => document.createElement(t), tag, attrs, kids);
const svg = (tag, attrs = {}, ...kids) => make((t) => document.createElementNS(SVG, t), tag, attrs, kids);

/** Closest to its ideal first, or most sighting records near the spots first (which leans to what people report). */
export function sortRows(rows, sort, common = new Map()) {
  const seen = (r) => common.get(r.id) ?? 0;
  return [...rows].sort((a, b) => (sort === 'common' ? seen(b) - seen(a) : 0) || b.fit - a.fit || seen(b) - seen(a) || a.id.localeCompare(b.id));
}

/** The bubbles over the chart, in place of a drop-down (Lucas, 27 Dec 2026). They change only the chart. */
export const VIEWS = [['walk', 'This walk'], ['close', 'Closest'], ['targets', 'Targets'], ['common', 'Common'], ['frogs', 'Frogs'], ['lizards', 'Lizards'], ['snakes', 'Snakes'], ['unseen', 'Unseen']];
/**
 * The species one bubble shows, in order. The page's own outing comes first; a
 * kind that is not out then (frogs by day) is shown on the outing it is out for.
 * @param {object} o { part: 'day'|'night'|null, common: Map, kind(id): taxon, seen: Set|null }
 */
export function viewRows(rows, view, { part = null, common = new Map(), kind = () => null, seen = null } = {}) {
  const test = {
    targets: (r) => r.how || r.target,
    frogs: (r) => kind(r.id) === 'frog',
    snakes: (r) => kind(r.id) === 'snake',
    lizards: (r) => kind(r.id) === 'lizard',
    unseen: (r) => Boolean(seen?.size) && !seen.has(r.id)
  }[view] ?? (() => true);
  const all = rows.filter(test);
  // A past walk: what turned up, then what is recorded most at the site.
  if (view === 'walk') { const list = sortRows(all, 'common', common); return [...list.filter((r) => r.how), ...list.filter((r) => !r.how)]; }
  const here = part ? all.filter((r) => (r.group === 'dusk') === (part === 'day')) : all;
  return sortRows(here.length ? here : all, view === 'common' ? 'common' : 'ideal', common);
}

const PAST = { had: 'You had', lines: 'the weather you had', x: 'Temperature while you were out' };

/**
 * @param {object[]} rows  nightFit() rows.
 * @param {(id: string) => string} name
 * @param {object} [o] { words: how to speak of the night, start: the bubble the page's own filter matches, or 'one' for a picked species,
 *   part, common, kind, seen: as in viewRows(), state: { view, start, focus, extra } kept by the caller across redraws, mark(id): Node|null }
 */
export function matrixNodes(rows, name, { words = PAST, start = 'close', part = null, common = new Map(), kind, seen = null, state = {}, mark: markOf = () => null } = {}) {
  const listOf = (view) => (view === 'one' ? rows.filter((r) => r.id === state.focus) : viewRows(rows, view, { part, common, kind, seen }));
  const views = VIEWS.filter(([k]) => (k !== 'walk' || start === 'walk') && (k !== 'common' || (common.size && start !== 'walk')) && listOf(k).length);
  // A new filter on the page starts the chart again on it.
  if (state.start !== start) Object.assign(state, { start, view: start, extra: 0 });
  if (!listOf(state.view).length) state.view = 'close';
  let items = [];
  let first = new Set();
  let on = new Set();
  let focus = null;
  // Numbers and colours follow the order, so the leading species always have a colour.
  function order() {
    items = listOf(state.view).map((r, i) => ({ ...r, n: i + 1, colour: colourOf(i), axis: speciesAxis(r.cond, r.group) }));
    focus = items.some((r) => r.id === state.focus) ? state.focus : null;
    first = new Set(items.slice(0, COLOURS).map((r) => r.id));
    on = new Set([...first, ...items.slice(0, state.extra ?? 0).map((r) => r.id), ...(focus ? [focus] : [])]);
  }
  const box = el('div', { class: 'wm', 'data-wm': '' });
  const chart = el('div');
  const picks = el('div', { class: 'wm-views', role: 'group', 'aria-label': 'Animals on the chart' }, ...views.map(([k, label]) => {
    const b = el('button', { type: 'button', 'data-wm-view': k }, label);
    b.addEventListener('click', () => { Object.assign(state, { view: k, extra: 0, focus: null }); order(); draw(); });
    return b;
  }));
  box.append(picks, chart);

  function draw() {
    for (const b of picks.children) b.setAttribute('aria-pressed', String(b.dataset.wmView === state.view));
    const shown = items.filter((r) => on.has(r.id));
    const f = items.find((r) => r.id === focus) ?? null;
    // Day animals are judged on the daylight hours, so they get their own lines.
    const night = shown.find((r) => r.group !== 'dusk')?.wx;
    const dusk = shown.find((r) => r.group === 'dusk')?.wx;
    const read = (axis) => shown.every((r) => Number.isFinite(r.wx[axis.input]));
    // An older logged walk has no reading for some conditions: rain is always there.
    const up = [f ? f.axis : sharedAxis(shown), RAIN72].find(read) ?? RAIN72;
    const side = SIDE[up.input];
    const across = dusk ? TEMP_DAY : TEMP;
    const along = (axis, v) => (Math.max(axis.min, Math.min(axis.max, v)) - axis.min) / (axis.max - axis.min);
    const px = (t) => along(across, t) * (W - CELL) + CELL / 2;
    const py = (v) => (up.flip ? along(up, v) : 1 - along(up, v)) * (H - CELL) + CELL / 2;
    const had = [night, dusk].filter((w) => w && Number.isFinite(w.tempWindow) && Number.isFinite(w[up.input])).map((w) => ({ w, x: px(w.tempWindow), y: py(w[up.input]) }));
    const cells = blend((f ? [f] : shown).map((r) => r.cond), up, across).flatMap((row, i) => row.map((v, j) => svg('rect', { x: j * CELL, y: i * CELL, width: CELL + 0.5, height: CELL + 0.5, style: `fill:${shade(v)}` })));
    const ideal = new Map(shown.map((r) => [r.id, idealPoint(r.cond, up, across)]));
    // One that doesn't mind is at its best at any height, so it sits level with the forecast: only its temperature sets it apart.
    const free = shown.filter((r) => ideal.get(r.id).up === null);
    const at = new Map();
    const placed = [...shown.filter((r) => !free.includes(r)), ...free];
    spread(placed.map((r) => ({ x: px(ideal.get(r.id).temp), y: py(ideal.get(r.id).up ?? r.wx[up.input] ?? up.min) })), { width: W, height: H }).forEach((p, i) => at.set(placed[i].id, p));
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
      svg('path', { d: `M${h.x} 0V${H}M0 ${h.y}H${W}` }));
    const plot = svg('svg', { class: 'wm-grid', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Ideal temperature and ${side.label.toLowerCase()} for ${shown.map((r) => name(r.id)).join(', ')}, and ${words.lines}` },
      ...cells,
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
    const best = f && ideal.get(f.id);
    const sideText = f && (best.up === null ? side.any : side.ideal(Math.round(best.up)));
    // Frogs and reptiles together: say whose axis it is.
    const mixed = !f && up === RAIN72 && shown.some((r) => r.group !== 'frogs' && r.axis !== RAIN72);
    const wants24 = f?.parts[1].axis.input === 'rain24' ? f.parts[1] : null;
    box.dataset.axis = up.input;
    chart.replaceChildren(
      el('div', { class: 'cc-matrix' },
        el('div', { class: 'cc-y wm-y' }, ...(up.flip ? side.ends : [...side.ends].reverse()).map((t, i) => [el('span', {}, t), i ? null : el('span', { class: 'cc-ylab' }, side.label)]).flat()),
        el('div', { class: 'cc-plot' }, plot, el('div', { class: 'cc-x' }, el('span', {}, `${across.min}\u00b0`), el('span', {}, typeof words.x === 'string' ? words.x : words.x[night ? 'night' : 'day']), el('span', {}, `${across.max}\u00b0`)))),
      el('p', { class: 'wm-say', role: 'status' }, ...(f
        ? [el('b', {}, speciesLink(f.id, name(f.id))), `: best from ${Math.round(best.temp)}\u00b0, ${sideText}${wants24 ? `, and ${Math.round(wants24.from)} mm or more in the last day` : ''}. ${words.had} ${Math.round(f.wx.tempWindow)}\u00b0 ${up === DAY_MAX ? '' : 'and '}${side.now(side.exact ? f.wx[up.input] : Math.round(f.wx[up.input]))}: ${shortfall(f)}.`]
        : [mixed ? 'Rain is what frogs go by. Tap a lizard or snake and the chart changes to what it goes by.' : 'Tap a species to see its best weather. Green is best.'])),
      el('div', { class: 'wm-keys', role: 'group', 'aria-label': 'Species' }, ...items.filter((r) => on.has(r.id)).map(chip), items.length > first.size ? more : null),
      el('details', { class: 'wm-read' }, el('summary', { class: 'meta' }, 'How to read this chart'), el('p', { class: 'meta' }, `${had.length > 1 ? `Dashed lines are ${words.lines} after dark, dotted lines before dark.` : `The dashed lines cross at ${words.lines}.`} Each bubble is a species at its best. ${WHY[up.input]}${free.length ? ` ${free.length} here ${free.length > 1 ? 'have' : 'has'} no clear preference for that, so only left to right counts for ${free.length > 1 ? 'them' : 'it'}.` : ''} Bubbles that would overlap sit side by side.${state.view === 'common' ? ' Common means most sighting records near the spots.' : ''}`)));
  }
  order();
  draw();
  // On a narrow phone the row slides, so bring the one that is on into view once it is on the page.
  requestAnimationFrame(() => {
    const lit = picks.querySelector('[aria-pressed="true"]');
    if (lit) picks.scrollLeft = lit.offsetLeft - picks.offsetLeft - (picks.clientWidth - lit.offsetWidth) / 2;
  });
  return box;
}
