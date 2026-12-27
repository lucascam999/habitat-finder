// Field tips in Intel (layout C, checklist and tabs, Lucas's pick). General tips
// per kind of animal have their own checklist page; each species page gets its
// own steps under Find it and a few good facts under About.
// Data: data/field-tips.json. Every tip links its source, and says whether it
// comes from a study, an expert guide, a real find or is our estimate.

import { readStore, writeStore } from './log-core.js';

export const BASIS = { study: 'From a study', guide: 'Expert advice', account: 'From a real find', estimate: 'Our estimate' };

/** Chip labels for the general tips, in the order they show. */
export const KINDS = [['any', 'Any trip'], ['frog', 'Frogs'], ['snake', 'Snakes'], ['gecko', 'Geckos'], ['dayreptile', 'Day reptiles'], ['turtle', 'Turtles']];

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

const tipList = (tips) => el('ol', { class: 'ft-tips' }, ...tips.map((t) => el('li', {},
  el('div', {}, el('b', {}, t.title), el('p', {}, t.text), sourceLine(BASIS[t.basis], t.sources)))));

/** The steps for one species, or null when none are written yet. Tips are null for species nobody should go looking for. */
export function speciesTips(id, records = []) {
  const r = records.find((x) => x.kind === 'species' && x.id === id);
  return r ? { tips: r.tips.length ? tipList(r.tips) : null, facts: r.facts?.length ? el('ul', { class: 'ft-facts' }, ...r.facts.map((f) => el('li', {}, `${f.text} `, sourceLine('Source', f.sources)))) : null } : null;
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
  const chips = el('div', { class: 'in-groups', role: 'group', 'aria-label': 'Tips for' });
  const check = (kind, t) => {
    const key = `${kind}|${t.title}`;
    const box = el('input', { type: 'checkbox' });
    box.checked = readTicks(store).has(key);
    box.addEventListener('change', () => {
      const done = readTicks(store);
      if (box.checked) done.add(key); else done.delete(key);
      writeStore(store, TICKS_KEY, { at: Date.now(), done: [...done] });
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
  };
  for (const { label, r } of kinds) {
    const b = el('button', { type: 'button', class: 'chip', 'data-tips': r.id }, label);
    b.addEventListener('click', () => show(r.id));
    chips.append(b);
  }
  if (kinds.length) show(kinds.some((k) => k.r.id === state.tipsKind) ? state.tipsKind : kinds[0].r.id);
  return [chips, body, el('p', { class: 'meta in-foot' }, 'Ticks clear by themselves after 12 hours, ready for the next trip.')];
}
