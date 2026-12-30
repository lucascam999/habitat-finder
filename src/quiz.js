// Name that herp (Lucas, 31 Dec 2026): a photo quiz in Intel on the animals in
// someone's range, asking more often about the ones they get wrong. One photo,
// four names (layout A). A wrong pick shows both animals side by side with the
// thing that tells them apart. Loaded when it is opened, not with the app.
//
// The first half has no DOM. It never offers two animals a photo can't settle.
import { lookalikesFor, side, snakeWarning } from './lookalikes.js';
import { sciName } from './species-link.js';
import { openViewer, photoUrl } from './species-photos.js';

/** What someone knows: { speciesId: [right in a row, times asked, last mixed up with or null] }. Flat, so two phones' copies join. */
export const QUIZ_KEY = 'hf.herpQuiz.v1';
export const ROUND = 10;
/** Right this many times in a row counts as known (said as "twice" on the last page). Judgement call. */
export const KNOWN = 2;
/** A missed animal comes back this many questions later in the same round. Judgement call. */
const AGAIN = 3;

// Toadlets that FrogID tells apart mostly by belly, groin and call: judgement call for the whole genus.
const NOT_BY_PHOTO = new Set(['Uperoleia']);
// A recorded difference that a photo of the animal sitting there would not show.
const HIDDEN = /looks? the same|cannot be told|can't settle|hard to tell|by (its )?call|different call|by (call|place|range)|scales|belly|groin|thigh|armpit/i;
const genus = (sp) => sp.scientificName.split(' ')[0];

const noteOn = (sp, other, profiles) => profiles.get(sp.id)?.identification?.lookAlikes?.find((l) => l.name.includes(other.commonName));
/** What a profile says tells the two apart, whichever of them says it. */
const tellApart = (a, b, profiles) => (noteOn(a, b, profiles) ?? noteOn(b, a, profiles))?.howToTell ?? null;

/** Whether a photo can fairly settle which of the two it is. */
export function fairPair(a, b, { pairs, profiles }) {
  const pair = lookalikesFor(a.id, pairs).find((p) => p.other.speciesId === b.id);
  if (pair) return pair.byEye !== 'hard';
  if (genus(a) !== genus(b)) return !/looks? the same|cannot be told/i.test(tellApart(a, b, profiles) ?? '');
  if (NOT_BY_PHOTO.has(genus(a))) return false;
  const said = [a, b].map((s) => profiles.get(s.id)?.identification?.features ?? '').join(' ');
  return !HIDDEN.test(tellApart(a, b, profiles) ?? '') && !/looks? the same|cannot be told/i.test(said);
}

/** Photos that show the animal, not one part of it. Plain views first, until it has been named once. */
export function askable(photos = [], streak = 0) {
  const whole = photos.filter((p) => !['belly', 'pair', 'marking'].includes(p.view));
  const plain = whole.filter((p) => !p.shows && ['whole', 'side', 'above', 'front'].includes(p.view));
  return streak < 1 && plain.length ? plain : whole.length ? whole : photos;
}

/** How often to ask: missed ones most, new ones next, known ones now and then. Judgement calls. */
export function weightOf(rec) {
  if (!rec) return 3;
  const [streak] = rec;
  return streak === 0 ? 8 : streak < KNOWN ? 3 : streak < 4 ? 1 : 0.4;
}

/** n of the list, no two the same, by weight. */
export function draw(list, weight, n, rand = Math.random) {
  return list.map((x) => [Math.log(1 - rand()) / weight(x), x]).sort((a, b) => b[0] - a[0]).slice(0, n).map(([, x]) => x);
}

/**
 * The three wrong names: the one they mixed it up with last, then its
 * lookalikes and relations. An animal they have not named yet gets one close
 * one, and more each time they get it right.
 */
export function wrongNames(sp, pool, rec, ctx, rand = Math.random) {
  const fair = pool.filter((o) => o.id !== sp.id && fairPair(sp, o, ctx));
  const alike = new Set(lookalikesFor(sp.id, ctx.pairs).map((p) => p.other.speciesId));
  const close = (o) => (o.id === rec?.[2] ? 20 : 0) + (alike.has(o.id) ? 6 : 0) + (genus(o) === genus(sp) ? 3 : 0) + (o.family === sp.family ? 2 : 0) + rand() * 2;
  const same = fair.filter((o) => o.taxon === sp.taxon);
  const near = same.map((o) => [close(o), o]).sort((a, b) => b[0] - a[0]).slice(0, Math.min(3, 1 + (rec?.[0] ?? 0))).map(([, o]) => o);
  const rest = (list) => draw(list.filter((o) => !near.includes(o)), () => 1, 3 - near.length, rand);
  near.push(...rest(same));
  if (near.length < 3) near.push(...rest(fair));
  return near;
}

// ---- Photos from iNaturalist (Lucas, 31 Dec 2026): so it is the animal that is learnt, not a few pictures ----

const LICENCES = ['cc0', 'cc-by', 'cc-by-nc', 'cc-by-sa', 'cc-by-nc-sa']; // no ND: photos are cropped to the frame
// Observers' own labels on a photo: dead, or eggs, tadpoles, sheds, tracks and so on.
const NOT_ASKED = new Set([19, 20, 6, 7, 25, 26, 27, 28, 30, 35]);
const FIELDS = '(id:!t,obscured:!t,num_identification_agreements:!t,num_identification_disagreements:!t,annotations:(controlled_value_id:!t),user:(login:!t,name:!t),photos:(id:!t,url:!t,license_code:!t,original_dimensions:(width:!t,height:!t)))';

/** The 100 records people liked most, because those photos show the animal. No place is asked for. */
export const photosUrl = (taxonId) => `https://api.inaturalist.org/v2/observations?${new URLSearchParams({
  taxon_id: taxonId, quality_grade: 'research', sounds: 'false', photo_license: LICENCES.join(','), per_page: 100, order_by: 'votes', order: 'desc', fields: FIELDS
})}`;

/** The ones fit to ask about: two or more people agree on the name and nobody disagrees. The first photo is the one the observer led with. */
export function usable(results = []) {
  return results.flatMap((o) => {
    const p = o.photos?.[0];
    const at = /^https:\/\/inaturalist-open-data\.s3\.amazonaws\.com\/photos\/(\d+)\/\w+\.(\w+)/.exec(p?.url ?? '');
    const size = p?.original_dimensions;
    if (!at || !LICENCES.includes(p.license_code) || !(Math.min(size?.width, size?.height) >= 700)) return [];
    if (!(o.num_identification_agreements >= 2) || o.num_identification_disagreements || o.annotations?.some((a) => NOT_ASKED.has(a.controlled_value_id))) return [];
    return [{ photoId: Number(at[1]), ext: at[2], view: 'another', by: o.user?.name || o.user?.login || 'iNaturalist', licence: p.license_code, ...(o.obscured ? {} : { observationId: o.id }) }];
  });
}

const online = new Map(); // species id -> its photos, for as long as the app is open
/** More photos of an animal. None with no signal: then the app's own are used. */
function morePhotos(sp) {
  if (!online.has(sp.id)) {
    online.set(sp.id, fetch(photosUrl(sp.inatTaxonId), { signal: AbortSignal.timeout(5000) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((got) => usable(got.results))
      .catch(() => { online.delete(sp.id); return []; }));
  }
  return online.get(sp.id);
}

/** Photos already shown, oldest first, so they are not shown again until the rest run out. */
export const SEEN_KEY = 'hf.quizSeen.v1';
const SEEN_MOST = 1500;
function readSeen(store) { try { const s = JSON.parse(store.getItem(SEEN_KEY)); return Array.isArray(s) ? s : []; } catch { return []; } }
function saw(store, id) { try { store.setItem(SEEN_KEY, JSON.stringify([...readSeen(store).filter((x) => x !== id), id].slice(-SEEN_MOST))); } catch { /* full phone: photos may repeat */ } }
/** Photos of one animal that may fail to load before it says there is no signal. */
const TRIES = 4;

/** What is kept after an answer. */
export function learnt(rec, right, picked) {
  const [streak, asked, mixed] = rec ?? [0, 0, null];
  return right ? [streak + 1, asked + 1, streak + 1 >= KNOWN ? null : mixed] : [0, asked + 1, picked];
}

/** A missed animal takes the place of a later one, so a round stays the same length. */
export function askAgain(round, at, id) {
  const slot = Math.min(at + AGAIN, round.length - 1);
  if (slot <= at + 1 || round.slice(at + 1).includes(id) || round.slice(0, at).includes(id)) return round;
  return round.map((x, i) => (i === slot ? id : x));
}

// ---- The page ----

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : v);
  node.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return node;
}
const button = (cls, onTap, ...kids) => { const b = el('button', { type: 'button', class: cls }, ...kids); b.addEventListener('click', onTap); return b; };

const readKnown = (store) => {
  try {
    const all = JSON.parse(store.getItem(QUIZ_KEY));
    return all && typeof all === 'object' && !Array.isArray(all) ? Object.fromEntries(Object.entries(all).filter(([, r]) => Array.isArray(r))) : {};
  } catch { return {}; }
};

/** Feature photos, with what shows on an animal sitting there before what is only seen underneath or on the thighs. */
export function features(photos) {
  const tucked = (p) => p.view === 'belly' || /belly|underside|underneath|groin|thigh|armpit|tongue|throat/i.test(p.shows);
  const shows = photos.filter((p) => p.shows);
  return [...shows.filter((p) => !tucked(p)), ...shows.filter(tucked)];
}
/** The photo that best shows what to look for, as one side of the comparison. */
function telling(photos) {
  const p = features(photos)[0] ?? photos[0];
  return { photoId: p.photoId, focus: p.focus, says: p.shows ? `Look for ${p.shows}.` : '' };
}

/**
 * The quiz, as one node that stays the same however often Intel is drawn again.
 * @param {{pool: object[], where: string, photosFor: Map, profiles: Map, pairs: object[], venomOf: (id: string) => string, store: Storage, open: (id: string) => void}} o
 *   pool: the animals to ask about; where: "near Home", for the last page
 */
export function quizPage({ pool, where, photosFor, profiles, pairs, venomOf, store, open }) {
  const ctx = { pairs, profiles };
  const byId = new Map(pool.map((s) => [s.id, s]));
  const box = el('div', { class: 'qz' });
  const failed = new Set(); // photos that would not load
  let round = [];
  let asked = [];
  let at = 0;

  function begin() {
    const known = readKnown(store);
    round = draw(pool, (s) => weightOf(known[s.id]), ROUND, Math.random).map((s) => s.id);
    asked = [];
    at = 0;
    ask();
  }
  /** Makes a question ahead of time, so its photo is on its way while the last one is read. */
  function make(i) {
    if (asked[i]?.id === round[i]) return asked[i];
    const sp = byId.get(round[i]);
    const rec = readKnown(store)[sp.id];
    const q = { id: sp.id, sp, names: draw([sp, ...wrongNames(sp, pool, rec, ctx)], () => 1, 4), choice: [...askable(photosFor.get(sp.id), rec?.[0])] };
    asked[i] = q;
    q.ready = morePhotos(sp).then((more) => { q.choice.push(...more); q.img = nextPhoto(q); });
    return q;
  }
  /** Picks a photo not shown before, or the one shown longest ago, and starts loading it. */
  function nextPhoto(q) {
    const seen = readSeen(store);
    const left = q.choice.filter((p) => p !== q.photo && !failed.has(p.photoId));
    const fresh = left.filter((p) => !seen.includes(p.photoId));
    q.photo = fresh.length ? draw(fresh, () => 1, 1)[0] : left.sort((a, b) => seen.indexOf(a.photoId) - seen.indexOf(b.photoId))[0];
    if (!q.photo) return null;
    const { photoId } = q.photo;
    const img = el('img', { src: photoUrl(q.photo, 'large'), alt: 'The animal to name', decoding: 'async' });
    img.addEventListener('error', () => {
      failed.add(photoId);
      if (q.answered || q.photo?.photoId !== photoId) return;
      q.tries = (q.tries ?? 0) + 1;
      q.img = q.tries < TRIES ? nextPhoto(q) : null;
      if (asked[at] === q) q.show?.();
    });
    return img;
  }
  const counter = () => el('p', { class: 'meta qz-count' }, `${at + 1} of ${round.length}`);
  const noSignal = () => box.replaceChildren(el('p', { class: 'card empty muted', role: 'status' }, 'The photos need signal, or a state downloaded to your phone.'),
    button('btn pri qz-next', () => { failed.clear(); online.clear(); asked = asked.slice(0, at); ask(); }, 'Try again'));

  function ask() {
    const q = make(at);
    const by = el('span', { class: 'qz-by' });
    const frame = button('qz-photo', () => {
      if (q.photo) openViewer({ commonName: q.answered ? q.sp.commonName : 'Which one is this?', id: q.id, inatTaxonId: q.sp.inatTaxonId, threatened: q.sp.threatened }, [{ ...q.photo, shows: undefined }], 0);
    }, by);
    frame.setAttribute('aria-label', 'The animal to name. Open full screen');
    const names = el('div', { class: 'qz-names', role: 'group', 'aria-label': 'Names' }, ...q.names.map((s) => {
      const b = button('qz-name', () => { if (q.photo) answer(q, s); }, s.commonName);
      b.dataset.name = s.id;
      return b;
    }));
    // Photos straight from iNaturalist are not checked by eye, so one that shows little can be changed.
    const other = button('linkish qz-other', () => { q.img = nextPhoto(q); q.show(); }, 'Another photo');
    q.show = () => {
      if (!q.img) { noSignal(); return; }
      const { img } = q;
      // The whole animal shows unless the photo is close to the frame's shape already.
      const fit = () => {
        const wide = (frame.clientWidth * img.naturalHeight) / (frame.clientHeight * img.naturalWidth);
        frame.classList.toggle('whole', Math.max(wide, 1 / wide) > 1.25);
      };
      frame.classList.remove('whole');
      by.textContent = q.photo.by;
      frame.replaceChildren(img, by);
      img.addEventListener('load', fit);
      if (img.complete && img.naturalWidth) requestAnimationFrame(fit);
      other.hidden = !q.choice.some((p) => p !== q.photo && !failed.has(p.photoId));
      saw(store, q.photo.photoId);
      // Asked for only once this one is in, so a slow phone is not loading two.
      const ahead = () => { if (asked[at] === q && at + 1 < round.length && !q.answered) make(at + 1); };
      if (img.complete) ahead(); else img.addEventListener('load', ahead, { once: true });
    };
    box.replaceChildren(counter(), el('div', { class: 'qz-ask' }, frame, el('div', {}, el('div', { class: 'qz-line' }, el('h3', { class: 'qz-q' }, 'Which one is this?'), other), names)));
    q.ready.then(() => { if (asked[at] === q && !q.answered) q.show(); });
    toTop();
  }
  const toTop = () => { const sheet = box.closest('.sheet'); if (sheet) sheet.scrollTop = 0; };

  function answer(q, pick) {
    if (q.answered) return;
    const right = pick.id === q.id;
    q.answered = true;
    q.right = right;
    const known = readKnown(store);
    known[q.id] = learnt(known[q.id], right, pick.id);
    try { store.setItem(QUIZ_KEY, JSON.stringify(known)); } catch { /* a full phone still plays */ }
    if (!right) round = askAgain(round, at, q.id);
    const names = box.querySelector('.qz-names');
    for (const b of [...names.children]) {
      if (b.dataset.name === q.id) { b.classList.add('right'); b.append(el('span', {}, '\u2713')); }
      else if (b.dataset.name === pick.id) { b.classList.add('wrong'); b.append(el('span', { 'aria-label': 'your pick' }, '\u2715')); }
      else { b.remove(); continue; }
      b.disabled = true;
    }
    // The right one first, so each name sits over its own photo.
    names.prepend(names.querySelector('.right'));
    box.querySelector('.qz-ask').classList.add(...(right ? ['done'] : ['done', 'miss']));
    box.querySelector('.qz-line').remove();
    const last = at + 1 === round.length;
    const next = button('btn pri qz-next', () => { if (last) finish(); else { at += 1; ask(); } }, last ? 'See how you went' : 'Next');
    names.after(el('div', { class: 'qz-why', role: 'status' }, ...(right ? praise(q) : compare(q, pick))));
    box.append(next);
    next.focus({ preventScroll: true });
    if (!last) make(at + 1);
    toTop();
  }
  function praise(q) {
    const shows = [...new Set(features(photosFor.get(q.id)).map((p) => p.shows))].slice(0, 2);
    return [el('h3', {}, 'Right'), sciName(q.id, { block: true }), shows.length ? el('p', {}, `Look for ${shows.join('. Also ')}.`) : null];
  }
  function compare(q, pick) {
    const pair = lookalikesFor(q.id, pairs).find((p) => p.other.speciesId === pick.id);
    const [mine, theirs] = pair ? [pair.self, pair.other] : [telling(photosFor.get(q.id)), telling(photosFor.get(pick.id))];
    const snake = [q.sp, pick].some((s) => s.taxon === 'snake') ? snakeWarning(q.sp, pick, venomOf) : null;
    return [
      el('h3', {}, pair ? pair.check : 'How they differ'),
      el('div', { class: 'lk-pair' }, side(q.sp, mine, photosFor.get(q.id)), side(pick, theirs, photosFor.get(pick.id))),
      snake ? el('p', { class: 'lk-safe', role: 'note' }, el('b', {}, snake[0]), snake[1]) : null
    ];
  }

  function finish() {
    const known = readKnown(store);
    const right = asked.filter((q) => q.right).length;
    const missed = [...new Set(asked.filter((q) => !q.right).map((q) => q.sp))];
    const count = pool.filter((s) => known[s.id]?.[0] >= KNOWN).length;
    const rows = missed.map((s) => {
      const pic = el('img', { src: photoUrl(photosFor.get(s.id)[0], 'square'), alt: '', decoding: 'async' });
      pic.addEventListener('error', () => pic.remove());
      const b = button('in-row', () => open(s.id), el('span', { class: `in-thumb g-${s.group}`, 'aria-hidden': 'true' }, pic),
        el('span', { class: 'in-row-body' }, el('span', { class: 'name' }, s.commonName), sciName(s.id, { block: true })));
      b.dataset.quizId = s.id;
      return el('li', {}, b);
    });
    box.replaceChildren(...[
      el('div', { class: 'card qz-end' }, el('b', { class: 'qz-score', role: 'status' }, `${right} of ${asked.length}`),
        el('p', {}, `You know ${count} of the ${pool.length} animals in this quiz.`), el('p', { class: 'meta' }, `They are the ones that live ${where}. One counts as known once you name it right twice in a row.`)),
      missed.length ? el('h3', { class: 'label' }, 'Worth another look') : null,
      missed.length ? el('ul', { class: 'in-list' }, ...rows) : null,
      button('btn pri qz-next', begin, 'Another 10')].filter(Boolean));
    toTop();
  }
  begin();
  return box;
}
