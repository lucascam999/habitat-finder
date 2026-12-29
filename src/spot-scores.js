// The scores on a spot page (Lucas, 27 Dec 2026, picked the grid): frogs,
// lizards and snakes down the side, day beside night, and under it whatever is
// behind the box he taps: why, the most likely species, and the weather beside
// the ideal for them. It took in the old Why this spot card and Most likely list.
import { hundred } from './scoring/scale.js';
import { FILTER_KINDS, kindChance, kindOf } from './animals.js';
import { DAY_GROUP, PART_GROUPS } from './scoring/day.js';
import { goFor, siteGo } from './scoring/go.js';
import { idealFor } from './scoring/ideal.js';
import { bestTen } from './scoring/site.js';
import { pct } from './scoring/view.js';
import { spanText } from './scoring/clock-text.js';
import { whyList, speciesPics } from './why-card.js';

const PARTS = ['day', 'night'];
const WORD = { day: 'by day', night: 'after dark' };
const WEATHER = new Set(['tempWindow', 'dayMax', 'rain72', 'rain24', 'rain240', 'rainDuring', 'rhWindow', 'windMax', 'cloudWindow', 'cloudDay', 'meanMin10', 'moonlight']);
const FIRST = 3;

/**
 * Every box of the grid. A box is null when the spot has no such animals then.
 * @param {object} score  The row's score, already limited to day on a road that shuts at dark.
 * @param {{day: object|null, night: object|null}} sites  Site score of each outing.
 * @param {(id: string) => string} taxonOf
 * @param {(table: string) => number|null} [bestOf]  The spot's own best chance for a group table on its own best nights (null: perfect weather instead).
 * @returns {{ part: string, kind: string, text: string, best: string, go: object }[][]}  rows of [day, night]
 */
export function scoreBoxes(score, sites, taxonOf, bestOf = () => null) {
  const all = PARTS.map((part) => {
    const has = sites[part] && PART_GROUPS[part].some((g) => score.groups[g]?.species.length);
    return has ? { part, kind: 'all', text: String(hundred(sites[part].ten)), best: `${hundred(bestTen(sites[part]))}/100`, bestValue: bestTen(sites[part]), go: siteGo(sites[part]) } : null;
  });
  const kinds = FILTER_KINDS.map((kind) => PARTS.map((part) => {
    const on = sites[part] ? kindChance(score, kind, [part], taxonOf) : null;
    const best = on && Math.max(on.chance, bestOf(on.who.table) ?? on.best);
    return on && { part, kind: kind.id, text: `${pct(on.chance)}%`, best: `${pct(best)}%`, bestValue: best, go: goFor(on.chance, { ...on.who, spotBest: on.best }, score.night) };
  }));
  return [all, ...kinds];
}

/** The box to open on: what the filter is after, else the outing the spot is best for. */
export function firstBox(rows, { part, kind = 'all' }) {
  const boxes = rows.flat().filter(Boolean);
  const find = (p, k) => boxes.find((b) => b.part === p && b.kind === k);
  return find(part, kind) ?? boxes.find((b) => b.kind === kind) ?? find(part, 'all') ?? boxes[0] ?? null;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

const nameOf = (box, all = 'All animals') => (box.kind === 'all' ? all : kindOf(box.kind).label);
const hoursOf = (score, part) => {
  const w = PART_GROUPS[part].map((g) => score.groups[g]?.window).find(Boolean);
  return w ? spanText({ from: w.startMin, to: w.endMin }) : null;
};

function weatherTable(ideal, part) {
  return el('table', { class: 'ss-ideal' },
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Weather'), el('th', { scope: 'col' }, part === 'day' ? 'Today' : 'Tonight'), el('th', { scope: 'col' }, 'Ideal'))),
    el('tbody', {}, ...ideal.rows.map((r) => el('tr', { 'data-ideal': r.input },
      el('th', { scope: 'row' }, r.label),
      el('td', {}, el('b', { class: r.ok ? 'ok' : 'off' }, r.now)),
      el('td', {}, r.ideal)))));
}

/** All animals after dark: each kind has its own ideal, so one line each. */
function weatherByKind(rows) {
  return el('table', { class: 'ss-ideal' },
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Weather'), el('th', { scope: 'col' }, 'How close to its best nights'))),
    el('tbody', {}, ...rows.map(({ kind, fit }) => el('tr', { 'data-ideal': kind.id }, el('th', { scope: 'row' }, kind.label), el('td', {}, el('b', {}, `${pct(fit)}%`))))));
}

/**
 * @param {object} o
 * @param {object} o.score
 * @param {{day: object|null, night: object|null}} o.sites
 * @param {(id: string) => string} o.taxonOf
 * @param {(table: string) => number|null} [o.bestOf]
 * @param {{part: string, kind: string, only?: {notable: string, likely: string}}} o.start   Box to open on, and the filter over each row of photos (kept here as it changes).
 * @param {(box: {part: string, kind: string}) => void} [o.onPick]
 * @param {((box: {part: string, kind: string}) => void)|null} [o.onBest]  Opens the best potential score screen; null when the spot's region has none yet.
 * @param {(box: object) => object|null} o.whyOf   whySpot() for a box.
 * @param {(part: string) => object[]} o.speciesOf  spotView().allSpecies for an outing.
 * @param {(items: object[]) => object[]} o.notableOf  pickNotable() for this spot and phone.
 * @param {(items: object[]) => Node} o.moreList  The closed list of the species without a photo.
 */
export function spotScores({ score, sites, taxonOf, bestOf, weatherBestOf = () => null, allLabel = 'All animals', start, onPick, onBest = null, whyOf, speciesOf, notableOf, moreList, photosOf, onOpenSpecies }) {
  const rows = scoreBoxes(score, sites, taxonOf, bestOf);
  const box = firstBox(rows, start);
  if (!box) return null;
  const under = el('div', { class: 'ss-under', 'aria-live': 'polite' });
  const buttons = new Map();

  // Tapping it opens the screen behind it (Lucas, 28 Dec 2026).
  const bestLine = (b) => {
    const text = `Best potential score ${b.best}`;
    if (!onBest) return el('p', { class: 'meta ss-best', title: 'In perfect weather, at the best time of year' }, text);
    const line = el('button', { type: 'button', class: 'ss-best ss-best-go' }, text);
    line.addEventListener('click', () => onBest({ part: b.part, kind: b.kind }));
    return line;
  };

  // Three notable, three most likely, the rest behind a drop-down (Lucas, 29 Dec
  // 2026). Each row has its own filter; under a Frogs, Lizards or Snakes box
  // everything is that kind already. No species is in both rows.
  const only = (start.only ??= { notable: 'all', likely: 'all' });
  function photoRows(b, chance, vetoed, kind) {
    if (!chance.length) return null;
    const box = el('div', { class: 'ss-photos' });
    const kinds = kind ? [] : FILTER_KINDS.filter((k) => chance.some((s) => taxonOf(s.id) === k.taxon));
    const chosen = (row) => kinds.find((k) => k.id === only[row]) ?? null;
    const through = (row) => { const k = chosen(row); return k ? chance.filter((s) => taxonOf(s.id) === k.taxon) : chance; };
    const chips = (row, label) => (kinds.length < 2 ? null : el('div', { class: 'ss-kinds', role: 'group', 'aria-label': label }, ...[null, ...kinds].map((k) => {
      const chip = el('button', { type: 'button', class: 'chip', 'data-only': `${row}-${k?.id ?? 'all'}`, 'aria-pressed': String(k === chosen(row)) }, k?.label ?? 'All');
      chip.addEventListener('click', () => { only[row] = k?.id ?? 'all'; draw(); box.querySelector(`[data-only="${chip.dataset.only}"]`)?.focus({ preventScroll: true }); });
      return chip;
    })));
    // Coloured as in every list, unless they show a safe outing instead of this one.
    // Made once each, so a photo already on screen stays put when a filter changes.
    const made = new Map();
    const pic = (s) => {
      if (!made.has(s)) made.set(s, speciesPics([{ ...s, go: vetoed ? null : goFor(s.chance, { speciesId: s.id, spotBest: s.best }, score.night) }], { photosOf, onOpenSpecies }).firstChild);
      return made.get(s);
    };
    const pics = (list) => el('div', { class: 'why-row' }, ...list.map(pic));
    const safe = vetoed ? ` on a safe ${b.part}` : '';
    function draw() {
      const open = box.querySelector('.sc-more')?.open;
      const notable = notableOf(through('notable'));
      const rest = through('likely').filter((s) => !notable.includes(s));
      const more = rest.length > FIRST ? moreList(rest.slice(FIRST)) : null;
      if (more && open) more.open = true;
      box.replaceChildren(
        el('div', { class: 'why-notable', 'data-photos': 'notable' }, el('div', { class: 'why-sub' }, `Notable species to look for${safe}`), chips('notable', 'Notable species'), pics(notable)),
        ...(rest.length || chosen('likely') ? [el('div', { class: 'why-notable', 'data-photos': 'likely' }, el('div', { class: 'why-sub' }, `Most likely${safe}`, el('small', {}, 'Estimated chance in 2 hours, never a guarantee')), chips('likely', 'Most likely species'),
          rest.length ? pics(rest.slice(0, FIRST)) : el('p', { class: 'meta' }, 'All of them are in the photos above.'), more)] : []));
    }
    draw();
    return box;
  }

  function show(b) {
    for (const [x, node] of buttons) node.setAttribute('aria-pressed', String(x === b));
    const kind = kindOf(b.kind);
    const test = (id) => !kind || taxonOf(id) === kind.taxon;
    const why = whyOf(b);
    const vetoed = Boolean(why?.reasons.some((r) => r.id === 'veto'));
    const mine = speciesOf(b.part).filter((s) => (s.group === DAY_GROUP) === (b.part === 'day') && test(s.id));
    // Over a safety limit every chance is 0, so show a safe outing's instead.
    const items = vetoed ? mine.map((s) => ({ ...s, chance: s.best, pct: pct(s.best) })).sort((x, y) => y.chance - x.chance) : mine;
    const chance = items.filter((s) => s.chance > 0);
    const ideal = idealFor(score, b.part, test, weatherBestOf);
    const byKind = !kind && b.part === 'night' ? FILTER_KINDS.map((k) => ({ kind: k, fit: idealFor(score, 'night', (id) => taxonOf(id) === k.taxon, weatherBestOf)?.fit })).filter((x) => x.fit !== undefined) : null;
    const table = byKind ? weatherByKind(byKind) : ideal?.rows.length ? weatherTable(ideal, b.part) : null;
    // The table says the weather, so the reasons need not.
    const reasons = (why?.reasons ?? []).filter((r) => byKind || !table || !WEATHER.has(r.id));
    under.dataset.under = `${b.part}-${b.kind}`;
    under.replaceChildren(...[
      el('h3', {}, `${nameOf(b, allLabel)} ${WORD[b.part]}`),
      bestLine(b),
      reasons.length ? whyList({ reasons }) : null,
      photoRows(b, chance, vetoed, kind),
      table ? el('div', { class: 'why-notable' }, table) : null
    ].filter(Boolean));
  }

  const cell = (b, row, i) => {
    if (!b) return el('span', { class: 'ss-none', role: 'img', 'aria-label': `No ${row.toLowerCase()} ${WORD[PARTS[i]]}` }, '\u2013');
    const node = el('button', { type: 'button', class: `ss-box go-${b.go.level}`, 'data-box': `${b.part}-${b.kind}`, title: `${b.go.word}: ${b.go.why}`, 'aria-label': `${row} ${WORD[b.part]}: ${b.text}${b.kind === 'all' ? ' out of 100' : ''}, ${b.go.word}` },
      el('b', {}, b.text, b.kind === 'all' ? el('small', {}, '/100') : null));
    node.addEventListener('click', () => { onPick?.({ part: b.part, kind: b.kind }); show(b); });
    buttons.set(b, node);
    return node;
  };
  const labels = [allLabel, ...FILTER_KINDS.map((k) => k.label)];
  const grid = el('div', { class: 'ss-grid', role: 'group', 'aria-label': 'Scores by day and by night' },
    el('span'),
    ...PARTS.map((p) => el('span', { class: 'ss-head' }, p === 'day' ? 'Day' : 'Night', rows[0][PARTS.indexOf(p)] ? el('small', {}, hoursOf(score, p)) : null)),
    ...rows.flatMap((r, i) => [el('span', { class: 'ss-row' }, labels[i]), ...r.map((b, j) => cell(b, labels[i], j))]));
  show(box);
  return el('section', { class: 'card ss', 'data-spot-scores': '', 'aria-label': 'Scores' }, grid, under);
}
