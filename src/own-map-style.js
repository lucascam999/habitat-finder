// How our own map looks: what is drawn, from which zoom, how wide. Colours are
// in src/themes.css (--om-...). Lucas picked the clean look, A of
// mockups/own-map/, with switches for the rest (28 Dec 2026), then smaller, lighter
// names and every switch off until someone turns it on (later that day).
import { readStore, writeStore } from './log-core.js';

const KEY = 'hf.mapLayers.v2'; // v1 started with most of them on
const STYLE_KEY = 'hf.mapStyle.v1';
/** The switches in the layers menu, all off to start with. With none on, only ground, water and habitat are drawn. */
export const LAYERS = [
  ['shade', 'Hill shape'], ['lines', 'Height lines'], ['creeks', 'Creeks'], ['tracks', 'Tracks'],
  ['roads', 'Roads'], ['gates', 'Gates and parking'], ['names', 'Labels']
];
export function readLayers() {
  const kept = readStore(globalThis.localStorage, KEY, {}) || {};
  return Object.fromEntries(LAYERS.map(([name]) => [name, kept[name] === true]));
}
export const saveLayers = (on) => writeStore(localStorage, KEY, on);
/** Plain, Rock or Satellite (BASEMAPS in src/map.js), as last picked. */
export const readStyle = () => readStore(globalThis.localStorage, STYLE_KEY, 'dark');
export const saveStyle = (key) => writeStore(localStorage, STYLE_KEY, key);

const INKS = ['land', 'town', 'park', 'water', 'water-dry', 'wet', 'sand', 'rock', 'creek', 'drain', 'track', 'case', 'road', 'road-small', 'road-edge', 'road-major', 'rail', 'cliff', 'line', 'text', 'text-soft', 'text-water', 'text-park', 'text-track', 'halo', 'parking', 'gate', 'camp', 'toilets', 'on-icon'];

/** A width that grows with the zoom, from [zoom, width] pairs. */
const grow = (...stops) => (z) => {
  const i = stops.findIndex(([at]) => z <= at);
  if (i < 0) return stops.at(-1)[1];
  if (!i) return stops[0][1];
  const [[z0, w0], [z1, w1]] = [stops[i - 1], stops[i]];
  return w0 + ((w1 - w0) * (z - z0)) / (z1 - z0);
};
const ROAD = {
  major: grow([6, 0.6], [8, 0.8], [11, 1.4], [12, 1.8], [14, 4], [16, 9]), mid: grow([9, 0.5], [11, 0.8], [12, 1.1], [14, 3], [16, 7]),
  minor: grow([12, 0.6], [13, 0.9], [14, 2.2], [16, 5.5]), service: grow([13, 0.6], [16, 3])
};
const TRACK = grow([12, 0.9], [14, 1.9], [16, 2.9]); // walking paths and fire trails alike: one line for every trail (Lucas, 29 Dec 2026)
const edge = (kind) => (z) => ROAD[kind](z) + (z < 13 ? 0.7 : 1.6);
const road = (...kinds) => kinds.map((k) => `road.${k}`);

/** Every colour the drawing needs, as { name: colour }. `css(name)` reads one. */
export const inksFor = (css) => Object.fromEntries(INKS.map((n) => [`--om-${n}`, css(`--om-${n}`)]));

/** Everything the drawing needs. `css(name)` reads a colour, `on` is from readLayers(). */
export function styleFor(css, on) {
  const c = Object.fromEntries(INKS.map((n) => [n, css(`--om-${n}`)]));
  const font = (px, weight, slant = '') => `${slant} ${weight} ${px}px "Space Grotesk", system-ui, sans-serif`;
  const badge = (fill, letter, r = 7) => ({ r, draw(g, x, y) {
    g.beginPath(); g.roundRect(x - r, y - r, r * 2, r * 2, 4);
    g.fillStyle = fill; g.fill(); g.lineWidth = 1.5; g.strokeStyle = c.halo; g.stroke();
    g.fillStyle = c['on-icon']; g.font = font(r * 1.45, 700); g.fillText(letter, x, y + 0.5);
  } });
  const gate = { r: 7, draw(g, x, y) {
    g.lineCap = 'round';
    for (const [ink, w] of [[c.halo, 5.5], [c.gate, 2.6]]) {
      g.strokeStyle = ink; g.lineWidth = w; g.beginPath();
      for (const [x0, y0, x1, y1] of [[-6, -5, -6, 5], [6, -5, 6, 5], [-6, -2, 6, -2], [-6, 2.5, 6, 2.5]]) { g.moveTo(x + x0, y + y0); g.lineTo(x + x1, y + y1); }
      g.stroke();
    }
  } };
  const peak = { r: 6, draw(g, x, y) {
    g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x + 6, y + 5); g.lineTo(x - 6, y + 5); g.closePath();
    g.fillStyle = c['text-track']; g.fill(); g.lineWidth = 1.5; g.strokeStyle = c.halo; g.stroke();
  } };
  const lookout = { r: 6, draw(g, x, y) {
    for (const [r, ink] of [[6.4, c.halo], [5, c['text-track']], [2.8, c.halo], [1.6, c['text-track']]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = ink; g.fill(); }
  } };
  const text = (rank, min, px, weight, ink, more = {}) => ({ rank, min, px, font: font(px, weight, more.slant), color: c[ink], ...more });

  return {
    land: c.land, halo: c.halo,
    room: grow([7, 26], [9, 18], [11, 10], [13, 4]),
    shade: on.shade ? grow([8, 0.5], [10, 0.75], [13, 0.85], [14.5, 0.8], [16.5, 0.4]) : null,
    // Zoomed out, where tracks and creeks come from their own small tiles: finer the further out, never gone all at once.
    far: [
      ...(on.creeks ? [{ keys: ['stream.creek'], line: c.creek, w: grow([10, 0.5], [11, 0.7]), alpha: 0.8 }] : []),
      ...(on.tracks ? [{ keys: road('track', 'path'), line: c.track, w: grow([10, 0.55], [11, 0.8]), alpha: 0.8 }] : [])
    ],
    // Under the habitat colours.
    ground: [
      { keys: ['park'], fill: c.park }, { keys: ['town'], fill: c.town }, { keys: ['sand'], fill: c.sand }, { keys: ['rock'], fill: c.rock }, { keys: ['wet'], fill: c.wet },
      { keys: ['water.dry'], fill: c['water-dry'] }, { keys: ['water'], fill: c.water }
    ],
    lines: on.lines ? [{ keys: ['contour'], min: 13, line: c.line, w: 0.9, alpha: 0.75 }, { keys: ['contour.bold'], min: 11.75, line: c.line, w: grow([12, 1], [14, 1.7]), alpha: 0.95 }] : null,
    // Over them, or the colours would hide the tracks and creeks.
    detail: [
      ...(on.creeks ? [
        { keys: ['stream.drain', 'stream.drain.dry'], min: 14, line: c.drain, w: 1 },
        { keys: ['stream.creek', 'stream.creek.dry'], min: 12.5, line: c.case, w: grow([12, 1.5], [14, 3.4], [16, 5]) },
        { keys: ['stream.creek'], min: 11.75, line: c.creek, w: grow([12, 0.8], [14, 1.8], [16, 2.8]) },
        { keys: ['stream.creek.dry'], min: 12.5, line: c.creek, w: grow([12, 0.6], [14, 1.4], [16, 2.2]), dash: [6, 3.5] },
        { keys: ['stream.river', 'stream.river.dry'], line: c.creek, w: grow([8, 0.6], [12, 1.4], [16, 3.4]) }
      ] : []),
      { keys: ['water'], fill: c.water }, // hides the middle lines rivers have inside wide water
      ...(on.lines ? [{ keys: ['cliff'], min: 13.5, line: c.cliff, w: 1.8 }] : []),
    ],
    roads: [
      ...(on.roads ? [
        { keys: road('rail'), min: 11, line: c.rail, w: 1.4, dash: [7, 3] },
        { keys: road('service'), min: 13.5, line: c['road-edge'], w: edge('service') }, { keys: road('minor'), min: 13, line: c['road-edge'], w: edge('minor') },
        { keys: road('mid'), min: 10.75, line: c['road-edge'], w: edge('mid') }, { keys: road('major'), line: c['road-edge'], w: edge('major') },
        { keys: road('service'), min: 13.5, line: c.road, w: ROAD.service }, { keys: road('minor'), min: 12.5, max: 13, line: c['road-small'], w: ROAD.minor }, { keys: road('minor'), min: 13, line: c.road, w: ROAD.minor },
        { keys: road('mid'), min: 10.75, line: c.road, w: ROAD.mid }, { keys: road('major'), line: c['road-major'], w: ROAD.major }
      ] : []),
    ],
    // Built-up ground takes this much out of the roads. Through the bush they keep all of it (Lucas, 29 Dec 2026).
    roadsFade: [{ keys: ['town'], fill: '#000', alpha: grow([11, 0.6], [13, 0.5], [15, 0.35], [17, 0.15]) }],
    trails: [
      ...(on.tracks ? [
        { keys: ['road.track.private', 'road.path.private'], min: 13.5, line: c.track, w: 1.2, dash: [7, 3], alpha: 0.4 }, // no public access: the only ones that differ
        { keys: road('track', 'path'), min: 12.5, line: c.case, w: grow([12, 2], [14, 4], [16, 6]) },
        { keys: road('track', 'path'), min: 11.75, line: c.track, w: TRACK, dash: [7, 3] }
      ] : [])
    ],
    names: on.names,
    // Lowest rank is placed first and keeps its room.
    points: {
      'place.capital': text(-1, 0, 12.5, 600, 'text', { max: 13 }), 'place.city': text(0, 4, 12.5, 600, 'text', { max: 13 }), 'place.town': text(1, 8.3, 11, 500, 'text', { max: 15 }),
      'place.village': text(2, 10.5, 10.5, 500, 'text'), 'place.hamlet': text(5, 12.5, 10.5, 500, 'text-soft'), 'place.suburb': text(6, 12, 10.5, 500, 'text-soft', { max: 16 }), 'place.locality': text(9, 14, 10, 500, 'text-soft'),
      ...(on.creeks ? { 'place.water': text(7, 13, 10.5, 500, 'text-water', { slant: 'italic' }) } : {}),
      'place.park': text(8, 11.5, 10.5, 500, 'text-park', { max: 14 }),
      ...(on.gates ? {
        'poi.gate': { rank: 3, min: 14, icon: gate }, 'poi.parking': { rank: 4, min: 13.5, icon: badge(c.parking, 'P') },
        'poi.peak': text(5, 12.5, 11, 600, 'text-track', { icon: peak, textMin: 13 }), 'poi.lookout': text(6, 13.5, 11, 500, 'text-track', { icon: lookout, textMin: 14.5 }),
        'poi.falls': text(6, 13.5, 11, 600, 'text-water', { slant: 'italic' }), 'poi.camp': text(7, 13.5, 11, 500, 'text', { icon: badge(c.camp, 'C'), textMin: 14.5 }), 'poi.toilets': { rank: 8, min: 15, icon: badge(c.toilets, 'T', 6) }
      } : {})
    },
    // Along the line they name.
    along: {
      ...(on.tracks ? { 'road.track': text(0, 13.5, 10.5, 500, 'text-track'), 'road.path': text(0, 13.5, 10.5, 500, 'text-track') } : {}),
      ...(on.creeks ? { 'stream.river': text(1, 12, 10.5, 500, 'text-water', { slant: 'italic' }), 'stream.creek': text(2, 13.5, 10.5, 500, 'text-water', { slant: 'italic' }) } : {}),
      ...(on.roads ? { 'road.major': text(3, 13.5, 10.5, 500, 'text', { every: 420 }), 'road.mid': text(3, 14, 10.5, 500, 'text', { every: 420 }), 'road.minor': text(5, 15, 10, 500, 'text-soft') } : {}),
      ...(on.lines ? { 'contour.h': text(9, 13, 9.5, 600, 'line', { every: 260 }) } : {})
    }
  };
}
