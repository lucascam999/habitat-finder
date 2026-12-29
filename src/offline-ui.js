// Offline: the cloud button in the top pill and the page behind it. The page
// is a map of Australia: tap a state to download it whole (src/packs.js). Under it
// is a switch for the map around the spots near the start point
// (src/offline.js). Lucas picked the map, layout C of
// mockups/offline-packs/options.png, 28 Dec 2026. The cloud is grey until
// something is saved, spins while downloading and has a tick once saved.
// Tapping it while that map saves stops that (Lucas, 26 Dec 2026).
import { forgetSave, keepStored, needsSave, netOk, readMeta, readMode, register, removeOffline, saveMode, saveOffline, serviceWorkerOk } from './offline.js';
import { extrasOf, NET_KEY, WANT_KEY, SMALL_UPDATE, APP_ALONE, downloadLatest, fetchList, heldParts, packHolds, plan, readKept, readPack, removePacks } from './packs.js';
import { mapNear } from './own-map-store.js';
import { readLayers } from './own-map-style.js';
import { OUTLINES, OUTLINE_BOX } from './state-outlines.js';
import { STATES } from './states.js';

const CLOUD = '<path d="M7 18.5h10.5a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.6 9.6 4.5 4.5 0 0 0 7 18.5z"/>';
const TICK = '<path d="m9.2 13.6 2.1 2.1 3.9-4.2"/>';
const SPIN = '<path class="spin" d="M12 9.5a3.5 3.5 0 1 1-3.3 2.3"/>';
const OFF = '<path d="M4 4l16 16"/>';
const CHECK_MS = 30 * 60 * 1000; // how often an open app looks for changes to a downloaded state
const icon = (extra) => {
  const span = document.createElement('span');
  span.className = 'ic';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24">${CLOUD}${extra}</svg>`;
  return span;
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

const EXTRA_ROWS = [['photos', 'Species photos', 'For ID with no signal'], ['shade', 'Hill shape', 'For the map, with no signal'], ['lines', 'Height lines', 'For the map, with no signal']];
const timeOf = (ms) => new Date(ms).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).replace(' ', '').toLowerCase();
const dayOf = (ms) => {
  const d = new Date(ms);
  return d.toDateString() === new Date().toDateString() ? timeOf(ms) : `${d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}, ${timeOf(ms)}`;
};
const mb = (bytes) => `${bytes < 1e6 ? 'under 1' : Math.round(bytes / 1e6)} MB`;
const titled = (name) => name.replace(/^the /, '');
const OTHERS = { WA: 'Western Australia', SA: 'South Australia', NT: 'Northern Territory', TAS: 'Tasmania' };
const nameOf = (code) => titled(STATES[code]?.packName ?? STATES[code]?.name ?? OTHERS[code] ?? code);
// Where each state's label goes on the map.
const LABELS = { WA: [66, 130], NT: [147, 78], SA: [152, 150], QLD: [214, 104], NSW: [231, 172], VIC: [216, 221], TAS: [238, 254] };
const connection = () => ({ online: navigator.onLine, type: navigator.connection?.type });

function readNet() {
  try { const v = localStorage.getItem(NET_KEY); if (v) return v; } catch { /* private mode */ }
  return readMode() === 'wifi' ? 'wifi' : 'always';
}

/**
 * `files` are app files these spots need besides what the page has loaded. `near` is what areasNear() in packs.js takes.
 * @param {{ getSpots: () => object[], routesById: Map, habitatDir: string, files?: (spots: object[]) => string[], near?: () => object }} o
 * @returns {{ spotsChanged: () => void, saveNow: () => Promise<void>, checkPack: () => Promise<void> }}
 */
export function mountOffline(o) {
  const bar = document.querySelector('.topbar');
  if (!bar || !serviceWorkerOk()) return { spotsChanged() {}, saveNow: async () => {}, checkPack: async () => {} };
  register();
  // The map near the start point.
  let saving = null;
  let last = null; // the latest save, which may still be clearing up after a cancel
  let abort = null; // stops the save that is running
  let paused = false; // cancelled: no automatic save until asked, or the app is reopened
  let progress = 0;
  let lastError = '';
  // Downloaded states.
  let job = null; // { ctl, code, share, quiet } while one downloads
  let jobError = '';
  let list = null; // the live list, once asked for
  let listError = false;
  let held = new Set();
  let extras = extrasOf(readPack());
  let checkedAt = 0;
  let chosen = readPack()?.packs[0] ?? 'NSW'; // the state picked on the map
  let removing = null; // the state whose Remove was tapped once

  let drawn = '';
  let timer = null;
  let page = null;

  const btn = el('button', { id: 'offline-btn', class: 'offline-btn', type: 'button', 'aria-haspopup': 'dialog', title: 'Offline' });
  bar.append(btn);

  const ids = () => o.getSpots().map((s) => s.id);
  const near = (meta) => Boolean(meta?.at) && ids().every((id) => meta.spotIds?.includes(id));
  function setLabel(text) { btn.setAttribute('aria-label', text); btn.title = text; }

  function drawButton() {
    const meta = readMeta();
    const pack = readPack();
    const mode = readMode();
    let state = 'off';
    let text = 'Offline: nothing saved yet';
    if (job && !job.quiet) { state = 'saving'; text = `Downloading ${Math.round(job.share * 100)}%`; }
    else if (saving) { state = 'saving'; text = `Saving the map near you, ${Math.round(progress * 100)}%. Tap to cancel`; }
    else if (navigator.onLine === false && (readKept() || meta?.at)) { state = 'offline'; text = 'No signal: using what is on your phone'; }
    else if (pack || (mode !== 'off' && near(meta))) { state = 'ready'; text = 'Saved on your phone, ready offline'; }
    else if (mode !== 'off' && meta?.at) { state = 'old'; text = 'Saved earlier, updating when there is signal'; }
    else if (mode !== 'off') { state = 'on'; text = 'Offline saving on'; }
    btn.dataset.state = state;
    setLabel(text);
    if (drawn !== state) btn.replaceChildren(icon(state === 'saving' ? SPIN : state === 'off' ? OFF : state === 'on' ? '' : TICK));
    drawn = state;
  }

  const button = (attrs, text, act) => { const b = el('button', { type: 'button', ...attrs }, text); b.addEventListener('click', act); return b; };
  function toggle(name, label, on, act, disabled) {
    const b = button({ role: 'switch', class: 'off-switch', 'aria-checked': String(on), 'aria-label': label, 'data-switch': name, disabled }, '', () => act(!on));
    return b;
  }
  const row = (title, small, ...right) => el('div', { class: 'off-row' }, el('div', { class: 'off-what' }, el('b', {}, title), small && el('span', { class: 'meta' }, small)), ...right);

  function bars(share) {
    const pc = Math.round(share * 100);
    return el('div', { class: 'off-bar', role: 'progressbar', 'aria-valuenow': String(pc), 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': 'Download' }, el('i', { style: `width:${pc}%` }));
  }

  const wanted = (want) => { try { if (want) localStorage.setItem(WANT_KEY, JSON.stringify(want)); else localStorage.removeItem(WANT_KEY); } catch { /* private mode */ } };
  const readWanted = () => { try { const w = JSON.parse(localStorage.getItem(WANT_KEY)); return Array.isArray(w?.packs) ? w : null; } catch { return null; } };

  /** Where a download is up to, and when it tries next if the website is holding it back. */
  function jobText() {
    const done = job.share * job.bytes >= 1e6 ? `${mb(job.share * job.bytes)} of ${mb(job.bytes)} done. ` : '';
    const wait = job.waiting;
    if (!wait) return `${done}Keep the app open until it finishes.`;
    const why = wait.asked ? 'The website has asked your connection to slow down' : 'The website is having trouble';
    if (!wait.long) return `${done}${why}. It carries on by itself in a moment.`;
    const at = new Date(wait.until).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
    return `${done}${why}. It tries again by itself at ${at}, or when you next open the app.${wait.asked ? ' Changing between Wi-Fi and mobile data may get it going sooner.' : ''}`;
  }

  /** One state's card. */
  function stateCard(code) {
    const pack = readPack();
    const have = Boolean(pack?.packs.includes(code));
    const info = list?.packs[code];
    const name = nameOf(code);
    const size = (xs) => xs.reduce((n, x) => n + x.size, 0);
    const mine = job && !job.quiet && job.code === code;
    const busy = Boolean(job);
    const choice = { packs: [...new Set([...(pack?.packs || []), code])], ...extras, near: o.near?.() };
    const need = list ? plan(list, choice, held) : null;
    const parts = [row(name, info ? `${info.spots} spots, the map, habitat, trails and Intel` : 'Spots, the map, habitat, trails and Intel', info && el('b', { class: 'off-size' }, mb(size(list.app) + size(info.parts))))];
    for (const [key, title, small] of EXTRA_ROWS) {
      if (!info?.[key]?.length) continue;
      parts.push(row(title, small, el('b', { class: 'off-size' }, mb(size(info[key]))),
        toggle(key, title, extras[key], (on) => { extras = { ...extras, [key]: on }; if (have) startPack(pack.packs, code); else drawPage(); }, busy)));
    }
    if (mine) {
      parts.push(bars(job.share), el('div', { class: 'meta', role: 'status' }, jobText()),
        button({ class: 'off-second', 'data-pack-cancel': '' }, 'Cancel download', cancelPack));
    } else {
      if (jobError) parts.push(el('p', { class: 'meta warn', role: 'status' }, `The download stopped: ${jobError}. ${held.size ? 'It carries on from where it was.' : ''}`));
      if (!have && need) parts.push(button({ class: 'off-main', 'data-pack-get': code, disabled: busy }, `Download ${name}, ${mb(need.bytes)}`, () => startPack(choice.packs, code)));
      if (have && need?.missing.length && !job) parts.push(button({ class: 'off-main', 'data-pack-get': code }, `Update, ${mb(need.bytes)}`, () => startPack(pack.packs, code)));
      if (have) {
        parts.push(el('div', { class: 'off-foot' },
          el('span', { class: 'meta', role: 'status' }, need && !need.missing.length ? 'On your phone and up to date' : `On your phone since ${dayOf(pack.at)}`),
          button({ class: 'off-link', 'data-pack-remove': code, disabled: busy }, removing === code ? 'Tap again to remove' : 'Remove', () => dropPack(code))));
      }
    }
    return el('section', { class: 'card', 'data-pack': code }, ...parts);
  }

  /** Tap a state to see its download. The buttons are shapes, so each has a name and works from a keyboard. */
  function stateMap() {
    const pack = readPack();
    const box = el('div', { class: 'off-map' });
    const what = (code) => (pack?.packs.includes(code) ? 'saved' : list?.packs[code] ? 'ready' : STATES[code] ? 'soon' : 'none');
    const words = { saved: 'on your phone', ready: 'ready to download', soon: 'not available yet', none: 'not available yet' };
    // The picked state goes over its neighbours.
    const layer = (code) => Number(code === chosen);
    const shapes = Object.entries(OUTLINES).sort(([a], [b]) => layer(a) - layer(b)).map(([code, d]) => `<g role="button" tabindex="0" data-state-tap="${code}" data-kind="${what(code)}" aria-pressed="${chosen === code}" aria-label="${nameOf(code)}, ${words[what(code)]}"><path d="${d}"/>${LABELS[code] ? `<text x="${LABELS[code][0]}" y="${LABELS[code][1]}">${code}</text>` : ''}</g>`);
    box.innerHTML = `<svg viewBox="${OUTLINE_BOX}" role="group" aria-label="States">${shapes.join('')}</svg>`;
    const pick = (e) => {
      const code = e.target.closest('[data-state-tap]')?.dataset.stateTap;
      if (!code) return;
      e.preventDefault();
      chosen = code;
      removing = null;
      drawPage();
    };
    box.addEventListener('click', pick);
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') pick(e); });
    const kinds = new Set(Object.keys(OUTLINES).map(what));
    const key = [['saved', 'On your phone'], ['ready', 'Ready'], ['soon', 'Not available yet']].filter(([k]) => kinds.has(k)).map(([k, label]) => el('span', {}, el('i', { 'data-kind': k }), label));
    return el('div', {}, el('p', { class: 'meta off-hint' }, 'Tap a state to keep it on your phone.'), box, el('div', { class: 'meta off-key' }, ...key));
  }

  function nearCard() {
    const meta = readMeta();
    const mode = readMode();
    const net = readNet();
    const small = saving ? `Saving, ${Math.round(progress * 100)}%`
      : mode !== 'off' && meta?.at ? `Around ${meta.spotIds.length} spots: near your start point, and your starred ones. Saved ${dayOf(meta.at)}.`
        : 'Around the best spots near your start point, and your starred spots';
    const seg = el('div', { class: 'off-seg', role: 'group', 'aria-label': 'Update on' }, ...[['wifi', 'Wi-Fi only'], ['always', 'Any signal']].map(([k, label]) => button({ 'aria-pressed': String(net === k), 'data-mode': k }, label, () => {
      try { localStorage.setItem(NET_KEY, k); } catch { /* private mode */ }
      if (readMode() !== 'off') saveMode(k);
      paused = false;
      draw();
      spotsChanged();
    })));
    return el('section', { class: 'card' },
      row('Map near me', small, toggle('near', 'Map near me', mode !== 'off', setNear)),
      lastError && el('p', { class: 'meta warn' }, `Last save failed: ${lastError}. The earlier copy is kept.`),
      mode !== 'off' && (saving || meta?.at) && button({ class: 'off-second', 'data-save-now': '' }, saving ? 'Cancel' : 'Update now', () => (saving ? cancel() : saveNow())),
      row('Update on', null, seg));
  }

  function drawPage() {
    if (!page) return;
    const pack = readPack();
    const focus = document.activeElement?.closest?.('#offline-page') ? [...document.activeElement.attributes].find((a) => a.name.startsWith('data-')) : null;
    let below;
    if (list?.packs[chosen] || pack?.packs.includes(chosen)) below = stateCard(chosen);
    else if (list) below = el('section', { class: 'card', 'data-pack': chosen }, row(nameOf(chosen), STATES[chosen] ? 'Not available yet. Its spots work with signal for now.' : 'Not available yet.'));
    else below = el('p', { class: 'meta', role: 'status' }, listError ? 'Could not reach the website. Downloading a state needs signal.' : 'Looking for downloads...');
    page.querySelector('.help-body').replaceChildren(stateMap(), below, nearCard());
    if (focus) page.querySelector(`[${focus.name}="${focus.value}"]`)?.focus();
  }
  function draw() { drawButton(); drawPage(); }

  // --- States ---------------------------------------------------------------

  async function startPack(packs, code, quiet = false) {
    if (job || !list) return;
    const mine = { ctl: new AbortController(), code, share: 0, bytes: 0, quiet };
    if (!quiet) wanted({ packs, code, extras });
    job = mine;
    jobError = '';
    removing = null;
    keepStored();
    draw();
    try {
      const choice = { packs, ...extras, near: o.near?.() };
      const { bytes } = plan(list, choice, held);
      mine.bytes = bytes;
      const { quota, usage } = await navigator.storage?.estimate?.() ?? {};
      if (quota && quota - usage < bytes * 1.1) throw new Error(`your phone needs ${mb(bytes)} free`);
      list = await downloadLatest(list, choice, { signal: mine.ctl.signal, patient: !quiet, onProgress: (share, all) => { mine.share = share; mine.bytes = all; if (!mine.quiet) showShare(share); }, onWait: (waiting) => { mine.waiting = waiting; if (!mine.quiet) drawPage(); } });
      wanted(null);
    } catch (err) {
      if (mine.ctl.signal.aborted) { wanted(null); if (!readKept()) await removePacks(); }
      else {
        console.info('[habitat-finder] state download', err.message);
        if (!mine.quiet) jobError = navigator.onLine === false || err.name === 'TypeError' ? 'no signal' : err.name === 'QuotaExceededError' ? 'your phone is full' : err.busy ? 'the website is too busy right now, so try again in a few minutes' : /^HTTP/.test(err.message) ? 'the website had a problem' : err.message;
      }
    }
    held = await heldParts();
    if (readPack()) extras = extrasOf(readPack());
    job = null;
    draw();
    spotsChanged();
  }
  function showShare(share) {
    const pc = `${Math.round(share * 100)}%`;
    setLabel(`Downloading ${pc}`);
    const track = page?.querySelector('.off-bar');
    if (!track) return;
    track.setAttribute('aria-valuenow', pc.slice(0, -1));
    track.firstChild.style.width = pc;
    track.nextElementSibling.textContent = jobText();
  }
  function cancelPack() { job?.ctl.abort(); }

  async function dropPack(code) {
    if (removing !== code) { removing = code; drawPage(); return; }
    removing = null;
    wanted(null);
    const left = readPack().packs.filter((k) => k !== code);
    // The saved map leaned on the state's files, so save it whole.
    if (!left.length) forgetSave();
    if (list) { await startPack(left, code, true); return; }
    await removePacks();
    held = new Set();
    draw();
    spotsChanged();
  }

  async function askList() {
    try { list = await fetchList(); listError = false; } catch { listError = true; }
    held = await heldParts();
    drawPage();
  }

  /** Take up a download that was asked for and never finished. */
  async function carryOn() {
    const want = readWanted();
    if (job || !list || !want?.packs.every((k) => list.packs[k])) return false;
    extras = extrasOf(want.extras);
    await startPack(want.packs, want.code);
    return true;
  }

  /**
   * Bring what the phone keeps up to date: by itself when small or on Wi-Fi,
   * else it waits for a tap. With no state downloaded that is the app and its
   * lists, about what one opening used to fetch, so it always opens with no signal
   * (Lucas could not open a spot in the bush, 27 Dec 2026).
   */
  async function checkPack() {
    const pack = { ...(readKept() ?? { packs: [], ...extras }), near: o.near?.() };
    if (job || !netOk(readNet(), connection())) return;
    checkedAt = Date.now();
    await askList();
    if (listError || job) return;
    if (await carryOn()) return;
    const need = plan(list, pack, held);
    if (!need.missing.length && pack.v === list.v) return;
    const wifi = ['wifi', 'ethernet'].includes(navigator.connection?.type);
    if (need.bytes <= (pack.packs.length ? SMALL_UPDATE : APP_ALONE) || wifi) await startPack(pack.packs, pack.packs[0], true);
  }

  // --- Map near the start point ---------------------------------------------

  async function saveNow() {
    if (saving) return saving;
    const spots = o.getSpots();
    if (readMode() === 'off') saveMode(readNet()); // saving switches it on
    paused = false;
    keepStored();
    if (!spots.length) return;
    const ctl = new AbortController();
    abort = ctl;
    progress = 0;
    lastError = '';
    const before = last;
    saving = last = (async () => {
      try {
        await before;
        let zoneKeys = [];
        let zoneZoom = 12;
        let zoneIndex = null;
        try {
          const idx = await (await fetch(`${o.habitatDir}/index.json`, { signal: ctl.signal })).json();
          zoneKeys = idx.tiles || [];
          zoneZoom = idx.tileZoom || 12;
          zoneIndex = idx;
        } catch { /* save without habitat tiles */ }
        await saveOffline({ spots, routesById: o.routesById, zoneKeys, zoneZoom, zoneIndex, habitatDir: o.habitatDir, files: o.files?.(spots), map: await mapNear(spots, o.routesById, readLayers()).catch(() => []), have: await packHolds(), signal: ctl.signal, onProgress: (d, t) => { progress = d / t; if (abort === ctl && !job) setLabel(`Saving the map near you, ${Math.round(progress * 100)}%. Tap to cancel`); } });
      } catch (err) {
        if (ctl.signal.aborted) return;
        lastError = err.message;
        console.warn('[habitat-finder] offline save', err.message);
      } finally {
        if (abort === ctl) { saving = null; abort = null; draw(); }
      }
    })();
    draw();
    return saving;
  }

  // Shows as stopped at once; the half-filled copy is cleared just behind it.
  function cancel() {
    if (!saving) return;
    abort.abort();
    saving = null;
    abort = null;
    paused = true;
    // Nothing saved from before: back to off, so the next tap downloads again.
    if (!readMeta()?.at) saveMode('off');
    draw();
  }

  async function setNear(on) {
    if (on) { saveNow(); return; }
    cancel();
    await last;
    await removeOffline();
    draw();
  }

  function spotsChanged() {
    draw();
    clearTimeout(timer);
    // Browser tests drive saving themselves (window.__hfOffline).
    if (navigator.webdriver) return;
    // Wait for the ranking to settle (habitat first, then tonight's scores).
    timer = setTimeout(async () => {
      if (Date.now() - checkedAt > CHECK_MS) await checkPack();
      if (!saving && !job && !paused && needsSave(readMeta(), ids(), Date.now(), readMode(), connection())) saveNow();
    }, 5000);
  }

  // --- The page -------------------------------------------------------------

  function open() {
    if (page) return;
    const close = el('button', { type: 'button', class: 'help-x', 'aria-label': 'Close' }, '\u00d7');
    page = el('div', { id: 'offline-page', class: 'help offline-page', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Offline' },
      el('div', { class: 'help-top' }, el('h2', {}, 'Offline'), close), el('div', { class: 'help-body' }));
    const shut = () => { page.remove(); page = null; removing = null; document.removeEventListener('keydown', onKey); btn.focus(); };
    const onKey = (e) => {
      if (e.key === 'Escape') { shut(); return; }
      if (e.key !== 'Tab') return;
      const all = [...page.querySelectorAll('button:not([disabled])')];
      const end = e.shiftKey ? all[0] : all.at(-1);
      if (document.activeElement === end) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0]).focus(); }
    };
    close.addEventListener('click', shut);
    document.addEventListener('keydown', onKey);
    document.body.append(page);
    if (job) job.quiet = false; // one that started by itself is shown while someone is looking
    drawButton();
    drawPage();
    close.focus();
    if (!job) askList().then(carryOn);
  }
  btn.addEventListener('click', () => { if (saving && !job) cancel(); else open(); });
  window.addEventListener('online', () => { draw(); if (page && !job) askList().then(carryOn); });
  window.addEventListener('offline', draw);
  draw();
  return { spotsChanged, saveNow, checkPack };
}
