// "To assign": the one list of iNaturalist sightings the app could not place
// for sure (Lucas, 24 Dec 2026). He picks the walk or the spot, or says
// somewhere else. Walk picks are saved with setWalkOf(), so the night review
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

/** The card, or null with nothing to assign and nothing to undo. */
export function assignCard(rows, { when, walkName, spotName, last = null, onPick, onUndo }) {
  if (!rows.length && !last) return null;
  const item = (r) => el('li', { class: 'rv-pend', 'data-assign': r.ids[0] },
    r.photo ? el('img', { src: r.photo, alt: '', width: '44', height: '44', loading: 'lazy' }) : null,
    el('div', { class: 'rv-other' }, el('a', { href: r.url, target: '_blank', rel: 'noopener' }, r.name),
      el('div', { class: 'meta' }, `${when(r.at)}${r.hidden ? ', place hidden by iNaturalist' : ''}`),
      el('div', { class: 'rv-which', role: 'group', 'aria-label': `Where was ${r.name}?` },
        ...r.walks.map((id) => chip(`Walk: ${walkName(id)}`, { 'data-to-walk': id }, () => onPick(r, { walk: id }, walkName(id)))),
        ...r.spots.map((id) => chip(spotName(id), { 'data-to-spot': id }, () => onPick(r, { spot: id }, spotName(id)))),
        chip('Somewhere else', { 'data-to-none': '' }, () => onPick(r, {}, 'somewhere else')))));
  const undo = last ? el('p', { class: 'meta', role: 'status' }, `${last.name}: ${last.to}. `, (() => { const b = el('button', { type: 'button', class: 'linkish', 'data-assign-undo': '' }, 'Undo'); b.addEventListener('click', onUndo); return b; })()) : null;
  const first = rows.slice(0, 3);
  const rest = rows.slice(3);
  return el('section', { class: 'card tile as-card', 'data-assign-card': '', 'aria-label': 'To assign' },
    el('div', { class: 'label' }, rows.length ? `To assign (${rows.length})` : 'To assign'),
    rows.length ? el('p', { class: 'meta' }, 'iNaturalist sightings that could be from more than one walk or spot. They are not linked to a walk until you pick.') : el('p', { class: 'meta' }, 'All done.'),
    undo,
    first.length ? el('ul', { class: 'rv-herps' }, ...first.map(item)) : null,
    rest.length ? el('details', { class: 'rv-fold' }, el('summary', {}, `${rest.length} more`), el('ul', { class: 'rv-herps' }, ...rest.map(item))) : null);
}
