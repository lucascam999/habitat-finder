// Offline cloud button in the top pill (Lucas, 21 Dec): off and grey until
// tapped. Tapping downloads tonight's spots (the cloud spins), then it turns
// green with a tick and keeps itself up to date. Tapping it again opens a
// small panel to update now or turn it off. Saving lives in src/offline.js.
import { MODES, readMeta, readMode, saveMode, needsSave, saveOffline, register, serviceWorkerOk, removeOffline, keepStored } from './offline.js';

const CLOUD = '<path d="M7 18.5h10.5a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.6 9.6 4.5 4.5 0 0 0 7 18.5z"/>';
const TICK = '<path d="m9.2 13.6 2.1 2.1 3.9-4.2"/>';
const SPIN = '<path class="spin" d="M12 9.5a3.5 3.5 0 1 1-3.3 2.3"/>';
const OFF = '<path d="M4 4l16 16"/>';
const icon = (extra) => {
  const span = document.createElement('span');
  span.className = 'ic';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24">${CLOUD}${extra}</svg>`;
  return span;
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

const timeOf = (ms) => new Date(ms).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).replace(' ', '').toLowerCase();
const dayOf = (ms) => {
  const d = new Date(ms);
  return d.toDateString() === new Date().toDateString() ? timeOf(ms) : `${d.toLocaleDateString('en-AU', { weekday: 'short' })} ${timeOf(ms)}`;
};

/**
 * @param {{ getSpots: () => object[], routesById: Map, habitatDir: string }} o
 * @returns {{ spotsChanged: () => void, saveNow: () => Promise<void> }}
 */
export function mountOffline(o) {
  const bar = document.querySelector('.topbar');
  if (!bar || !serviceWorkerOk()) return { spotsChanged() {}, saveNow: async () => {} };
  register();
  let saving = null;
  let progress = 0;
  let lastError = '';
  let timer = null;

  const btn = el('button', { id: 'offline-btn', class: 'offline-btn', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'offline-panel', title: 'Offline mode' });
  bar.append(btn);
  const panel = el('div', { id: 'offline-panel', class: 'offline-panel card', hidden: '' });
  document.body.append(panel);

  const ids = () => o.getSpots().map((s) => s.id);
  const ready = (meta) => meta?.at && ids().every((id) => meta.spotIds?.includes(id));

  function draw() {
    const meta = readMeta();
    const online = navigator.onLine !== false;
    const mode = readMode();
    let state = 'off';
    let text = 'Offline saving off. Tap to download tonight\u2019s spots';
    if (saving) { state = 'saving'; text = `Downloading ${Math.round(progress * 100)}%`; }
    else if (!online && meta?.at) { state = 'offline'; text = 'No signal: using the saved copy'; }
    else if (mode !== 'off' && ready(meta)) { state = 'ready'; text = 'Downloaded, offline ready'; }
    else if (mode !== 'off' && meta?.at) { state = 'old'; text = 'Saved earlier, updating when there is signal'; }
    else if (mode !== 'off') { state = 'on'; text = 'Offline saving on'; }
    btn.dataset.state = state;
    btn.setAttribute('aria-label', text);
    btn.title = text;
    btn.replaceChildren(icon(state === 'saving' ? SPIN : state === 'off' ? OFF : state === 'on' ? '' : TICK));
    if (panel.hidden) return;
    const chips = el('div', { class: 'offline-modes' }, ...MODES.filter(([k]) => k !== 'off').map(([k, label]) => {
      const b = el('button', { type: 'button', class: 'pill-btn', 'aria-pressed': String(mode === k), 'data-mode': k }, label);
      b.addEventListener('click', () => { saveMode(k); draw(); spotsChanged(); });
      return b;
    }));
    const what = meta?.at
      ? `${meta.spotIds.length} spot${meta.spotIds.length === 1 ? '' : 's'}, ${meta.spotIds.length === 1 ? 'its' : 'their'} routes, habitat and NSW topo map. Saved ${dayOf(meta.at)}${mode === 'off' ? '.' : ', updates itself when you have signal.'}`
      : mode === 'off' ? 'Automatic saving is off.' : 'Saves tonight\'s spots as soon as they are ranked.';
    const list = meta?.names?.length ? el('div', { class: 'meta offline-names' }, meta.names.join(', ')) : null;
    const now = el('button', { type: 'button', class: 'pill-btn', 'data-save-now': '' }, saving ? 'Downloading...' : 'Update now');
    now.addEventListener('click', () => saveNow());
    const off = el('button', { type: 'button', class: 'pill-btn', 'data-offline-off': '' }, 'Turn off and remove');
    off.addEventListener('click', async () => { await removeOffline(); close(); draw(); });
    panel.replaceChildren(...[
      el('b', {}, state === 'ready' ? 'Offline ready' : state === 'offline' ? 'No signal: using the saved copy' : 'Offline mode'),
      el('div', { class: 'meta' }, what),
      list,
      lastError ? el('div', { class: 'meta warn' }, `Last save failed: ${lastError}. The earlier copy is kept.`) : null,
      el('div', { class: 'label' }, 'Update on'),
      chips,
      el('div', { class: 'meta' }, 'With no signal the plain map shows the saved NSW topo map instead (OpenStreetMap tiles cannot be saved). Closing the app keeps the copy; clearing the app\u2019s data in your browser settings removes it.'),
      el('div', { class: 'offline-actions' }, now, off)].filter(Boolean));
  }

  async function saveNow() {
    if (saving) return saving;
    if (readMode() === 'off') saveMode('always'); // saving switches it on
    keepStored();
    const spots = o.getSpots();
    if (!spots.length) return;
    progress = 0;
    lastError = '';
    saving = (async () => {
      try {
        let zoneKeys = [];
        let zoneZoom = 12;
        try {
          const idx = await (await fetch(`${o.habitatDir}/index.json`)).json();
          zoneKeys = idx.tiles || [];
          zoneZoom = idx.tileZoom || 12;
        } catch { /* save without habitat tiles */ }
        await saveOffline({ spots, routesById: o.routesById, zoneKeys, zoneZoom, habitatDir: o.habitatDir, onProgress: (d, t) => { progress = d / t; draw(); } });
      } catch (err) {
        lastError = err.message;
        console.warn('[habitat-finder] offline save', err.message);
      } finally {
        saving = null;
        draw();
      }
    })();
    draw();
    return saving;
  }

  function spotsChanged() {
    draw();
    clearTimeout(timer);
    // Browser tests drive saving themselves (window.__hfOffline.saveNow).
    if (navigator.webdriver) return;
    // Wait for the ranking to settle (habitat first, then tonight's scores).
    timer = setTimeout(() => {
      const conn = { online: navigator.onLine, type: navigator.connection?.type };
      if (!saving && needsSave(readMeta(), ids(), Date.now(), readMode(), conn)) saveNow();
    }, 5000);
  }

  function close() { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); }
  btn.addEventListener('click', () => {
    // Off: one tap switches it on and downloads. On: the panel.
    if (readMode() === 'off' && !saving && navigator.onLine !== false) { saveNow(); return; }
    panel.hidden = !panel.hidden;
    btn.setAttribute('aria-expanded', String(!panel.hidden));
    draw();
  });
  document.addEventListener('pointerdown', (e) => { if (!panel.contains(e.target) && !btn.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  window.addEventListener('online', draw);
  window.addEventListener('offline', draw);
  draw();
  return { spotsChanged, saveNow };
}
