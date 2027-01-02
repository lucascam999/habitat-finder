// Map tab: basemaps, public bushland, the 4 habitat zones and spot markers.
// The shell mounts it with mountMap(element, options) and decides where the
// tapped zone or spot is shown, through the onZoneTap and onSpotTap callbacks.
import { isLight } from './areas.js';
import { detailTile } from './habitat-detail.js';
import * as L from '../vendor/leaflet/leaflet.esm.js';
import { ROCK_COLOURS, containsPoint, loadRock, rockAt } from './rock.js';
import { DEFAULT_FILTER, pickSpots, candidates, snapRadius } from './spot-filter.js';
import { TILE_ZOOM, tilesFor } from './tiles.js';
import { optionBounds } from './route-lines.js';
import { heatBounds, heatOpacity, heatPixels } from './heat.js';
import { ownMap } from './own-map.js';
import { readPacked } from './packed.js';
import { openStore } from './own-map-store.js';
import { inksFor, readLayers } from './own-map-style.js';
import { isWide } from './wide.js';

export { tilesFor };

// Zones are drawn from this zoom in (Lucas's choice, from the Gemini build).
export const ZONE_MIN_ZOOM = 13;
// Other spots in view show as plain dots from this zoom (about 15 km across on a phone).
export const SPOT_DOTS_MIN_ZOOM = 12;
const SPOT_NAMES_MIN_ZOOM = 14.5; // and with their names from this one
// Hanging swamps and soaks on sandstone, matched by vegetation community name.
// The research file (data/habitat-zones.json) ties upland heath swamps and soaks
// to Giant Burrowing Frog breeding seeps. Outlined from zoom 13.
export const SWAMP_COMMUNITY = /upland swamp|heath swamps|cliff-face soak|seepage|button grass/i;

export const ZONES = {
  'wet-forest-gully': 'Wet forest / gully',
  'woodland-ridge': 'Woodland / ridge',
  'heath-rock': 'Heath and rock',
  'wetland-creek': 'Wetland / creek',
  'grassy-woodland': 'Grassy woodland / grassland',
  'mallee-woodland': 'Mallee / dry inland woodland',
  'saltbush-mulga': 'Saltbush / mulga',
  spinifex: 'Spinifex'
};

const OWN_CREDIT = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, creeks and tracks &copy; state governments, heights &copy; Geoscience Australia';
export const BASEMAPS = {
  dark: {
    label: 'Plain',
    // Our own map (src/own-map.js): `credit` is for it. Zoomed in on another country,
    // OpenStreetMap's own tiles, toned to the light or dark theme in CSS (.hf-plain-tiles). Carto's dark tiles
    // now need an API key and showed a watermark on the live site (Lucas, 19 Dec 2026).
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: { maxZoom: 19, className: 'hf-plain-tiles', attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
    credit: OWN_CREDIT
  },
  // Plain map with rock type under the habitat zones (NSW Seamless Geology).
  rock: {
    label: 'Rock',
    rock: true,
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: { maxZoom: 19, className: 'hf-plain-tiles', attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, geology &copy; Geological Survey of NSW' },
    credit: `${OWN_CREDIT}, geology &copy; Geological Survey of NSW`
  },
  satellite: {
    label: 'Satellite',
    url: 'https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_Imagery/MapServer/tile/{z}/{y}/{x}',
    options: { maxZoom: 19, attribution: '&copy; Spatial Services NSW' }
  }
};

// Keep the ring clear of the floating toggles and the sheet, and its distance label on screen.
const FIT = { paddingTopLeft: [28, 110], paddingBottomRight: [28, 250] };
function radiusBounds(f) {
  const dLat = f.radiusKm / 111.2;
  const dLng = f.radiusKm / (111.32 * Math.cos((f.origin.lat * Math.PI) / 180));
  return [[f.origin.lat - dLat, f.origin.lng - dLng], [f.origin.lat + dLat, f.origin.lng + dLng]];
}

let cssAdded = false;
function addLeafletCss() {
  if (cssAdded || document.querySelector('link[data-leaflet]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('../vendor/leaflet/leaflet.css', import.meta.url).href;
  link.dataset.leaflet = '';
  document.head.append(link);
  cssAdded = true;
}

function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

// Mix a hex colour 35% toward white (dark theme) or black (light theme), so a
// tapped zone stands out against the map either way.
function emphasise(hex, target) {
  const n = parseInt(String(hex).replace('#', '').trim(), 16);
  if (Number.isNaN(n)) return hex;
  const mix = (c) => Math.round(c + (target - c) * 0.35);
  return `rgb(${mix((n >> 16) & 255)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

// The overview is the map's biggest file: start it with the app, not after the data.
const early = new Map();
export function prefetchHabitat(dir = 'data/habitat') {
  for (const f of ['index.json', 'bushland.json']) {
    const url = `${dir}/${f}`;
    if (!early.has(url)) {
      const p = fetchJson(url);
      p.catch(() => {}); // reported when the map uses it
      early.set(url, p);
    }
  }
}
function fetchEarly(url) {
  const p = early.get(url);
  early.delete(url);
  return p || fetchJson(url);
}

/**
 * Mount the map into `el`.
 * options: spots (verified spot records), habitatDir (default data/habitat),
 * onZoneTap(info | null), onSpotTap(spot), onPicked(list, filter),
 * onIssue(message), basemap, filter (see DEFAULT_FILTER in spot-filter.js),
 * scorer (from createScorer in scores.js; without it spots rank on habitat),
 * bring (filter -> a promise while spots in reach are still loading, else null: src/areas.js).
 * Returns a small controller.
 */
export function mountMap(el, options = {}) {
  addLeafletCss();
  const {
    spots = [],
    habitatDir = 'data/habitat',
    geologyUrl = 'data/geology/rock.json',
    heatDir = null, // data/heat, for the target species' red heatmap
    onHeat = () => {},
    onZoneTap = () => {},
    onSpotTap = () => {},
    onPicked = () => {},
    onView = () => {}, // the map has come to rest somewhere else
    onNoHills = () => {}, // hill shape or height lines are on, but there is no signal to fetch them
    onIssue = (m) => console.warn('[habitat-finder] map', m)
  } = options;

  const map = L.map(el, { zoomControl: false, preferCanvas: true, attributionControl: true, zoomSnap: 0.1, minZoom: 3.4, maxZoom: 19, bounceAtZoomLimits: false, inertiaMaxSpeed: 1600 }); // a hard flick goes about two screens, not Leaflet's seventeen; the whole country, and fine steps, so any radius fills the screen
  // Open on the whole search radius. Set before any tiles load, so no tile
  // request is cancelled by a second move.
  const v = options.view; // where the map was before a refresh
  if (Number.isFinite(v?.lat) && Number.isFinite(v?.lng) && Number.isFinite(v?.zoom)) map.setView([v.lat, v.lng], v.zoom);
  else map.fitBounds(radiusBounds({ ...DEFAULT_FILTER, ...(options.filter || {}) }), FIT);
  map.attributionControl.setPrefix(false);

  let base = null; // someone else's map tiles, online only
  let own = null; // our own map, drawn here
  let ownStore; // undefined until its list is read, null when there is none
  let layersOn = readLayers();
  let look = null;
  // The live walk, the route drawer and the spot checker show this map over whatever tab they were opened from.
  // Counted as covered, it was never drawn there: a black box, or the layers left behind (Lucas, 2 Jan 2027).
  const covered = () => { const on = document.body.dataset; return !on.walk && !on.recce && !['map', 'spot', undefined].includes(on.view); };
  new MutationObserver(() => own?.shown()).observe(document.body, { attributeFilter: ['data-view', 'data-walk', 'data-recce'] });
  const ownStyle = () => (look ??= { inks: inksFor((name) => cssVar(name, '#888')), on: layersOn });
  function setTiles(b) {
    base?.remove();
    base = b && L.tileLayer(b.url, b.options).addTo(map);
    base?.bringToBack();
  }
  function drawBase() {
    const b = BASEMAPS[el.dataset.basemap];
    if (own && b.credit) return; // the same map under both, so it never blinks
    own?.remove();
    own = null;
    for (const { credit } of Object.values(BASEMAPS)) if (credit) map.attributionControl.removeAttribution(credit);
    if (!b.credit || ownStore === null) { setTiles(b); return; }
    setTiles(null);
    if (!ownStore) return; // drawn as soon as the list is read
    map.attributionControl.addAttribution(b.credit);
    own = ownMap(map, { store: ownStore, style: ownStyle, onGaps: (there) => { if (there !== Boolean(base)) setTiles(there ? BASEMAPS[el.dataset.basemap] : null); }, onNoHills, habitat: habitatNow, covered });
    if (layersReady) updateLayers();
  }
  openStore().then((s) => { ownStore = s.empty ? null : s; }, () => { ownStore = null; }).then(drawBase);
  function setBasemap(key) {
    const b = BASEMAPS[key] || BASEMAPS.dark;
    el.dataset.basemap = BASEMAPS[key] ? key : 'dark';
    drawBase();
    rockOn = Boolean(b.rock);
    if (layersReady) updateLayers();
    if (rockOn) {
      loadRock(geologyUrl).then((fc) => {
        if (!fc || !rockOn) return;
        if (!rockLayer.getLayers().length) rockLayer.addData(fc);
        rockLayer.addTo(map);
        el.dataset.rock = 'on';
      });
    } else {
      rockLayer.remove();
      delete el.dataset.rock;
    }
  }
  // Rock map (Lucas picked style A, 20 Dec 2026): picking Rock hides the habitat
  // zones and colours the map by rock type. Tap anywhere to name the rock.
  let rockOn = false;
  let layersReady = false;
  map.createPane('hf-rock').style.zIndex = 350;
  // Under the tracks, creeks and names of our own map.
  map.createPane('hf-habitat').style.zIndex = 380;
  const rockLayer = L.geoJSON(null, {
    pane: 'hf-rock',
    renderer: L.canvas({ pane: 'hf-rock' }),
    interactive: false,
    style: (f) => ({ stroke: true, color: cssVar('--rock-line', '#0e1411'), weight: 0.6, opacity: 0.6, fill: true, fillColor: ROCK_COLOURS[f.properties.rock], fillOpacity: 0.78 })
  });
  setBasemap(options.basemap || 'dark');

  // Canvas shapes cannot read CSS variables, so the colours are looked up here
  // and again by refreshTheme() when the theme changes.
  let ink = {};
  const zoneColour = {};
  let heat = null; // the target species' heatmap, once drawn
  let zoneFade = null; // set while a walk is on the map, so the trails show through
  function readTheme() {
    for (const k of Object.keys(ZONES)) zoneColour[k] = cssVar(`--zone-${k}`, '#3d6b4c');
    ink = {
      swamp: cssVar('--swamp', '#7fe0cf'),
      accent: cssVar('--accent', '#7cc47f'),
      text: cssVar('--text', '#e6eee8'),
      zoneOpacity: Number(cssVar('--zone-opacity', '0.82')),
      privateBush: cssVar('--private-bush', 'rgba(120, 120, 120, 0.55)'),
      checkDots: cssVar('--check-dots', 'rgba(0, 0, 0, 0.5)'),
      target: document.documentElement.dataset.theme === 'light' ? 0 : 255
    };
  }
  readTheme();
  // Native bush on private or closed land: a faint grey hatch (Lucas, 26 Dec 2026: blank
  // bush looked like a fault). Not tappable, never habitat. Dots over a habitat colour
  // ({ m: 1 }) are bush no map shows is open to the public (Lucas, 1 Jan 2027).
  function privatePattern() {
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    const x = c.getContext('2d');
    x.strokeStyle = ink.privateBush;
    x.lineWidth = 1.2;
    x.beginPath();
    x.moveTo(0, 8); x.lineTo(8, 0);
    x.moveTo(-2, 2); x.lineTo(2, -2);
    x.moveTo(6, 10); x.lineTo(10, 6);
    x.stroke();
    return x.createPattern(c, 'repeat');
  }
  function checkPattern() {
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    const x = c.getContext('2d');
    x.fillStyle = ink.checkDots;
    for (const [cx, cy] of [[2, 2], [6, 6]]) { x.beginPath(); x.arc(cx, cy, 1, 0, 7); x.fill(); }
    return x.createPattern(c, 'repeat');
  }
  let privateFill = privatePattern();
  let checkFill = checkPattern();
  const privateStyle = (f) => ({ stroke: false, fill: true, fillColor: f.properties?.m ? checkFill : privateFill, fillOpacity: 1 });
  // Zone tiles hold one joined shape per zone (Lucas, 20 Dec: no breaks inside the
  // same woodland), plus outline-only swamp and soak shapes ({ s: 1 }).
  const zoneStyle = (f) => (f.properties.s
    ? { stroke: true, color: ink.swamp, weight: 1.6, opacity: 0.95, dashArray: '4 3', fill: false }
    : { stroke: true, color: zoneColour[f.properties.z], weight: SEAM_PX, opacity: 1, fill: true, fillColor: zoneColour[f.properties.z], fillOpacity: 1 });
  // Shapes are cut where map tiles meet. Painted see-through one by one, each cut
  // edge showed as a thin pale line (Lucas, 26 Dec 2026). So every shape is painted
  // solid with a hairline in its own colour, which closes the cut, and the whole
  // habitat canvas is made see-through at once (setCanvasOpacity).
  const SEAM_PX = 0.8;
  function setCanvasOpacity() {
    const c = habitatRenderer?._container;
    // The red heatmap needs the greens quieter, or the two turn to mud.
    if (c) c.style.opacity = String(zoneOpacity());
    own?.recolour();
  }
  const zoneOpacity = () => zoneFade ?? (heat && map.getZoom() < ZONE_MIN_ZOOM ? ink.zoneOpacity * 0.5 : ink.zoneOpacity);
  /**
   * The habitat colours, for our own map to paint with the rest of it (src/own-map.js). Leaflet's shapes are then only
   * there to be tapped: painted by both, one of the two was always behind and colours went missing (Lucas, 28 Dec 2026).
   */
  function habitatNow() {
    if (rockOn || !index?.bushlandTiles) return null;
    const { origin, radiusKm } = filter ?? {};
    const km = dragKm ?? radiusKm;
    const colours = { ...zoneColour, swamp: ink.swamp, private: ink.privateBush, check: ink.checkDots };
    const key = JSON.stringify([habitatDir, index.built, colours]);
    if (painted?.key !== key) {
      const { built, gz, parts, tileZoom, overviewZoom, bushlandZoom } = index;
      const [tiles, privateTiles, overviewTiles, bushlandTiles] = [index.tiles, index.privateTiles, index.overviewTiles, index.bushlandTiles].map((list) => list && new Set(list));
      painted = { key, from: { dir: habitatDir, colours, index: { base: document.baseURI, built, gz, parts, tileZoom, overviewZoom, bushlandZoom, tiles, privateTiles, overviewTiles, bushlandTiles } } };
    }
    return { ...painted, opacity: zoneOpacity(), ring: siteOn || !origin || !km ? null : { lat: origin.lat, lng: origin.lng, km } };
  }
  let painted = null;
  const ownPaints = () => Boolean(own && index?.bushlandTiles);

  // Zoomed out: a lighter overview in the same zone colours (Lucas: never flat green).
  // Habitat draws only inside the search radius, so the map shows a clean circle
  // (Lucas, 21 Dec 2026). A canvas renderer that clips to the ring.
  const ClippedCanvas = L.Canvas.extend({
    // Four times the screen, so while there is nothing to draw on it, it is a sheet of one dot: a laptop spent
    // most of every zoom on moving empty sheets (Lucas, 30 Dec 2026). Taps ask the shapes, not the dots.
    _update() {
      this._bare = ownPaints() && selectedGroup === null; // first: drawing starts from in there
      L.Canvas.prototype._update.call(this);
      if (this._bare) this._container.width = this._container.height = 1;
    },
    _draw() {
      if (this._bare !== (ownPaints() && selectedGroup === null)) this._update();
      if (this._bare) return;
      const c = clipCircle();
      const ctx = this._ctx;
      ctx.save();
      if (c) {
        ctx.beginPath();
        ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
        ctx.clip();
      }
      if (!ownPaints()) L.Canvas.prototype._draw.call(this);
      else if (selectedGroup !== null) this._drawTapped();
      ctx.restore();
    },
    _drawTapped() {
      this._drawing = true;
      for (let o = this._drawFirst; o; o = o.next) if (o.layer.feature?.properties.g === selectedGroup && !o.layer.hfPrivate) o.layer._updatePath();
      this._drawing = false;
    }
  });
  const habitatRenderer = new ClippedCanvas({ padding: 0.5, pane: 'hf-habitat' });
  habitatRenderer.on('add', setCanvasOpacity);
  let dragKm = null;
  // An open spot shows its colours wherever it is: the ring is hidden then.
  let siteOn = false;
  let browse = null; // where the map was when a spot was opened: closing it goes back there (Lucas, 28 Dec 2026)
  // Leaflet ignores a move asked for while a zoom is still easing, so end that zoom first.
  const settle = () => map._onZoomTransitionEnd();
  const viewNow = () => ({ lat: map.getCenter().lat, lng: map.getCenter().lng, zoom: map.getZoom() });
  function clipCircle() {
    if (siteOn || !filter?.origin || !filter.radiusKm) return null;
    const o = L.latLng(filter.origin.lat, filter.origin.lng);
    const p = map.latLngToLayerPoint(o);
    const km = dragKm ?? filter.radiusKm;
    const edge = map.latLngToLayerPoint(L.latLng(o.lat + (km * 1000) / 111320, o.lng));
    return { x: p.x, y: p.y, r: Math.abs(p.y - edge.y) };
  }
  function insideRadius(latlng) {
    return siteOn || !filter?.origin || L.latLng(filter.origin.lat, filter.origin.lng).distanceTo(latlng) <= filter.radiusKm * 1000;
  }
  function redrawHabitat() {
    own?.recolour();
    if (!habitatRenderer._map) return;
    habitatRenderer._redrawBounds = null;
    habitatRenderer._redraw();
  }
  // Shapes that arrive halfway through a zoom wait for its end: until then the
  // canvas is only stretched, and they would land in the wrong place on it.
  let zooming = false;
  map.on('zoomstart', () => { zooming = true; });
  map.on('zoomend', () => { zooming = false; });
  let coming = 0; // tiles on their way
  async function habitatTile(kind, key) {
    coming++;
    try {
      const fc = await detailTile(habitatDir, kind, key, index);
      sameBuild();
      while (zooming) await new Promise((r) => { map.once('zoomend', r); });
      return fc;
    } finally { coming--; }
  }
  const bushland = L.geoJSON(null, { style: zoneStyle, interactive: false, renderer: habitatRenderer });
  // Habitat zones, loaded tile by tile from zoom 13.
  // One layer per zone tile, so tiles far from view can be dropped again and a
  // long pan on a phone never leaves thousands of shapes on the canvas.
  const zones = L.featureGroup();
  const loaded = new Map(); // tile key -> 'loading' | L.GeoJSON
  const KEEP_TILES = 16;
  let index = null;
  let selected = null;

  // Community names live in a second, per-community copy of each tile, fetched
  // only when a zone is tapped.
  const communityTiles = new Map();
  async function communityAt(tile, latlng) {
    if (!communityTiles.has(tile)) communityTiles.set(tile, detailTile(habitatDir, 'communities', tile, index).catch(() => null));
    const fc = await communityTiles.get(tile);
    if (!sameBuild()) return communityAt(tile, latlng);
    const f = fc?.features.find((ft) => containsPoint(ft.geometry, latlng.lng, latlng.lat));
    return f ? index?.communities?.[f.properties.c] ?? null : null;
  }
  /** True where no map shows the bush is open to the public. */
  async function toCheck(tile, latlng) {
    if (!index?.privateTiles?.includes(tile)) return false;
    const fc = await detailTile(habitatDir, 'private', tile, index).catch(() => null);
    return Boolean(fc?.features.some((f) => f.properties?.m && containsPoint(f.geometry, latlng.lng, latlng.lat)));
  }

  let build = null; // the parts the habitat on the map came from
  /**
   * A new habitat map can go live while the app is open. Its numbers for shapes and community names are its own, so
   * pieces of the two must not meet: a tapped zone was cut off in a straight line and heath was named as a wet forest
   * (Lucas, 29 Dec 2026). False when everything has just been dropped, to be read again.
   */
  function sameBuild() {
    if (build === index.parts) return true;
    const first = build === null;
    build = index.parts;
    if (first) return true;
    communityTiles.clear();
    for (const k of [...loaded.keys()]) if (loaded.get(k) !== 'loading') loaded.delete(k);
    zones.clearLayers();
    const at = selected && tapped;
    select(null);
    selected = null;
    loadVisibleZones().then(() => { const zone = at && !selected && zoneAt(at); if (zone) openZone(zone, at); });
    return false;
  }

  // A tapped zone lights up as one shape across tiles: a brighter fill, no outline,
  // so tile edges never show as lines.
  let selectedGroup = null;
  const selectedStyle = (f) => {
    const c = emphasise(zoneColour[f.properties.z], ink.target);
    return { stroke: true, color: c, weight: SEAM_PX, opacity: 1, fill: true, fillColor: c, fillOpacity: 1 };
  };
  function restyle(l) {
    if (!l.feature) return;
    if (l.hfPrivate) { l.setStyle(privateStyle(l.feature)); return; }
    l.setStyle(l.feature.properties.g !== undefined && l.feature.properties.g === selectedGroup ? selectedStyle(l.feature) : zoneStyle(l.feature));
  }
  function select(group) {
    selectedGroup = group ?? null;
    zones.eachLayer((tile) => tile.eachLayer(restyle));
  }

  let taps = 0;
  zones.on('click', (e) => {
    if (el.dataset.tool) return; // the route drawer wants the tap (walk-map.js)
    L.DomEvent.stopPropagation(e);
    taps++; // an earlier one still waiting is dropped
    if (selected && e.layer.feature.properties.g === selectedGroup) { closeZone(); return; } // the same one again (Lucas, 29 Dec 2026)
    openZone(e.layer, e.latlng);
  });
  function closeZone() {
    select(null);
    selected = null;
    onZoneTap(null);
  }
  let tapped = null; // where the open zone was touched
  async function openZone(layer, latlng) {
    if (!insideRadius(latlng)) { closeZone(); return; }
    tapped = latlng;
    select(layer.feature.properties.g);
    selected = layer;
    const p = layer.feature.properties;
    const [name, rocks, check] = await Promise.all([communityAt(layer.hfTile, latlng), loadRock(geologyUrl), toCheck(layer.hfTile, latlng)]);
    if (selected !== layer) return;
    onZoneTap({
      zone: p.z,
      zoneLabel: ZONES[p.z],
      community: name ?? 'Mixed vegetation communities',
      swamp: SWAMP_COMMUNITY.test(name || ''),
      check,
      rock: rockAt(rocks, latlng.lng, latlng.lat),
      latlng
    });
  }
  const arriving = new Map(); // zone tile -> its promise
  /** The zone at a place, once its shapes are here: our own map can show the colours sooner. */
  async function zoneSoon({ lat, lng }) {
    if (!ownPaints() || rockOn || map.getZoom() < ZONE_MIN_ZOOM) return null;
    const [key] = tilesFor({ west: lng, east: lng, north: lat, south: lat });
    if (!arriving.has(key)) return null; // here already: Leaflet has looked
    await arriving.get(key);
    return zoneAt({ lat, lng });
  }
  function zoneAt({ lat, lng }) {
    const tile = loaded.get(tilesFor({ west: lng, east: lng, north: lat, south: lat })[0]);
    return tile && tile !== 'loading' ? tile.getLayers().find((l) => !l.feature.properties.s && containsPoint(l.feature.geometry, lng, lat)) ?? null : null;
  }
  map.on('click', async (e) => {
    const was = selected && selectedGroup;
    select(null);
    selected = null;
    const tap = ++taps;
    const zone = el.dataset.tool ? null : await zoneSoon(e.latlng);
    if (tap !== taps) return;
    if (zone && was !== null && zone.feature.properties.g === was) { closeZone(); return; }
    if (zone) { openZone(zone, e.latlng); return; }
    // With the Rock map on, a tap off the habitat names the rock there.
    const rock = rockOn ? rockAt(await loadRock(geologyUrl), e.latlng.lng, e.latlng.lat) : null;
    if (selected) return;
    onZoneTap(rock ? { zone: null, rock, latlng: e.latlng } : null);
  });

  function visibleTiles(pad = 0) {
    const b = map.getBounds().pad(pad);
    return tilesFor({ west: b.getWest(), east: b.getEast(), north: b.getNorth(), south: b.getSouth() })
      .filter((k) => index.tiles.includes(k));
  }

  const privLoaded = new Map(); // tile key -> 'loading' | L.GeoJSON
  async function loadVisiblePrivate() {
    if (!index?.privateTiles) return;
    const b = map.getBounds();
    const want = tilesFor({ west: b.getWest(), east: b.getEast(), north: b.getNorth(), south: b.getSouth() })
      .filter((k) => index.privateTiles.includes(k) && !privLoaded.has(k));
    await Promise.all(want.map(async (k) => {
      privLoaded.set(k, 'loading');
      try {
        const layer = L.geoJSON(await habitatTile('private', k), { renderer: habitatRenderer, style: privateStyle, interactive: false, onEachFeature: (f, l) => { l.hfPrivate = true; } });
        if (privLoaded.get(k) !== 'loading') return;
        privLoaded.set(k, layer);
        zones.addLayer(layer);
      } catch (err) {
        privLoaded.delete(k);
        onIssue(`private bush tile ${k} failed: ${err.message}`);
      }
    }));
    el.dataset.privateTiles = String([...privLoaded.values()].filter((l) => l !== 'loading').length);
    if (privLoaded.size <= KEEP_TILES) return;
    const keep = new Set(tilesFor({ west: b.pad(1).getWest(), east: b.pad(1).getEast(), north: b.pad(1).getNorth(), south: b.pad(1).getSouth() }));
    for (const [k, layer] of privLoaded) {
      if (keep.has(k) || layer === 'loading') continue;
      zones.removeLayer(layer);
      privLoaded.delete(k);
    }
  }

  function pruneTiles() {
    if (loaded.size <= KEEP_TILES) return;
    const keep = new Set(visibleTiles(1));
    for (const [k, layer] of loaded) {
      if (keep.has(k) || layer === 'loading') continue;
      if (selected && layer.hasLayer(selected)) continue;
      zones.removeLayer(layer);
      loaded.delete(k);
    }
  }

  // Wide builds tile the coarse view too (bushlandTiles, web zoom 8), so a phone
  // loads only the part in view however far the map reaches.
  const bushTiles = L.featureGroup();
  const bushLoaded = new Set();
  const bushThere = new Set(); // on the map by now
  async function loadBushTiles() {
    const b = map.getBounds().pad(0.3);
    const want = tilesFor({ west: b.getWest(), east: b.getEast(), north: b.getNorth(), south: b.getSouth() }, index.bushlandZoom)
      .filter((k) => index.bushlandTiles.includes(k) && !bushLoaded.has(k));
    await Promise.all(want.map(async (k) => {
      bushLoaded.add(k);
      try {
        bushTiles.addLayer(L.geoJSON(await habitatTile('bushland', k), { style: zoneStyle, interactive: false, renderer: habitatRenderer }));
        bushThere.add(k);
        own?.place();
      } catch (err) {
        bushLoaded.delete(k);
        onIssue(`bushland tile ${k} failed: ${err.message}`);
      }
    }));
  }

  const overview = L.featureGroup();
  const overviewLoaded = new Set();
  const overviewThere = new Set();
  async function loadOverview() {
    const b = map.getBounds().pad(0.3);
    const want = tilesFor({ west: b.getWest(), east: b.getEast(), north: b.getNorth(), south: b.getSouth() }, index.overviewZoom)
      .filter((k) => index.overviewTiles.includes(k) && !overviewLoaded.has(k));
    await Promise.all(want.map(async (k) => {
      overviewLoaded.add(k);
      try {
        overview.addLayer(L.geoJSON(await habitatTile('overview', k), { style: zoneStyle, interactive: false, renderer: habitatRenderer }));
        overviewThere.add(k);
        own?.place();
      } catch (err) {
        overviewLoaded.delete(k);
        onIssue(`overview tile ${k} failed: ${err.message}`);
      }
    }));
  }

  /**
   * The habitats on the part of the map in view, inside the search circle, as zone names
   * plus 'swamp', 'private' and 'check' (access not confirmed). Null when that can't be told, such as with no signal.
   */
  async function zonesInView() {
    if (!index || rockOn) return null;
    const b = map.getBounds();
    const [w, s, e, n] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    const zoom = map.getZoom();
    const kinds = zoom >= ZONE_MIN_ZOOM ? [['zones', index.tiles, TILE_ZOOM], ['private', index.privateTiles, TILE_ZOOM]]
      : index.overviewTiles && zoom > 10 ? [['overview', index.overviewTiles, index.overviewZoom]] : index.bushlandTiles ? [['bushland', index.bushlandTiles, index.bushlandZoom]] : [];
    let features = kinds.length ? [] : bushland.getLayers().map((l) => l.feature);
    try {
      const tiles = kinds.flatMap(([kind, list, z]) => tilesFor({ west: w, east: e, north: n, south: s }, z).filter((k) => list?.includes(k)).map((k) => {
        const layer = kind === 'zones' ? loaded.get(k) : null; // read already
        return layer && layer !== 'loading' ? layer.getLayers().map((l) => l.feature) : detailTile(habitatDir, kind, k, index).then((fc) => fc.features.map((f) => (kind === 'private' ? { geometry: f.geometry, properties: { land: f.properties?.m ? 'check' : 'private' } } : f)));
      }));
      features = features.concat(...await Promise.all(tiles));
    } catch { return null; }
    const { origin, radiusKm } = filter ?? {};
    const inRing = (lng, lat) => siteOn || !origin || !radiusKm || map.distance([lat, lng], [origin.lat, origin.lng]) <= radiusKm * 1000;
    const inView = ([lng, lat]) => lng >= w && lng <= e && lat >= s && lat <= n && inRing(lng, lat);
    // A shape larger than the screen has no corner in view, so a grid of places on the screen is asked too.
    const places = [0.02, 0.25, 0.5, 0.75, 0.98].flatMap((x) => [0.02, 0.25, 0.5, 0.75, 0.98].map((y) => [w + (e - w) * x, s + (n - s) * y])).filter((p) => inRing(...p));
    const here = new Set();
    for (const f of features) {
      const key = f.properties.land ? f.properties.land : f.properties.s ? 'swamp' : f.properties.z;
      if (here.has(key)) continue;
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
      if (polys.some((rings) => rings[0].some(inView)) || places.some((p) => containsPoint(f.geometry, ...p))) here.add(key);
    }
    return here;
  }

  async function loadVisibleZones() {
    if (!index || map.getZoom() < ZONE_MIN_ZOOM) return;
    const load = (pad) => Promise.all(visibleTiles(pad).filter((k) => !loaded.has(k)).map((k) => {
      const here = fetchZones(k).finally(() => arriving.delete(k));
      arriving.set(k, here);
      return here;
    }));
    async function fetchZones(k) {
      loaded.set(k, 'loading');
      try {
        const layer = L.geoJSON(await habitatTile('zones', k), {
          renderer: habitatRenderer,
          style: (f) => (selectedGroup !== null && f.properties.g === selectedGroup ? selectedStyle(f) : zoneStyle(f)),
          onEachFeature: (f, l) => {
            l.hfTile = k;
            if (f.properties.s) l.options.interactive = false;
          }
        });
        if (loaded.get(k) !== 'loading') return;
        loaded.set(k, layer);
        zones.addLayer(layer);
        own?.place();
      } catch (err) {
        loaded.delete(k);
        onIssue(`zone tile ${k} failed: ${err.message}`);
      }
    }
    await load(0);
    if (map.getZoom() >= ZONE_MIN_ZOOM) load(0.6).then(pruneTiles); // the next ones over, so a scroll finds them there
  }
  // Leaflet paints shapes again only once a scroll stops. A long one ran past them (Lucas,
  // 28 Dec 2026), so they are painted again on the way too.
  map.on('move', () => {
    if (zooming || map._animatingZoom || !habitatRenderer._map || !habitatRenderer._center || habitatRenderer._zoom !== map.getZoom()) return;
    const gone = map.latLngToLayerPoint(map.getCenter()).subtract(map.latLngToLayerPoint(habitatRenderer._center));
    const { x, y } = map.getSize();
    if (Math.abs(gone.x) > x * 0.2 || Math.abs(gone.y) > y * 0.2) habitatRenderer._update();
  });
  // A long scroll fetches them on the way, not only once it stops.
  let scrolling = null;
  map.on('move', () => { if (level === zones && !zooming) scrolling ??= setTimeout(() => { scrolling = null; if (level === zones && !zooming) loadVisibleZones(); }, 200); });

  let level = null; // the group of habitat shapes for this zoom
  function updateLayers() {
    const zoomedIn = map.getZoom() >= ZONE_MIN_ZOOM;
    el.dataset.zoneMode = zoomedIn ? 'zones' : 'bushland';
    if (rockOn) {
      level = null;
      if (selected) onZoneTap(null);
      select(null);
      selected = null;
      zones.remove();
      bushland.remove();
      bushTiles.remove();
      overview.remove();
      return;
    }
    // Wide areas (100 km builds) add a middle level: overview tiles at zoom 11
    // and 12, one coarse bushland.json further out.
    if (ownPaints()) { // only the zones that can be tapped
      bushland.remove();
      bushTiles.remove();
      overview.remove();
      level = zoomedIn ? zones : null;
      if (zoomedIn) { zones.addTo(map); loadVisibleZones(); } else zones.remove();
      return;
    }
    const middle = !zoomedIn && index?.overviewTiles && map.getZoom() > 10;
    const tiledBush = Boolean(index?.bushlandTiles);
    const [now, loads] = zoomedIn ? [zones, [loadVisibleZones(), loadVisiblePrivate()]] : middle ? [overview, [loadOverview()]] : tiledBush ? [bushTiles, [loadBushTiles()]] : [bushland, []];
    now.addTo(map);
    // The level before stays until this one is there, so the colours never blink off.
    level = now;
    Promise.all(loads).then(() => { if (level === now && !coming) for (const g of [zones, overview, bushTiles, bushland]) if (g !== now) g.remove(); });
  }

  const ready = (async () => {
    try {
      index = await fetchEarly(`${habitatDir}/index.json`);
      bushland.addData(await fetchEarly(`${habitatDir}/bushland.json`));
    } catch (err) {
      onIssue(`habitat layers failed: ${err.message}`);
    }
    layersReady = true; // so picking Rock hides the zones at once, not on the next pan
    updateLayers();
    own?.recolour();
    el.dataset.mapReady = 'true';
  })();
  map.on('moveend', updateLayers); // every zoom ends with one too

  // Only the best few spots get a pin (Lucas: never hundreds). Coordinates
  // are area level only (checked in src/data.js).
  const markers = L.layerGroup().addTo(map);
  let filter = { ...DEFAULT_FILTER, ...(options.filter || {}) };
  let picked = [];

  // The ring and the start dot are redrawn at every step of a pinch, so they stay
  // thin and sharp. Everything else on a canvas is scaled until the fingers lift.
  // Two shapes, not a canvas: that was a sheet of 21 million dots on a laptop, made
  // again at every step of a zoom to hold one thin line (Lucas, 30 Dec 2026).
  const LiveShapes = L.SVG.extend({
    _onZoom() { this._onZoomEnd(); this._update(); }
  });
  map.createPane('hf-ring').style.zIndex = 400;
  map.getPane('hf-ring').style.pointerEvents = 'none';
  const ringRenderer = new LiveShapes({ padding: 0.5, pane: 'hf-ring' });
  // Search radius: a dashed ring with a handle you drag to resize it.
  const ring = L.circle([filter.origin.lat, filter.origin.lng], {
    radius: filter.radiusKm * 1000, color: ink.accent, weight: 1.5, dashArray: '6 6',
    fill: false, interactive: false, renderer: ringRenderer
  }).addTo(map);
  const originDot = L.circleMarker([filter.origin.lat, filter.origin.lng], {
    radius: 6, color: ink.text, weight: 2, fillColor: ink.accent, fillOpacity: 1, interactive: false, renderer: ringRenderer
  }).addTo(map);
  const handle = L.marker([0, 0], {
    draggable: true, keyboard: false, zIndexOffset: 500,
    icon: L.divIcon({ className: 'hf-ring-handle', html: '<span></span>', iconSize: null, iconAnchor: [0, 0] })
  }).addTo(map);
  const handleText = () => { const n = handle.getElement()?.querySelector('span'); if (n) n.textContent = `${filter.radiusKm} km`; };
  handle.on('add', handleText);
  function placeRing() {
    const o = L.latLng(filter.origin.lat, filter.origin.lng);
    ring.setLatLng(o).setRadius(filter.radiusKm * 1000);
    originDot.setLatLng(o);
    placeHandle(filter.radiusKm);
    handleText();
    redrawHabitat();
  }
  // Handle sits on the ring due east of the start point.
  function placeHandle(km) {
    const { lat, lng } = filter.origin;
    handle.setLatLng([lat, lng + km / (111.32 * Math.cos((lat * Math.PI) / 180))]);
  }
  const handleKm = () => snapRadius(map.distance([filter.origin.lat, filter.origin.lng], handle.getLatLng()) / 1000);
  // Show a distance while it is still being dragged, before spots are ranked on it.
  // With `fit` the map zooms along, so the ring always fills the screen.
  let fitting = 0;
  function previewRadius(km, { fit = false } = {}) {
    ring.setRadius(km * 1000);
    if (fit && !siteOn) {
      placeHandle(km);
      cancelAnimationFrame(fitting);
      fitting = requestAnimationFrame(() => showWhole({ ...filter, radiusKm: km }, { animate: false }));
    }
    if (km !== dragKm) { dragKm = km; redrawHabitat(); }
    const n = handle.getElement()?.querySelector('span');
    if (n) n.textContent = `${km} km`;
    options.onReach?.(km);
  }
  handle.on('drag', () => previewRadius(handleKm()));
  handle.on('dragend', () => {
    setFilter({ radiusKm: handleKm() }, { fit: true });
  });

  // The view to start from: the search radius, plus any saved spots past it.
  function wholeView(f) {
    const b = L.latLngBounds(radiusBounds(f));
    if (f.savedOnly) for (const s of candidates(spots, f)) b.extend([s.location.lat, s.location.lng]);
    return b;
  }
  // Saved spots sit right on the edge, so they need more room under the buttons than the ring does.
  const showWhole = (f = filter, how = {}) => map.fitBounds(wholeView(f), { ...FIT, ...(f.savedOnly ? { paddingTopLeft: [28, 145] } : {}), ...how });

  // Rank with tonight's scores once every candidate is scored; until then
  // (or with no scorer) rank on habitat, and say which in data-ranking.
  let ranking = 'habitat';
  function rankNow() {
    const scorer = options.scorer;
    const f = filter;
    // Spots in reach whose area is still on its way (src/areas.js): no ranking without them.
    const coming = options.bring?.(filter);
    if (coming) {
      coming.then(() => { if (f === filter) drawSpots(); });
      ranking = 'loading';
      return [];
    }
    // One that could not be fetched (no signal) can't be ranked.
    const here = spots.filter((s) => !isLight(s));
    if (!scorer) return pickSpots(here, filter);
    const cands = candidates(here, filter);
    const values = scorer.values(cands, filter);
    if (!values) {
      // Not every candidate is scored yet: show no ranking rather than a
      // different one (Lucas, 22 Dec). If none could be scored (no forecast),
      // fall back to habitat and say so.
      if (scorer.resolved()) { ranking = 'habitat'; return pickSpots(here, filter); }
      scorer.whenAll().then(() => { if (f === filter) drawSpots(); });
      ranking = 'loading';
      return [];
    }
    ranking = 'tonight';
    const backups = scorer.backups(cands, filter);
    return pickSpots(here, filter, (s) => values.get(s.id) ?? 0, (s) => backups.get(s.id) ?? 0);
  }

  function drawSpots() {
    markers.clearLayers();
    picked = rankNow();
    el.dataset.ranking = ranking;
    for (const p of picked) {
      const s = p.spot;
      const icon = L.divIcon({
        className: `hf-spot${ranking === 'tonight' && !p.score && options.scorer.rows.has(s.id) ? ' hf-zero' : ''}`,
        html: '<span class="hf-rank"></span><span class="hf-name"></span>',
        iconSize: null,
        iconAnchor: [12, 12]
      });
      const m = L.marker([s.location.lat, s.location.lng], { icon, title: `${p.rank}. ${s.name}`, keyboard: true, zIndexOffset: (100 - p.rank) * 100 });
      m.on('add', () => {
        const node = m.getElement();
        node.dataset.mapSpot = s.id;
        node.querySelector('.hf-rank').textContent = String(p.rank);
        node.querySelector('.hf-name').textContent = s.name;
      });
      m.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        onSpotTap(s);
      });
      markers.addLayer(m);
    }
    el.dataset.spotCount = String(picked.length);
    drawExtras();
    onPicked(picked, filter, ranking);
  }

  // Zoomed in to a few suburbs across (12+), every other live spot in view
  // also gets a small plain dot, however low it ranks, even past the radius
  // ring and whatever the filters say (Lucas, 26 Dec 2026: the numbered top 10
  // stays the same, but he still wants to see the rest when he zooms in). Spots
  // that don't fit the filters get a fainter dot. Zoomed out they go again, so
  // the map never fills with dots.
  const extras = L.layerGroup().addTo(map);
  function drawExtras() {
    extras.clearLayers();
    el.toggleAttribute('data-close', map.getZoom() >= SPOT_NAMES_MIN_ZOOM);
    if (map.getZoom() < SPOT_DOTS_MIN_ZOOM) { el.dataset.extraCount = '0'; return; }
    const shown = new Set(picked.map((p) => p.spot.id));
    const view = map.getBounds().pad(0.2);
    let n = 0;
    const near = spots.filter((s) => view.contains([s.location.lat, s.location.lng]));
    const fits = new Set(candidates(near, { ...filter, radiusKm: Infinity }).map((s) => s.id));
    for (const s of near) {
      if (shown.has(s.id)) continue;
      const faint = fits.has(s.id) ? '' : ' hf-spot-faint';
      const icon = L.divIcon({ className: `hf-spot hf-spot-extra${faint}`, html: '<span class="hf-rank"></span><span class="hf-name"></span>', iconSize: null, iconAnchor: [9, 9] });
      const m = L.marker([s.location.lat, s.location.lng], { icon, title: s.name, keyboard: true });
      m.on('add', () => {
        const node = m.getElement();
        node.dataset.mapSpot = s.id;
        node.dataset.extra = 'true';
        node.dataset.fits = String(fits.has(s.id));
        node.querySelector('.hf-name').textContent = s.name;
      });
      m.on('click', (e) => { L.DomEvent.stopPropagation(e); onSpotTap(s); });
      extras.addLayer(m);
      n++;
    }
    el.dataset.extraCount = String(n);
  }
  map.on('moveend', () => drawExtras());
  map.on('moveend', () => onView());
  // Zooming out they would crowd into a heap until the fingers lift.
  map.on('zoom', () => { if (map.getZoom() < SPOT_DOTS_MIN_ZOOM - 0.3 && extras.getLayers().length) drawExtras(); });

  // Where the target species is reported, in red, past the radius ring too
  // (Lucas, 27 Dec 2026). Under the pins, over the habitat, and never tappable.
  const heatPane = map.createPane('hf-heat');
  heatPane.style.zIndex = 450;
  heatPane.style.pointerEvents = 'none';
  let heatFor = null;
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  function dropHeat() {
    heat?.layer.remove();
    heat = null;
    delete el.dataset.heat;
    setCanvasOpacity();
  }
  function drawHeat(grid) {
    dropHeat();
    if (!grid?.rows?.length) return;
    const px = heatPixels(grid, rgb(cssVar('--heat-low', '#f0603f')), rgb(cssVar('--heat-high', '#8f0d1b')));
    const c = document.createElement('canvas');
    c.width = px.width;
    c.height = px.height;
    c.getContext('2d').putImageData(new ImageData(px.data, px.width, px.height), 0, 0);
    heat = { grid, layer: L.imageOverlay(c.toDataURL(), heatBounds(grid), { pane: 'hf-heat', opacity: heatOpacity(map.getZoom()), alt: '' }) };
    if (!siteOn) heat.layer.addTo(map);
    el.dataset.heat = grid.id;
    setCanvasOpacity();
  }
  // onHeat(state, grid): loading, shown, none (no records) or failed, or null
  // with no target, so the map always says why there is no red.
  async function updateHeat() {
    const id = (heatDir && filter.speciesId) || null;
    if (id === heatFor) return;
    heatFor = id;
    dropHeat();
    onHeat(id && 'loading');
    if (!id) return;
    for (const wait of [0, 1500, 5000]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      if (heatFor !== id) return;
      try {
        const grid = await readPacked(`${heatDir}/${id}.json`);
        if (heatFor !== id) return;
        drawHeat(grid);
        onHeat(heat ? 'shown' : 'none', heat && grid);
        return;
      } catch (err) {
        onIssue(`heatmap for ${id} failed: ${err.message}`);
      }
    }
    if (heatFor !== id) return;
    heatFor = null; // so the next change, or Try again, asks afresh
    onHeat('failed');
  }
  map.on('zoomend', () => { heat?.layer.setOpacity(heatOpacity(map.getZoom())); setCanvasOpacity(); });

  function setFilter(patch, { fit = false } = {}) {
    const before = filter.origin;
    if (patch.radiusKm) { dragKm = null; cancelAnimationFrame(fitting); } // the real distance takes over from the preview
    filter = { ...filter, ...patch };
    if (patch.origin) options.scorer?.setPlace?.(filter.origin);
    placeRing();
    drawSpots();
    updateHeat();
    const moved = patch.origin && patch.origin !== before;
    if (moved || fit) browse = null; // a new start point or distance: the old view no longer fits it
    if (moved || (fit && !siteOn)) showWhole();
  }
  placeRing();
  drawSpots();
  if (filter.savedOnly && !Number.isFinite(v?.zoom)) showWhole();

  // Spot detail: the site with its route options, parking and numbered stops.
  // While a site is open the other pins and the radius ring step aside.
  const site = L.layerGroup();
  // SVG, not the canvas the rest of the map uses, so each route is its own
  // tappable element (and tests can find it).
  const siteRenderer = L.svg({ padding: 0.5 });
  updateHeat();
  const stopPins = new Map();
  // How much of the screen the map gets above the info (src/split.js), and what
  // it was last framed on: once someone moves the map themselves, it stays put.
  let split = 0.5;
  let framed = null;
  const splitPx = () => map.getSize().y * (isWide() ? 1 : split); // beside the info, it has the whole height
  const framePad = () => ({ top: Math.min(90, Math.round(splitPx() * 0.22)), bottom: Math.round(map.getSize().y - splitPx()) + 16 });
  function frame(bounds, maxZoom = 16) {
    const { top, bottom } = framePad();
    map.fitBounds(bounds, { paddingTopLeft: [24, top], paddingBottomRight: [24, bottom], maxZoom });
    const zoom = Math.min(maxZoom, map.getBoundsZoom(bounds, false, L.point(48, top + bottom)));
    framed = { bounds, zoom, maxZoom };
  }
  map.on('dragstart', () => { framed = null; });
  // On a big screen the map changes size when a spot opens or shuts, with no change to the window.
  new ResizeObserver(() => { if (el.clientWidth && (el.clientWidth !== map.getSize().x || el.clientHeight !== map.getSize().y)) map.invalidateSize({ animate: false }); }).observe(el);
  function setSplit(share) {
    const by = (share - split) * map.getSize().y;
    split = share;
    if (!siteOn || !by || isWide()) return;
    // Still on the whole walk: keep it whole, no closer than it opened. Else keep the same middle.
    if (framed && map.getZoom() === framed.zoom) {
      const { bounds, maxZoom, closest = framed.zoom } = framed;
      frame(bounds, Math.min(maxZoom, closest));
      framed.closest = closest;
    } else map.panBy([0, -Math.round(by / 2)]);
  }
  // Light up one numbered stop; pan to it unless it is already in view above the sheet.
  function focusStop(n, pan = true) {
    for (const [k, pin] of stopPins) {
      pin.getElement()?.classList.toggle('hot', k === n);
      pin.setZIndexOffset(k === n ? 1000 : 0);
    }
    const pin = stopPins.get(n);
    if (!pin || !pan) return;
    const size = map.getSize();
    const p = map.latLngToContainerPoint(pin.getLatLng());
    const visible = p.x > 20 && p.x < size.x - 20 && p.y > framePad().top - 10 && p.y < splitPx() - 10;
    if (!visible) {
      // Centre the stop in the strip of map above the sheet.
      const target = map.containerPointToLatLng([size.x / 2, splitPx() / 2 + Math.min(40, splitPx() * 0.1)]);
      framed = null;
      const centre = map.getCenter();
      map.panTo([centre.lat + pin.getLatLng().lat - target.lat, centre.lng + pin.getLatLng().lng - target.lng]);
    }
  }
  function pinIcon(text, cls) {
    return L.divIcon({ className: `hf-pin ${cls}`, html: `<span>${text}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] });
  }
  let afterGate = null;
  // Zoom out to the whole walk in from the parking outside the gate.
  function showAfterGate() {
    if (!afterGate?.path) return;
    frame(L.latLngBounds(afterGate.path));
  }
  function showSite(spot, route, selectedId, colours, onRouteTap = () => {}, fit = true, onStopTap = () => {}) {
    if (isWide()) map.invalidateSize({ animate: false }); // the info has just taken its side of the screen
    site.clearLayers();
    stopPins.clear();
    const bounds = L.latLngBounds([[spot.location.lat, spot.location.lng], [spot.parking.lat, spot.parking.lng]]);
    const opts = route ? route.options : [];
    const sel = opts.find((o) => o.id === selectedId) || opts[0];
    // The line of a spot just opened may still be on its way: frame its box, draw it when it is here.
    if (sel) bounds.extend(optionBounds(sel));
    // Others first, so the chosen route draws on top.
    for (const o of [...opts.filter((x) => x !== sel), ...(sel ? [sel] : [])]) {
      if (o.parking) site.addLayer(L.marker([o.parking.lat, o.parking.lng], { icon: pinIcon('P', 'park alt'), title: o.parking.name, keyboard: false }));
      if (!o.path) continue;
      const on = o === sel;
      const colour = colours[o.pick] || 'var(--route-main)';
      // Search corridor: a soft wide band either side of the chosen route.
      if (on) site.addLayer(L.polyline(o.path, { renderer: siteRenderer, color: colour, weight: 26, opacity: 0.13, interactive: false, lineCap: 'round' }));
      site.addLayer(L.polyline(o.path, { renderer: siteRenderer, color: 'var(--route-case)', weight: on ? 8 : 5, opacity: 0.6, interactive: false }));
      const line = L.polyline(o.path, { renderer: siteRenderer, color: colour, weight: on ? 5 : 3, opacity: on ? 1 : 0.55, dashArray: o.pick === 'flat' ? '6 7' : null, className: `hf-route${on ? ' on' : ''}` });
      line.on('click', (e) => { L.DomEvent.stopPropagation(e); onRouteTap(o.id); });
      site.addLayer(line);
    }
    // Access leg: from the car to where the walk starts (a gate), not part of the walk.
    if (sel?.accessLeg?.path) {
      site.addLayer(L.polyline(sel.accessLeg.path, { renderer: siteRenderer, color: 'var(--route-case)', weight: 6, opacity: 0.5, interactive: false }));
      site.addLayer(L.polyline(sel.accessLeg.path, { renderer: siteRenderer, color: '#f4f1e8', weight: 3, opacity: 0.95, dashArray: '1 8', lineCap: 'round', interactive: false, className: 'hf-access' }));
    }
    for (const st of sel?.path ? sel.stops || [] : []) {
      const pin = L.marker(st.at, { icon: pinIcon(String(st.n), `stop k-${st.kind || 'note'}`), title: st.title, keyboard: false, riseOnHover: true });
      pin.on('click', (e) => { L.DomEvent.stopPropagation(e); focusStop(st.n, false); onStopTap(st.n); });
      stopPins.set(st.n, pin);
      site.addLayer(pin);
    }
    site.addLayer(L.marker([spot.parking.lat, spot.parking.lng], { icon: pinIcon('P', 'park'), title: spot.parking.name, keyboard: false }));
    // After the gate locks: the outside parking and the dotted walk in from it.
    afterGate = route?.afterGate || null;
    if (afterGate) {
      if (afterGate.path) {
        site.addLayer(L.polyline(afterGate.path, { renderer: siteRenderer, color: 'var(--route-case)', weight: 6, opacity: 0.5, interactive: false }));
        site.addLayer(L.polyline(afterGate.path, { renderer: siteRenderer, color: '#f4f1e8', weight: 3, opacity: 0.95, dashArray: '1 8', lineCap: 'round', interactive: false, className: 'hf-aftergate' }));
      }
      site.addLayer(L.marker([afterGate.parking.lat, afterGate.parking.lng], { icon: pinIcon(afterGate.parking.unconfirmed ? 'P?' : 'P', 'park after'), title: `After the gate locks: ${afterGate.parking.name}${afterGate.parking.unconfirmed ? ' (unconfirmed)' : ''}`, keyboard: false }));
    }
    if (!opts.length) {
      site.addLayer(L.circle([spot.location.lat, spot.location.lng], { renderer: siteRenderer, radius: 400, color: 'var(--route-main)', weight: 1.5, dashArray: '5 6', fillOpacity: 0.06, interactive: false }));
      bounds.extend(L.latLng(spot.location.lat, spot.location.lng).toBounds(900));
    }
    if (!siteOn) {
      settle();
      browse = viewNow();
      heat?.layer.remove(); // a walk is looked at on its own ground
      markers.remove(); extras.remove(); ring.remove(); originDot.remove(); handle.remove();
      site.addTo(map);
      siteOn = true;
      redrawHabitat();
      el.dataset.site = spot.id;
    }
    el.dataset.site = spot.id;
    el.dataset.siteRoute = sel?.id ?? '';
    if (fit) frame(bounds);
  }
  function clearSite() {
    if (!siteOn) return;
    site.clearLayers();
    stopPins.clear();
    afterGate = null;
    site.remove();
    markers.addTo(map); extras.addTo(map); ring.addTo(map); originDot.addTo(map); handle.addTo(map);
    siteOn = false;
    redrawHabitat();
    heat?.layer.addTo(map);
    framed = null;
    delete el.dataset.site;
    delete el.dataset.siteRoute;
    settle();
    // Straight there, no glide: a spot tapped mid-glide would keep a half way view.
    if (browse) map.setView([browse.lat, browse.lng], browse.zoom, { animate: false });
    else showWhole();
    browse = null;
  }

  /** Fade the habitat colours to this opacity, or null for normal. */
  function setZoneFade(opacity) {
    zoneFade = opacity;
    restyleZones();
  }
  function restyleZones() {
    setCanvasOpacity();
    zones.eachLayer((tile) => tile.eachLayer(restyle));
    bushland.setStyle(zoneStyle);
    overview.eachLayer((tile) => tile.setStyle(zoneStyle));
    bushTiles.eachLayer((tile) => tile.setStyle(zoneStyle));
  }
  // Light or dark theme changed: redraw everything painted on canvas.
  function refreshTheme() {
    readTheme();
    look = null;
    own?.redraw();
    privateFill = privatePattern();
    checkFill = checkPattern();
    restyleZones();
    rockLayer.setStyle({ color: cssVar('--rock-line', '#0e1411') });
    if (heat) drawHeat(heat.grid);
    ring.setStyle({ color: ink.accent });
    originDot.setStyle({ color: ink.text, fillColor: ink.accent });
    el.dataset.theme = document.documentElement.dataset.theme || '';
  }

  return {
    refreshTheme,
    zonesInView,
    /** Its card is gone, so the zone is no longer lit up, and a touch opens it again. */
    dropZone() { if (selected) { taps++; select(null); selected = null; } },
    showSite,
    clearSite,
    focusStop,
    showAfterGate,
    setSplit,
    /** Where the main map is, or will be once the open spot is closed. Null for the whole radius. */
    browseView: () => (siteOn ? browse : viewNow()),
    map,
    ready,
    setBasemap,
    getBasemap: () => el.dataset.basemap,
    /** Which layers our own map shows, from the switches in the layers menu. */
    setLayers(on) { layersOn = on; look = null; own?.redraw(); },
    setZoneFade,
    /** Show a distance before it is set, while the slider is dragged or the number typed. */
    previewRadius,
    setFilter,
    retryHeat: updateHeat,
    getFilter: () => filter,
    picked: () => picked,
    // Spot cards (layout A): light up one pin and bring it into view.
    focusSpot(id, pan = true) {
      for (const n of el.querySelectorAll('.hf-spot.hl')) n.classList.remove('hl');
      const p = picked.find((x) => x.spot.id === id);
      if (!p) return;
      markers.eachLayer((m) => { if (m.getElement()?.dataset.mapSpot === id) m.getElement().classList.add('hl'); });
      const ll = L.latLng(p.spot.location.lat, p.spot.location.lng);
      if (pan && !map.getBounds().pad(-0.15).contains(ll)) map.panTo(ll);
    },
    // Nearest verified spot to a point, for the tapped-zone tile.
    nearestSpot(latlng) {
      let best = null;
      for (const s of spots) {
        const km = map.distance(latlng, [s.location.lat, s.location.lng]) / 1000;
        if (!best || km < best.km) best = { spot: s, km: Math.round(km * 10) / 10 };
      }
      return best;
    },
    // Use the phone's position as the start point.
    // Resolves once the start point moves; rejects with the browser's reason.
    locate() {
      return new Promise((resolve, reject) => {
        const found = (e) => {
          map.off('locationerror', failed);
          setFilter({ origin: { lat: e.latlng.lat, lng: e.latlng.lng, name: 'My location' } });
          resolve(e.latlng);
        };
        const failed = (e) => {
          map.off('locationfound', found);
          onIssue(`location: ${e.message}`);
          reject(Object.assign(new Error(e.message), { code: e.code }));
        };
        map.once('locationfound', found);
        map.once('locationerror', failed);
        map.locate({ setView: false, maximumAge: 60000, timeout: 15000, enableHighAccuracy: false });
      });
    },
    invalidate() {
      map.invalidateSize();
    },
    destroy() {
      map.remove();
    }
  };
}
