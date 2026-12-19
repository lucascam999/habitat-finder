// Map tab: basemaps, public bushland, the 4 habitat zones and spot markers.
// The shell mounts it with mountMap(element, options) and decides where the
// tapped zone or spot is shown, through the onZoneTap and onSpotTap callbacks.
import * as L from '../vendor/leaflet/leaflet.esm.js';

export const HOME = { lat: -33.7177, lng: 151.1153, name: 'Wahroonga' };
// Zones are drawn from this zoom in (Lucas's choice, from the Gemini build).
export const ZONE_MIN_ZOOM = 13;
// Zone tiles are cut on the standard web map grid at this zoom.
const TILE_ZOOM = 12;

export const ZONES = {
  'wet-forest-gully': 'Wet forest / gully',
  'woodland-ridge': 'Woodland / ridge',
  'heath-rock': 'Heath and rock',
  'wetland-creek': 'Wetland / creek'
};

export const BASEMAPS = {
  dark: {
    label: 'Dark',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    options: { subdomains: 'abcd', maxZoom: 19, attribution: '&copy; OpenStreetMap contributors &copy; CARTO' }
  },
  topo: {
    label: 'Topo',
    url: 'https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    options: { maxZoom: 19, maxNativeZoom: 16, attribution: '&copy; Spatial Services NSW' }
  },
  satellite: {
    label: 'Satellite',
    url: 'https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_Imagery/MapServer/tile/{z}/{y}/{x}',
    options: { maxZoom: 19, attribution: '&copy; Spatial Services NSW' }
  }
};

// Bottom filter chips. Each tests one spot record.
export const FILTERS = {
  all: { label: 'All', test: () => true },
  walks: { label: 'Walks', test: (s) => s.methods.some((m) => m === 'trail' || m === 'listening' || m === 'rock-wall') },
  creeks: { label: 'Creeks', test: (s) => s.methods.includes('creek') },
  cruise: { label: 'Cruise', test: (s) => s.methods.includes('road-cruise') },
  easy: { label: 'Easy', test: (s) => s.difficulty.level === 'easy' }
};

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

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

// Keys of the zone tiles that cover a bounding box.
export function tilesFor(bounds, z = TILE_ZOOM) {
  const n = 2 ** z;
  const x = (lng) => Math.floor(((lng + 180) / 360) * n);
  const y = (lat) => {
    const r = (lat * Math.PI) / 180;
    return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  };
  const keys = [];
  for (let tx = x(bounds.west); tx <= x(bounds.east); tx++) {
    for (let ty = y(bounds.north); ty <= y(bounds.south); ty++) keys.push(`${tx}_${ty}`);
  }
  return keys;
}

/**
 * Mount the map into `el`.
 * options: spots (verified spot records), habitatDir (default data/habitat),
 * onZoneTap(info | null), onSpotTap(spot), onIssue(message), basemap, filter.
 * Returns a small controller.
 */
export function mountMap(el, options = {}) {
  addLeafletCss();
  const {
    spots = [],
    habitatDir = 'data/habitat',
    onZoneTap = () => {},
    onSpotTap = () => {},
    onIssue = (m) => console.warn('[habitat-finder] map', m)
  } = options;

  const map = L.map(el, { zoomControl: false, preferCanvas: true, attributionControl: true })
    .setView([HOME.lat, HOME.lng], 12);
  map.attributionControl.setPrefix(false);

  let base = null;
  function setBasemap(key) {
    const b = BASEMAPS[key] || BASEMAPS.dark;
    if (base) base.remove();
    base = L.tileLayer(b.url, b.options).addTo(map);
    base.bringToBack();
    el.dataset.basemap = BASEMAPS[key] ? key : 'dark';
  }
  setBasemap(options.basemap || 'dark');

  const zoneColour = Object.fromEntries(Object.keys(ZONES).map((k) => [k, cssVar(`--zone-${k}`, '#3d6b4c')]));
  const bushStyle = { stroke: false, fill: true, fillColor: cssVar('--bushland', '#2c4a33'), fillOpacity: 0.75 };
  const zoneStyle = (f) => ({ stroke: false, fill: true, fillColor: zoneColour[f.properties.z], fillOpacity: 0.82 });

  // Public bushland as one flat green shape, shown zoomed out.
  const bushland = L.geoJSON(null, { style: bushStyle, interactive: false });
  // Habitat zones, loaded tile by tile from zoom 13.
  const zones = L.geoJSON(null, { style: zoneStyle });
  const loaded = new Map();
  let index = null;
  let selected = null;

  zones.on('click', (e) => {
    L.DomEvent.stopPropagation(e);
    if (selected) zones.resetStyle(selected);
    selected = e.layer;
    selected.setStyle({ fillOpacity: 1, stroke: true, color: cssVar('--text', '#e6eee8'), weight: 1.2, opacity: 0.8 });
    const p = e.layer.feature.properties;
    onZoneTap({
      zone: p.z,
      zoneLabel: ZONES[p.z],
      community: index?.communities?.[p.c] ?? 'Unnamed vegetation community',
      latlng: e.latlng
    });
  });
  map.on('click', () => {
    if (selected) zones.resetStyle(selected);
    selected = null;
    onZoneTap(null);
  });

  async function loadVisibleZones() {
    if (!index || map.getZoom() < ZONE_MIN_ZOOM) return;
    const b = map.getBounds();
    const want = tilesFor({ west: b.getWest(), east: b.getEast(), north: b.getNorth(), south: b.getSouth() })
      .filter((k) => index.tiles.includes(k) && !loaded.has(k));
    await Promise.all(want.map(async (k) => {
      loaded.set(k, 'loading');
      try {
        zones.addData(await fetchJson(`${habitatDir}/zones/${k}.json`));
        loaded.set(k, 'done');
      } catch (err) {
        loaded.delete(k);
        onIssue(`zone tile ${k} failed: ${err.message}`);
      }
    }));
  }

  function updateLayers() {
    const zoomedIn = map.getZoom() >= ZONE_MIN_ZOOM;
    el.dataset.zoneMode = zoomedIn ? 'zones' : 'bushland';
    if (zoomedIn) {
      bushland.remove();
      zones.addTo(map);
      loadVisibleZones();
    } else {
      zones.remove();
      bushland.addTo(map);
    }
  }

  const ready = (async () => {
    try {
      index = await fetchJson(`${habitatDir}/index.json`);
      bushland.addData(await fetchJson(`${habitatDir}/bushland.json`));
    } catch (err) {
      onIssue(`habitat layers failed: ${err.message}`);
    }
    updateLayers();
    el.dataset.mapReady = 'true';
  })();
  map.on('moveend zoomend', updateLayers);

  // Spot markers. Coordinates are area level only (checked in src/data.js).
  const markers = L.layerGroup().addTo(map);
  let filter = options.filter || 'all';
  function drawSpots() {
    markers.clearLayers();
    const test = (FILTERS[filter] || FILTERS.all).test;
    for (const s of spots) {
      if (!test(s)) continue;
      const icon = L.divIcon({
        className: 'hf-spot',
        html: `<span class="hf-dot"></span><span class="hf-name"></span>`,
        iconSize: null,
        iconAnchor: [9, 9]
      });
      const m = L.marker([s.location.lat, s.location.lng], { icon, title: s.name, keyboard: true });
      m.on('add', () => {
        const node = m.getElement();
        node.dataset.mapSpot = s.id;
        node.querySelector('.hf-name').textContent = s.name;
      });
      m.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        onSpotTap(s);
      });
      markers.addLayer(m);
    }
    el.dataset.spotCount = String(markers.getLayers().length);
  }
  drawSpots();

  return {
    map,
    ready,
    setBasemap,
    setFilter(key) {
      filter = FILTERS[key] ? key : 'all';
      drawSpots();
    },
    // Nearest visible spot to a point, for the tapped-zone tile.
    nearestSpot(latlng) {
      const test = (FILTERS[filter] || FILTERS.all).test;
      let best = null;
      for (const s of spots) {
        if (!test(s)) continue;
        const km = map.distance(latlng, [s.location.lat, s.location.lng]) / 1000;
        if (!best || km < best.km) best = { spot: s, km: Math.round(km * 10) / 10 };
      }
      return best;
    },
    locate() {
      map.locate({ setView: true, maxZoom: 14 });
    },
    invalidate() {
      map.invalidateSize();
    },
    destroy() {
      map.remove();
    }
  };
}
