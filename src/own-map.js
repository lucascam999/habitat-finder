// Shows our own background map on a Leaflet map. src/own-map-paint.js paints it, in a
// worker where the phone has them, so this file only places finished pictures. The last
// picture stays, moved and scaled with everything else on the map, until the next is ready.
import * as L from '../vendor/leaflet/leaflet.esm.js';
import { painter, SOFT } from './own-map-paint.js';

// Name, height among the map's layers, and the sharpest it is ever drawn: only lines and
// names need nearly every dot. Three for the view, because the habitat colours would hide tracks
// and creeks: the ground goes under them, hill shape and detail over them. `far` is a rough
// picture of the country around, seen past the edges while zooming out, `wide` the same for
// twice as far, and `world` the
// coast of this side of the world, for zooming out faster than that. `bush` is the habitat
// colours of the rough picture, in place of the real ones while those don't fill the screen. `near-` is a softer copy with no
// names, reaching much further, for the strip a hard flick can uncover before the next picture.
const PANES = [['world', 203, 1], ['wide', 204, 1], ['far', 205, 1], ['near-ground', 207, 1], ['ground', 210, 2], ['bush', 379, 1], ['near-shade', 384, 1], ['shade', 385, 1], ['near-detail', 389, 1], ['detail', 390, 2.5]];
const NEARBY = ['near-ground', 'near-shade', 'near-detail'];
const PINCHING = 1.4; // sharp enough while fingers move, and ready in a third of the time
// Drawn past each edge of the screen, in its own dots: a little at first, so a new zoom is sharp
// soon, then at once a lot more, so a scroll never comes to the end of any layer.
const PAD = 90;
const ROOMY = 280;
const NEAR = 620; // dots past each edge that the softer copy reaches
const FAST = 500; // dots a second: quicker than this nobody sees a softer picture, and it is ready sooner
const FAR = { far: 2, wide: 4 }; // zooms further out the rough pictures are: four and sixteen screens across
const WORLD = { zoom: 4.4, from: [18, 88], to: [-62, 192], until: 8.5 }; // what it shows, and the zoom it is hidden from
const FIRST_MS = 350; // with nothing on screen yet, what has come is drawn after this
const PATIENCE_MS = 2500; // with an older picture on screen, a whole new one is worth waiting for
const PINCH_STEP = 0.7; // zooms a pinch goes before the picture is made again under it
const PAUSE_MS = 120;
const PINCH_OUT = 0.35; // sooner the other way, because the edge of the picture comes into view
const FADE = [0.09, 0.02]; // room left past the edge of the screen, as a share of it, over which a picture gives way to the rough one

/** A numbered pin, a plain dot, the distance on the ring or the start point. Not the ring: a circle is a dot to Leaflet too. */
const isPin = (l) => l instanceof L.Marker || (l instanceof L.CircleMarker && !(l instanceof L.Circle));

let made = null; // one worker for the page, kept when the map style changes
function painting(store) {
  if (made?.store === store) return made;
  const waiting = new Map();
  let [n, worker, here] = [0, null, null];
  const mine = made = { store, onMore: null, away: false, paint: null };
  const more = (sort) => mine.onMore?.(sort);
  const paintHere = (job) => (here ??= painter(store, more)).paint(job);
  const giveUp = () => {
    worker?.terminate();
    worker = null;
    mine.away = false;
    for (const { job, resolve, reject } of waiting.values()) paintHere(job).then(resolve, reject);
    waiting.clear();
  };
  try {
    if (typeof OffscreenCanvas === 'undefined' || !new OffscreenCanvas(1, 1).getContext('2d')) throw new Error('no painting off the page');
    worker = new Worker(new URL('./own-map-worker.js', import.meta.url), { type: 'module' });
    worker.onerror = (e) => { e.preventDefault(); giveUp(); };
    worker.onmessage = ({ data }) => {
      if (data.more) more(data.more);
      const asked = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.failed) asked?.reject(new Error(data.failed)); else asked?.resolve(data.done);
    };
    worker.postMessage({ list: store.list });
    mine.away = true;
  } catch { giveUp(); }
  mine.paint = (job) => (worker ? new Promise((resolve, reject) => { waiting.set(++n, { job, resolve, reject }); worker.postMessage({ id: n, job }); }) : paintHere(job));
  return mine;
}

/**
 * @param {L.Map} map
 * @param {object} o { store: from openStore(), style: () => ({ inks, on }), onGaps(there): called when the view
 *   starts or stops reaching past the country our map covers, onNoHills(): hill shape or height lines
 *   are wanted but could not be fetched, habitat(): what the rough picture needs to show the habitat colours
 *   too (own-map-paint.js), or null, real(): { pane, center, zoom, pad, whole } of the real habitat colours }
 */
export function ownMap(map, { store, style, onGaps = () => {}, onNoHills = () => {}, habitat = () => null, real = () => null }) {
  const canvas = {};
  for (const [name, z] of PANES) {
    const pane = map.getPane(`own-${name}`) || map.createPane(`own-${name}`);
    pane.style.zIndex = z;
    pane.style.pointerEvents = 'none';
    canvas[name] = L.DomUtil.create('canvas', 'leaflet-zoom-animated own-map', pane);
  }
  const box = map.getContainer();
  const brush = painting(store);
  const drawn = {}; // name -> { origin, zoom, w, tall } of the picture on each canvas
  let [turn, shown, busy, gone] = [0, 0, false, false];
  let [pinsAt, asking] = ['', ''];
  let coloured = ''; // the habitat on the rough picture
  let took = 300; // ms the last pictures needed, so a scroll is drawn where it will be by then
  let abroad = false; // zoomed in on a country with no map of ours

  /** Put every picture where the map is now, or is going. */
  function follow(zoom = map.getZoom(), corner = map.getPixelOrigin()) {
    const size = map.getSize();
    const view = corner.subtract(map._getMapPanePos());
    /** Least room between a side of the screen and that side of a picture, as a share of the screen. */
    const room = ({ origin, zoom: at, w, tall }) => {
      const scale = map.getZoomScale(zoom, at);
      const [x, y] = [view.x - origin.x * scale, view.y - origin.y * scale];
      return Math.min(x / size.x, y / size.y, (w * scale - x) / size.x - 1, (tall * scale - y) / size.y - 1);
    };
    // Close in it is far too rough, but still better than bare ground after a jump out.
    canvas.world.hidden = abroad || (zoom > WORLD.until && (!drawn.wide || room(drawn.wide) >= 0));
    const colours = real();
    if (colours) {
      const half = size.multiplyBy(0.5 + colours.pad);
      const fills = !drawn.bush || (colours.whole && room({ origin: map.project(colours.center, colours.zoom).subtract(half), zoom: colours.zoom, w: half.x * 2, tall: half.y * 2 }) > 0);
      colours.pane.style.opacity = fills ? '' : '0';
      canvas.bush.hidden = fills;
      canvas.bush.style.opacity = String(colours.opacity);
    }
    const bare = drawn.ground?.zoom === zoom && drawn['near-ground']?.zoom === zoom && !abroad && spare() < SOFT;
    for (const name of NEARBY) canvas[name].hidden = !bare;
    for (const [name, d] of Object.entries(drawn)) {
      if (canvas[name].hidden) continue;
      const scale = map.getZoomScale(zoom, d.zoom);
      if (['ground', 'shade', 'detail'].includes(name)) {
        const out = drawn.far && !canvas.far.hidden && d.zoom - zoom > 0.1;
        canvas[name].style.opacity = out ? String(Math.min(1, Math.max(0, (room(d) - FADE[1]) / (FADE[0] - FADE[1])))) : '';
      }
      if (name.startsWith('near-')) { if (bare) beside(canvas[name], d); }
      const to = map.project(map.unproject(d.origin, d.zoom), zoom).subtract(corner);
      L.DomUtil.setTransform(canvas[name], scale === 1 ? to.round() : to, scale);
    }
  }
  /** Only the part of a softer copy outside the real picture, or lines would show twice. */
  function beside(el, { origin, w, tall }) {
    if (el === canvas['near-ground']) return; // the real one hides it
    const { x, y } = drawn.ground.origin.subtract(origin);
    const [a, b, c, d] = [x + SOFT / 2, y + SOFT / 2, x + drawn.ground.w - SOFT / 2, y + drawn.ground.tall - SOFT / 2].map((v) => `${Math.round(v)}px`);
    el.style.clipPath = `polygon(evenodd, 0 0, ${w}px 0, ${w}px ${tall}px, 0 ${tall}px, 0 0, ${a} ${b}, ${c} ${b}, ${c} ${d}, ${a} ${d}, ${a} ${b})`;
  }
  function show(pictures, { origin, zoom, w, tall }) {
    for (const [name, picture] of Object.entries(pictures)) {
      const el = canvas[name];
      if (el.width !== picture.width || el.height !== picture.height) Object.assign(el, { width: picture.width, height: picture.height });
      Object.assign(el.style, { width: `${w}px`, height: `${tall}px` });
      if (typeof ImageBitmap !== 'undefined' && picture instanceof ImageBitmap) el.getContext('bitmaprenderer').transferFromImageBitmap(picture);
      else { const g = el.getContext('2d'); g.clearRect(0, 0, el.width, el.height); g.drawImage(picture, 0, 0); }
      drawn[name] = { origin: L.point(origin), zoom, w, tall, dots: picture.width / w };
    }
    follow();
  }
  /** The end of a zoom that is running by itself: a picture put in halfway would jump. */
  const still = () => (map._animatingZoom ? new Promise((r) => { map.once('zoomend', r); }) : null);

  /** The room each pin takes up, for names to keep clear of, in dots from `origin`. */
  function pins(origin, zoom) {
    const out = [];
    map.eachLayer((l) => {
      if (!isPin(l)) return;
      const { x, y } = map.project(l.getLatLng(), zoom).subtract(origin);
      const kind = l.options.icon?.options.className ?? 'dot';
      const wide = /ring-handle/.test(kind) ? 34 : /extra|dot/.test(kind) ? 9 : 14;
      out.push([x - wide, y - Math.min(wide, 14), x + wide, y + Math.min(wide, 14)].map(Math.round));
    });
    return out;
  }
  const pinKey = () => { const at = []; map.eachLayer((l) => { if (isPin(l)) { const p = l.getLatLng(); at.push(`${p.lat.toFixed(4)},${p.lng.toFixed(4)}`); } }); return at.sort().join(' '); };

  function job(sort, center, zoom, pad, ratio, lead = [0, 0]) {
    const half = map.getSize().divideBy(2).add([pad, pad]).round();
    const origin = map.project(center, zoom).subtract(half).add(lead).round();
    return { sort, origin: [origin.x, origin.y], w: half.x * 2, tall: half.y * 2, zoom, ...style(), ratio };
  }

  /** Without `again`, a picture that has been asked for already is not asked for twice. */
  async function draw({ again = false, center = map.getCenter(), zoom = map.getZoom(), lead } = {}) {
    if (gone || !map._loaded) return;
    const fast = lead && Math.hypot(...going(1000)) > FAST;
    const dots = Math.min(fast ? 1 : map.touchZoom?._zooming ? PINCHING : 9, window.devicePixelRatio || 1);
    const ratio = Object.fromEntries(PANES.filter(([name]) => ['ground', 'shade', 'detail'].includes(name)).map(([name, , sharpest]) => [name, Math.min(sharpest, dots)]));
    // Without a worker the page itself paints, so it stays with the small picture.
    const roomy = brush.away && !map.touchZoom?._zooming && drawn.ground?.zoom === zoom;
    const want = job('view', center, zoom, roomy ? (fast ? ROOMY * 1.8 : ROOMY) : PAD, ratio, lead);
    if (!want.on.shade) delete want.ratio.shade;
    want.pins = pins(L.point(want.origin), want.zoom);
    pinsAt = pinKey();
    const key = JSON.stringify([want.origin, zoom, dots, pinsAt]);
    if (key === asking && !again) return;
    asking = key;
    const mine = ++turn;
    want.patience = drawn.ground ? PATIENCE_MS : FIRST_MS;
    busy = true;
    const began = performance.now();
    const done = await brush.paint(want).catch((err) => { asking = ''; console.warn(`background map: ${err.message}`); return null; });
    if (mine === turn) busy = false;
    if (done && roomy) took = Math.min(700, took * 0.5 + (performance.now() - began) * 0.5);
    if (!done) return;
    await still();
    shown = mine;
    canvas.shade.hidden = !done.pictures.shade;
    abroad = canvas.far.hidden = canvas.wide.hidden = done.gaps; // they would cover the online map
    box.classList.toggle('own-ground', !done.gaps);
    show(done.pictures, want);
    if (done.noHills) onNoHills();
    onGaps(done.gaps);
    box.dataset.ownMap = `${done.level}`;
    box.dataset.ownMapParts = done.parts;
    if (mine === turn && !roomy && brush.away && !map.touchZoom?._zooming) draw();
    if (mine === turn && !done.gaps) drawAround();
    if (!drawn.world) drawWorld();
  }

  /** The rough pictures wait until a scroll has stopped, so they never hold up the real one. */
  const drawAround = () => { if (!map._panAnim?._inProgress && !map.dragging?.moving()) drawNear().then(() => drawFar()).then(() => drawFar('wide')); };

  /** Drawn once, and again for a new theme. */
  async function drawWorld() {
    const [a, b] = [WORLD.from, WORLD.to].map((p) => map.project(p, WORLD.zoom).round());
    const { inks, on } = style();
    const want = { sort: 'world', origin: [a.x, a.y], w: b.x - a.x, tall: b.y - a.y, zoom: WORLD.zoom, inks, on: Object.fromEntries(Object.keys(on).map((k) => [k, false])), ratio: { ground: 1 }, patience: 20000 };
    const done = await brush.paint(want).catch(() => null);
    await still();
    if (done && !gone) show({ world: done.pictures.ground }, want);
  }

  async function drawNear(again = false) {
    const zoom = map.getZoom();
    if (!brush.away || !drawn.ground || abroad) return;
    const d = drawn['near-ground'];
    if (d && !again && d.zoom === zoom && spare([0, 0], d) > NEAR * 0.6) return;
    const { shade } = style().on;
    const want = { ...job('near', map.getCenter(), zoom, NEAR, { ground: 1, detail: 1, ...(shade && { shade: 1 }) }), patience: 6000 };
    want.on = { ...want.on, names: false };
    const done = await brush.paint(want).catch(() => null);
    if (!done || gone || done.gaps || map.getZoom() !== zoom) return;
    if (!done.pictures.shade) delete drawn['near-shade'];
    show(Object.fromEntries(Object.entries(done.pictures).map(([name, p]) => [`near-${name}`, p])), want);
  }

  /** The rough picture, made again only once the map nears its edge, has changed zoom or shows other habitat. */
  async function drawFar(name = 'far', again = false) {
    const zoom = map.getZoom() - FAR[name];
    if (zoom < 3) return;
    const d = drawn[name];
    const colours = name === 'far' ? habitat() : null;
    const key = JSON.stringify({ ...colours, tiles: null });
    if (d && !again && (name === 'wide' || key === coloured) && Math.abs(d.zoom - zoom) < 0.8) {
      const off = map.project(map.getCenter(), d.zoom).subtract(d.origin);
      if (Math.min(off.x / d.w, off.y / d.tall, 1 - off.x / d.w, 1 - off.y / d.tall) > 0.3) return;
    }
    if (name === 'far') coloured = key;
    const want = { ...job(name, map.getCenter(), zoom, 0, { ground: 1 }), patience: 6000, habitat: colours };
    want.on = { ...want.on, lines: false, shade: false, tracks: false, gates: false, names: false };
    const done = await brush.paint(want).catch(() => null);
    await still();
    if (!done || gone) return;
    const { ground, bush } = done.pictures;
    if (name === 'wide') { show({ wide: ground }, want); return; }
    if (!bush) { delete drawn.bush; canvas.bush.hidden = true; }
    show({ far: ground, ...(bush && { bush }) }, want);
  }

  let asked = null;
  let pause = null;
  let force = false;
  function redraw(again = false) {
    force ||= again;
    clearTimeout(pause);
    cancelAnimationFrame(asked);
    asked = requestAnimationFrame(() => { if (!map._animatingZoom) { draw({ again: force }); force = false; } }); // the end of a zoom asks again
  }
  /** How many dots of the picture are left past the nearest edge of the screen. */
  function spare(ahead = [0, 0], picture = drawn.ground) {
    const { origin, zoom, w, tall } = picture ?? {};
    if (zoom !== map.getZoom()) return -1;
    const off = map.project(map.getCenter(), zoom).add(ahead).subtract(origin);
    const half = map.getSize().divideBy(2);
    return Math.min(off.x - half.x, off.y - half.y, w - off.x - half.x, tall - off.y - half.y);
  }
  const sharp = () => (drawn.detail?.dots ?? 0) > Math.min(PINCHING, (window.devicePixelRatio || 1) - 0.1);
  function moved() {
    clearTimeout(pause);
    if (spare() >= ROOMY * 0.8 && sharp()) drawAround();
    else if (brush.away && spare() > 0) pause = setTimeout(() => redraw(), PAUSE_MS * 1.5); // the next flick often follows at once
    else redraw();
  }
  const afresh = () => redraw(true);
  function onZoom(e) {
    follow();
    if (!e.pinch) return;
    // A finger is on the screen: a fresh picture every so often, and when it rests.
    const by = map.getZoom() - (drawn.ground?.zoom ?? 0);
    if (brush.away && !busy && drawn.ground && (by > PINCH_STEP || by < -PINCH_OUT)) draw();
    clearTimeout(pause);
    pause = setTimeout(moved, PAUSE_MS);
  }
  function animate(e) {
    follow(e.zoom, map._getNewPixelOrigin(e.center, e.zoom));
    // Where it will stop is known already, so its picture is started on now.
    if (map._animatingZoom && brush.away) { clearTimeout(pause); draw(e); }
  }
  let pinned = null;
  const onPin = ({ layer }) => {
    if (!isPin(layer)) return;
    clearTimeout(pinned);
    pinned = setTimeout(() => { if (!gone && pinKey() !== pinsAt) redraw(); }, 150);
  };
  const place = () => follow();
  let trail = []; // where the middle of the map was in the last moment, for how fast it goes
  /** How far the map will have gone in `ms`, for a finger that keeps its speed or a flick that slows down. */
  function going(ms) {
    const flick = map._panAnim;
    if (flick?._inProgress) {
      const left = map._getMapPanePos().subtract(flick._newPos);
      const [now, then] = [0, ms].map((more) => Math.max(0, 1 - ((Date.now() - flick._startTime + more) / (flick._duration * 1000))) ** flick._easeOutPower);
      return [left.x, left.y].map((all) => all * (now ? 1 - then / now : 1));
    }
    const [from, to] = [trail[0], trail.at(-1)];
    return ['x', 'y'].map((k) => ((to[k] - from[k]) / Math.max(16, to.t - from.t)) * ms);
  }
  /** A scroll is drawn again on the way and ahead of itself, long before the edge of the picture comes into view. */
  function onMove() {
    if (!brush.away || !drawn.ground || map._animatingZoom || map.touchZoom?._zooming) return;
    clearTimeout(pause);
    trail = [...trail.filter(({ t }) => performance.now() - t < 150), { ...map.project(map.getCenter()), t: performance.now() }];
    follow();
    if (busy || spare(going(took)) > ROOMY * 0.6) return;
    // In the middle of it when the picture comes, with most of the room on the side it is going to.
    const [soon, later] = [going(took), going(took * 3)];
    draw({ lead: soon.map((d, i) => d + Math.max(-0.7 * ROOMY, Math.min(0.7 * ROOMY, later[i] - d))) });
  }
  const events = { zoom: onZoom, zoomanim: animate, viewreset: place, move: onMove, moveend: moved, resize: afresh, 'layeradd layerremove': onPin };
  for (const [name, run] of Object.entries(events)) map.on(name, run);
  window.addEventListener('online', afresh);
  if (!brush.away) document.fonts?.ready.then(afresh);
  brush.onMore = (sort) => (sort === 'near' ? drawNear(true) : sort === 'far' || sort === 'wide' ? drawFar(sort, true) : sort === 'world' ? drawWorld() : afresh());
  redraw();
  return {
    /** Draw again, after a change of theme or layers. */
    redraw() { afresh(); if (drawn['near-ground']) drawNear(true); for (const name of Object.keys(FAR)) if (drawn[name]) drawFar(name, true); if (drawn.world) drawWorld(); },
    place,
    /** The habitat colours may have changed: the rough picture follows. */
    recolour() { if (drawn.far) drawFar(); },
    remove() {
      gone = true;
      brush.onMore = null;
      cancelAnimationFrame(asked);
      clearTimeout(pause);
      clearTimeout(pinned);
      for (const [name, run] of Object.entries(events)) map.off(name, run);
      window.removeEventListener('online', afresh);
      for (const [name] of PANES) canvas[name].remove();
      const colours = real();
      if (colours) colours.pane.style.opacity = '';
      box.classList.remove('own-ground');
      delete box.dataset.ownMap;
      delete box.dataset.ownMapParts;
    }
  };
}
