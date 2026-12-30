// Shows our own background map on a Leaflet map. It is painted in squares, in a worker
// where the phone has them (src/own-map-paint.js). Squares are kept, and every time the
// map moves they are laid out again on canvases that stay put on the screen. So nothing
// is painted twice, a scroll or a pinch has no edge to come to, and until a square is
// ready the same place from another zoom stands in for it, with every layer on it
// (Lucas, 28 Dec 2026: whole layers went missing for seconds while each view was painted anew).
// They are laid out a little past the screen and only pushed along until that runs out: laying them
// out for every frame made hill shape, creeks and tracks lag (Lucas, 29 Dec 2026).
import * as L from '../vendor/leaflet/leaflet.esm.js';
import { SQUARE, outside, painter } from './own-map-paint.js';
import { levelFor } from './own-map-tile.js';

// Name, height among the map's layers, and the sharpest it is laid out: the habitat colours (`bush`)
// would hide tracks and creeks, so the ground goes under them, hill shape and lines over them.
const PANES = [['ground', 210, 1.5], ['bush', 379, 1.5], ['detail', 390, 2], ['names', 391, 2.5]];
const SHARP = { under: 1.5, over: 2, bush: 1.5 }; // dots painted to a pixel
const SOFT = { under: 1, over: 1, bush: 1 }; // for squares only there to stand in for others
const LEAN = 0.65; // from this far into a zoom its own squares are used, a little small, rather than those before, enlarged
const BUSH_ZOOM = 17; // closer in the habitat colours are enlarged
// A map made before 28 Dec 2026 has hill shape and tracks at zoom 12 only (store.far): those squares are shown from 10.7, however small.
const HILLS = 12;
const HILLS_FROM = 10.7;
const AT_ONCE = 3; // squares asked for together: few, so what the screen needs now is never behind what it needed before
const AROUND = 0.35; // of a screen, painted past each edge of it once all of it is there
const PATIENCE_MS = 1200; // wait for hill shape and height lines this long before showing a square without them
const AGAIN_MS = [300, 1000, 2000, 4000, 4000, 4000, 8000, 15000]; // between tries for what has not come
const PLAN_MS = 60; // while moving, how often what to paint is worked out again
const NAMES_MS = 140; // names are placed once the map has rested this long
const NAMES_WAIT = 300; // then they go on with what has come, and the rest as it comes
const NAMES_PAD = 120; // dots past each edge of the screen that names are placed in
const LACKING = 2; // after so many tries a square that lacks something is shown as it is, rather than one from another zoom
const SPARE = 0.2; // of a screen, laid out past each edge of it, so the next moves only push the canvases along
const SPARE_MOST = 180; // dots: a laptop's screen has room enough in this
const STRETCH = [0.7, 1.45]; // how far a pinch may shrink or enlarge what is laid out before it is laid out again
const RELAY_MS = 150; // while moving, what has just been painted is laid out no more often than this
const FLOOR = 8; // squares this far out are few and always kept, with a wide edge: whatever else is still coming, there is something to show
const LOST_MS = 5000; // between looks at whether an iPhone still has the pictures, and at least this long between starting over
// Only Apple's phones know this property, and only they lose pictures without saying so: nobody else pays for the look.
const APPLE = CSS.supports('-webkit-touch-callout', 'none');
const KEEP_MB = (globalThis.navigator?.deviceMemory ?? 8) >= 6 ? 300 : 150;

/** A numbered pin, a plain dot, the distance on the ring or the start point. Not the ring: a circle is a dot to Leaflet too. */
const isPin = (l) => l instanceof L.Marker || (l instanceof L.CircleMarker && !(l instanceof L.Circle));

const LANES = ['map', 'habitat']; // a worker each, so neither waits for the other
const lanes = {}; // kept for the page, when the map style changes too
function painting(store, lane) {
  if (lanes[lane]?.store === store) return lanes[lane];
  const waiting = new Map();
  let [n, worker, here, habitat] = [0, null, null, null];
  const mine = lanes[lane] = { store, away: false, paint: null };
  const local = () => { if (!here) { here = painter(store); here.setHabitat(habitat); } return here; };
  const paintHere = (job) => local().paint(job);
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
      const asked = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.failed) asked?.reject(new Error(data.failed)); else asked?.resolve(data.done);
    };
    worker.postMessage({ list: store.list });
    mine.away = true;
  } catch { giveUp(); }
  mine.paint = (job) => (worker ? new Promise((resolve, reject) => { waiting.set(++n, { job, resolve, reject }); worker.postMessage({ id: n, job }); }) : paintHere(job));
  /** Never used again: what it was asked for comes back empty. */
  mine.stop = () => {
    worker?.terminate();
    if (lanes[lane] === mine) delete lanes[lane];
    for (const { resolve } of waiting.values()) resolve(null);
    waiting.clear();
  };
  mine.setHabitat = (from) => { habitat = from; here?.setHabitat(from); worker?.postMessage({ habitat: from }); };
  return mine;
}

/**
 * @param {L.Map} map
 * @param {object} o { store: from openStore(), style: () => ({ inks, on }), onGaps(there): called when the view
 *   goes to or leaves a country our map does not cover, onNoHills(): hill shape or height lines are wanted but
 *   could not be fetched, habitat(): the habitat colours to paint, or null for none: { key: changes when they have to be
 *   painted again, from: for the painter (setHabitat in src/own-map-paint.js), opacity, ring: { lat, lng, km } they
 *   stay inside, or null }, covered(): is another screen over the map? }
 */
export function ownMap(map, { store, style, onGaps = () => {}, onNoHills = () => {}, habitat = () => null, covered = () => false }) {
  const canvas = {};
  const ink = {};
  for (const [name, z] of PANES) {
    const pane = map.getPane(`own-${name}`) || map.createPane(`own-${name}`);
    pane.style.zIndex = z;
    pane.style.pointerEvents = 'none';
    canvas[name] = L.DomUtil.create('canvas', 'own-map', pane);
    canvas[name].style.transformOrigin = '0 0';
    ink[name] = canvas[name].getContext('2d', { alpha: name !== 'ground' });
  }
  // Moves with the pictures Leaflet stretches by itself at the end of a pinch, to read off how far they are.
  const probe = L.DomUtil.create('div', 'leaflet-zoom-animated own-probe', map.getPane('own-ground'));
  const PROBE = 1024;
  Object.assign(probe.style, { position: 'absolute', width: `${PROBE}px`, height: `${PROBE}px`, visibility: 'hidden' });
  const box = map.getContainer();
  const brushes = Object.fromEntries(LANES.map((lane) => [lane, painting(store, lane)]));
  const laneOf = (sort) => (sort === 'bush' ? 'habitat' : 'map');
  const squares = new Map(); // "sort/zoom/x_y" -> { pictures, made, sharp, late, tried, tries, next, used, parts, mb }
  const going = new Map(); // the same names -> being painted now
  let queue = { map: [], habitat: [] };
  let made = 0; // goes up when the theme or a switch changes: squares from before are painted again
  let bushMade = 0;
  let bushKey = '';
  let [gone, abroad, clock, told] = [false, false, 0, -1];
  let names = null; // the names there are: { left, top, w, tall, zoom: the view they were placed for, sheet, labels, ratio, key, late }
  let [asked, pause, namesPause, retry, frame] = [null, null, null, null, null];

  // --- Where the map is -----------------------------------------------------

  /** What the screen shows: the dots of its top left corner at a zoom, halfway through an animated zoom too. */
  function viewNow() {
    const { x: w, y: tall } = map.getSize();
    if (map._animatingZoom && probe.at) {
      const [r, v] = [probe.getBoundingClientRect(), box.getBoundingClientRect()];
      const scale = r.width / PROBE;
      return { left: probe.at.x - (r.left - v.left) / scale, top: probe.at.y - (r.top - v.top) / scale, zoom: probe.zoom, scale, w, tall };
    }
    const at = map.getPixelOrigin().subtract(map._getMapPanePos());
    return { left: at.x, top: at.y, zoom: map.getZoom(), scale: 1, w, tall };
  }
  /** The same as shares of a plain zoom: dots at `zoom` with no scale left over. */
  function flat({ left, top, zoom, scale, w, tall }) {
    return { left: left * scale, top: top * scale, zoom: zoom + Math.log2(scale), w, tall };
  }
  /** The zoom of the squares that lines and hills are taken from. */
  const overZoom = (zoom) => (!store.far && zoom >= HILLS_FROM && ['shade', 'lines', 'tracks', 'creeks'].some((k) => style().on[k]) ? Math.max(HILLS, ownZoom(zoom)) : ownZoom(zoom));
  const ownZoom = (zoom) => Math.max(4, Math.min(19, Math.floor(zoom + LEAN)));

  // --- Laying out -----------------------------------------------------------

  const nameOf = (sort, z, x, y) => `${sort}/${z}/${((x % 2 ** (z - 1)) + 2 ** (z - 1)) % 2 ** (z - 1)}_${y}`;
  /** A square to show. One that lacks something, such as its hills, waits a little: another zoom has them. */
  const get = (sort, z, x, y, any = false) => { const q = squares.get(nameOf(sort, z, x, y)); return q?.pictures && (any || !q.late || q.tries >= LACKING) ? q : null; };
  /** The squares of a zoom that a view touches, from the middle out. */
  function cover(view, z, pad = 0) {
    const s = SQUARE * 2 ** (view.zoom - z);
    const [px, py] = [view.w * pad, view.tall * pad];
    const out = [];
    for (let x = Math.floor((view.left - px) / s); x < (view.left + view.w + px) / s; x++) {
      for (let y = Math.max(0, Math.floor((view.top - py) / s)); y < Math.min(2 ** (z - 1), (view.top + view.tall + py) / s); y++) {
        out.push({ z, x, y, off: Math.hypot((x + 0.5) * s - view.left - view.w / 2, (y + 0.5) * s - view.top - view.tall / 2) });
      }
    }
    return out.sort((a, b) => a.off - b.off);
  }

  /** Where a square goes. On whole dots of the screen, worked out the same way for every zoom, so no line shows between squares. */
  function placeOf(view, dots, { z, x, y }) {
    const edge = (v, at) => Math.round((v * SQUARE * 2 ** (view.zoom - z) - at) * dots);
    return [edge(x, view.left), edge(y, view.top), edge(x + 1, view.left), edge(y + 1, view.top)];
  }

  /** Puts the best there is in one square: itself, else the four closer in, else a corner of one further out. */
  function put(sort, view, dots, { z, x, y }, draw, deep = 2) {
    const own = get(sort, z, x, y);
    const to = placeOf(view, dots, { z, x, y });
    if (to[0] >= view.w * dots || to[1] >= view.tall * dots || to[2] <= 0 || to[3] <= 0) return true;
    if (own) { own.used = clock; draw(own.pictures, 0, 0, 1, to); return true; }
    if (deep && inside(sort, z, x, y, deep)) {
      let whole = true;
      for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) whole = put(sort, view, dots, { z: z + 1, x: x * 2 + a, y: y * 2 + b }, draw, deep - 1) && whole;
      return whole;
    }
    for (let up = 1; z - up >= 4; up++) {
      const far = get(sort, z - up, x >> up, y >> up);
      if (!far) continue;
      const part = 2 ** -up;
      far.used = clock;
      draw(far.pictures, (x - ((x >> up) << up)) * part, (y - ((y >> up) << up)) * part, part, to);
      return true;
    }
    const poor = get(sort, z, x, y, true);
    if (poor) { poor.used = clock; draw(poor.pictures, 0, 0, 1, to); return true; }
    return false;
  }
  function inside(sort, z, x, y, deep) {
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (get(sort, z + 1, x * 2 + a, y * 2 + b) || (deep > 1 && inside(sort, z + 1, x * 2 + a, y * 2 + b, deep - 1))) return true;
    return false;
  }
  const paste = (g, picture, sx, sy, part, [x0, y0, x1, y1]) => { if (picture) g.drawImage(picture, sx * picture.width, sy * picture.height, part * picture.width, part * picture.height, x0, y0, x1 - x0, y1 - y0); };

  const dotsOf = (name) => Math.min(PANES.find(([n]) => n === name)[2], window.devicePixelRatio || 1);
  function sized(name, view) {
    const el = canvas[name];
    const dots = dotsOf(name);
    const [w, h] = [Math.round(view.w * dots), Math.round(view.tall * dots)];
    if (el.width !== w || el.height !== h) { Object.assign(el, { width: w, height: h }); Object.assign(el.style, { width: `${view.w}px`, height: `${view.tall}px` }); }
    const g = ink[name];
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    return [g, dots, w, h];
  }

  let last = '';
  let laid = null; // the view the ground, colours and lines are laid out for, SPARE wider than the screen, and when
  let stale = false; // something changed while another screen was over the map
  let laidNames = null; // the same for the names
  /** The dots of the screen, and SPARE of it past each edge. */
  function wider({ left, top, zoom, w, tall }) {
    const [px, py] = [w, tall].map((v) => Math.min(SPARE_MOST, Math.round(v * SPARE)));
    return { left: left - px, top: top - py, zoom, w: w + 2 * px, tall: tall + 2 * py, at: performance.now(), screen: `${w} ${tall}` };
  }
  /** Is the whole screen still inside what is laid out? */
  function covers(from, view) {
    if (from?.screen !== `${view.w} ${view.tall}`) return false;
    const k = 2 ** (view.zoom - from.zoom);
    return from.left * k <= view.left + 0.5 && from.top * k <= view.top + 0.5 && (from.left + from.w) * k >= view.left + view.w - 0.5 && (from.top + from.tall) * k >= view.top + view.tall - 0.5;
  }
  /** Pushes a canvas to where what is on it belongs now. */
  function push(name, from, view, pane) {
    const k = 2 ** (view.zoom - from.zoom);
    L.DomUtil.setTransform(canvas[name], L.point(from.left * k - view.left - pane.x, from.top * k - view.top - pane.y), k);
  }

  /** Shows everything where the map is now. `anew`: lay it out again even where what is there would do. */
  function place(anew = false) {
    if (gone || !map._loaded) return;
    if (covered()) { stale = true; return; } // drawn when it shows again: under Today it only made Today lag (Lucas, 30 Dec 2026)
    const view = flat(viewNow());
    const pane = map._getMapPanePos();
    const key = `${view.left.toFixed(2)} ${view.top.toFixed(2)} ${view.zoom.toFixed(5)} ${view.w} ${view.tall}`;
    if (key === last && !anew) return;
    last = key;
    const k = laid ? 2 ** (view.zoom - laid.zoom) : 0;
    if (anew || k < STRETCH[0] || k > STRETCH[1] || !covers(laid, view)) layOut(wider(view));
    for (const name of ['ground', 'bush', 'detail']) push(name, laid, view, pane);
    // Names keep their size, so a pinch moves each by itself.
    if (anew || laidNames?.zoom !== view.zoom || !covers(laidNames, view)) placeNames(laidNames = map._animatingZoom || map.touchZoom?._zooming ? { ...view, screen: '' } : wider(view));
    push('names', laidNames, view, pane);
  }
  /** The zoom each canvas takes its squares from, and which. */
  const layersOf = (zoom) => [['ground', 'map', ownZoom(zoom)], ['bush', 'bush', bushZoom(zoom)], ['detail', 'map', overZoom(zoom)]];
  function layOut(view) {
    laid = view;
    arrived = [];
    clock++;
    stale = false;
    for (const [name, sort, z] of layersOf(view.zoom)) {
      canvas[name].hidden = abroad || (name === 'bush' && !habitat());
      if (canvas[name].hidden) continue;
      const [g, dots, w, h] = sized(name, view);
      g.clearRect(0, 0, w, h);
      if (name === 'ground') { g.fillStyle = style().inks['--om-land']; g.fillRect(0, 0, w, h); }
      if (name === 'detail') marked = false;
      fill(g, name, sort, view, dots, cover(view, z));
      if (name === 'detail') canvas.detail.hidden = !marked; // an empty sheet costs the screen as much as a full one
    }
  }
  let marked = false; // is there anything on the detail canvas?
  /** Lays out some squares of one canvas. `again`: over what is there. */
  function fill(g, name, sort, view, dots, list, again = false) {
    const part = { ground: 'under', bush: 'bush', detail: 'over' }[name];
    const now = name === 'bush' ? habitat() : null;
    g.save();
    if (now) {
      canvas.bush.style.opacity = String(now.opacity);
      if (now.ring) { // the habitat colours stay inside the search radius
        const [x, y] = lngLat(now.ring, view.zoom);
        const r = Math.abs(lngLat({ lat: now.ring.lat + (now.ring.km * 1000) / 111320, lng: now.ring.lng }, view.zoom)[1] - y);
        g.beginPath();
        g.arc((x - view.left) * dots, (y - view.top) * dots, r * dots, 0, Math.PI * 2);
        g.clip();
      }
    }
    for (const at of list) {
      if (again && name !== 'ground') { const [x0, y0, x1, y1] = placeOf(view, dots, at); g.clearRect(x0, y0, x1 - x0, y1 - y0); }
      put(sort, view, dots, at, (p, ...where) => { if (name === 'detail' && p.over) marked = true; paste(g, p[part], ...where); });
    }
    g.restore();
  }

  let arrived = []; // squares painted since the last layout
  /** Lays out only what new squares change. Every one of them used to lay the whole screen out again: 50 freezes on opening on a laptop (30 Dec 2026). */
  function addArrived() {
    const news = arrived;
    arrived = [];
    if (covered()) { stale = true; return; }
    if (!laid) { place(true); return; }
    clock++;
    for (const [name, sort, z] of layersOf(laid.zoom)) {
      if (abroad || (name === 'bush' && canvas.bush.hidden)) continue;
      const mine = news.filter((q) => q.sort === sort);
      if (!mine.length) continue;
      const over = (a, b) => (a.z <= b.z ? b.x >> (b.z - a.z) === a.x && b.y >> (b.z - a.z) === a.y : over(b, a));
      const all = cover(laid, z);
      for (const at of all) { const q = squares.get(nameOf(sort, z, at.x, at.y)); if (q) q.used = clock; }
      // Itself, or one that stands in where a square of this zoom is still to come.
      const list = all.filter((at) => mine.some((q) => over(q, at) && (q.z === z || !get(sort, z, at.x, at.y))));
      if (!list.length) continue;
      fill(ink[name], name, sort, laid, dotsOf(name), list, true);
      if (name === 'detail') canvas.detail.hidden = !marked;
    }
  }

  const lngLat = ({ lat, lng }, zoom) => { const p = map.project([lat, lng], zoom); return [p.x, p.y]; };
  const bushZoom = (zoom) => Math.min(BUSH_ZOOM, ownZoom(zoom));

  /** Each name where its place is now, always at its own size. Zoomed out since they were placed, the less useful make room. */
  function placeNames(view) {
    canvas.names.hidden = !names || abroad;
    if (canvas.names.hidden) return;
    const [g, dots, w, h] = sized('names', view);
    g.clearRect(0, 0, w, h);
    if (!names.sheet) return;
    const k = 2 ** (view.zoom - names.zoom);
    const taken = [];
    for (const { x, y, box: b, sx, sy, sw, sh } of names.labels) {
      const [px, py] = [(names.left + x) * k - view.left, (names.top + y) * k - view.top];
      const at = [px + b[0], py + b[1], px + b[2], py + b[3]];
      if (at[2] < 0 || at[3] < 0 || at[0] > view.w || at[1] > view.tall) continue;
      if (k < 0.97) {
        if (taken.some((t) => at[0] < t[2] && at[2] > t[0] && at[1] < t[3] && at[3] > t[1])) continue;
        taken.push(at);
      }
      const size = dots / names.ratio;
      g.drawImage(names.sheet, sx, sy, sw, sh, Math.round(at[0] * dots), Math.round(at[1] * dots), sw * size, sh * size);
    }
  }

  // --- Painting -------------------------------------------------------------

  const madeNow = (sort) => (sort === 'bush' ? bushMade : made);
  let soonest = Infinity; // when the first square of the last plan that was just tried may be tried again
  const due = (sort, { z, x, y }, sharp) => {
    const name = nameOf(sort, z, x, y);
    const q = squares.get(name);
    if (going.get(name) === madeNow(sort)) return false;
    if (q?.tried === madeNow(sort) && q.next > performance.now()) { soonest = Math.min(soonest, q.next); return false; } // just tried
    return !q || q.made !== madeNow(sort) || (sharp && !q.sharp) || q.late;
  };
  const moving = () => map._animatingZoom || map.touchZoom?._zooming || map.dragging?.moving() || map._panAnim?._inProgress;

  /** Works out what to paint, in the order it is needed. */
  function plan() {
    pause = null;
    clearTimeout(retry);
    soonest = Infinity;
    if (gone || !map._loaded) return;
    const view = flat(viewNow());
    look(view);
    queue = { map: [], habitat: [] };
    if (abroad) return;
    const z = ownZoom(view.zoom);
    const seen = cover(view, z);
    const add = (sort, list, sharp = true) => {
      const line = queue[laneOf(sort)];
      for (const at of list) if (due(sort, at, sharp) && !line.some((q) => q.z === at.z && q.x === at.x && q.y === at.y)) line.push({ sort, sharp, ...at });
    };
    // Nothing at all to show somewhere: first a square from far out, which is there soonest.
    const bare = (sort, list) => list.some(({ z: at, x, y }) => { for (let up = 0; at - up >= 4; up++) if (get(sort, at - up, x >> up, y >> up, true)) return false; return true; });
    const top = overZoom(view.zoom);
    const bushes = habitat() ? cover(view, bushZoom(view.zoom)) : [];
    for (const [sort, on_] of [['map', seen], ['bush', bushes]]) {
      const at = on_[0]?.z;
      if (!at) continue;
      if (at > 6 && bare(sort, on_)) add(sort, cover(view, sort === 'bush' ? Math.max(at - 2, Math.min(at, FLOOR)) : at - 2), false);
      if (at > FLOOR) add(sort, cover(view, FLOOR, sort === 'bush' ? 0 : 0.5), false);
      add(sort, on_);
      if (sort === 'map' && top !== z) add('map', cover(view, top), false);
      if (!moving()) {
        // Ready before the fingers are: what zooming in shows first, then the same country from further and further away.
        if (sort === 'map' && !store.far && top < HILLS && view.zoom > HILLS_FROM - 1) add('map', cover(view, HILLS, -0.2), false);
        for (const up of [1, 2]) if (at - up >= (sort === 'bush' ? Math.min(at, FLOOR) : 4)) add(sort, cover(view, at - up, 0.5), false);
        if (at < (sort === 'bush' ? BUSH_ZOOM : 19)) add(sort, cover(view, at + 1, -0.15), false);
      }
      add(sort, cover(view, at, AROUND));
      // Not the habitat colours: one square that far out needs the shapes of half the country (116 files on opening, 28 Dec 2026).
      if (!moving() && sort === 'map') for (const up of [4, 6]) if (at - up >= 4) add(sort, cover(view, at - up, 0.5), false);
    }
    if (!moving() && lost()) { startOver(); return; }
    if (!moving() && !queue.map.length && !going.size) rest(view);
    ready(seen, bushes);
    // One clock for all of them: each used to set its own over the last, and a square could wait for a touch that never came.
    if (soonest < Infinity) retry = setTimeout(plan, soonest - performance.now() + 5);
    run();
  }
  const planSoon = (ms = PLAN_MS) => { pause ??= setTimeout(plan, ms); };

  // --- When the phone has lost the pictures ---------------------------------

  const empty = (picture) => {
    try {
      // A new sheet each time: reading from one made before the loss held the whole page up for 15 seconds, then failed.
      const proof = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
      proof.drawImage(picture, 0, 0, 1, 1, 0, 0, 1, 1);
      const [r, g, b] = proof.getImageData(0, 0, 1, 1).data;
      return !(r || g || b); // nothing on our map is quite black
    } catch { return true; }
  };
  let [begun, starts] = [-Infinity, 0];
  /**
   * An iPhone short of room stops the part of Safari that draws and starts it again: every picture is then empty, and
   * the map was black until the page was opened anew (30 Dec 2026). The ground covers a whole square, so one dot tells.
   */
  function lost() {
    if (!APPLE || gone || covered() || document.hidden || performance.now() - begun < LOST_MS * 2 ** Math.min(starts, 5)) return false;
    for (const q of squares.values()) if (q.pictures?.under) return empty(q.pictures.under); // the oldest there is
    return false;
  }
  /** Everything painted again, by new painters: what the old ones hold is lost too. */
  function startOver() {
    begun = performance.now();
    starts++;
    console.warn('background map: the phone lost its pictures, painting them again');
    for (const q of squares.values()) for (const p of Object.values(q.pictures ?? {})) p.close?.();
    squares.clear();
    going.clear();
    for (const lane of LANES) { brushes[lane].stop(); brushes[lane] = painting(store, lane); busy[lane] = 0; }
    names?.sheet?.close?.();
    [names, laid, laidNames, bushKey] = [null, null, null, ''];
    for (const [name] of PANES) canvas[name].width = 0; // a new sheet, its colours too
    made++;
    recolour();
    settled();
  }
  const restored = () => { if (!gone && performance.now() - begun > 1000) startOver(); }; // each canvas says so
  const check = () => { if (lost()) startOver(); };

  let rested = '';
  /** All there: fetch what zooming in will need. */
  function rest(view) {
    const key = `${Math.round(view.zoom)} ${Math.round(view.left / 300)} ${Math.round(view.top / 300)}`;
    if (key === rested) return;
    rested = key;
    brushes.map.paint({ sort: 'ahead', ...view }).catch(() => {});
  }

  /** Is this a country with no map of ours? Then the online map shows through. */
  function look(view) {
    const was = abroad;
    if (store.bounds) abroad = outside(store.bounds, view);
    if (abroad === was && box.classList.contains('own-ground') !== abroad) return;
    box.classList.toggle('own-ground', !abroad);
    onGaps(abroad);
    if (abroad) box.dataset.ownMap = `${levelFor(view.zoom)}`;
    place(true);
  }

  /** Tells the page once all of the screen is there: tests wait for it. */
  function ready(seen, bushes) {
    const all = seen.map(({ z, x, y }) => squares.get(nameOf('map', z, x, y)));
    if (!all.every((q) => q?.pictures && q.made === made)) { delete box.dataset.ownMapWhole; return; }
    box.dataset.ownMap = `${levelFor(seen[0]?.z ?? 4)}`;
    box.dataset.ownMapParts = ['lines', 'shade'].filter((p) => all.some((q) => q.parts.includes(p))).join(' ');
    const colours = bushes.map(({ z, x, y }) => squares.get(nameOf('bush', z, x, y)));
    if (all.every((q) => !q.late && q.sharp) && colours.every((q) => q?.pictures && q.made === bushMade && !q.late && q.sharp)) box.dataset.ownMapWhole = 'true'; else delete box.dataset.ownMapWhole;
  }

  const busy = { map: 0, habitat: 0 };
  function run() {
    for (const lane of LANES) {
      // Painting on the page itself, one at a time leaves room for a finger in between.
      while (queue[lane].length && busy[lane] < (brushes[lane].away ? AT_ONCE : 1)) { busy[lane]++; paint(queue[lane].shift()); }
    }
  }

  async function paint({ sort, z, x, y, sharp }) {
    const name = nameOf(sort, z, x, y);
    const was = squares.get(name);
    const now = madeNow(sort);
    const [kx, ky] = name.split('/')[2].split('_').map(Number);
    const ratio = sharp ? SHARP : SOFT;
    const dots = window.devicePixelRatio || 1;
    going.set(name, now);
    const lane = laneOf(sort);
    const job = sort === 'bush' ? { sort: 'bush', zoom: z, x: kx, y: ky, ratio: Math.min(ratio.bush, dots) }
      : { sort: 'square', zoom: z, x: kx, y: ky, ...style(), ratio: { under: Math.min(ratio.under, dots), over: Math.min(ratio.over, dots) }, patience: was?.late ? 6000 : PATIENCE_MS };
    const brush = brushes[lane];
    let done = await brush.paint(job).catch((err) => { console.warn(`background map: ${err.message}`); return { pictures: {}, late: true }; });
    // A busy iPhone hands back an empty picture. Counted as painted, it stopped the ones behind it and left the map blank (30 Dec 2026).
    if (done && Object.values(done.pictures).some((p) => !p)) done = { pictures: {}, late: true };
    if (brushes[lane] !== brush) return; // started over meanwhile
    busy[lane]--;
    if (going.get(name) === now) going.delete(name);
    if (gone) return;
    if (done && now === madeNow(sort)) keep(name, { sort, z, x, y }, done, { now, sharp });
    if (!queue[lane].length) planSoon(0); else run();
  }

  function keep(name, at, done, { now, sharp }) {
    const { sort } = at;
    const was = squares.get(name);
    const got = sort === 'bush' ? done.pictures.bush || !done.late : done.pictures.under;
    const tries = done.late ? (was?.tried === now ? was.tries : 0) + 1 : 0;
    const next = done.late ? performance.now() + AGAIN_MS[Math.min(tries, AGAIN_MS.length) - 1] : 0;
    // A new square that lacks something never takes the place of a whole one.
    if (!got || (was?.pictures && was.made === now && !was.late && done.late)) { squares.set(name, { ...was, made: was?.pictures ? was.made : now, late: true, tried: now, tries, next, used: clock, parts: was?.parts ?? [], mb: was?.mb ?? 0 }); return; }
    if (was?.pictures) for (const p of Object.values(was.pictures)) p.close?.();
    const pictures = Object.values(done.pictures);
    squares.set(name, { pictures: done.pictures, made: now, sharp, late: Boolean(done.late), tried: now, tries, next, used: clock, parts: done.parts ?? [], mb: pictures.reduce((n, p) => n + (p.width * p.height * 4) / 1e6, 0) });
    if (done.noHills && told !== made) { told = made; onNoHills(); }
    tidy();
    arrived.push(at);
    relay();
  }

  /** New squares are here: on the screen at once when it is still, a few at a time while it moves. */
  function relay() {
    frame ??= requestAnimationFrame(() => {
      frame = null;
      if (!moving() || !laid || performance.now() - laid.at >= RELAY_MS) { if (laid) laid.at = performance.now(); addArrived(); } else frame = requestAnimationFrame(() => { frame = null; relay(); });
    });
  }

  /** Squares not looked at for longest go first. */
  function tidy() {
    let all = 0;
    for (const q of squares.values()) all += q.mb;
    if (all < KEEP_MB) return;
    const wanted = new Set(Object.values(queue).flat().map(({ sort, z, x, y }) => nameOf(sort, z, x, y)));
    for (const [name, q] of [...squares].sort(([a, p], [b, q]) => p.used - q.used || (Number(b.split('/')[1]) - Number(a.split('/')[1])))) {
      if (all < KEEP_MB * 0.85) return;
      if (q.used >= clock || wanted.has(name) || (Number(name.split('/')[1]) === FLOOR && clock - q.used < 5000)) continue;
      for (const p of Object.values(q.pictures ?? {})) p.close?.();
      squares.delete(name);
      all -= q.mb;
    }
  }

  // --- Names ----------------------------------------------------------------

  /** The room each pin takes up, for names to keep clear of, in dots from the corner of a view. */
  function pins({ left, top, zoom }) {
    const out = [];
    map.eachLayer((l) => {
      if (!isPin(l)) return;
      const p = map.project(l.getLatLng(), zoom);
      const [x, y] = [p.x - left, p.y - top];
      const kind = l.options.icon?.options.className ?? 'dot';
      const wide = /ring-handle/.test(kind) ? 34 : /extra|dot/.test(kind) ? 9 : 14;
      out.push([x - wide, y - Math.min(wide, 14), x + wide, y + Math.min(wide, 14)].map(Math.round));
    });
    return out;
  }
  const pinKey = () => { const at = []; map.eachLayer((l) => { if (isPin(l)) { const p = l.getLatLng(); at.push(`${p.lat.toFixed(4)},${p.lng.toFixed(4)}`); } }); return at.sort().join(' '); };

  let naming = 0;
  let asking = false;
  let lacking = 0; // how many times in a row some of the map under the names had not come yet
  /** A long scroll runs past the names there are: the next ones are placed on the way. */
  function namesAhead() {
    if (asking || !names || map._animatingZoom || map.touchZoom?._zooming || names.zoom !== map.getZoom()) return;
    const { left, top } = viewNow();
    if (Math.max(Math.abs(left - names.left - NAMES_PAD), Math.abs(top - names.top - NAMES_PAD)) > NAMES_PAD * 0.5) drawNames(true);
  }
  async function drawNames(onTheWay = false) {
    if (gone || abroad || !map._loaded) return;
    if (moving() && !onTheWay) { namesSoon(); return; }
    const { inks, on } = style();
    if (!on.names && !on.gates) { naming++; asking = false; if (names) { names = null; place(true); } return; }
    const view = flat(viewNow());
    const at = { left: Math.round(view.left) - NAMES_PAD, top: Math.round(view.top) - NAMES_PAD, w: view.w + NAMES_PAD * 2, tall: view.tall + NAMES_PAD * 2, zoom: view.zoom };
    const key = JSON.stringify([at, made, pinKey()]);
    if (names?.key !== key) lacking = 0;
    else if (!names.late) return;
    const mine = ++naming;
    asking = true;
    const ratio = Math.min(PANES.find(([n]) => n === 'names')[2], window.devicePixelRatio || 1);
    const done = await brushes.map.paint({ sort: 'names', ...at, inks, on, ratio, patience: NAMES_WAIT, pins: pins(at) }).then((d) => (d && !d.pictures.names && d.labels.length ? null : d)).catch(() => null);
    if (mine === naming) asking = false;
    if (!done && mine === naming && !gone) namesSoon(3000); // an empty picture, as above
    if (!done || gone || mine !== naming) return;
    lacking = done.late ? lacking + 1 : 0;
    if (done.late) namesSoon(Math.min(300 * 2 ** lacking, 10000));
    if (done.late && !done.labels.length && names) return; // the ones there are will do until some come
    names?.sheet?.close?.();
    names = { ...at, key, ratio, sheet: done.pictures.names, labels: done.labels, late: done.late };
    place(true);
  }
  function namesSoon(ms = NAMES_MS) { clearTimeout(namesPause); namesPause = setTimeout(() => drawNames(), ms); }

  // --- Following the map ----------------------------------------------------

  const follow = () => { place(); planSoon(); namesAhead(); namesSoon(); };
  function animate(e) {
    probe.zoom = map.getZoom();
    const from = probe.at = map.getPixelOrigin();
    // Put where it starts from at once. Left to Leaflet's transition it set off from where the last zoom
    // ended, and the whole map jumped for a moment as the fingers lifted (28 Dec 2026).
    probe.style.transition = 'none';
    L.DomUtil.setTransform(probe, L.point(0, 0), 1);
    void probe.offsetWidth;
    probe.style.transition = '';
    const scale = map.getZoomScale(e.zoom, probe.zoom);
    L.DomUtil.setTransform(probe, from.multiplyBy(scale).subtract(map._getNewPixelOrigin(e.center, e.zoom)), scale);
    cancelAnimationFrame(asked);
    const step = () => { if (gone || !map._animatingZoom) return; place(); planSoon(); asked = requestAnimationFrame(step); };
    asked = requestAnimationFrame(step);
  }
  function settled() {
    // Slid along only: what is laid out still does, and the next slide has its own edge to come to.
    place(!laid || laid.zoom !== flat(viewNow()).zoom);
    clearTimeout(pause); pause = null;
    plan();
    namesSoon();
  }
  let pinned = null;
  const onPin = ({ layer }) => { if (isPin(layer)) { clearTimeout(pinned); pinned = setTimeout(() => drawNames(), 150); } };
  const afresh = () => { for (const q of squares.values()) q.next = 0; settled(); };
  const events = { move: follow, zoom: follow, viewreset: follow, zoomanim: animate, moveend: settled, zoomend: settled, resize: afresh, 'layeradd layerremove': onPin };
  for (const [name, run_] of Object.entries(events)) map.on(name, run_);
  window.addEventListener('online', afresh);
  for (const name of ['visibilitychange', 'pageshow']) window.addEventListener(name, check, true);
  for (const [name] of PANES) canvas[name].addEventListener('contextrestored', restored);
  const watch = APPLE ? setInterval(check, LOST_MS) : null;
  if (!brushes.map.away) document.fonts?.ready.then(() => namesSoon());
  box.classList.add('own-ground');
  onGaps(false);
  recolour();
  settled();

  /** The habitat colours may have changed: another theme, or its list has only now been read. */
  function recolour() {
    const now = habitat();
    const key = now?.key ?? '';
    if (key !== bushKey) {
      bushKey = key;
      bushMade++;
      if (now) brushes.habitat.setHabitat(now.from);
    }
    place(true);
    planSoon();
  }
  return {
    /** Paint again, after a change of theme or layers. */
    redraw() { made++; recolour(); settled(); },
    place() { place(true); planSoon(); },
    /** Another screen went from over the map. */
    shown() { check(); if (stale && !covered()) place(true); },
    recolour,
    remove() {
      gone = true;
      cancelAnimationFrame(asked);
      cancelAnimationFrame(frame);
      clearInterval(watch);
      for (const name of ['visibilitychange', 'pageshow']) window.removeEventListener(name, check, true);
      for (const t of [pause, namesPause, retry, pinned]) clearTimeout(t);
      for (const [name, run_] of Object.entries(events)) map.off(name, run_);
      window.removeEventListener('online', afresh);
      for (const q of squares.values()) for (const p of Object.values(q.pictures ?? {})) p.close?.();
      probe.remove();
      for (const [name] of PANES) canvas[name].remove();
      box.classList.remove('own-ground');
      for (const k of ['ownMap', 'ownMapParts', 'ownMapWhole']) delete box.dataset[k];
    }
  };
}
