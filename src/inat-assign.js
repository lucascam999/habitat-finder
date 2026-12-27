// "Pending observations", the one list of iNaturalist sightings waiting on him,
// and toAssign(), the ones in it that the app could not place for sure
// (Lucas, 24 Dec 2026). He picks the walk or the spot, or says
// somewhere else. Walk picks are saved with setWalkOf(), so the review
// and this list always agree. Until he picks, a sighting is on no walk.
//
// Only sightings with a real choice are listed. One that is near none of our
// walks or spots has nothing to pick from and is left alone.
import { readStore, writeStore } from './log-core.js';
import { setWalkOf } from './inat-walks.js';

export const SPOT_OF_KEY = 'hf.inatSpotOf.v1';
/** The spot he put a sighting at by hand ('none' for elsewhere). */
export const readSpotOf = (store = globalThis.localStorage) => readStore(store, SPOT_OF_KEY, {});
const setSpotOf = (ids, spotId, store) => writeStore(store, SPOT_OF_KEY, { ...readSpotOf(store), ...Object.fromEntries(ids.map((id) => [id, spotId])) });

/** Save a pick: { walk } or { spot } or neither. An empty pick with undo puts it back on the list. */
export function assign(ids, pick, store = globalThis.localStorage) {
  if (pick.undo) { setWalkOf(ids, undefined, store); setSpotOf(ids, undefined, store); return; }
  setWalkOf(ids, pick.walk ?? 'none', store);
  setSpotOf(ids, pick.walk ? undefined : pick.spot ?? 'none', store);
}

/**
 * @param {object[]} finds  placedFinds(): reptiles and frogs
 * @param {object[]} others  pending rows of walkSightings() over all walks: [{ id, name, at, walks, ... }]
 * @param {{ name: (speciesId: string) => string, spotOfWalk: (walkId: string) => string|null }} o
 * @returns {{ ids: number[], name: string, at: string, url: string, photo: string|null, hidden: boolean, walks: string[], spots: string[] }[]} newest first
 */
export function toAssign(finds, others, { name, spotOfWalk }) {
  const out = [];
  const listed = new Set();
  for (const f of finds) {
    if (!f.at || f.walkId) continue;
    const walks = f.pending || [];
    const there = new Set(walks.map(spotOfWalk));
    const spots = (f.spot?.near || (walks.length && f.spot?.id ? [f.spot.id] : [])).filter((id) => !there.has(id));
    if (!walks.length && !spots.length) continue;
    f.ids.forEach((id) => listed.add(id));
    out.push({ ids: f.ids, name: name(f.speciesId), at: f.at, url: f.url, photo: null, hidden: f.hidden, walks, spots });
  }
  for (const x of others) {
    const same = out.find((r) => r.ids.includes(x.id));
    if (same) same.photo ??= x.photo;
    if (listed.has(x.id)) continue;
    listed.add(x.id);
    out.push({ ids: [x.id], name: x.name, at: x.at, url: x.url, photo: x.photo ?? null, hidden: x.hidden, walks: x.walks, spots: [] });
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v);
  for (const c of children) if (c) node.append(c);
  return node;
}
const chip = (text, attrs, fn) => { const b = el('button', { type: 'button', class: 'chip', ...attrs }, text); b.addEventListener('click', fn); return b; };

/** One sighting: photo, name, a line about it, and its buttons underneath. */
export function obsRow(r, meta, buttons, attrs = {}) {
  return el('li', { class: 'rv-pend', ...attrs },
    r.photo ? el('img', { src: r.photo, alt: '', width: '44', height: '44', loading: 'lazy' }) : null,
    el('div', { class: 'rv-other' }, el('a', { href: r.url, target: '_blank', rel: 'noopener' }, r.name), el('div', { class: 'meta' }, meta),
      el('div', { class: 'rv-which', role: 'group', 'aria-label': `Where was ${r.name}?` }, ...buttons)));
}

/**
 * "Pending observations" at the top of the Log (Lucas, 28 Dec 2026): every
 * iNaturalist sighting he has not decided on, in one place. Ones that fit one
 * walk are grouped under it. The rest, `unsure` from toAssign(), ask where.
 * Null with nothing waiting and nothing to undo.
 * @param {{ id: string, name: string, when: string, rows: object[] }[]} walks  rows: [{ ids, name, meta, url, photo }]
 * @param {object} o { when(at), walkName(id), spotName(id), last: { text } | null, open: Set, onAdd([{ id, ids }], text), onLeave(ids, name, walk), onPick(row, pick, to), onUndo() }
 */
export function pendingCard(walks, unsure, { when, walkName, spotName, last = null, open, onAdd, onLeave, onPick, onUndo }) {
  const kinds = walks.reduce((n, w) => n + w.rows.length, 0);
  const total = kinds + unsure.length;
  if (!total && !last) return null;
  const idsOf = (w) => w.rows.flatMap((r) => r.ids);
  const group = (w, i) => {
    // The newest walk starts open.
    const shown = open.has(w.id) || (i === 0 && !open.has(`shut:${w.id}`));
    const box = el('details', { class: 'rv-fold', 'data-pending-walk': w.id, open: shown ? '' : null },
      el('summary', {}, `${w.name}, ${w.when} (${w.rows.length})`),
      el('ul', { class: 'rv-herps' }, ...w.rows.map((r) => obsRow(r, r.meta, [
        chip('Add', { 'aria-label': `Add ${r.name}` }, () => onAdd([{ id: w.id, ids: r.ids }], `${r.name} added to ${w.name}.`)),
        chip('Not this walk', { 'aria-label': `${r.name} is not from this walk` }, () => onLeave(r.ids, r.name, w))]))));
    box.addEventListener('toggle', () => { open.delete(box.open ? `shut:${w.id}` : w.id); open.add(box.open ? w.id : `shut:${w.id}`); });
    return box;
  };
  const ask = (r) => obsRow(r, `${when(r.at)}${r.hidden ? ', place hidden by iNaturalist' : ''}`, [
    ...r.walks.map((id) => chip(`Walk: ${walkName(id)}`, { 'data-to-walk': id }, () => onPick(r, { walk: id }, walkName(id)))),
    ...r.spots.map((id) => chip(spotName(id), { 'data-to-spot': id }, () => onPick(r, { spot: id }, spotName(id)))),
    chip('Somewhere else', { 'data-to-none': '' }, () => onPick(r, {}, 'somewhere else'))], { 'data-assign': r.ids[0] });
  const undo = last ? el('p', { class: 'meta', role: 'status' }, `${last.text} `, (() => { const b = el('button', { type: 'button', class: 'linkish', 'data-assign-undo': '' }, 'Undo'); b.addEventListener('click', onUndo); return b; })()) : null;
  const all = kinds ? chip('Add all', { 'data-add-all': '', 'aria-label': 'Add all to their walks' }, () => onAdd(walks.map((w) => ({ id: w.id, ids: idsOf(w) })), `Added ${kinds} to ${walks.length === 1 ? walks[0].name : `${walks.length} walks`}.`)) : null;
  return el('section', { class: 'card tile as-card', 'data-assign-card': '', 'aria-label': 'Pending observations' },
    el('div', { class: 'rv-toprow' }, el('div', { class: 'label' }, total ? `Pending observations (${total})` : 'Pending observations'), all),
    total ? null : el('p', { class: 'meta' }, 'All done.'),
    undo,
    ...walks.slice(0, 4).map(group),
    walks.length > 4 ? el('details', { class: 'rv-fold' }, el('summary', {}, `${walks.length - 4} more walks`), ...walks.slice(4).map((w) => group(w, 1))) : null,
    unsure.length ? el('div', { class: 'label rv-gap' }, 'Where were these from?') : null,
    unsure.length ? el('ul', { class: 'rv-herps' }, ...unsure.slice(0, 3).map(ask)) : null,
    unsure.length > 3 ? el('details', { class: 'rv-fold' }, el('summary', {}, `${unsure.length - 3} more`), el('ul', { class: 'rv-herps' }, ...unsure.slice(3).map(ask))) : null);
}
