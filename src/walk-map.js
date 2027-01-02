// The walk on the map (layout A, "map first", mockups/walk-tracking, 24 Dec
// 2026): the live walk with a GPS dot, track, trail and stops, and the drawer
// for marking where a walk went and dropping species pins. Both sit over the
// app's own map, so habitat colours and the offline tiles come with it.
import * as L from '../vendor/leaflet/leaflet.esm.js';
import { simplify } from './recce-core.js';
import { ROUTE_COLOURS, PICK_LABEL, defaultOption } from './spot-detail.js';
import { createTrails, snapPath } from './trail-snap.js';
import {
  CUT, clockText, covered, coveredKm, cutTrack, findPoints, gapCount, metresToPath, nearestOnTrack, pathMetres, pinFinds,
  rubOut, rubTrack, stopsReached, trackPieces, trimmedTimes, withoutDrive
} from './walk-core.js';
import { metresBetween, readStore, writeStore } from './log-core.js';
import { BASEMAPS } from './map.js';
import { backupOn } from './backup.js';
import { optionBounds } from './route-lines.js';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const button = (text, attrs, fn) => { const b = el('button', { type: 'button', ...attrs }, text); b.addEventListener('click', fn); return b; };
const LINE = { walk: 'var(--walk-line)', drive: 'var(--drive-line)' };
// Faint enough to read the trails under the habitat (Lucas, 24 Dec 2026).
const ZONE_FADE = 0.16;
const TRAIL_CREDIT = 'trails &copy; OpenStreetMap contributors';
const MAP_KEY = 'hf.walkMap.v1';
const MAPS = ['dark', 'satellite'];
const RUB = 18; // dots either side of the finger that the eraser takes
const PIN = { frogs: 'F', snakes: 'S', geckos: 'G', dusk: 'D' };

/** A tap that needs a second tap to go through, so a pocket cannot end a walk. */
function twice(b, ask, fn) {
  const was = b.textContent;
  b.addEventListener('click', () => {
    if (b.dataset.confirm) { fn(); return; }
    b.dataset.confirm = '1';
    b.textContent = ask;
    setTimeout(() => { if (b.isConnected) { delete b.dataset.confirm; b.textContent = was; } }, 4000);
  });
  return b;
}

// Track points carry a time and a gap mark: Leaflet takes only the position.
const pos = (path) => path.map((p) => [p[0], p[1]]);

function line(layer, renderer, points, mode, { drawn = false } = {}) {
  const path = pos(points);
  L.polyline(path, { renderer, color: 'var(--route-case)', weight: 9, opacity: drawn ? 0.35 : 0.75, interactive: false, lineCap: 'round' }).addTo(layer);
  // Drawn by hand is dashed: an estimate never looks like a GPS track.
  L.polyline(path, { renderer, color: LINE[mode], weight: 5, dashArray: drawn ? '10 7' : null, lineCap: drawn ? 'butt' : 'round', interactive: false, className: `hf-${mode}${drawn ? ' drawn' : ''}` }).addTo(layer);
}

/** A find pin: solid for GPS, dashed for one placed by hand. */
function findPin(f, group, name, opts = {}) {
  const placed = f.via === 'placed';
  return L.marker([f.lat, f.lng], {
    title: `${name}, ${f.how}${placed ? ' (placed by hand)' : ''}`, keyboard: false, zIndexOffset: 600, ...opts,
    icon: L.divIcon({ className: `hf-find${placed ? ' placed' : ''}`, html: `<span>${PIN[group] || '?'}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] })
  });
}

/** Draw a walk's track, drawn route and finds into a layer. Returns its bounds, or null. */
export function drawWalk(layer, log, { renderer, speciesById, finds = true, runs = covered(log) }) {
  const all = [];
  for (const r of runs) { line(layer, renderer, r.path, r.mode, { drawn: r.via === 'drawn' }); all.push(...r.path); }
  // Where GPS dropped out: a thin dotted line, not counted as ground covered.
  const pieces = trackPieces(log.track);
  for (let i = 1; i < pieces.length; i++) {
    if (pieces[i][0][3] === CUT) continue; // removed by hand
    L.polyline(pos([pieces[i - 1].at(-1), pieces[i][0]]), { renderer, color: LINE.walk, weight: 2, opacity: 0.8, dashArray: '2 7', interactive: false, className: 'hf-gap' }).addTo(layer);
  }
  if (finds) {
    for (const f of findPoints(log)) {
      const sp = speciesById.get(f.speciesId);
      findPin(f, sp?.group, sp?.commonName ?? f.speciesId).bindTooltip(sp?.commonName ?? f.speciesId).addTo(layer);
      all.push([f.lat, f.lng]);
    }
  }
  return all.length ? L.latLngBounds(all.map((p) => [p[0], p[1]])) : null;
}

/** Small map for the night review. Call after the box is in the page. */
export function miniMap(box, log, { route = null, speciesById, centre }) {
  const map = L.map(box, { zoomControl: false, attributionControl: true, scrollWheelZoom: false, dragging: !L.Browser.mobile, zoomSnap: 0.5 });
  map.attributionControl.setPrefix(false);
  const renderer = L.svg({ padding: 0.5 });
  const layer = L.layerGroup();
  const o = defaultOption(route);
  if (o) L.polyline(o.path, { renderer, color: ROUTE_COLOURS[o.pick], weight: 3, opacity: 0.6, interactive: false }).addTo(layer);
  let bounds = drawWalk(layer, log, { renderer, speciesById });
  if (!bounds && o) bounds = L.latLngBounds(o.path);
  if (bounds) map.fitBounds(bounds, { padding: [22, 22], maxZoom: 17 }); else map.setView(centre, 14);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: 'hf-plain-tiles', attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
  layer.addTo(map);
  return map;
}

/**
 * @param {object} o { getMap() -> mapCtl or null, routeFor(spotId), loadLines(spotId) -> Promise<boolean>, speciesById, onEnter(), onLeave() }
 */
export function createWalkMap({ getMap, routeFor, loadLines = async () => true, speciesById, drawOwn = () => {}, onEnter = () => {}, onLeave = () => {} }) {
  let close = null;
  let live = null;
  const trailsNear = createTrails();

  /** Common frame: hide the app, show the site, float a top bar and a panel. */
  function open(kind, { spot, place, title, label }) {
    close?.();
    const ctl = getMap();
    if (!ctl) return null;
    onEnter();
    document.body.dataset.walk = kind;
    const { map } = ctl;
    let route = spot ? routeFor(spot.id) : null;
    let option = defaultOption(route);
    const show = (fit) => { if (spot) ctl.showSite(spot, route, option?.id, ROUTE_COLOURS, (id) => pick(id), fit); };
    let onPick = () => {};
    const pick = (id) => { option = route.options.find((x) => x.id === id) || option; show(false); onPick(); };
    show(true);
    if (!spot && place) map.setView([place.lat, place.lng], 16, { animate: false });
    const layer = L.layerGroup().addTo(map);
    const renderer = L.svg({ padding: 0.5 }).addTo(map);
    const head = el('div', { class: 'wk-top' });
    const panel = el('section', { class: 'wk-panel', 'aria-label': label });
    // Its own map choice, remembered; the main map gets its own back on close.
    const was = ctl.getBasemap();
    const kept = readStore(localStorage, MAP_KEY, 'dark');
    const maps = el('div', { class: 'wk-maps', role: 'group', 'aria-label': 'Map' });
    const useMap = (key) => {
      if (ctl.getBasemap() !== key) ctl.setBasemap(key);
      for (const b of maps.children) b.setAttribute('aria-pressed', String(b.dataset.map === key));
    };
    maps.append(...MAPS.map((key) => button(BASEMAPS[key].label, { 'data-map': key }, () => { writeStore(localStorage, MAP_KEY, key); useMap(key); })));
    useMap(MAPS.includes(kept) ? kept : 'dark');
    ctl.setZoneFade(ZONE_FADE);
    document.body.append(head, maps, panel);
    map.invalidateSize();
    // The part of the map left showing between the top bar and the panel.
    const strip = () => {
      const m = map.getContainer().getBoundingClientRect();
      const top = maps.getBoundingClientRect().bottom - m.top;
      const bottom = panel.getBoundingClientRect().top - m.top;
      return { top, bottom, mid: L.point(m.width / 2, (top + bottom) / 2), height: m.height };
    };
    const centreOn = (ll) => map.panBy(map.latLngToContainerPoint(ll).subtract(strip().mid), { animate: false });
    const fit = (b) => { const s = strip(); map.fitBounds(b, { paddingTopLeft: [28, s.top + 20], paddingBottomRight: [28, s.height - s.bottom + 20], maxZoom: 17, animate: false }); };
    const undo = [];
    let shut = false;
    close = () => {
      shut = true;
      close = null;
      live = null;
      for (const f of undo) f();
      layer.remove(); renderer.remove(); head.remove(); maps.remove(); panel.remove();
      ctl.setZoneFade(null);
      if (ctl.getBasemap() !== was) ctl.setBasemap(was);
      delete document.body.dataset.walk;
      if (spot) ctl.clearSite();
      onLeave();
    };
    // Reopened from a link or a refresh, the spot's line can come a moment later.
    if (spot) loadLines(spot.id).then((ok) => {
      const whole = routeFor(spot.id);
      if (!ok || shut || whole === route) return;
      route = whole;
      option = route.options.find((x) => x.id === option?.id) || defaultOption(route);
      show(false);
      onPick();
      live?.update();
    });
    return { map, layer, renderer, head, panel, title, get route() { return route; }, get option() { return option; }, set onPick(f) { onPick = f; }, centreOn, fit, isOpen: () => !shut, onClose: (f) => undo.push(f) };
  }

  // ---- Live walk ----

  /**
   * @param {object} w { walk(), spot, title, tracker, elapsed(), finds(): Node[], extras(): Node[], onGps(), onFinish(), onList() }
   */
  function openLive(w) {
    const f = open('live', { spot: w.spot, title: w.title, label: 'Live walk' });
    if (!f) return false;
    const { map, layer, renderer, panel } = f;
    let view = 'main';
    let follow = true;
    let zoomed = false;
    const own = L.layerGroup().addTo(map);
    if (w.spot) drawOwn(own, w.spot.id);
    const dot = L.layerGroup().addTo(map);
    const onDrag = () => { follow = false; paint(); };
    map.on('dragstart', onDrag);
    f.onClose(() => { map.off('dragstart', onDrag); dot.remove(); own.remove(); });
    // The frog list sits between two parts that are redrawn on every GPS fix, and is left alone itself.
    const above = el('div', { class: 'wk-part' });
    const below = el('div', { class: 'wk-part' });
    const stops = () => (f.option?.path ? f.option.stops || [] : []).filter((s) => s.kind !== 'note');

    const finish = twice(button('Finish', { class: 'btn', 'data-wk-finish': '' }, () => {}), 'Tap again', () => { close(); w.onFinish(); });
    function paint() {
      const walk = w.walk();
      if (!walk) return;
      const st = w.tracker.state();
      const fix = st.fix;
      layer.clearLayers();
      drawWalk(layer, { track: walk.track, found: w.found() }, { renderer, speciesById });
      dot.clearLayers();
      if (fix) {
        L.circle([fix.lat, fix.lng], { renderer, radius: fix.accuracy, color: 'var(--walk-line)', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(dot);
        L.marker([fix.lat, fix.lng], { keyboard: false, interactive: false, zIndexOffset: 900, icon: L.divIcon({ className: 'hf-me', html: `<i${fix.heading === null ? '' : ` class="go" style="transform:rotate(${Math.round(fix.heading)}deg)"`}></i>`, iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(dot);
        if (follow) {
          // Close enough to see the track underfoot, once; after that his own zoom stays.
          if (!zoomed && map.getZoom() < 16.5) map.setZoom(17, { animate: false });
          zoomed = true;
          f.centreOn([fix.lat, fix.lng]);
        }
      }
      const gaps = gapCount(walk.track);
      const status = !w.tracker.available ? 'No GPS on this device'
        : !walk.gps ? 'GPS paused'
          : st.error || (fix ? `${w.tracker.background ? 'Recording' : 'Tracking'}, good to ${Math.round(fix.accuracy)} m${gaps ? `, ${gaps} gap${gaps === 1 ? '' : 's'}` : ''}` : 'Waiting for GPS...');
      f.head.replaceChildren(
        button('\u2039', { class: 'wk-back', 'aria-label': 'Back to the log' }, () => { close(); w.onList(); }),
        el('div', { class: 'wk-title' }, el('b', {}, f.title), el('small', { id: 'wk-gps', role: 'status' }, status)),
        el('span', { class: 'lg-clock' }, el('i', { class: 'lg-dot', 'aria-hidden': 'true' }), w.elapsed()));
      if (view !== 'main') return;
      const km = coveredKm({ track: walk.track });
      const runs = covered({ track: walk.track });
      const todo = stopsReached(stops(), fix ? [...runs, { path: [[fix.lat, fix.lng]] }] : runs).missed;
      const near = fix && todo.length ? todo.map((s) => ({ s, m: metresBetween([fix.lat, fix.lng], s.at) })).sort((a, b) => a.m - b.m)[0] : null;
      const far = near && (near.m >= 1000 ? `${(near.m / 1000).toFixed(1)} km` : `${Math.round(near.m / 10) * 10} m`);
      const stat = (v, label) => el('div', {}, el('b', {}, v), el('span', {}, label));
      const n = w.found().length;
      if (above.parentNode !== panel) panel.replaceChildren(above, below);
      above.replaceChildren(
        el('div', { class: 'wk-side' },
          fix && !follow ? button('Follow me', { class: 'chip' }, () => { follow = true; paint(); }) : null,
          button('Whole route', { class: 'chip' }, () => { const b = L.latLngBounds(optionBounds(f.option) || []); for (const p of walk.track || []) b.extend([p[0], p[1]]); if (b.isValid()) { follow = false; f.fit(b); paint(); } })),
        el('div', { class: 'wk-stats' }, stat(String(km.walk), 'km walked'), km.drive ? stat(String(km.drive), 'km driven') : null, stat(String(n), 'species'),
          stops().length ? stat(near ? far : todo.length ? '?' : 'All', near ? `to stop ${near.s.n}` : todo.length ? 'to next stop' : 'stops done') : null));
      // GPS redraws this often: leave the buttons alone unless they change, so a
      // tap is never lost and Finish remembers its first one.
      const buttons = `${w.tracker.available} ${walk.gps} ${st.awake}`;
      if (below.dataset.for === buttons) return;
      below.dataset.for = buttons;
      below.replaceChildren(
        button('Log a find', { class: 'btn pri', 'data-wk-find': '' }, () => go('finds')),
        el('div', { class: 'wk-row' }, button('Photo or note', { class: 'btn' }, () => go('extras')),
          w.tracker.available ? button(walk.gps ? 'Pause GPS' : 'Start GPS', { class: 'btn', 'data-wk-gps': '' }, () => { w.onGps(); paint(); }) : null,
          finish),
        el('p', { class: 'meta' }, walk.gps ? w.tracker.background || `${st.awake ? 'Screen kept on while this is open.' : 'Keep this page open and the screen on.'} GPS stops if you lock the phone or switch apps, and the gap is marked.` : 'Finds are only pinned to the map while GPS is on.'));
    }
    function go(v) { view = v; drawView(); }
    function drawView() {
      panel.classList.toggle('tall', view !== 'main');
      if (view === 'main') { paint(); return; }
      const top = panel.scrollTop;
      panel.replaceChildren(
        el('div', { class: 'wk-panel-head' }, el('b', {}, view === 'finds' ? 'What did you find?' : 'Photo or note'), button('Done', { class: 'btn pri', 'data-wk-done': '' }, () => go('main'))),
        ...(view === 'finds' ? [el('p', { class: 'meta' }, w.tracker.here() ? 'For a frog, once is heard and twice is seen. Pinned where you are standing.' : 'For a frog, once is heard and twice is seen. No GPS fix, so it will not be pinned: you can place it later.'), ...w.finds()] : w.extras()));
      panel.scrollTop = top;
    }
    drawView();
    live = { update: () => paint(), redraw: () => { drawView(); paint(); } };
    return true;
  }

  // ---- Route and pin drawer ----

  /**
   * @param {object} d { log, spot, title, onSave(drawn, pins, track, times), onCancel() }  track: only when some of it was removed; times: the new { startedAt, endedAt, hours } if they change with it;  pins: Map speciesId -> [[lat, lng, null, 'placed']]
   */
  function openDraw(d) {
    const f = open('draw', { spot: d.spot, place: d.log.place, title: d.title, label: 'Draw where you went' });
    if (!f) return false;
    const { map, layer, renderer, panel } = f;
    const box = map.getContainer();
    const drawn = (d.log.drawn || []).map((r) => ({ ...r }));
    const pins = new Map(d.log.found.map((x) => [x.speciesId, (x.pts || []).filter((p) => p[3] === 'placed')]));
    const fixed = { ...d.log, drawn: [], found: pinFinds(d.log).map((x) => ({ ...x, pts: (x.pts || []).filter((p) => p[3] !== 'placed') })) };
    const steps = []; // undo functions, newest last
    let tool = drawn.length || d.log.track?.length > 1 ? 'move' : 'walk';
    let species = d.log.found[0]?.speciesId ?? null;
    let stroke = null;
    let picked = null; // where a tap with the eraser would cut: { at, cut: from nearestOnTrack() } or { at, run }
    let newTimes = true; // the start or finish moves with the end of the track, unless he says no
    // Snapping (Lucas, 24 Dec 2026): a snapped run keeps his own line as `rough`,
    // so it can always be put back. A route saved before this waits for a tap.
    let snap = !drawn.length || drawn.some((r) => r.rough);
    let snapNote = null;
    let trails = null; // the walking trails around here, shown while drawing
    const isMapped = (run) => (f.route?.options || []).some((o) => o.path?.length === run.path.length && o.path.every((p, i) => p[0] === run.path[i][0] && p[1] === run.path[i][1]));
    async function snapRuns(runs, reachM = 60) {
      const todo = runs.filter((r) => !r.rough && !isMapped(r));
      if (!todo.length) return;
      snapNote = 'Finding the trails...';
      paint();
      let missed = 0;
      let failed = false;
      for (const run of todo) {
        const from = run.path;
        try {
          const lines = await trailsNear(from);
          const got = lines && snapPath(from, lines, run.mode, reachM);
          if (!f.isOpen()) return;
          // He may have undone it or switched snapping off while it loaded.
          if (!snap || run.path !== from || !drawn.includes(run)) continue;
          if (got) { run.rough = from; run.path = got.path; }
          if (!got || got.share < 0.9) missed += 1;
        } catch { failed = true; }
      }
      if (!f.isOpen()) return;
      snapNote = !snap ? null : failed ? 'Could not load the trails, so that line stays as you drew it. Tap Snap to trails twice to try again.'
        : missed ? 'Snapped where there is a mapped trail close by. The rest stays as you drew it.' : null;
      paint();
    }
    const unsnap = (runs) => { for (const r of runs) if (r.rough) { r.path = r.rough; delete r.rough; } };
    function toggleSnap() {
      const was = drawn.map((r) => ({ ...r }));
      const wasSnap = snap;
      snap = !snap;
      snapNote = null;
      if (!snap) unsnap(drawn);
      did(() => {
        snap = wasSnap;
        snapNote = null;
        drawn.forEach((r, i) => { if (was[i]) { delete r.rough; Object.assign(r, was[i]); } });
      });
      if (snap) snapRuns([...drawn]);
    }
    const did = (undo) => { picked = null; steps.push(undo); paint(); };

    // ---- Eraser ----
    const now = () => ({ track: fixed.track, drawn: [...drawn] });
    const back = (was) => { fixed.track = was.track; drawn.splice(0, drawn.length, ...was.drawn); };
    /** Changes the track, the drawn runs or both, as one step to undo. */
    function change(track, runs) {
      const was = now();
      back({ track, drawn: runs });
      did(() => back(was));
    }
    function rub(path, radiusM) {
      const runs = drawn.flatMap((r) => {
        const left = rubOut(r.path, path, radiusM);
        // What is left of a snapped run is its own rough line: the one he drew would bring the rest back.
        return left ? left.map((p) => ({ mode: r.mode, path: p, ...(r.rough ? { rough: p } : {}) })) : [r];
      });
      back({ track: fixed.track?.length ? rubTrack(fixed.track, path, radiusM) : fixed.track, drawn: runs });
    }
    function pick(p, reachM) {
      const cut = nearestOnTrack(fixed.track, p);
      const run = drawn.map((r) => ({ r, m: metresToPath(p, r.path) })).sort((a, b) => a.m - b.m)[0];
      picked = cut && cut.m <= reachM && !(run?.m < cut.m) ? { at: cut.at, cut } : run && run.m <= reachM ? { at: p, run: run.r } : null;
      paint();
    }
    const eraseRows = (km) => {
      if (picked?.cut) {
        const { cut } = picked;
        const at = clockText(cut.at[2]);
        return [el('div', { class: 'wk-row' },
          button(`Remove before ${at}`, { class: 'btn', 'data-wk-cut': 'before' }, () => change(cutTrack(fixed.track, cut, 'after'), [...drawn])),
          button(`Remove after ${at}`, { class: 'btn', 'data-wk-cut': 'after' }, () => change(cutTrack(fixed.track, cut, 'before'), [...drawn])))];
      }
      if (picked) return [button('Remove this line', { class: 'btn', 'data-wk-cut': 'line' }, () => change(fixed.track, drawn.filter((r) => r !== picked.run)))];
      return km.drive ? [button(`Remove the driving (${km.drive} km)`, { class: 'btn', 'data-wk-undrive': '' }, () => change(withoutDrive(fixed.track), drawn.filter((r) => r.mode !== 'drive')))] : [];
    };

    function paintMap() {
      layer.clearLayers();
      if (trails) {
        L.polyline(trails, { renderer, color: 'var(--route-case)', weight: 4, opacity: 0.8, interactive: false }).addTo(layer);
        L.polyline(trails, { renderer, color: 'var(--trail-hint)', weight: 1.8, opacity: 1, interactive: false, className: 'hf-trails' }).addTo(layer);
      }
      drawWalk(layer, { ...fixed, drawn }, { renderer, speciesById });
      if (picked) L.circleMarker(picked.at, { renderer, radius: 9, color: 'var(--text)', weight: 3, fillColor: 'var(--panel)', fillOpacity: 1, interactive: false, className: 'hf-cut' }).addTo(layer);
      if (stroke?.was) L.circleMarker(stroke.path.at(-1), { renderer, radius: RUB, color: 'var(--text)', weight: 2, fillColor: 'var(--panel)', fillOpacity: 0.5, interactive: false }).addTo(layer);
      else if (stroke?.path.length > 1) line(layer, renderer, stroke.path, tool, { drawn: true });
      for (const [id, list] of pins) {
        const sp = speciesById.get(id);
        list.forEach((p, i) => {
          const how = d.log.found.find((x) => x.speciesId === id)?.how;
          const m = findPin({ lat: p[0], lng: p[1], how, via: 'placed' }, sp?.group, sp?.commonName ?? id, { draggable: true }).addTo(layer);
          m.on('dragend', () => { const ll = m.getLatLng(); const was = list[i]; list[i] = [ll.lat, ll.lng, null, 'placed']; did(() => { list[i] = was; }); });
          m.on('click', (e) => { L.DomEvent.stopPropagation(e); const was = [...list]; list.splice(i, 1); did(() => { list.splice(0, list.length, ...was); }); });
        });
      }
    }
    // One finger draws, two fingers still move and zoom the map.
    const at = (e) => { const r = box.getBoundingClientRect(); const ll = map.containerPointToLatLng([e.clientX - r.left, e.clientY - r.top]); return [ll.lat, ll.lng]; };
    const fingers = new Set();
    /** Metres on the ground under this many dots of the screen. */
    const metresOf = (dots) => (dots * metresBetween(at({ clientX: 0, clientY: 200 }), at({ clientX: 100, clientY: 200 }))) / 100;
    const brush = () => tool === 'walk' || tool === 'drive' || tool === 'erase';
    const down = (e) => {
      fingers.add(e.pointerId);
      if (!brush()) return;
      if (fingers.size > 1) { if (stroke?.was) back(stroke.was); stroke = null; paintMap(); return; }
      if (e.button || e.target.closest?.('.leaflet-control')) return;
      stroke = { id: e.pointerId, path: [at(e)], x: e.clientX, y: e.clientY, ...(tool === 'erase' ? { was: now() } : {}) };
    };
    const move = (e) => {
      if (stroke?.id !== e.pointerId || Math.hypot(e.clientX - stroke.x, e.clientY - stroke.y) < 5) return;
      stroke.path.push(at(e)); stroke.x = e.clientX; stroke.y = e.clientY;
      if (stroke.was) { picked = null; rub(stroke.path.slice(-2), metresOf(RUB)); }
      paintMap();
    };
    const up = (e) => {
      fingers.delete(e.pointerId);
      if (stroke?.id !== e.pointerId) return;
      const { path, was } = stroke;
      // Zoomed out, the same wobble of a finger covers more ground.
      const fingerM = Math.min(90, Math.max(45, metresOf(24)));
      stroke = null;
      if (was) {
        if (e.type === 'pointercancel') { back(was); paint(); return; }
        if (path.length < 2) { pick(path[0], metresOf(28)); return; }
        const same = fixed.track === was.track && drawn.length === was.drawn.length && drawn.every((r, i) => r === was.drawn[i]);
        if (same) paint(); else did(() => back(was));
        return;
      }
      if (e.type === 'pointercancel' || path.length < 2 || pathMetres(path) < 5) { paintMap(); return; }
      const run = { mode: tool, path: simplify(path, 200).map(([a, b]) => [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5]) };
      drawn.push(run);
      did(() => drawn.splice(drawn.indexOf(run), 1));
      if (snap) snapRuns([run], fingerM);
    };
    const tap = (e) => {
      if (tool !== 'pins' || !species) return;
      const list = pins.get(species);
      const p = [Math.round(e.latlng.lat * 1e5) / 1e5, Math.round(e.latlng.lng * 1e5) / 1e5, null, 'placed'];
      list.push(p);
      did(() => list.splice(list.indexOf(p), 1));
    };
    box.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    map.on('click', tap);
    const touch = box.style.touchAction;
    box.style.touchAction = 'none';
    map.doubleClickZoom.disable();
    f.onClose(() => {
      box.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      map.off('click', tap);
      map.dragging.enable(); map.doubleClickZoom.enable();
      box.style.touchAction = touch;
      delete box.dataset.tool;
    });

    const HELP = {
      move: 'Slide and zoom the map. Walked and Drove draw, Erase removes.',
      walk: 'Draw with one finger where you walked. Two fingers move the map.',
      drive: 'Draw with one finger where you drove. Two fingers move the map.',
      erase: 'Rub out a part with one finger, or tap the line to cut it there. Two fingers move the map.',
      pins: 'Pick an animal, then tap the map where it was. Tap a pin to remove it, or drag it.'
    };
    function paint() {
      if (brush()) map.dragging.disable(); else map.dragging.enable();
      box.dataset.tool = tool;
      const cancel = steps.length ? twice(button('Close', { class: 'linkish', 'data-wk-close': '' }, () => {}), 'Discard?', () => { close(); d.onCancel?.(); })
        : button('Close', { class: 'linkish', 'data-wk-close': '' }, () => { close(); d.onCancel?.(); });
      f.head.replaceChildren(el('div', { class: 'wk-title' }, el('b', {}, 'Where you went'), el('small', {}, f.title)), cancel);
      const tools = el('div', { class: 'wk-tools', role: 'group', 'aria-label': 'Tool' },
        ...[['move', 'Move'], ['walk', 'Walked'], ['drive', 'Drove'], ['erase', 'Erase'], ['pins', 'Animals']].map(([k, label]) => button(label, { 'data-tool': k, 'aria-pressed': String(k === tool) }, () => { tool = k; picked = null; paint(); })));
      const km = coveredKm({ track: fixed.track, drawn });
      const o = f.option;
      const mode = o?.mode === 'cruise' ? 'drive' : 'walk';
      const rows = [
        el('div', { class: 'wk-side' }, button('Snap to trails', { class: 'chip', 'data-wk-snap': '', 'aria-pressed': String(snap) }, toggleSnap)),
        tools, el('p', { class: 'meta', role: 'status' }, tool === 'erase' ? HELP.erase : (tool !== 'pins' && snapNote) || HELP[tool])];
      if (tool === 'pins') {
        const scroll = panel.querySelector('.wk-species')?.scrollLeft ?? 0;
        const chips = el('div', { class: 'wk-species', role: 'group', 'aria-label': 'Animal to place' }, ...d.log.found.map((x) => {
          const n = pins.get(x.speciesId).length + findPoints({ ...fixed, found: fixed.found.filter((y) => y.speciesId === x.speciesId) }).length;
          return button(`${speciesById.get(x.speciesId)?.commonName ?? x.speciesId}${n ? ` (${n})` : ''}`, { class: 'chip', 'data-pin-species': x.speciesId, 'aria-pressed': String(x.speciesId === species) }, () => { species = x.speciesId; paint(); });
        }));
        rows.push(d.log.found.length ? chips : el('p', { class: 'meta' }, 'No animals on this walk yet. Add them with Edit, then come back to place them.'));
        requestAnimationFrame(() => { chips.scrollLeft = scroll; });
      } else if (tool === 'erase') rows.push(...eraseRows(km));
      else if (o?.path) {
        rows.push(button(`Fill in the mapped route: ${PICK_LABEL[o.pick]}, ${o.label}`, { class: 'btn', 'data-wk-fill': '' }, () => {
          const run = { mode, path: o.path.map((p) => [p[0], p[1]]) };
          drawn.push(run);
          did(() => drawn.splice(drawn.indexOf(run), 1));
        }));
      }
      const undo = button('Undo', { class: 'btn', 'data-wk-undo': '' }, () => { picked = null; steps.pop()?.(); paint(); });
      undo.disabled = !steps.length;
      const wipe = button('Clear drawing', { class: 'btn', 'data-wk-clear': '' }, () => { const was = drawn.splice(0); did(() => { drawn.push(...was); }); });
      wipe.disabled = !drawn.length;
      const all = button('Remove all', { class: 'btn', 'data-wk-all': '' }, () => change(undefined, []));
      all.disabled = !drawn.length && !fixed.track?.length;
      const cut = fixed.track !== d.log.track;
      const times = cut ? trimmedTimes(d.log, fixed.track) : null;
      if (times) {
        const tick = el('input', { type: 'checkbox', 'data-wk-times': '', checked: newTimes });
        tick.addEventListener('change', () => { newTimes = tick.checked; });
        const [from, to] = [times.startedAt !== d.log.startedAt, times.endedAt !== d.log.endedAt];
        rows.push(el('label', { class: 'wk-times' }, tick, `Also change the ${[from ? `start to ${clockText(times.startedAt)}` : null, to ? `finish to ${clockText(times.endedAt)}` : null].filter(Boolean).join(' and the ')}`));
      }
      rows.push(el('div', { class: 'wk-row' }, undo, tool === 'erase' ? all : wipe, button('Save', { class: 'btn pri', 'data-wk-save': '' }, () => {
        const out = [drawn, pins, ...(cut ? [fixed.track || [], newTimes ? times : null] : [])];
        close();
        d.onSave(...out);
      })));
      const length = [km.walk ? `${km.walk} km walked` : null, km.drive ? `${km.drive} km driven` : null].filter(Boolean).join(', ') || 'No route yet';
      rows.push(el('p', { class: 'meta' }, cut ? `${length}. Once you save, GPS you removed can\u2019t be brought back.`
        : `${length}. Dashed lines and pins are your estimate${drawn.some((r) => r.rough) ? ', snapped to the trails' : ''}. ${backupOn() ? 'They are saved here and in your private backup.' : 'They stay on this phone.'}`));
      panel.replaceChildren(...rows);
      paintMap();
    }
    f.onPick = paint;
    paint();
    const seen = drawWalk(L.layerGroup(), { ...d.log }, { renderer, speciesById });
    if (seen) f.fit(seen);
    else if (f.option) f.fit(L.latLngBounds(optionBounds(f.option)));
    // Trails within about a kilometre of the walk or the spot, to draw along.
    const b = seen || (f.option ? L.latLngBounds(optionBounds(f.option)) : map.getBounds());
    trailsNear([[b.getSouth(), b.getWest()], [b.getNorth(), b.getEast()]], 0.01).then((lines) => {
      if (!lines || !f.isOpen()) return;
      map.attributionControl.addAttribution(TRAIL_CREDIT);
      f.onClose(() => map.attributionControl.removeAttribution(TRAIL_CREDIT));
      trails = lines.filter((l) => l.kind < 2).map((l) => l.path);
      paintMap();
    }).catch(() => {}); // only a guide: drawing works without it
    return true;
  }

  return {
    openLive, openDraw,
    close: () => close?.(),
    isOpen: () => close !== null,
    /** New GPS fix or clock tick. */
    update: () => live?.update(),
    /** Finds changed: redraw the panel as well. */
    redraw: () => live?.redraw()
  };
}
