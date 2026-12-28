// Cruise loop on the map (option A, Lucas 20 Dec 2026). A card at the top of
// Tonight; "Show on map" draws the loop with numbered stops and a floating
// card. Planning lives in src/cruise.js.
import * as L from '../vendor/leaflet/leaflet.esm.js';
import { planLoop, directionsLink, hm } from './cruise.js';
import { directionsUrl } from './google-maps.js';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

export const RULES = 'Drive slowly with fitted driving lamps. A hand-held spotlight only once parked legally; never stop on the road. Search on foot with a headlamp from the car parks.';

const roadNames = (loop) => loop.run.map((r) => r.spot.name.replace(/\s*\(.*\)$/, '').replace(/ (night )?cruise$/i, '')).join(', then ');

/** Tonight card. Returns null when no cruise road is open and worth it tonight. */
export function cruiseCard(origin, roads, onShow) {
  const loop = planLoop(origin, roads);
  if (!loop) return null;
  const search = loop.stops.filter((s) => s.kind === 'search');
  const show = el('button', { type: 'button', class: 'pill-btn', 'data-cruise-show': '' }, 'Show on map');
  show.addEventListener('click', () => onShow(loop));
  return el('div', { class: 'card cruise-card', 'data-cruise': String(loop.run.length) },
    el('div', { class: 'label' }, 'Cruise loop tonight'),
    el('b', {}, `${hm(loop.minutes)}, about ${Math.round(loop.km)} km`),
    el('div', { class: 'meta' }, `${roadNames(loop)}. ${search.length} car park stop${search.length === 1 ? '' : 's'}, ${loop.stops.length - search.length} slow points at creek crossings. Times are estimates.`),
    el('div', { class: 'cruise-buttons' }, show,
      el('a', { class: 'pill-btn', href: directionsLink(origin, loop.waypoints), target: '_blank', rel: 'noopener' }, 'Start in Google Maps')));
}

/**
 * Draw the loop on the Leaflet map with a floating card. Returns a clear().
 */
export function showLoop(map, origin, loop, onClose) {
  const layer = L.layerGroup().addTo(map);
  // SVG, so the line follows the light or dark theme by itself.
  const renderer = L.svg({ padding: 0.5 });
  for (const leg of loop.legs) {
    if (leg.kind === 'cruise') L.polyline(leg.path, { renderer, color: 'var(--cruise)', weight: 5, opacity: 0.95, interactive: false }).addTo(layer);
    else L.polyline([[leg.from.lat, leg.from.lng], [leg.to.lat, leg.to.lng]], { renderer, color: 'var(--cruise)', weight: 2, opacity: 0.6, dashArray: '4 8', interactive: false }).addTo(layer);
  }
  let n = 0;
  const numbered = loop.stops.map((s) => (s.kind === 'search' ? { ...s, n: ++n } : s));
  for (const s of numbered) {
    const icon = s.kind === 'search'
      ? L.divIcon({ className: 'hf-cruise-stop', html: `<span>${s.n}</span>`, iconSize: [22, 22] })
      : L.divIcon({ className: 'hf-cruise-slow', iconSize: [10, 10] });
    L.marker([s.at.lat, s.at.lng], { icon, title: s.title, keyboard: false, zIndexOffset: s.kind === 'search' ? 1000 : 0 }).addTo(layer);
  }
  map.fitBounds(L.latLngBounds(loop.legs.flatMap((l) => (l.path || [[l.from.lat, l.from.lng], [l.to.lat, l.to.lng]]))), { paddingTopLeft: [8, 90], paddingBottomRight: [8, 300] });

  document.getElementById('cruise-float')?.remove();
  const close = el('button', { type: 'button', class: 'sd-back', 'aria-label': 'Close the cruise loop' }, '\u00d7');
  const list = el('ol', { class: 'cruise-stops' }, ...numbered.filter((s) => s.kind === 'search').map((s) => el('li', {}, el('b', {}, s.title), s.note ? el('div', { class: 'meta' }, s.note) : null, el('a', { class: 'meta', href: directionsUrl(s.at), target: '_blank', rel: 'noopener' }, 'Directions'))));
  const card = el('section', { id: 'cruise-float', class: 'cruise-float card', 'aria-label': 'Cruise loop' },
    el('div', { class: 'q-top' }, el('b', {}, `Cruise loop, ${hm(loop.minutes)}`), close),
    el('div', { class: 'meta' }, `${roadNames(loop)}. About ${Math.round(loop.km)} km, ${Math.round(loop.cruiseKm)} km of it slow cruising. Small dots: creek crossings, ease right down.`),
    el('details', { class: 'cruise-more' },
      el('summary', {}, `${numbered.filter((s) => s.kind === 'search').length} places to park and search, and the rules`),
      list,
      el('div', { class: 'meta cruise-rules' }, RULES)),
    el('a', { class: 'btn pri', href: directionsLink(origin, loop.waypoints), target: '_blank', rel: 'noopener' }, 'Start in Google Maps'));
  document.body.append(card);
  document.body.dataset.cruise = 'on';
  const clear = () => {
    map.removeLayer(layer);
    card.remove();
    delete document.body.dataset.cruise;
  };
  close.addEventListener('click', () => { clear(); onClose?.(); });
  return clear;
}
