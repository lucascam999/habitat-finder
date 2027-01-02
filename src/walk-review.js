// Walk review and patterns pages in the Log (scorecard, layout A,
// mockups/walk-tracking, 24 Dec 2026). Draws what walk-core.js and
// walk-patterns.js work out; log.js owns the data.
import { hundred } from './scoring/scale.js';
import { sciName, speciesLink, speciesLinks } from './species-link.js';
import { clockText, coveredKm, forDay, forecastMisses, gapCount, groupRows, hourText, localTime, scoreFromTargets, surprises } from './walk-core.js';
import { TAPS, microOf, tagText, tap } from './microhabitat.js';
import { LAND, heightText, pinError } from './terrain.js';
import { distText } from './walk-place.js';
import { canHear, heardAs } from './log-core.js';
import { obsRow } from './inat-assign.js';
import { conditionsCard } from './after-walk.js';
import { keepTrying } from './photo-credit.js';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const button = (text, attrs, fn) => { const b = el('button', { type: 'button', ...attrs }, text); b.addEventListener('click', fn); return b; };
const card = (name, title, ...kids) => el('section', { class: 'card tile rv-card', 'data-rv': name, 'aria-label': title }, el('div', { class: 'label' }, title), ...kids);
const pct = (p) => (p <= 0 ? '0%' : p < 0.01 ? 'under 1%' : p > 0.99 ? '99%' : `${Math.round(p * 100)}%`);
const ZONE = { 'wet-forest-gully': 'Wet forest, gully', 'woodland-ridge': 'Woodland, ridge', 'heath-rock': 'Heath and rock', 'wetland-creek': 'Wetland, creek', 'grassy-woodland': 'Grassy woodland, grassland', 'mallee-woodland': 'Mallee, dry woodland', 'saltbush-mulga': 'Saltbush, mulga', spinifex: 'Spinifex', none: 'Unmapped or cleared' };

const fold = (summary, ...kids) => el('details', { class: 'rv-fold' }, el('summary', {}, summary), ...kids);
const dl = (rows) => el('dl', { class: 'rv-dl' }, ...rows.filter(([, v]) => v).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const clean = (name) => name.replace(/,? ?(eastern |central |western )?Sydney Basin Bioregion.*$/i, '');

/** Quick tap chips for a find: `onChange(tags)` gets the new set. Only a frog can be calling. */
export function tapChips(tags, onChange, calls = true) {
  return el('div', { class: 'rv-taps' }, ...TAPS.map((t) => el('div', { class: 'rv-tap', role: 'group', 'aria-label': t.label }, el('span', { class: 'meta' }, t.label),
    ...Object.entries(t.options).filter(([v]) => calls || v !== 'calling' || tags?.[t.key] === v).map(([v, label]) => button(label, { class: 'chip', 'data-tap': `${t.key}:${v}`, 'aria-pressed': String([tags?.[t.key] ?? []].flat().includes(v)) }, () => onChange(tap(tags, t.key, v)))))));
}

function sunsetText(m) {
  if (m === null) return null;
  const n = Math.abs(m);
  const t = n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`;
  return m < 0 ? `${t} before sunset` : `${t} after sunset`;
}
function wxLine(h, day) {
  const of = (k) => h.map((x) => x[k]).filter((v) => typeof v === 'number');
  const span = (k, unit) => { const v = of(k); if (!v.length) return null; const [a, b] = [Math.round(Math.min(...v)), Math.round(Math.max(...v))]; return a === b ? `${a}${unit}` : `${a}${unit} to ${b}${unit}`; };
  const rain = Math.round(of('rain').reduce((a, b) => a + b, 0) * 10) / 10;
  const up = h.filter((x) => x.moonUp);
  return `${[span('temp', '\u00b0'), rain ? `${rain} mm of rain` : 'no rain', of('gust').length ? `gusts to ${Math.round(Math.max(...of('gust')))} km/h` : null, day ? null : up.length ? `moon up, ${up[0].moonLit}% lit` : 'moon down'].filter(Boolean).join(', ')}.`;
}
/** Where one find was: the main lines, the rest behind a tap. `keep(key, details)` holds it open through a redraw. */
function findPlace(m, { day, log, key, keep }) {
  const p = m.place;
  const w = p?.water;
  const zone = p && p.zone !== undefined ? (p.zone ? ZONE[p.zone] : 'Unmapped or cleared ground') : null;
  const creek = p && typeof p.creekM === 'number' ? (p.creekM === 0 ? 'at mapped water' : `${distText(p.creekM, m.via)} from ${w?.kind === 'tidal' ? 'tidal water' : w?.kind === 'fresh' ? 'a fresh creek' : 'mapped water'}`) : null;
  const line = [p?.land ? LAND[p.land.land] : null, zone, creek].filter(Boolean).join(', ') || (m.at ? 'Not on the map' : 'Not on the map yet');
  const off = m.via ? `within about ${pinError(m.via)} m` : null;
  const rows = [
    ['When', [m.at ? clockText(m.at) : null, sunsetText(m.sunset)].filter(Boolean).join(', ')],
    ['Weather then', m.wx ? `${Math.round(m.wx.temp)}\u00b0, ${Math.round(m.wx.rh)}% humidity, gusts ${Math.round(m.wx.gust ?? 0)} km/h${m.wx.rain ? `, ${m.wx.rain.toFixed(1)} mm of rain` : ', dry'}` : null],
    ['Plants', p?.community ? clean(p.community) : zone],
    ['Nearest water', p && typeof p.creekM === 'number' ? cap(creek) : null],
    ['Elevation', p?.land ? heightText(p.land, m.via) : null]
  ];
  const more = [
    ['Rain before', typeof log.weather?.rain24 === 'number' ? `${log.weather.rain24} mm in 24 hours, ${log.weather.rain72} mm in 3 days` : null],
    ['Moon', m.moon && !day ? (m.moon.up ? `Up, ${m.moon.lit}% lit${m.wx?.cloud >= 70 ? ', mostly behind cloud' : ''}` : 'Down') : null],
    ['Position', p?.land ? `${LAND[p.land.land]}${p.land.land === 'flat' ? '' : `, ${Math.round(p.land.position * 100)}% of the way up a ${p.land.relief} m rise`}` : null],
    ['Slope', p?.land ? `${p.land.slope < 4 ? 'Nearly flat' : `${p.land.slope}\u00b0`}${p.land.faces ? `, facing ${p.land.faces}` : ''}` : null],
    ['Cliff or ledge', p && typeof p.wallM === 'number' ? (p.wallM === 0 ? 'Right beside one' : `Within about ${p.wallM} m`) : p?.land ? 'None mapped within 100 m' : null],
    ['Rock', p?.rock ? cap(p.rock) : null],
    ['That creek', w ? [w.name ? `${w.name} Creek`.replace(/Creek Creek$/, 'Creek') : 'Unnamed', w.kind === 'tidal' ? 'tidal and salty' : w.kind, w.kind !== 'tidal' && w.order ? `stream order ${w.order}${w.order === 1 ? ' (headwater)' : ''}` : null, w.flows ? `flows ${w.flows}` : null, w.kind !== 'tidal' && w.above > 1 ? `about ${w.above} m below the find` : null].filter(Boolean).join(', ') : null],
    ['Nearest road', p && typeof p.roadM === 'number' ? cap(distText(p.roadM, m.via)) : null],
    ['Last fire', p && p.fire !== undefined ? (p.fire ? `${p.fire.last}${p.fire.count > 1 ? `, ${p.fire.count} on record` : ''}` : 'None in the national park records') : null],
    ['Pin', m.via ? `${m.via === 'gps' ? 'From GPS' : 'Placed by hand'}, probably ${off}` : null]
  ];
  return { line, nodes: [dl(rows), p && more.some(([, v]) => v) ? keep(`${key}:more`, fold('More about the spot', dl(more))) : null] };
}

/** One animal found: its photo, how many and when. A tap opens where it was, what it was doing, and a way to move it or take it off. */
function foundRow(f, all, o, mine) {
  const { log, name, day, keep } = o;
  const id = f.speciesId;
  const at = [f.at, ...(f.pts || []).map((x) => x[2])].filter(Boolean).sort()[0];
  const src = o.photoOf?.(id);
  const pic = el('span', { class: 'yr-thumb', 'aria-hidden': 'true' }, src ? keepTrying(el('img', { src, alt: '', loading: 'lazy', decoding: 'async' })) : name(id)[0]);
  const places = all.map((m, i) => ({ m, ...findPlace(m, { day, log, key: `${id}:${i}`, keep }) }));
  let time = null;
  if (mine && all.length === 1 && all[0].via !== 'gps') {
    const input = el('input', { type: 'time', class: 'lg-input', 'aria-label': `Time you found ${name(id)}`, value: all[0].at ? localTime(all[0].at) : false });
    input.addEventListener('change', () => o.onAt(id, input.value));
    time = el('label', { class: 'rv-at' }, el('span', { class: 'meta' }, 'Roughly what time?'), input);
  }
  return el('li', { 'data-found': id }, keep(id, el('details', { class: 'rv-hit', 'data-find': id },
    el('summary', {}, pic, el('span', { class: 'yr-words' }, el('b', {}, name(id)), sciName(id, { block: true }),
      el('span', { class: 'meta' }, [`${cap(heardAs(f))}${f.count > 1 ? ` x${f.count}` : ''}${at ? `, ${all.length > 1 ? 'first ' : ''}${clockText(at)}` : ''}`, tagText(f.tags || {})].filter(Boolean).join('. ')))),
    el('div', { class: 'rv-hit-in' },
      places.length === 1 ? places[0].nodes[0] : el('ul', { class: 'rv-finds' }, ...places.map(({ m, line, nodes }, i) => el('li', {}, keep(`${id}:${i}`, el('details', { class: 'rv-find' },
        el('summary', {}, el('b', {}, m.at ? clockText(m.at) : `Number ${i + 1}`), el('div', { class: 'meta' }, line)), ...nodes.filter(Boolean)))))),
      places.length === 1 ? places[0].nodes[1] : null,
      mine && !all[0].via && !o.busy ? el('p', { class: 'meta' }, 'Not on the map yet. Drop a pin for it under Edit route, and the ground, water and plants fill in.') : null,
      time, mine ? keep(`${id}:taps`, fold('What it was on and doing', tapChips(f.tags, (t) => o.onTags(id, t), canHear(o.speciesById.get(id))))) : null,
      el('div', { class: 'rv-which' }, ...(mine ? o.otherWalks || [] : []).map((w) => button(`Move to ${w.name}`, { class: 'chip', 'data-move-find': w.id }, () => o.onMoveFind(id, w.id))),
        mine ? button('Remove', { class: 'chip', 'aria-label': `Remove ${name(id)}` }, () => o.onRemoveFind(id)) : null),
      el('p', {}, speciesLink(id, `More about ${name(id)}`))))));
}

/** What was found, each a row to tap (Lucas, 2 Jan 2027: he could not see it anywhere, then found the review too cluttered). */
function foundCard(o, mine) {
  const { log, sightings: s, removed } = o;
  const micro = microOf(log, o.loc);
  const waiting = s ? new Set(s.herps.map((x) => x.speciesId)).size + s.waiting.length : 0;
  const n = log.found.length;
  return card('found', `What ${mine ? 'you' : 'they'} found${n ? ` (${n})` : ''}`,
    n ? el('ul', { class: 'rv-hits' }, ...log.found.map((f) => foundRow(f, micro.filter((m) => m.speciesId === f.speciesId), o, mine))) : el('p', { class: 'meta' }, 'No frogs or reptiles on this walk.'),
    removed ? el('div', { class: 'rv-toprow', role: 'status' }, el('span', { class: 'meta' }, `${removed.name} removed.`), button('Undo', { class: 'linkish', 'data-found-undo': '' }, removed.undo)) : null,
    waiting ? el('p', { class: 'meta' }, `${waiting} more from iNaturalist to add or leave off, just below.`) : null);
}

/**
 * @param {object} o { log, spot, route, name(id), speciesById, profiles, targets, busy, title, when,
 *   onBack(), onDraw(), onEdit(), onTimes(start, end) -> error|null, mapReady(box),
 *   fit: fitNodes() result or null, loc {lat, lng}, openFinds Set, sightings, onPick(obsIds, 'remove'), onAdd(obsIds), onGpx() or null,
 *   photos node, remove button (Delete, or Undo edits) or null,
 *   photoOf(speciesId) -> address or null, onRemoveFind(speciesId), removed: { name, undo() } for the one just taken off, or null,
 *   otherWalks [{ id, name }] that night, walkName(id), onWalkOf(obsIds, walkId | 'none'), onMoveFind(speciesId, walkId), onTags(speciesId, tags),
 *   day: true for a walk all in daylight, asking { open, onOpen(bool), onChange(conditions) -> false when not saved } }
 */
export function reviewNodes(o) {
  // Anything opened stays open through a redraw.
  const keep = (key, box) => { box.open = o.openFinds.has(key); box.addEventListener('toggle', () => { if (box.open) o.openFinds.add(key); else o.openFinds.delete(key); }); return box; };
  o = { ...o, keep };
  // Layout A (Lucas, 2 Jan 2027): a small map, what was found, then closed rows that each say the main thing.
  const rowsShut = [];
  const shut = (key, title, says, ...kids) => rowsShut.push(keep(`row:${key}`, el('details', { class: 'rv-row', 'data-rv': key }, el('summary', {}, el('b', {}, title), el('span', { class: 'meta' }, says)), el('div', { class: 'rv-row-in' }, ...kids))));
  const { log, spot, route, name, speciesById } = o;
  // On a day walk nothing about the night is shown (Lucas, 2 Jan 2027).
  const kept = (s) => (o.day ? forDay(s, log.found) : s);
  const after = kept(log.after?.own ?? null);
  const usual = kept(log.after?.standard ?? null);
  const saved = kept(log.before ?? (log.targetsLater ? null : scoreFromTargets(log.targets, log.hours)));
  const score = after ?? usual ?? saved;
  const out = [];
  const km = coveredKm(log);
  const kmText = [km.walk ? `${km.walk} km walked` : null, km.drive ? `${km.drive} km driven` : null].filter(Boolean).join(', ');
  const times = log.startedAt && log.endedAt ? `${clockText(log.startedAt)} to ${clockText(log.endedAt)}` : `${log.hours} h`;
  out.push(el('div', { class: 'rv-head' }, button('\u2039', { class: 'sd-back', 'aria-label': 'Back to the log' }, o.onBack),
    el('div', {}, el('h2', {}, o.title), el('div', { class: 'meta' }, [o.when, times, kmText ? `${kmText}${km.estimate ? ' (drawn, so an estimate)' : ''}` : null].filter(Boolean).join(', ')))));

  // Someone else's walk that he joined is read only.
  const mine = !o.joined;
  const mapBox = el('div', { class: 'rv-map', role: 'img', 'aria-label': 'Map of the walk' });
  const covering = km.walk || km.drive;
  const gaps = gapCount(log.track);
  if (covering) out.push(el('section', { 'data-rv': 'map', 'aria-label': 'Where you went' }, mapBox));
  else out.push(card('map', 'Where did you go?', mapBox, el('div', { class: 'meta' }, mine ? 'Draw your route and drop pins where you saw things, so the review can work out the habitat.' : 'No route was recorded.'),
    mine ? button('Draw route and drop pins', { class: 'btn pri', 'data-rv-draw': '' }, o.onDraw) : null));
  requestAnimationFrame(() => { if (mapBox.isConnected) o.mapReady(mapBox); });
  out.push(foundCard(o, mine));
  const asked = mine ? conditionsCard({ conditions: log.conditions, method: log.method, day: o.day, ...o.asking }) : null;
  if (asked && o.asking.open) out.push(asked);
  // Fill the gaps first: times and a route make everything below better.
  if (mine && (!log.startedAt || !log.endedAt)) {
    const start = el('input', { type: 'time', class: 'lg-input', 'aria-label': 'Start time' });
    const end = el('input', { type: 'time', class: 'lg-input', 'aria-label': 'Finish time' });
    const err = el('p', { class: 'lg-error', role: 'alert', hidden: true });
    out.push(card('times', 'When were you out?',
      el('p', { class: 'meta' }, 'Add the times to get the weather and scores for your own hours.'),
      el('div', { class: 'rv-times' }, el('label', {}, el('span', { class: 'meta' }, 'Start'), start), el('label', {}, el('span', { class: 'meta' }, 'Finish'), end),
        button('Save', { class: 'btn pri', 'data-rv-times': '' }, () => { const bad = o.onTimes(start.value, end.value); err.textContent = bad || ''; err.hidden = !bad; })), err));
  }


  // ---- Score against finds ----
  const rows = groupRows(score, log.found, speciesById);
  // What was found, then the most recorded here, then the likeliest (Lucas, 2 Jan 2027).
  const got = new Set(log.found.map((f) => f.speciesId));
  const seen = (id) => o.records?.get(id) ?? 0;
  if (rows.length) {
    const before = new Map(groupRows(saved, log.found, speciesById).map((r) => [r.id, r.chance]));
    const table = el('div', { class: 'rv-groups' }, ...rows.map((r) => el('div', { class: `rv-g${r.found ? ' hit' : ''}`, 'data-rv-group': r.id },
      el('div', { class: 'rv-g-top' }, el('span', {}, r.label), el('span', { class: 'meta' }, `${pct(r.chance)} chance`, score !== saved && before.has(r.id) ? `, ${pct(before.get(r.id))} at the time` : ''),
        el('b', {}, r.found ? `${r.found} found${r.seen && r.seen < r.found ? `, ${r.seen} seen` : ''}` : 'none')),
      el('div', { class: 'rv-bar' }, el('i', { style: `width:${Math.max(2, Math.round(r.chance * 100))}%` })))));
    const { unlikely, missed } = surprises(score, log.found, { day: o.day });
    const src = [];
    const ten = log.before?.ten;
    if (typeof ten === 'number' && typeof log.after?.ten === 'number') src.push(`Site score ${hundred(ten)} ${log.before.kind === 'start' ? 'when you set out' : 'when you logged it'}, ${hundred(log.after.ten)} on the weather as it turned out.`);
    else if (typeof ten === 'number') src.push(`Site score ${hundred(ten)} ${log.before.kind === 'start' ? 'when you set out' : 'when you logged it'}.`);
    else if (typeof log.after?.ten === 'number') src.push(`Site score ${hundred(log.after.ten)}, worked out afterwards from the weather as it turned out. No score out of 100 was saved at the time.`);
    if (after) {
      src.push(`Chances are worked out afterwards for the ${after.hours < 1 ? `${Math.round(after.hours * 60)} minutes` : `${Math.round(after.hours * 10) / 10} hours`} you were out${o.day ? '' : ' after dark'}, using today's sighting records.`);
      if (log.before) src.push(`The ones at the time were for a usual ${log.before.hours}-hour walk.`);
    }
    if (!after && usual) src.push('Chances are worked out afterwards for a usual 2-hour walk. Add your times for your own hours.');
    else if (!after && saved) src.push('Chances are the ones saved with this walk.');
    const listed = Object.keys(score.species || {});
    shut('score', 'How you went against the odds', listed.length ? `Found ${listed.filter((id) => got.has(id)).length} of the ${listed.length} species on its list` : `${log.found.length} found`, table,
      unlikely.length ? el('p', {}, 'Long shots that came off: ', ...speciesLinks(unlikely.map((u) => ({ id: u.id, name: name(u.id), after: u.chance === null ? ' (not on this spot\u2019s list)' : ` (${pct(u.chance)})` })))) : null,
      missed.length ? el('p', {}, 'Likely but not found: ', ...speciesLinks(missed.slice(0, 5).map((m) => ({ id: m.id, name: name(m.id), after: ` (${pct(m.chance)})` })))) : null,
      Object.keys(score.species || {}).length ? keep('score:all', fold('Every species, with its chance', el('ul', { class: 'rv-species' }, ...Object.entries(score.species).sort(([a, x], [b, y]) => Number(got.has(b)) - Number(got.has(a)) || seen(b) - seen(a) || y.chance - x.chance).map(([id, x]) => {
        const f = log.found.find((y) => y.speciesId === id);
        return el('li', { class: f ? 'hit' : '' }, el('span', {}, speciesLink(id, name(id))), el('span', {}, f ? heardAs(f) : ''), el('span', {}, pct(x.chance)));
      })))) : null,
      keep('score:how', fold('How this was worked out', el('p', { class: 'meta' }, src.join(' ')))));
  } else {
    shut('score', 'How you went against the odds', o.busy ? 'Working it out...' : spot ? 'Needs a connection' : 'Not at one of the app\u2019s spots', el('p', { class: 'meta' }, o.busy ? 'Working out the score...' : spot ? 'No score yet. It needs a connection to fetch the weather.' : 'This walk was not at one of the app\u2019s spots, so there is no score to compare.'));
  }

  // ---- Weather ----
  if (log.hourly?.length) {
    const h = log.hourly;
    const n = (v, dp = 0) => (typeof v === 'number' ? v.toFixed(dp) : '-');
    const row = (label, f) => el('tr', {}, el('th', { scope: 'row' }, label), ...h.map((x) => el('td', {}, f(x))));
    const misses = o.day ? [] : forecastMisses(log.before?.weather, log.after?.weather);
    const w = log.weather || {};
    shut('weather', 'Weather', wxLine(h, o.day),
      el('div', { class: 'rv-scroll', tabindex: '0', role: 'region', 'aria-label': 'Hourly weather' }, el('table', { class: 'rv-wx' },
        el('thead', {}, el('tr', {}, el('td', {}), ...h.map((x) => el('th', { scope: 'col' }, hourText(x.hour))))),
        el('tbody', {}, row('Temp', (x) => `${n(x.temp)}\u00b0`), row('Humidity', (x) => `${n(x.rh)}%`), row('Rain mm', (x) => n(x.rain, 1)), row('Wind km/h', (x) => n(x.wind)), row('Gusts km/h', (x) => n(x.gust)), row('Cloud', (x) => `${n(x.cloud)}%`), ...(o.day ? [] : [row('Moon', (x) => (x.moonUp ? `${x.moonLit}% lit` : 'down'))])))),
      el('p', { class: 'meta' }, [typeof w.rain24 === 'number' ? `Rain before: ${w.rain24} mm in 24 hours, ${w.rain72} mm in 3 days.` : null, misses.length ? misses.join('. ') + '.' : null].filter(Boolean).join(' ')),
      el('p', { class: 'meta' }, `From ${log.weatherFrom === 'archive' ? 'the Open-Meteo weather archive' : 'Open-Meteo'}, a weather model for this area, not a reading on the track.${log.weatherSettled === false ? ' The last hours may still shift: it is checked again when you open this tomorrow.' : ''}`),
      o.fit ? el('div', { 'data-rv': 'fit' }, el('div', { class: 'label rv-gap' }, 'How close to ideal weather'), ...o.fit) : null);
  } else if (o.busy || log.weather || log.weatherNote) {
    shut('weather', 'Weather', o.busy ? 'Getting the weather...' : o.weatherText || 'Needs your start and finish times', el('p', { class: 'meta' }, o.busy ? 'Getting the weather...' : log.startedAt ? 'The hourly weather needs a connection.' : 'Add start and finish times for the hourly weather.'),
      o.fit ? el('div', { 'data-rv': 'fit' }, el('div', { class: 'label rv-gap' }, 'How close to ideal weather'), ...o.fit) : null);
  }

  // ---- The ground covered ----
  const place = log.where;
  if (covering || Object.keys(place?.mix || {}).length) {
    const mix = Object.entries(place?.mix || {}).sort((a, b) => b[1] - a[1]).filter(([, v]) => v >= 3);
    const some = (xs, label) => Object.entries(xs || {}).sort((a, b) => b[1] - a[1]).filter(([k, v]) => v >= 3 && k !== 'none').map(([k, v]) => `${label(k)} ${v}%`).join(', ');
    const main = mix.filter(([z]) => z !== 'none').slice(0, 2).map(([z]) => ZONE[z]);
    const lines = [log.track?.length > 1 ? 'Solid line: GPS.' : null, log.drawn?.length ? (mine ? 'Dashed line: drawn by you.' : 'Dashed line: drawn by hand.') : null, gaps ? `GPS dropped out ${gaps === 1 ? 'once' : `${gaps} times`} (dotted).${mine ? ' You can draw over the missing part.' : ''}` : null].filter(Boolean).join(' ');
    shut('where', 'Where you walked', main.length ? main.join('. ') : o.busy ? 'Looking up the ground...' : kmText || 'The ground you covered',
      mix.length ? el('div', { class: 'sd-mix' }, ...mix.map(([z, v]) => el('i', { style: `width:${v}%;background:${z === 'none' ? 'var(--line)' : `var(--zone-${z})`}` }))) : null,
      mix.length ? el('div', { class: 'meta' }, `${mix.map(([z, v]) => `${ZONE[z]} ${v}%`).join(', ')}.`) : null,
      place?.samples ? dl([
        ['Position', some(place.land, (k) => LAND[k])],
        ['Elevation', place.heights ? `${place.heights[0]} to ${place.heights[1]} m` : null],
        ['Rock', some(place.rock, cap)],
        ['Near water', typeof place.creekNear === 'number' ? `${place.creekNear}% within 50 m of a mapped creek` : null],
        ['Near roads', typeof place.roadNear === 'number' ? `${place.roadNear}% within 50 m of a road` : null]]) : null,
      lines ? el('p', { class: 'meta' }, lines) : null,
      place ? keep('where:from', fold('Where this comes from, and how far to trust it', el('p', { class: 'meta' }, 'Heights, creeks and roads: NSW Spatial Services. Fires: NPWS Fire History, national parks only. Rock: NSW Seamless Geology. Plants: NSW vegetation maps. Slope and position are worked out from height contours, and stream order from how the mapped creeks join.'),
        el('p', { class: 'meta' }, 'A GPS pin is typically out by 5 to 20 m in a gully and a hand-placed one by more, so nothing here can say which side of a boulder it was on. Small creeks and ledges are often missing from the maps. The taps are what makes it a true microhabitat.'))) : null,
      place?.part ? el('p', { class: 'meta' }, 'Some map data could not be loaded. Open this again with a connection.') : null);
  }

  // ---- His own iNaturalist sightings ----
  const s = o.sightings;
  const others = o.otherWalks || [];
  const meta = (x) => [clockText(x.at), x.why, x.hidden ? 'place hidden by iNaturalist, matched on time' : x.sure ? null : 'matched on the night, not the exact hours'].filter(Boolean).join(', ');
  if (s && (s.pending.length || s.others.length || s.waiting.length || s.herps.length || s.more.length || log.otherFinds)) {
    const moves = (x, ids) => others.map((w) => button(`Move to ${w.name}`, { class: 'chip', 'data-move-to': w.id, 'aria-label': `Move ${x.name} to ${w.name}` }, () => o.onWalkOf(ids, w.id)));
    const choices = (ids, walks) => [...walks.map((id) => button(id === log.id ? 'This walk' : o.walkName(id), { class: 'chip', 'data-walk-of': id }, () => o.onWalkOf(ids, id))),
      button(walks.length > 1 ? 'Neither' : 'Not this walk', { class: 'chip', 'data-walk-of': 'none' }, () => o.onWalkOf(ids, 'none'))];
    const both = s.pending.length > 1 && s.pending.every((x) => x.walks.join() === s.pending[0].walks.join());
    // One line per kind: a second photo of the same species goes on with it.
    const wait = [...new Map(s.herps.map((x) => [x.speciesId, { ...x, ids: s.toAdd.filter((y) => y.speciesId === x.speciesId).map((y) => y.id) }])).values(), ...s.waiting.map((x) => ({ ...x, ids: [x.id] }))];
    // Something to decide is out in the open, the rest is one more closed row.
    const ask = wait.length || s.pending.length;
    const put = (...kids) => (ask ? out.push(el('section', { class: 'card tile rv-card', 'data-rv': 'others', 'aria-label': 'Other animals seen' }, ...kids))
      : shut('others', 'Other animals seen', [log.otherFinds, ...s.others.map((x) => x.name)].filter(Boolean).join(', ') || `${s.more.length} left off`, ...kids));
    put(ask ? el('div', { class: 'rv-toprow' }, el('div', { class: 'label' }, 'Other animals seen'), wait.length ? button('Add all', { class: 'chip', 'data-add-all': '' }, () => o.onAdd(wait.flatMap((x) => x.ids))) : null) : null,
      log.otherFinds ? el('p', {}, log.otherFinds) : null,
      s.others.length ? el('ul', { class: 'rv-others' }, ...s.others.map((x) => obsRow(x, meta(x), [...moves(x, [x.id]), button('Remove', { class: 'chip', 'aria-label': `Remove ${x.name}` }, () => o.onPick(x.id, 'remove'))]))) : null,
      wait.length ? el('div', { class: 'label rv-gap' }, 'Pending, from iNaturalist') : null,
      wait.length ? el('ul', { class: 'rv-herps', 'data-rv-waiting': '' }, ...wait.map((x) => obsRow(x, meta(x), [button('Add', { class: 'chip', 'aria-label': `Add ${x.name}` }, () => o.onAdd(x.ids)), ...moves(x, x.ids),
        button('Not this walk', { class: 'chip', 'aria-label': `${x.name} is not from this walk` }, () => o.onPick(x.ids, 'remove'))]))) : null,
      s.pending.length ? el('div', { class: 'rv-pending', 'data-rv-pending': '' }, el('div', { class: 'label' }, 'Which walk were these from?'),
        el('p', { class: 'meta' }, 'The time and place fit more than one walk, or sit off this one\u2019s trails. They count nowhere until you choose, and choosing here clears them from the other walk.'),
        el('ul', { class: 'rv-herps' }, ...s.pending.map((x) => obsRow(x, [clockText(x.at), x.hidden ? 'place hidden by iNaturalist' : null].filter(Boolean).join(', '), choices([x.id], x.walks)))),
        both ? el('div', {}, el('div', { class: 'meta' }, `All ${s.pending.length} at once`), el('div', { class: 'rv-which', role: 'group', 'aria-label': 'Which walk: all of them' }, ...choices(s.pending.map((x) => x.id), s.pending[0].walks))) : null) : null,
      s.more.length ? fold(`${s.more.length} left off`, el('ul', { class: 'rv-herps' }, ...s.more.map((x) => obsRow(x, meta(x), [button('Add', { class: 'chip', 'aria-label': `Add ${x.name}` }, () => o.onAdd([x.id]))])))) : null,
      el('p', { class: 'meta' }, 'Matched from your iNaturalist sightings by time, and by which walk\u2019s route or trails are nearest.'));
  }

  out.push(el('section', { class: 'card tile rv-card rv-rows', 'aria-label': 'More about this walk' }, ...['weather', 'score', 'where', 'others'].map((k) => rowsShut.find((r) => r.dataset.rv === k)).filter(Boolean)));
  if (asked && !o.asking.open) out.push(asked);
  if (o.people) out.push(o.people);

  // What he wrote himself. Notes from the old "For next time" box are kept here.
  const notes = [log.notes, log.lessons].filter(Boolean);
  if (mine && notes.length) out.push(card('notes', 'Your notes', ...notes.map((t) => el('p', {}, t))));
  if (o.photos) out.push(o.photos);
  if (mine) out.push(el('div', { class: 'rv-edit' }, button('Edit walk', { class: 'btn ghost', 'data-rv-edit': '' }, o.onEdit), covering ? button('Edit route', { class: 'btn ghost', 'data-rv-draw': '' }, o.onDraw) : null));
  out.push(el('div', { class: 'rv-foot' }, o.onGpx ? button('Download GPS track', { class: 'linkish lg-gpx' }, o.onGpx) : el('span'), mine ? o.remove : null));
  return out;
}

/** @param {object} o { p: findPatterns() result, learning { on, walks, shifts, name(id), onToggle() }, busy, onBack(), onCopy(button) } */
export function patternNodes({ p, learning, busy, onBack, onCopy }) {
  const items = (xs) => el('ul', { class: 'rv-pat' }, ...xs.map((x) => el('li', {}, x.text, el('div', { class: 'meta' }, `From ${x.basis}`))));
  return [
    el('div', { class: 'rv-head' }, button('\u2039', { class: 'sd-back', 'aria-label': 'Back to the log' }, onBack),
      el('div', {}, el('h2', {}, 'Patterns'), el('div', { class: 'meta' }, `${p.walks} walk${p.walks === 1 ? '' : 's'}, ${p.finds} species logged${busy ? '. Filling in older walks...' : ''}`))),
    p.enough ? el('p', { class: 'meta rv-intro' }, 'Ideas to test, not proof. The more walks agree, the more they count in your scores.')
      : el('p', { class: 'lg-flash', 'data-rv-early': '' }, 'Too few walks to trust a pattern yet. Treat anything below as an idea to test.'),
    card('habits', 'What your walks have in common', p.habits.length ? items(p.habits) : el('p', { class: 'meta' }, 'Nothing stands out yet. It takes at least 3 walks with times, weather or a route.')),
    card('found', 'Where finds differ from the ground you covered', p.found.length ? items(p.found) : el('p', { class: 'meta' }, 'Nothing yet. It takes at least 3 placed finds of one group over 2 walks with a route.')),
    learning ? card('scores', 'What your walks do to your scores',
      el('p', {}, learning.on ? `${learning.walks} walk${learning.walks === 1 ? '' : 's'} count${learning.walks === 1 ? 's' : ''} so far, finds and blanks both. Each is a half vote against the research, so it takes many to move a score far.` : 'Switched off. Scores use the research and public sightings only.'),
      learning.on && learning.shifts.length ? fold('Biggest shifts', el('ul', { class: 'rv-pat' }, ...learning.shifts.map((x) => el('li', {}, `${learning.name(x.id)}: find rate ${x.move}`, el('div', { class: 'meta' }, `Found on ${x.found} of ${x.looked} walks, about ${x.expected.toFixed(1)} expected${x.withGroup ? '. This one moves with the rest of its group' : ''}`))))) : null,
      el('p', { class: 'meta' }, 'They change how easily an animal is found and which habitat it favours, never whether it lives at a spot. New walks count from the next time you open the app, and it all happens on this phone.'),
      button(learning.on ? 'Leave my walks out of the scores' : 'Use my walks in the scores', { class: 'btn', 'data-rv-learn': '' }, learning.onToggle)) : null,
    p.needs.length ? card('needs', 'What would sharpen this', el('ul', { class: 'rv-list try' }, ...p.needs.map((t) => el('li', {}, `${t}.`)))) : null,
    onCopy ? card('hand', 'Dig deeper with Claude', el('p', { class: 'meta' }, 'Copies the times, weather, habitat and distances for every walk. It leaves out all coordinates, tracks and notes. Paste it into the project chat.'),
      button('Copy walk data', { class: 'btn', 'data-rv-copy': '' }, (e) => onCopy(e.currentTarget))) : null
  ].filter(Boolean);
}
