// "How did we go?" (Lucas, 30 Dec 2026, picked "Three plain answers"): one past
// night or day, what the app said about it against what people then posted,
// misses included. Opened from Last 7 days on Today.
//
// No AI writes this: every verdict is one of the rules below, and each says in
// its own sentence what it was counted from. Kept honest by four limits:
// - Finds are what people chose to post. No posts from a walk means nobody
//   tested it, never that we were wrong, and more people out means more finds.
// - One date can't show whether the right walks were picked (80 days could
//   not: docs/research/scorecard.md), so that answer never claims it.
// - Animal chances are the ones saved the afternoon before (scripts/scorecard/
//   save.mjs, published by scripts/recently-chances.mjs), never worked out later.
// - A threatened animal, or one iNaturalist hides, is counted but never named
//   with a walk here.
import { pct } from './scoring/view.js';
import { goForTen } from './scoring/scale.js';
import { COMING_IN, NIGHTS, RECENTLY_URL, dateOf, findsOn, placeWords, timeWords } from './recently.js';
import { addDays, dayText } from './sydney-time.js';
import { sciName, speciesLink } from './species-link.js';

/** How far round the start point is counted, or the search distance when that is longer. */
export const REACH_KM = 110;
/** Judgement calls, all of them. Fewest finds over the week before one date's are compared with the rest. */
export const MIN_WEEK = 10;
/** Fewest dates with a score for the same. */
export const MIN_DATES = 4;
/** Fewest different animals beside walks before the list is judged. */
export const MIN_ANIMALS = 3;
/** The animals at the top of a walk's list that count as "said". */
export const TOP = 5;
/** The best walks looked at. */
export const BEST_WALKS = 10;
/** A chance under this is a long shot; a top pick from this up is worth naming when nobody posts it. */
export const LONG_SHOT = 0.05;
export const SAID = 0.25;
/** A walk scored under this, and under the usual walk, that people did well near. */
export const LOW = 60;
const SHOWN = 3;

/** Where a date's chances are: one small file per date and area. */
export const chancesUrl = (date, area) => `${RECENTLY_URL}chances/${date}/${area}.json`;

/** Chances files as (spot id, part) -> Map(species id -> chance) or null, and every species they list. */
export function readChances(files) {
  const good = files.filter((f) => f?.schemaVersion === 1 && Array.isArray(f.species));
  const cache = new Map();
  return {
    savedAt: (part) => good.map((f) => f[part]?.savedAt).filter(Boolean).sort()[0] ?? null,
    at(id, part) {
      const key = `${id}|${part}`;
      if (!cache.has(key)) {
        const f = good.find((x) => x[part]?.spots?.[id]);
        const xs = f?.[part].spots[id];
        const m = xs ? new Map() : null;
        for (let i = 0; m && i < xs.length; i += 2) m.set(f.species[xs[i]], xs[i + 1] / 1000);
        cache.set(key, m);
      }
      return cache.get(key);
    },
    /** Whether the app gives this animal a chance in this part of the day at all: a water dragon after dark is not a miss. */
    scores: (part, speciesId) => good.some((f) => { const i = f.species.indexOf(speciesId); return i >= 0 && Object.values(f[part]?.spots ?? {}).some((xs) => xs.some((x, j) => j % 2 === 0 && x === i)); })
  };
}

/** Night is from 7pm to 6am, as for the saved chances. A find with no time is in neither. */
export const partOf = (r) => (!r.time ? null : Number(r.time.slice(0, 2)) >= 19 || Number(r.time.slice(0, 2)) < 6 ? 'night' : 'day');

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
/** 1 for the highest. Equals share a place. */
const placeOf = (x, xs) => 1 + xs.filter((y) => y > x).length;
const ORDINAL = ['', '', '2nd ', '3rd ', '4th ', '5th ', '6th ', '7th '];

/** The answer about the night itself. `rows`: every date with a score, as { score, count }. */
export function nightAnswer(row, rows, part, comingIn) {
  const word = part === 'day' ? 'day' : 'night';
  const scored = rows.filter((r) => r.score !== null);
  if (row.score === null) return { is: 'unknown', verdict: 'No score', text: `We have no score for this ${word}.` };
  const total = scored.reduce((a, r) => a + r.count, 0);
  if (scored.length < MIN_DATES || total < MIN_WEEK) return { is: 'unknown', verdict: 'Can\u2019t tell', text: `Too few finds were posted that week to compare one ${word} with another.` };
  const n = scored.length;
  const s = placeOf(row.score, scored.map((r) => r.score));
  const f = placeOf(row.count, scored.map((r) => r.count));
  const lowest = scored.every((r) => r.score >= row.score);
  const fewest = scored.every((r) => r.count >= row.count);
  const text = `It had our ${lowest ? 'lowest' : `${ORDINAL[s]}best`} score of the last ${n} ${word}s, and the ${fewest ? 'fewest' : `${ORDINAL[f]}most`} finds.`;
  const gap = (f - s) / (n - 1); // above 0: fewer finds than the score's place
  if (Math.abs(gap) <= 1 / 3) return { is: 'right', verdict: comingIn ? 'Right so far' : 'About right', text, high: Math.max(s, f) <= Math.ceil(n / 3), low: Math.min(s, f) > n - Math.ceil(n / 3) || (lowest && fewest) };
  if (gap < 0) return { is: 'wrong', verdict: 'Better than we said', text };
  if (comingIn) return { is: 'unknown', verdict: 'Too early to say', text: `${text} More may still be posted.` };
  return { is: 'wrong', verdict: 'Quieter than we said', text: `${text} That can also mean fewer people went out.` };
}

const HEAD = {
  high: ['A good', 'and it showed'], low: ['A quiet', 'as we said']
};
export function headline(night, part) {
  const word = part === 'day' ? 'day' : 'night';
  if (night.is === 'right') { const h = night.high ? HEAD.high : night.low ? HEAD.low : null; return h ? `${h[0]} ${word}, ${h[1]}` : 'About what we said'; }
  if (night.is === 'wrong') return night.verdict;
  return night.verdict === 'Too early to say' ? 'Too early to say' : `Not enough to judge this ${word}`;
}

/**
 * One date, worked out.
 * @param {object} o
 * @param {string} o.today  Local YYYY-MM-DD.
 * @param {string} o.date
 * @param {'day'|'night'} o.part
 * @param {object[]} o.spots  Spots in the search.
 * @param {object[]} o.feeds  data.sightings, with the newest joined in.
 * @param {Map<string, object>} o.speciesById
 * @param {Set<string>} o.targets
 * @param {object} o.kept  readKept()
 * @param {object|null} o.chances  readChances()
 * @param {(spot: object) => string|null} [o.parkOf]
 */
export function howWent({ today, date, part, spots, feeds, speciesById, targets, kept, chances, parkOf = () => null }) {
  const dates = Array.from({ length: NIGHTS }, (_, i) => addDays(today, -1 - i));
  const comingIn = dates.indexOf(date) < COMING_IN;
  const read = new Set(feeds.map((f) => f.id));
  const all = findsOn({ dates, spots, feeds, speciesById });
  const on = (d) => [...all.get(d).values()].filter((f) => partOf(f.r) === part && dateOf(f.r) === d);
  const scoreAt = (s, d) => kept.at(s.id, d, part);
  const rows = dates.map((d) => ({ date: d, count: on(d).length, score: median(spots.map((s) => scoreAt(s, d).score).filter((x) => x !== null)) }));
  const row = rows.find((r) => r.date === date);
  const night = nightAnswer(row, rows, part, comingIn);

  const finds = on(date);
  // Only these may be named with a walk.
  const open = finds.filter(({ r, sp }) => sp && !sp.threatened && !r.obscured);
  const near = new Set(finds.flatMap((f) => [...f.ids]));
  const scored = spots.filter((s) => read.has(s.id)).map((spot) => ({ spot, ...scoreAt(spot, date) })).filter((x) => x.score !== null).sort((a, b) => b.score - a.score || a.spot.id.localeCompare(b.spot.id));

  // What was posted from beside each walk, and by how many people.
  const walks = new Map();
  for (const f of open) {
    if (!f.r.nearWalk) continue;
    const w = walks.get(f.spot.id) ?? walks.set(f.spot.id, { spot: f.spot, people: new Set(), animals: new Map() }).get(f.spot.id);
    w.people.add(f.r.observer ?? f.r.url);
    const a = w.animals.get(f.sp.id) ?? w.animals.set(f.sp.id, { sp: f.sp, people: new Set(), sure: false }).get(f.sp.id);
    a.people.add(f.r.observer ?? f.r.url);
    a.sure ||= f.r.grade === 'research';
  }
  let judged = 0;
  let said = 0;
  const unlisted = [];
  const noShows = [];
  for (const w of walks.values()) {
    const list = chances?.at(w.spot.id, part);
    if (!list) continue;
    const order = [...list].filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]);
    const top = new Set(order.slice(0, TOP).map(([id]) => id));
    for (const a of w.animals.values()) {
      if (!chances.scores(part, a.sp.id)) continue;
      judged += 1;
      if (top.has(a.sp.id)) said += 1;
      if (!list.has(a.sp.id)) unlisted.push({ kind: 'unlisted', name: a.sp.commonName, id: a.sp.id, spot: w.spot, people: a.people.size, unsure: !a.sure });
    }
    const [first] = order;
    const sp = first && speciesById.get(first[0]);
    // A threatened animal nobody posted is nobody's business either.
    if (sp && !sp.threatened && first[1] >= SAID && w.people.size > 1 && !w.animals.has(sp.id)) noShows.push({ kind: 'no-show', name: sp.commonName, id: sp.id, spot: w.spot, people: w.people.size, chance: first[1] });
  }
  const low = [];
  for (const { spot, score } of scored) {
    if (score >= LOW || row.score === null || score >= row.score) continue;
    const mine = open.filter((f) => f.spot.id === spot.id && (!chances || !chances.savedAt(part) || chances.scores(part, f.sp.id)));
    if (mine.length > 1) low.push({ kind: 'low', spot, score, count: mine.length });
  }
  low.sort((a, b) => b.count - a.count);
  noShows.sort((a, b) => b.chance - a.chance);
  // One of each kind first, then more of any.
  const kinds = [unlisted, noShows, low];
  // The night itself, when it went against its score.
  const missed = night.is === 'wrong' ? [{ kind: 'date', verdict: night.verdict, score: row.score, count: row.count }] : [];
  for (let i = 0; missed.length < SHOWN && kinds.some((k) => k[i]); i++) for (const k of kinds) if (k[i] && missed.length < SHOWN) missed.push(k[i]);

  const long = new Map();
  for (const f of open) {
    const chance = chances?.at(f.spot.id, part)?.get(f.sp.id);
    if (!(chance > 0) || chance >= LONG_SHOT) continue;
    const had = long.get(f.sp.id);
    if (!had || (had.unsure && f.r.grade === 'research')) long.set(f.sp.id, { id: f.sp.id, name: f.sp.commonName, chance, when: timeWords(f.r, f.spot), place: placeWords(f.r, f.sp, f.spot, f.near[0] === 0, parkOf), unsure: f.r.grade !== 'research' });
  }
  const longShots = [...long.values()].sort((a, b) => Number(targets.has(b.id)) - Number(targets.has(a.id)) || a.chance - b.chance).slice(0, SHOWN);

  const best = scored.slice(0, BEST_WALKS);
  const share = judged ? said / judged : 0;
  return {
    date, part, comingIn, night, headline: headline(night, part), score: row.score, count: row.count,
    scorePlace: rows.filter((r) => r.score !== null).length > 1 && row.score !== null ? placeOf(row.score, rows.map((r) => r.score).filter((x) => x !== null)) : null,
    later: scored.some((x) => x.later), kept: scored.some((x) => !x.later),
    animals: { saved: Boolean(chances?.savedAt(part)), savedAt: chances?.savedAt(part) ?? null, judged, said, unlisted: unlisted.length,
      is: judged < MIN_ANIMALS ? 'unknown' : share >= 2 / 3 ? 'right' : share <= 1 / 3 ? 'wrong' : 'mixed' },
    walks: { best: best.length, tested: best.filter((x) => near.has(x.spot.id)).length, all: scored.length, near: scored.filter((x) => near.has(x.spot.id)).length },
    missed, longShots, checkedWalks: walks.size,
    untested: scored.filter((x) => !near.has(x.spot.id)).slice(0, SHOWN).filter((x) => x.score >= LOW)
  };
}

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const MARKS = { right: 'm7 12.5 3.4 3.4L17 9', mixed: 'M7 12h10', wrong: 'm8 8 8 8M16 8l-8 8', unknown: 'M9.2 9.3a2.9 2.9 0 1 1 4 2.7c-.8.4-1.2.9-1.2 1.9M12 17v.2' };
function icon(is) {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="hw-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11"/><path d="${MARKS[is]}"/></svg>`;
  return t.content.firstChild;
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const small = (p) => (p < 0.01 ? 'under 1%' : `${pct(p)}%`);
const level = (score, unsafe, part) => `go-${goForTen(score / 10, { vetoed: unsafe, unit: part }).level}`;
const clock = (iso) => new Date(iso).toLocaleTimeString('en-AU', { timeZone: 'Australia/Sydney', hour: 'numeric', minute: '2-digit' }).replace(/\s/g, '').toLowerCase();
const sydneyDate = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });

function animalsAnswer(h) {
  const { animals: a, checkedWalks } = h;
  if (!a.saved) return { is: 'unknown', verdict: 'Not saved', text: `We have no animal chances saved for this ${h.part}.` };
  if (!a.judged) return { is: 'unknown', verdict: 'Can\u2019t tell', text: checkedWalks ? 'Nothing we give a chance to was posted from right beside a walk.' : 'Nothing was posted from right beside a walk.' };
  const text = a.judged === 1 ? `1 animal was posted from beside our walks. It ${a.said ? 'was' : 'wasn\u2019t'} ${a.unlisted ? 'on our list' : `in our top ${TOP}`} for that walk.` : `${plural(a.judged, 'animal was', 'animals were')} posted from beside our walks. ${a.said === a.judged && a.said > 1 ? 'All' : a.said || 'None'} ${a.said === 1 ? 'was' : 'were'} in our top ${TOP} for that walk${a.unlisted ? `, and ${a.unlisted} ${a.unlisted === 1 ? 'wasn\u2019t' : 'weren\u2019t'} on our list` : ''}.`;
  return { is: a.is, verdict: { right: 'Mostly right', mixed: 'Mixed', wrong: 'Mostly wrong', unknown: 'Can\u2019t tell' }[a.is], text };
}
function walksAnswer(h) {
  const { walks: w, part } = h;
  if (!w.all) return { is: 'unknown', verdict: 'No scores', text: `We have no scores for this ${part}.` };
  return { is: 'unknown', verdict: `One ${part} can\u2019t say`, text: `${w.tested === 0 ? 'None' : w.tested} of our ${w.best === 1 ? 'only walk' : `${w.best} best walks`} had a find posted nearby. Across all ${w.all}, ${w.near} did.` };
}

function missedLine(m, part) {
  if (m.kind === 'date') return el('li', {}, el('b', {}, `The ${part} itself.`), ' A typical walk scored ', el('b', { class: `hw-n ${level(m.score, false, part)}` }, String(m.score)), `, and ${plural(m.count, 'find was', 'finds were')} posted.`);
  const name = m.id ? speciesLink(m.id, m.name) : null;
  if (m.kind === 'unlisted') return el('li', {}, name, ` wasn\u2019t on our list for ${m.spot.name}. ${m.people === 1 ? 'One person' : `${m.people} people`} posted one. `, m.unsure ? el('span', { class: 'meta' }, 'ID not confirmed') : null);
  if (m.kind === 'no-show') return el('li', {}, name, ` was our top pick at ${m.spot.name}, at ${pct(m.chance)}%. ${m.people} people posted from there, but not that one.`);
  return el('li', {}, el('b', {}, m.spot.name), ' scored only ', el('b', { class: `hw-n ${level(m.score, false, part)}` }, String(m.score)), `. ${m.count} finds were posted near it.`);
}

/** The page for one date. */
export function howBody(h, { where, part, checked, mark, go, first, last }) {
  const word = h.part;
  const arrow = (by, off, label, sign) => {
    const b = el('button', { type: 'button', class: 'hw-go', 'aria-label': label, 'data-how-go': String(by), ...(off ? { disabled: '' } : {}) }, sign);
    b.addEventListener('click', () => go(by));
    return b;
  };
  const answer = (title, a) => el('div', { class: `hw-an hw-${a.is}`, 'data-answer': title }, icon(a.is), el('div', {}, el('div', { class: 'hw-row' }, el('h3', {}, title), el('b', {}, a.verdict)), el('p', {}, a.text)));
  const words = new Date(`${h.date}T12:00:00Z`).toLocaleDateString('en-AU', { weekday: 'long', timeZone: 'UTC' });
  const missing = h.missed.length || (h.animals.saved && h.checkedWalks);
  return [
    el('div', { class: 'hw-date' }, arrow(-1, first, 'The one before', '\u2039'),
      el('div', {}, el('b', {}, `${words} ${dayText(h.date)}`), el('div', { class: 'meta' }, `${word === 'day' ? 'Day' : 'Night'}, ${where}`)), arrow(1, last, 'The one after', '\u203a')),
    el('section', { class: 'card' }, el('div', { class: 'hw-head' }, h.headline), part ? el('div', { class: 'meta' }, 'Some areas could not be loaded, so this is only part of it.') : null, h.comingIn ? el('div', { class: 'meta' }, 'So far. Finds are still coming in.') : null,
      el('div', { class: 'hw-two' },
        el('div', {}, el('b', h.score === null ? {} : { class: `hw-n ${level(h.score, false, word)}` }, h.score === null ? 'None' : String(h.score)), el('span', {}, 'our score for a typical walk')),
        el('div', {}, el('b', {}, String(h.count)), el('span', {}, `${h.count === 1 ? 'find' : 'finds'} posted near ${plural(h.walks.near, 'walk')}`)))),
    el('section', { class: 'card' }, answer(`The ${word}`, h.night), answer('The animals', animalsAnswer(h)), answer('The walks', walksAnswer(h))),
    missing ? el('section', { class: 'card hw-miss' }, el('h3', {}, 'What we missed'),
      h.missed.length ? el('ul', { class: 'hw-list' }, h.missed.map((m) => missedLine(m, word))) : el('p', {}, 'Nothing that shows in the finds posted so far.')) : null,
    h.longShots.length ? el('section', { class: 'card' }, el('h3', {}, 'Long shots that came in'), el('ul', { class: 'hw-list' }, h.longShots.map((x) => el('li', {},
      el('div', { class: 'hw-row' }, el('span', {}, mark(x.id), speciesLink(x.id, x.name), ' ', sciName(x.id)), el('span', { class: 'hw-said' }, `we said ${small(x.chance)}`)),
      el('div', { class: 'meta' }, [x.place, x.when, x.unsure ? 'ID not confirmed' : null].filter(Boolean).join(', ')))))) : null,
    h.untested.length ? el('section', { class: 'card' }, el('h3', {}, 'Big picks nobody posted from'), el('div', { class: 'meta' }, 'Untested, not wrong.'),
      el('ul', { class: 'hw-list' }, h.untested.map((x) => el('li', { class: 'hw-row' }, el('span', {}, x.spot.name), el('b', { class: `hw-n ${level(x.score, x.unsafe, word)}` }, String(x.score)))))) : null,
    el('p', { class: 'meta' }, 'Finds are what people chose to post on ', el('a', { href: 'https://www.inaturalist.org/', target: '_blank', rel: 'noopener' }, 'iNaturalist'), ` near these walks, with a time. ${checked} More people out means more finds. Nobody posts \u201clooked and found nothing\u201d, so a walk with no posts is untested, not wrong. About 9 in 10 finds are up within 3 days.`),
    el('p', { class: 'meta' }, [
      h.animals.savedAt ? `The animal chances were saved at ${clock(h.animals.savedAt)} on ${dayText(sydneyDate(h.animals.savedAt))}, Sydney time, before anyone went out.` : null,
      h.later && !h.kept ? `The scores were worked out later from that ${word}\u2019s weather, because we had not started keeping them.` : h.later ? `Most scores were kept from before the ${word}. Ones for newer walks were worked out later.` : h.kept ? `The scores are the ones we gave before the ${word}, never changed afterwards.` : null,
      'A typical walk is the middle one of them all. Threatened animals count as finds but are never named with a walk.'].filter(Boolean).join(' '))
  ].filter(Boolean);
}

let shown = null;
/** What the open page shows ({ date, part }), or null: kept while an animal's profile is open. */
export const howShown = () => shown;
export const closeHow = () => document.querySelector('#how-went .help-x')?.click();

/**
 * @param {object} o
 * @param {string[]} o.dates  Newest first.
 * @param {{ date: string, part: string }} o.start
 * @param {(date: string, part: string) => { h: object, where: string, part: boolean, checked: string, mark: Function }} o.work
 * @param {(date: string) => Promise<void>|null} o.load  Gets a date's chances; null when they are in hand.
 */
export function openHow({ dates, start, work, load }) {
  if (document.getElementById('how-went')) return;
  const from = document.activeElement;
  shown = { ...start };
  let after = () => {};
  const body = el('div', { class: 'help-body', 'aria-live': 'polite' });
  const close = el('button', { type: 'button', class: 'help-x', 'aria-label': 'Close' }, '\u00d7');
  const box = el('div', { id: 'how-went', class: 'help hw', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'How did we go?' },
    el('div', { class: 'help-top' }, el('h2', {}, 'How did we go?'), close), body);
  const draw = () => {
    const i = dates.indexOf(shown.date);
    const { h, ...rest } = work(shown.date, shown.part);
    body.replaceChildren(...howBody(h, { ...rest, first: i >= dates.length - 1, last: i <= 0, go: (by) => {
      shown.date = dates[i - by];
      box.scrollTop = 0;
      after = () => { const b = body.querySelector(`[data-how-go="${by}"]`); (b?.disabled ? body.querySelector('[data-how-go]:not(:disabled)') : b)?.focus({ preventScroll: true }); };
      show();
    } }));
    after();
  };
  const show = () => {
    const { date } = shown;
    const wait = load(date);
    if (!wait) { draw(); return; }
    // Never half the finds first and the rest a moment later.
    body.replaceChildren(el('p', { class: 'hw-wait' }, 'Getting that night\u2019s numbers\u2026'.replace('night', shown.part)));
    wait.then(() => { if (box.isConnected && shown?.date === date) { draw(); } });
  };
  const shut = () => { box.remove(); shown = null; document.removeEventListener('keydown', onKey); from?.focus?.({ preventScroll: true }); };
  const onKey = (e) => {
    if (e.key === 'Escape') { shut(); return; }
    if (e.key !== 'Tab') return;
    // Keep the keyboard inside the page while it covers the app.
    const all = [...box.querySelectorAll('button:not(:disabled), a')].filter((x) => x.offsetParent);
    const end = e.shiftKey ? all[0] : all.at(-1);
    if (document.activeElement === end) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0]).focus(); }
  };
  close.addEventListener('click', shut);
  document.addEventListener('keydown', onKey);
  document.body.append(box);
  show();
  close.focus({ preventScroll: true });
}
