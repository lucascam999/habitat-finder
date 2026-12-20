// Offline badge in the top pill and its small panel (option B, automatic).
// Saving itself lives in src/offline.js.
import { MODES, readMeta, readMode, saveMode, needsSave, saveOffline, register, serviceWorkerOk } from './offline.js';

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
    let state = 'none';
    let text = 'Not saved';
    if (saving) { state = 'saving'; text = `Saving ${Math.round(progress * 100)}%`; }
    else if (!online && meta?.at) { state = 'offline'; text = 'No signal'; }
    else if (ready(meta)) { state = 'ready'; text = 'Offline ready'; }
    else if (meta?.at) { state = 'old'; text = 'Saved earlier'; }
    btn.dataset.state = state;
    btn.replaceChildren(el('span', { class: 'ic', 'aria-hidden': 'true' }, '\u2601'), el('span', { class: 't' }, text));
    if (panel.hidden) return;
    const mode = readMode();
    const chips = el('div', { class: 'offline-modes' }, ...MODES.map(([k, label]) => {
      const b = el('button', { type: 'button', class: 'pill-btn', 'aria-pressed': String(mode === k), 'data-mode': k }, label);
      b.addEventListener('click', () => { saveMode(k); draw(); spotsChanged(); });
      return b;
    }));
    const what = meta?.at
      ? `${meta.spotIds.length} spot${meta.spotIds.length === 1 ? '' : 's'}, ${meta.spotIds.length === 1 ? 'its' : 'their'} routes, habitat and NSW topo map. Saved ${dayOf(meta.at)}${mode === 'off' ? '.' : ', updates itself when you have signal.'}`
      : mode === 'off' ? 'Automatic saving is off.' : 'Saves tonight\'s spots as soon as they are ranked.';
    const list = meta?.names?.length ? el('div', { class: 'meta offline-names' }, meta.names.join(', ')) : null;
    const now = el('button', { type: 'button', class: 'pill-btn', 'data-save-now': '' }, saving ? 'Saving...' : 'Save now');
    now.addEventListener('click', () => saveNow());
    panel.replaceChildren(...[
      el('b', {}, state === 'ready' ? 'Offline ready' : state === 'offline' ? 'No signal: using the saved copy' : 'Offline mode'),
      el('div', { class: 'meta' }, what),
      list,
      lastError ? el('div', { class: 'meta warn' }, `Last save failed: ${lastError}. The earlier copy is kept.`) : null,
      el('div', { class: 'label' }, 'Save on'),
      chips,
      el('div', { class: 'meta' }, 'With no signal the dark map shows the saved NSW topo map instead (OpenStreetMap tiles cannot be saved).'),
      now].filter(Boolean));
  }

  async function saveNow() {
    if (saving) return saving;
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
