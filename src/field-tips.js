// Field tips in Intel (layout C, checklist and tabs, Lucas's pick). General tips
// per kind of animal have their own checklist page; each species page gets its
// own under Find it (exactly where to look today or tonight, picked by the
// forecast), its planning tips under Season and a few good facts under About.
// Data: data/field-tips.json. Every tip links its source, and says whether it
// comes from a study, an expert guide, a real find or is our estimate.

import { readStore, writeStore } from './log-core.js';

export const BASIS = { study: 'From a study', guide: 'Expert advice', account: 'From a real find', estimate: 'Our estimate' };

/** Chip labels for the general tips, in the order they show. */
export const KINDS = [['any', 'Any trip'], ['frog', 'Frogs'], ['snake', 'Snakes'], ['gecko', 'Geckos'], ['dayreptile', 'Day reptiles'], ['skink', 'Skinks'], ['dragon', 'Dragons and goannas'], ['turtle', 'Turtles']];

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids.filter(Boolean));
  return node;
}

const link = (s, text) => el('a', { href: s.url, target: '_blank', rel: 'noopener', title: s.title, 'aria-label': `${text}: ${s.title}` }, text);
/** "Expert advice · 2nd source", each part a link to where it comes from. */
function sourceLine(first, sources) {
  return el('small', {}, ...sources.flatMap((s, i) => (i ? [' · ', link(s, ['2nd source', '3rd source'][i - 1] || `${i + 1}th source`)] : [link(s, first)])));
}

const tipList = (tips) => (tips.length ? el('ol', { class: 'ft-tips' }, ...tips.map((t) => el('li', {},
  el('div', {}, t.if ? el('span', { class: 'ft-if' }, ifText(t.if)) : null, el('b', {}, t.title), el('p', {}, t.text), sourceLine(BASIS[t.basis], t.sources))))) : null);

/** What each condition on a tip is called on screen. */
export const IF_TEXT = { wet: 'after rain', dry: 'when it is dry', warm: 'when it is warm', cool: 'when it is cool', hot: 'when it is hot', sunny: 'when it is sunny', cloudy: 'when it is cloudy' };
const ifText = (list) => { const s = list.map((c, i) => (i && list[i - 1] !== 'wet' ? IF_TEXT[c].replace('when it is ', '') : IF_TEXT[c])).join(' or '); return s[0].toUpperCase() + s.slice(1); };

/**
 * Which conditions fit the forecast. `w` is the scorer's weather for the
 * species' group; `day` for animals out by day. The limits are our own plain
 * reading of wet, warm and so on, not from a study: they only pick which
 * tips come first and never touch a score.
 */
export function conditionsNow(w, day = false) {
  const on = new Set();
  if (!w) return on;
  const put = (name, value, test) => { if (Number.isFinite(value) && test(value)) on.add(name); };
  put('wet', w.rain72, (mm) => mm >= 10);
  put('dry', w.rain72, (mm) => mm < 2);
  put('hot', w.dayMax, (c) => c >= 30);
  put('warm', day ? w.dayMax : w.tempWindow, (c) => c >= (day ? 25 : 20));
  put('cool', day ? w.dayMax : w.tempWindow, (c) => c < (day ? 22 : 15));
  if (day) {
    put('sunny', w.cloudDay, (pc) => pc < 40);
    put('cloudy', w.cloudDay, (pc) => pc >= 70);
  }
  return on;
}

/** Split a species' tips: where to look now (tips for this weather first), how to spot it, and what to plan for. */
export function sortTips(tips, on) {
  const look = tips.filter((t) => t.about === 'look');
  const fits = (t) => t.if.some((c) => on.has(c));
  return {
    look: [...look.filter((t) => t.if && fits(t)), ...look.filter((t) => !t.if)],
    spot: tips.filter((t) => t.about === 'spot'),
    plan: [...tips.filter((t) => t.about === 'plan'), ...look.filter((t) => t.if && !fits(t))]
  };
}

/** "Near Hornsby tonight: 19 °C, 12 mm of rain in the last 3 days." Null without a forecast. */
export function weatherLine(w, day, place) {
  const temp = day ? w?.dayMax : w?.tempWindow;
  if (!Number.isFinite(temp)) return null;
  const sky = !day || !Number.isFinite(w.cloudDay) ? null : w.cloudDay < 40 ? 'mostly sunny' : w.cloudDay >= 70 ? 'cloudy' : 'some cloud';
  const mm = Number.isFinite(w.rain72) ? Math.round(w.rain72) : null;
  const rain = mm === null ? null : mm ? `${mm} mm of rain in the last 3 days` : 'no rain in the last 3 days';
  return `${place ? `Near ${place} ` : ''}${day ? 'today' : 'tonight'}: ${[`${day ? 'up to' : 'about'} ${Math.round(temp)} °C`, sky, rain].filter(Boolean).join(', ')}.`.replace(/^t/, 'T');
}

const factList = (facts) => (facts?.length ? el('ul', { class: 'ft-facts' }, ...facts.map((f) => el('li', {}, `${f.text} `, sourceLine('Source', f.sources)))) : null);

/**
 * The tips for one species, or null when none are written yet: where to look
 * in this weather, how to spot it, what to plan for, and facts. Tips are null
 * for species nobody should go looking for.
 */
export function speciesTips(id, records = [], { weather = null, day = false, place = '' } = {}) {
  const r = records.find((x) => x.kind === 'species' && x.id === id);
  if (!r) return null;
  const t = sortTips(r.tips, conditionsNow(weather, day));
  return { look: tipList(t.look), spot: tipList(t.spot), plan: tipList(t.plan), weather: weatherLine(weather, day, place), facts: factList(r.facts), odd: factList(r.odd) };
}

export const TICKS_KEY = 'hf.tipTicks.v1';
const TICKS_LAST = 12 * 3600000; // one outing, past midnight included

/** Tips ticked on this outing: a set of "kind|title", empty 12 hours after the last tick. */
export function readTicks(store, now = Date.now()) {
  const t = readStore(store, TICKS_KEY, null);
  return new Set(Array.isArray(t?.done) && now - t.at < TICKS_LAST ? t.done : []);
}

const kindsWith = (records) => KINDS.map(([id, label]) => ({ label, r: records.find((x) => x.kind === 'animals' && x.id === id) })).filter((k) => k.r);

/** The row in the Intel list that opens the Field tips page, or null when there are no tips. */
export function tipsLink(records = [], onOpen = () => {}) {
  if (!kindsWith(records).length) return null;
  const b = el('button', { type: 'button', class: 'card ft-link' }, el('b', {}, 'Field tips'), el('span', { class: 'meta' }, 'Small things that help you find more.'));
  b.addEventListener('click', onOpen);
  return b;
}

/**
 * The general tips as a checklist, one kind of animal at a time.
 * @param {{tipsKind?: string}} state remembered between draws
 * @param {Storage} store where ticks are kept
 */
export function tipsPage(records = [], state = {}, store = globalThis.localStorage) {
  const kinds = kindsWith(records);
  const body = el('div', { class: 'card ft-page' });
  // Shown once something is ticked (Lucas, 28 Dec 2026).
  const note = el('p', { class: 'ft-reset', role: 'status' });
  let timer;
  /** Match the boxes and the reminder to what is still ticked, and look again when the 12 hours are up. */
  const refresh = () => {
    clearTimeout(timer);
    const done = readTicks(store);
    for (const box of body.querySelectorAll('input[data-tick]')) box.checked = done.has(box.dataset.tick);
    note.textContent = done.size ? 'This checklist resets after 12 hours' : '';
    if (done.size) timer = setTimeout(() => { if (note.isConnected) refresh(); }, readStore(store, TICKS_KEY, null).at + TICKS_LAST - Date.now() + 50);
  };
  // A phone asleep in a pocket pauses timers, so look again when the app is back on screen.
  const onShow = () => {
    if (!note.isConnected) document.removeEventListener('visibilitychange', onShow);
    else if (!document.hidden) refresh();
  };
  document.addEventListener('visibilitychange', onShow);
  const chips = el('div', { class: 'in-groups', role: 'group', 'aria-label': 'Tips for' });
  const check = (kind, t) => {
    const key = `${kind}|${t.title}`;
    const box = el('input', { type: 'checkbox', 'data-tick': key });
    box.addEventListener('change', () => {
      const done = readTicks(store);
      if (box.checked) done.add(key); else done.delete(key);
      writeStore(store, TICKS_KEY, { at: Date.now(), done: [...done] });
      refresh();
    });
    return el('li', {}, el('label', {}, box, el('span', {}, el('b', {}, t.title), el('span', { class: 'ft-text' }, t.text))), sourceLine(BASIS[t.basis], t.sources));
  };
  const show = (id) => {
    state.tipsKind = id;
    const { r } = kinds.find((k) => k.r.id === id);
    for (const b of chips.children) b.setAttribute('aria-pressed', String(b.dataset.tips === id));
    body.replaceChildren(...[r.lead && el('p', { class: 'ft-lead' }, r.lead),
      ...[['before', 'Before you go'], ['during', 'While you look']].flatMap(([when, title]) => {
        const tips = r.tips.filter((t) => t.when === when);
        return tips.length ? [el('h3', {}, title), el('ul', { class: 'ft-checks' }, ...tips.map((t) => check(id, t)))] : [];
      })].filter(Boolean));
    refresh();
  };
  for (const { label, r } of kinds) {
    const b = el('button', { type: 'button', class: 'chip', 'data-tips': r.id }, label);
    b.addEventListener('click', () => show(r.id));
    chips.append(b);
  }
  if (kinds.length) show(kinds.some((k) => k.r.id === state.tipsKind) ? state.tipsKind : kinds[0].r.id);
  return [chips, note, body];
}
