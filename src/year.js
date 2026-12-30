// "Your year in herping" (Lucas, 30 Dec 2026, picked "One big photo"): one
// picture to share, with a favourite find across the top and the year's numbers
// under it. Opened from the Log. It is made on the phone and goes nowhere until
// the person shares it.
//
// It gets passed on by people who never saw the app, so it says less than the Log:
// - Where: only the park visited most, never a walk, a place name someone typed,
//   or where an animal was. No park at all when the big find is threatened.
// - Photos: the person's own first. Anyone else's is openly licensed, with the
//   name and the licence printed on it, because nothing on a picture can be
//   tapped. Never a no-derivatives one, because it is cropped here.
import { frogidRows } from './frogid.js';
import { inatLifeRows } from './inat-life.js';
import { lifeList } from './intel.js';
import { dayText, localTime, nightDate } from './sydney-time.js';
import { canSharePicture, pngOf, sharePicture, wrap } from './share.js';
import { licenceName, photoUrl } from './species-photos.js';
import { coveredKm } from './walk-core.js';

const W = 1080;
const H = 1350;
const PHOTO_H = 930;
const PHOTO_WAIT_MS = 12000;

const yearOf = (date) => Number(String(date).slice(0, 4));

/** Over before 6 pm, having started after 5 am: a day walk. With no times it counts as a night. */
function byDay(log) {
  if (!log.startedAt || !log.endedAt) return false;
  const [a, b] = [localTime(log.startedAt), localTime(log.endedAt)];
  return a >= '05:00' && a < b && b <= '18:00';
}

/** The park or reserve by name, without the gate or road an access note is about. */
export const parkName = (name) => name.replace(/\s*\([^)]*\)/g, '').split(/[:;,]/)[0]
  .replace(/\bNP\b/g, 'National Park').replace(/\bSCA\b/g, 'State Conservation Area').replace(/\bNR\b/g, 'Nature Reserve').trim();

/** Years with a walk or a find, newest first. */
export function yearsWith({ logs, observations = [], frogid = {} }) {
  const all = [...logs.map((l) => l.date), ...observations.map((o) => o.observed_on), ...Object.values(frogid).filter((c) => c.names.length).map((c) => nightDate(c.at))];
  return [...new Set(all.filter(Boolean).map(yearOf))].sort((a, b) => b - a);
}

/** The year to open on: this one, or in January the one just finished. */
export function firstYear(years, today) {
  const last = yearOf(today) - 1;
  return today.slice(5, 7) === '01' && years.includes(last) ? last : years[0];
}

/**
 * One year in numbers. Pure.
 * @param {number} year
 * @param {object} o
 * @param {object[]} o.logs  Every walk the person was on, any year.
 * @param {object[]} [o.observations]  Their iNaturalist list (cachedInatLife).
 * @param {object} [o.frogid]  readFrogid()
 * @param {Map<number, string>} o.speciesByTaxon
 * @param {(name: string) => string|null} [o.frogOf]  frogMatcher()
 * @param {Map<string, object>} o.speciesById
 * @param {(spotId: string) => string|null} o.parkOf  The spot's park or reserve.
 */
export function yearSummary(year, { logs, observations = [], frogid = {}, speciesByTaxon, frogOf = () => null, speciesById, parkOf }) {
  const life = (from) => lifeList(from.logs, inatLifeRows(from.observations, speciesByTaxon), frogidRows(from.frogid, frogOf));
  const mine = {
    logs: logs.filter((l) => yearOf(l.date) === year),
    observations: observations.filter((o) => o.observed_on && yearOf(o.observed_on) === year),
    frogid: Object.fromEntries(Object.entries(frogid).filter(([, c]) => yearOf(nightDate(c.at)) === year))
  };
  const ever = life({ logs, observations, frogid });
  const found = life(mine);
  const isNew = (id) => yearOf(ever.get(id)?.first ?? '') === year;
  // Everything is new in someone's first year, which says nothing.
  const before = [...ever.values()].some((l) => yearOf(l.first) < year);

  const nights = new Map(); // date -> { ids, day }
  for (const l of mine.logs) {
    const n = nights.get(l.date) ?? nights.set(l.date, { ids: new Set(), day: true }).get(l.date);
    for (const f of l.found || []) if (!f.guess) n.ids.add(f.speciesId);
    n.day &&= byDay(l);
  }
  const dates = [...nights].sort(([a], [b]) => a.localeCompare(b));
  const top = [...dates].sort((a, b) => b[1].ids.size - a[1].ids.size)[0];

  const kms = mine.logs.filter((l) => l.method !== 'cruise').map((l) => coveredKm(l).walk || l.km || 0);
  const km = kms.reduce((a, b) => a + b, 0);

  const visits = new Map();
  for (const l of mine.logs) {
    const park = l.spotId && parkOf(l.spotId);
    if (park) visits.set(park, (visits.get(park) || 0) + 1);
  }
  const [first, second] = [...visits].sort((a, b) => b[1] - a[1]);

  const finds = [...found].map(([id, l]) => ({ id, name: speciesById.get(id)?.commonName || l.commonName || l.name || id, threatened: Boolean(speciesById.get(id)?.threatened), isNew: isNew(id), times: l.walks + l.inat + (l.frogid || 0), first: l.first }));
  return {
    year,
    nights: dates.length,
    anyDay: dates.some(([, n]) => n.day),
    species: finds.length,
    fresh: before ? finds.filter((f) => f.isNew).length : 0,
    km: km < 10 ? Math.round(km * 10) / 10 : Math.round(km),
    kmPart: kms.some((k) => !k), // some walks have no distance, so it was more than this
    best: dates.length > 1 && top[1].ids.size > 1 ? { date: top[0], species: top[1].ids.size, day: top[1].day } : null,
    park: first?.[1] > 1 && first[1] !== second?.[1] ? first[0] : null,
    firstWalk: dates.length > 1 ? dates[0][0] : null,
    finds
  };
}

/** The finds, the likeliest favourites first: a target, then new this year, then found least. The person can pick another. */
export function rankFinds(finds, { targets = new Set(), hasPhoto = () => true } = {}) {
  const order = (f) => [hasPhoto(f.id) ? 0 : 1, targets.has(f.id) ? 0 : 1, f.isNew ? 0 : 1, f.times];
  return [...finds].sort((a, b) => {
    const [x, y] = [order(a), order(b)];
    const i = x.findIndex((v, k) => v !== y[k]);
    return i < 0 ? b.first.localeCompare(a.first) || a.name.localeCompare(b.name) : x[i] - y[i];
  });
}

/**
 * The words on the picture. Pure.
 * @param {object} s  yearSummary()
 * @param {object|null} find  One of s.finds.
 * @param {string} today
 */
export function yearCard(s, find, today) {
  const stats = [];
  if (s.nights) stats.push([s.nights, s.anyDay ? (s.nights === 1 ? 'day out' : 'days out') : s.nights === 1 ? 'night out' : 'nights out']);
  if (s.species) stats.push([s.species, 'species']);
  if (s.fresh) stats.push([s.fresh, 'new to me']);
  if (s.km) stats.push([s.km, s.kmPart ? 'km tracked' : 'km walked']);
  const rows = [];
  if (s.best) rows.push([s.best.day ? 'Best day' : 'Best night', `${dayText(s.best.date)}, ${s.best.species} species`]);
  if (s.park && !find?.threatened) rows.push(['Most visited', s.park]);
  else if (s.firstWalk) rows.push(['First trip', dayText(s.firstWalk)]);
  const soFar = yearOf(today) === s.year && today.slice(5, 7) !== '12';
  return { title: `My year in herping, ${s.year}${soFar ? ' so far' : ''}`, find: find?.name ?? null, stats, rows };
}

/** The card in words, for people who can't see it. */
const inWords = (c) => [c.title, c.find && `Favourite find: ${c.find}`, c.stats.map(([n, l]) => `${n} ${l}`).join(', '), ...c.rows.map(([l, v]) => `${l}: ${v}`)].filter(Boolean).join('. ');

/**
 * Photos for a species, the person's own first.
 * @param {object[]} own  cachedFindObs(), newest used first
 */
export function photosFor(id, year, { own = [], speciesByTaxon, library = [] }) {
  const idOf = (t) => speciesByTaxon.get(t.id) ?? t.up.map((a) => speciesByTaxon.get(a)).filter(Boolean).at(-1);
  const mine = own.filter((o) => o.photo && yearOf(o.on) === year && idOf(o.taxon) === id).reverse().map((o) => ({ ...o.photo, credit: '' }));
  const first = ['head', 'side', 'whole', 'front', 'above'];
  const rank = (p) => (first.indexOf(p.view) + 1) || 99;
  const open = library.filter((p) => !/-nd/.test(p.licence) && !p.shows && p.view !== 'belly').sort((a, b) => rank(a) - rank(b))
    .map((p) => ({ photoId: p.photoId, ext: p.ext, credit: `Photo: ${p.by}, ${licenceName(p.licence)}` }));
  return [...mine, ...open];
}

// ---- Drawing ----------------------------------------------------------------

/** The dark colours whatever the phone is set to: it is the picture Lucas picked, and photos sit best on it. */
function colours() {
  const rule = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } }).find((r) => r.selectorText?.replace(/'/g, '"') === ':root[data-theme="dark"]');
  const css = rule?.style ?? getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  return { bg: v('--bg'), panel: v('--panel-2'), line: v('--line'), text: v('--text'), muted: v('--muted'), accent: v('--accent'), shade: v('--photo-shade') };
}

/** A photo as pixels a canvas may save, or null when it can't be had. */
async function getPhoto(url) {
  const ask = async (cache) => {
    const res = await fetch(url, { mode: 'cors', cache, signal: AbortSignal.timeout(PHOTO_WAIT_MS) });
    if (!res.ok) throw new Error(`photo ${res.status}`);
    return createImageBitmap(await res.blob());
  };
  // A copy kept from showing it on another page may not be allowed on a canvas, so ask once more past it.
  return ask('default').catch(() => ask('reload')).catch(() => null);
}

const logo = () => new Promise((done) => {
  const img = new Image();
  img.onload = () => done(img);
  img.onerror = () => done(null);
  img.src = 'icons/icon-192.png';
});

/** @returns {Promise<Blob>} the picture, 1080 by 1350 */
async function drawYear(c, photo, credit) {
  const C = colours();
  // A slow font never holds up the picture: the system font will do.
  const [mark] = await Promise.all([logo(), Promise.race([document.fonts?.load('700 40px "Space Grotesk"').catch(() => {}), new Promise((r) => setTimeout(r, 1500))])]);
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const x = cv.getContext('2d');
  const font = (size, weight) => { x.font = `${weight} ${size}px "Space Grotesk", system-ui, sans-serif`; };
  const L = 64;
  const wide = W - 2 * L;
  /** The biggest size that fits on one line. */
  const fit = (text, size, weight, max) => { for (font(size, weight); size > 18 && x.measureText(text).width > max; font(size, weight)) size -= 2; };
  const fade = (y0, y1, from, to) => { const g = x.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, from); g.addColorStop(1, to); x.fillStyle = g; x.fillRect(0, y0, W, y1 - y0); };

  x.fillStyle = C.bg;
  x.fillRect(0, 0, W, H);
  if (photo) {
    const k = Math.max(W / photo.width, PHOTO_H / photo.height);
    const [w, h] = [photo.width * k, photo.height * k];
    // A little above the middle: a tall phone photo keeps its animal clear of the name.
    x.drawImage(photo, 0, 0, photo.width, photo.height, (W - w) / 2, (PHOTO_H - h) * 0.4, w, h);
    x.fillStyle = C.bg;
    x.fillRect(0, PHOTO_H, W, H - PHOTO_H);
    fade(0, 250, C.shade, 'transparent');
    fadeTo(x, C.bg, 540, PHOTO_H + 1);
  } else fade(0, PHOTO_H, C.panel, C.bg);

  // With nothing found yet, the title takes the big place and our mark the photo's.
  if (!c.find && mark) x.drawImage(mark, W / 2 - 130, 250, 260, 260);
  const big = c.find || c.title;
  x.shadowColor = C.shade;
  x.shadowBlur = photo ? 18 : 0;
  x.fillStyle = C.text;
  if (c.find) {
    fit(c.title, 44, 600, wide);
    x.fillText(c.title, L, 104);
  }
  {
    font(74, 700);
    let lines = wrap(x, big, wide);
    let step = 78;
    if (lines.length > 1) { font(62, 700); lines = wrap(x, big, wide); step = 66; }
    const y = 868 - (lines.length - 1) * step;
    lines.forEach((l, i) => x.fillText(l, L, y + i * step));
    x.fillStyle = C.accent;
    const up = y - (step === 78 ? 78 : 68);
    font(30, 600);
    if (c.find) x.fillText('Favourite find', L, up);
  }
  x.shadowBlur = 0;

  x.fillStyle = C.line;
  x.fillRect(L, 914, wide, 2);
  const col = wide / Math.max(3, c.stats.length);
  c.stats.forEach(([n, label], i) => {
    x.fillStyle = C.text;
    fit(String(n), 88, 700, col - 16);
    x.fillText(String(n), L + i * col, 1012);
    x.fillStyle = C.muted;
    font(28, 500);
    x.fillText(label, L + i * col, 1052);
  });
  c.rows.forEach(([label, value], i) => {
    const y = 1132 + i * 50;
    x.fillStyle = C.muted;
    font(30, 500);
    x.fillText(label, L, y);
    x.fillStyle = C.text;
    fit(value, 33, 400, wide - 232);
    x.fillText(value, L + 232, y);
  });

  if (mark) x.drawImage(mark, L, 1262, 44, 44);
  x.fillStyle = C.text;
  font(28, 600);
  x.fillText('Herp Finder', L + (mark ? 58 : 0), 1294);
  if (credit) {
    x.fillStyle = C.muted;
    x.textAlign = 'right';
    fit(credit, 25, 400, wide - 260);
    x.fillText(credit, W - L, 1293);
  }
  return pngOf(cv);
}
/** From clear to a solid colour, whatever way that colour is written. */
function fadeTo(x, colour, y0, y1) {
  const steps = y1 - y0;
  x.fillStyle = colour;
  for (let i = 0; i < steps; i++) { x.globalAlpha = (i / steps) ** 1.3; x.fillRect(0, y0 + i, W, 1); }
  x.globalAlpha = 1;
}

// ---- The page ----------------------------------------------------------------

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  node.append(...kids.filter(Boolean));
  return node;
}

/**
 * @param {object} o  What yearSummary() takes, plus:
 * @param {string} o.today
 * @param {object[]} o.own  cachedFindObs()
 * @param {Map<string, object[]>} o.photos  The app's photos by species.
 * @param {Set<string>} o.targets
 */
export function openYear(o) {
  if (document.getElementById('year')) return;
  const from = document.activeElement;
  const years = yearsWith(o);
  let year = firstYear(years, o.today);
  let sum = null;
  let finds = [];
  let find = null;
  let choices = [];
  let at = 0;
  let turn = 0; // only the newest drawing may land
  let url = null;
  let file = null;

  const img = el('img', { class: 'yr-pic', alt: '' });
  const say = el('p', { class: 'meta', role: 'status' });
  const pickYear = el('select', { 'aria-label': 'Year' }, ...years.map((y) => el('option', { value: y }, String(y))));
  pickYear.value = String(year);
  const pickFind = el('select', { id: 'yr-find' });
  const next = el('button', { type: 'button', class: 'btn', 'data-yr-next': '' }, 'Next photo');
  const input = el('input', { type: 'file', accept: 'image/*', class: 'lg-file', 'aria-label': 'Use my own photo' });
  const own = el('label', { class: 'btn lg-photo-btn' }, input, el('span', { 'aria-hidden': 'true' }, 'Use my own photo'));
  const canShare = canSharePicture();
  const share = el(canShare ? 'button' : 'a', canShare ? { type: 'button', class: 'btn pri', 'data-yr-share': '' } : { class: 'btn pri', 'data-yr-share': '' }, canShare ? 'Share' : 'Save picture');
  const findRow = el('label', { class: 'yr-field', for: 'yr-find' }, el('span', { class: 'label' }, 'Favourite find'), pickFind);
  const close = el('button', { type: 'button', class: 'help-x', 'aria-label': 'Close' }, '\u00d7');
  const box = el('div', { id: 'year', class: 'help yr', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Your year in herping' },
    el('div', { class: 'help-top' }, el('h2', {}, 'Your year in herping'), close),
    el('div', { class: 'help-body' }, years.length > 1 ? pickYear : null, img, say, share, findRow, el('div', { class: 'yr-two' }, next, own),
      el('p', { class: 'meta' }, 'Made on your phone. Nobody sees it unless you share it. It never says which walks you did or where an animal was.')));

  async function draw() {
    const mine = ++turn;
    box.setAttribute('aria-busy', 'true');
    file = null;
    share.toggleAttribute('disabled', true);
    share.removeAttribute('href');
    const card = yearCard(sum, find, o.today);
    const pick = choices[at];
    next.hidden = choices.length < 2;
    own.hidden = !find;
    if (!img.src) say.textContent = 'Making your picture...';
    const photo = pick ? pick.bitmap ?? await getPhoto(photoUrl(pick, 'large')) : null;
    const blob = await drawYear(card, photo, photo ? pick.credit : '');
    if (mine !== turn || !box.isConnected) return;
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    file = new File([blob], `my-year-in-herping-${year}.png`, { type: 'image/png' });
    img.src = url;
    img.alt = inWords(card);
    say.textContent = pick && !photo ? 'That photo didn\u2019t load. Try another, or use your own.' : '';
    share.toggleAttribute('disabled', false);
    if (!canShare) { share.href = url; share.download = file.name; }
    box.removeAttribute('aria-busy');
  }
  function pickedFind(id) {
    find = finds.find((f) => f.id === id) ?? null;
    choices = find ? photosFor(find.id, year, { ...o, library: o.photos.get(find.id) }) : [];
    at = 0;
    draw();
  }
  function pickedYear(y) {
    year = y;
    sum = yearSummary(year, o);
    finds = rankFinds(sum.finds, { targets: o.targets, hasPhoto: (id) => photosFor(id, year, { ...o, library: o.photos.get(id) }).length > 0 });
    pickFind.replaceChildren(...[...finds].sort((a, b) => a.name.localeCompare(b.name)).map((f) => el('option', { value: f.id }, f.name)));
    findRow.hidden = finds.length < 2;
    if (finds.length) pickFind.value = finds[0].id;
    pickedFind(finds[0]?.id);
  }
  pickYear.addEventListener('change', () => pickedYear(Number(pickYear.value)));
  pickFind.addEventListener('change', () => pickedFind(pickFind.value));
  next.addEventListener('click', () => { at = (at + 1) % choices.length; draw(); });
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    const still = find;
    const bitmap = await createImageBitmap(f).catch(() => null);
    if (find !== still) return;
    if (!bitmap) { say.textContent = 'That file isn\u2019t a photo this phone can open.'; return; }
    choices.unshift({ bitmap, credit: '' });
    at = 0;
    draw();
  });
  if (canShare) share.addEventListener('click', async () => {
    if (file && await sharePicture(file, `My year in herping, ${year}`) === 'failed') say.textContent = 'Sharing didn\u2019t work. Try again, or take a screenshot.';
  });

  const shut = () => { turn++; box.remove(); if (url) URL.revokeObjectURL(url); document.removeEventListener('keydown', onKey); from?.focus?.({ preventScroll: true }); };
  const onKey = (e) => {
    if (e.key === 'Escape') { shut(); return; }
    if (e.key !== 'Tab') return;
    // Keep the keyboard inside the page while it covers the app.
    const all = [...box.querySelectorAll('button:not(:disabled), a[href], select, input')].filter((n) => n.offsetParent);
    const end = e.shiftKey ? all[0] : all.at(-1);
    if (document.activeElement === end) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0]).focus(); }
  };
  close.addEventListener('click', shut);
  document.addEventListener('keydown', onKey);
  document.body.append(box);
  pickedYear(year);
  close.focus({ preventScroll: true });
}
