// Night review and patterns pages in the Log (scorecard, layout A,
// mockups/walk-tracking, 24 Dec 2026). Draws what walk-core.js and
// walk-patterns.js work out; log.js owns the data.
import { clockText, coveredKm, forecastMisses, gapCount, groupRows, hourText, lessons, scoreFromTargets, surprises } from './walk-core.js';
import { distText } from './walk-place.js';

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== false && v !== null && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const button = (text, attrs, fn) => { const b = el('button', { type: 'button', ...attrs }, text); b.addEventListener('click', fn); return b; };
const card = (name, title, ...kids) => el('section', { class: 'card tile rv-card', 'data-rv': name, 'aria-label': title }, el('div', { class: 'label' }, title), ...kids);
const pct = (p) => (p <= 0 ? '0%' : p < 0.01 ? 'under 1%' : p > 0.99 ? '99%' : `${Math.round(p * 100)}%`);
const ZONE = { 'wet-forest-gully': 'Wet forest, gully', 'woodland-ridge': 'Woodland, ridge', 'heath-rock': 'Heath and rock', 'wetland-creek': 'Wetland, creek', none: 'Unmapped or cleared' };

/**
 * @param {object} o { log, spot, route, name(id), speciesById, profiles, targets, busy, title, when,
 *   onBack(), onDraw(), onEdit(), onTimes(start, end) -> error|null, onNote(text), mapReady(box) }
 */
export function reviewNodes(o) {
  const { log, spot, route, name, speciesById } = o;
  const after = log.after?.own ?? null;
  const usual = log.after?.standard ?? null;
  const saved = log.before ?? scoreFromTargets(log.targets, log.hours);
  const score = after ?? usual ?? saved;
  const out = [];
  const km = coveredKm(log);
  const kmText = [km.walk ? `${km.walk} km walked` : null, km.drive ? `${km.drive} km driven` : null].filter(Boolean).join(', ');
  const times = log.startedAt && log.endedAt ? `${clockText(log.startedAt)} to ${clockText(log.endedAt)}` : `${log.hours} h`;
  out.push(el('div', { class: 'rv-head' }, button('\u2039', { class: 'sd-back', 'aria-label': 'Back to the log' }, o.onBack),
    el('div', {}, el('h2', {}, o.title), el('div', { class: 'meta' }, [o.when, times, kmText ? `${kmText}${km.estimate ? ' (drawn, so an estimate)' : ''}` : null].filter(Boolean).join(', ')))));

  // Fill the gaps first: times and a route make everything below better.
  if (!log.startedAt || !log.endedAt) {
    const start = el('input', { type: 'time', class: 'lg-input', 'aria-label': 'Start time' });
    const end = el('input', { type: 'time', class: 'lg-input', 'aria-label': 'Finish time' });
    const err = el('p', { class: 'lg-error', role: 'alert', hidden: true });
    out.push(card('times', 'When were you out?',
      el('p', { class: 'meta' }, 'Add the times to get the weather and scores for your own hours.'),
      el('div', { class: 'rv-times' }, el('label', {}, el('span', { class: 'meta' }, 'Start'), start), el('label', {}, el('span', { class: 'meta' }, 'Finish'), end),
        button('Save', { class: 'btn pri', 'data-rv-times': '' }, () => { const bad = o.onTimes(start.value, end.value); err.textContent = bad || ''; err.hidden = !bad; })), err));
  }

  const mapBox = el('div', { class: 'rv-map', role: 'img', 'aria-label': 'Map of the walk' });
  const covering = km.walk || km.drive;
  const gaps = gapCount(log.track);
  out.push(card('map', covering ? 'Where you went' : 'Where did you go?', mapBox,
    el('div', { class: 'meta' }, [log.track?.length > 1 ? 'Solid line: GPS.' : null, log.drawn?.length ? 'Dashed line: drawn by you.' : null, gaps ? `GPS dropped out ${gaps === 1 ? 'once' : `${gaps} times`} (dotted). You can draw over the missing part.` : null, covering ? null : 'Draw your route and drop pins where you saw things, so the review can work out the habitat.'].filter(Boolean).join(' ')),
    button(covering ? 'Edit route and pins' : 'Draw route and drop pins', { class: `btn${covering ? '' : ' pri'}`, 'data-rv-draw': '' }, o.onDraw)));
  requestAnimationFrame(() => { if (mapBox.isConnected) o.mapReady(mapBox); });

  // ---- Score against finds ----
  const rows = groupRows(score, log.found, speciesById);
  if (rows.length) {
    const before = new Map(groupRows(saved, log.found, speciesById).map((r) => [r.id, r.chance]));
    const table = el('div', { class: 'rv-groups' }, ...rows.map((r) => el('div', { class: `rv-g${r.found ? ' hit' : ''}`, 'data-rv-group': r.id },
      el('div', { class: 'rv-g-top' }, el('span', {}, r.label), el('span', { class: 'meta' }, `${pct(r.chance)} chance`, score !== saved && before.has(r.id) ? `, ${pct(before.get(r.id))} at the time` : ''),
        el('b', {}, r.found ? `${r.found} found${r.seen && r.seen < r.found ? `, ${r.seen} seen` : ''}` : 'none')),
      el('div', { class: 'rv-bar' }, el('i', { style: `width:${Math.max(2, Math.round(r.chance * 100))}%` })))));
    const { unlikely, missed } = surprises(score, log.found);
    const src = [];
    const ten = log.before?.ten;
    if (typeof ten === 'number' && typeof log.after?.ten === 'number') src.push(`Site score ${ten.toFixed(1)} ${log.before.kind === 'start' ? 'when you set out' : 'when you logged it'}, ${log.after.ten.toFixed(1)} on the weather as it turned out.`);
    else if (typeof ten === 'number') src.push(`Site score ${ten.toFixed(1)} ${log.before.kind === 'start' ? 'when you set out' : 'when you logged it'}.`);
    else if (typeof log.after?.ten === 'number') src.push(`Site score ${log.after.ten.toFixed(1)}, worked out afterwards from the weather as it turned out. No score out of 10 was saved on the night.`);
    if (after) {
      src.push(`Chances are worked out afterwards for the ${after.hours < 1 ? `${Math.round(after.hours * 60)} minutes` : `${Math.round(after.hours * 10) / 10} hours`} you were out after dark, using today's sighting records.`);
      if (log.before) src.push(`The ones at the time were for a usual ${log.before.hours}-hour walk.`);
    }
    if (!after && usual) src.push('Chances are worked out afterwards for a usual 2-hour walk. Add your times for your own hours.');
    else if (!after && saved) src.push('Chances are the ones saved with this walk.');
    out.push(card('score', 'Scores against what you found', table,
      unlikely.length ? el('p', {}, el('b', {}, 'Long shots that came off: '), unlikely.map((u) => `${name(u.id)}${u.chance === null ? ' (not on this spot\u2019s list)' : ` (${pct(u.chance)})`}`).join(', ')) : null,
      missed.length ? el('p', {}, el('b', {}, 'Likely but not found: '), missed.slice(0, 5).map((m) => `${name(m.id)} (${pct(m.chance)})`).join(', ')) : null,
      el('p', { class: 'meta' }, src.join(' '))));
  } else {
    out.push(card('score', 'Scores against what you found', el('p', { class: 'meta' }, o.busy ? 'Working out the score for that night...' : spot ? 'No score yet. It needs a connection to fetch that night\u2019s weather.' : 'This walk was not at one of the app\u2019s spots, so there is no score to compare.')));
  }

  // ---- Weather ----
  if (log.hourly?.length) {
    const h = log.hourly;
    const n = (v, dp = 0) => (typeof v === 'number' ? v.toFixed(dp) : '-');
    const row = (label, f) => el('tr', {}, el('th', { scope: 'row' }, label), ...h.map((x) => el('td', {}, f(x))));
    const misses = forecastMisses(log.before?.weather, log.after?.weather);
    const w = log.weather || {};
    out.push(card('weather', 'Weather while you were out',
      el('div', { class: 'rv-scroll', tabindex: '0', role: 'region', 'aria-label': 'Hourly weather' }, el('table', { class: 'rv-wx' },
        el('thead', {}, el('tr', {}, el('td', {}), ...h.map((x) => el('th', { scope: 'col' }, hourText(x.hour))))),
        el('tbody', {}, row('Temp', (x) => `${n(x.temp)}\u00b0`), row('Humidity', (x) => `${n(x.rh)}%`), row('Rain mm', (x) => n(x.rain, 1)), row('Wind km/h', (x) => n(x.wind)), row('Gusts km/h', (x) => n(x.gust)), row('Cloud', (x) => `${n(x.cloud)}%`), row('Moon', (x) => (x.moonUp ? `${x.moonLit}% lit` : 'down'))))),
      el('p', { class: 'meta' }, [typeof w.rain24 === 'number' ? `Rain before: ${w.rain24} mm in 24 hours, ${w.rain72} mm in 3 days.` : null, misses.length ? misses.join('. ') + '.' : null].filter(Boolean).join(' ')),
      el('p', { class: 'meta' }, `From ${log.weatherFrom === 'archive' ? 'the Open-Meteo weather archive' : 'Open-Meteo'}, a weather model for this area, not a reading on the track.${log.weatherSettled === false ? ' The last hours may still shift: it is checked again when you open this tomorrow.' : ''}`)));
  } else if (o.busy || log.weather || log.weatherNote) {
    out.push(card('weather', 'Weather', el('p', { class: 'meta' }, o.busy ? 'Getting the weather for that night...' : o.weatherText || 'Add start and finish times for the hourly weather.')));
  }

  // ---- Where the finds were ----
  const place = log.where;
  if (place) {
    const items = place.finds.map((f) => el('li', {},
      el('b', {}, name(f.speciesId)), ` ${f.how}${f.at ? ` ${clockText(f.at)}` : ''}${f.via === 'placed' ? ', placed by hand' : ''}`,
      el('div', { class: 'meta' }, [f.zone === undefined ? null : f.zone ? ZONE[f.zone] : 'Unmapped or cleared ground', f.community, f.rock ? `on ${f.rock === 'alluvium' || f.rock === 'sand' ? f.rock : `${f.rock} rock`}` : null].filter(Boolean).join(', ')),
      typeof f.creekM === 'number' || typeof f.roadM === 'number' ? el('div', { class: 'meta' }, [typeof f.creekM === 'number' ? (f.creekM === 0 ? 'At mapped water' : `Nearest mapped creek ${distText(f.creekM, f.via)}`) : null, typeof f.roadM === 'number' ? `nearest road ${distText(f.roadM, f.via)}` : null].filter(Boolean).join(', ')) : null));
    const mix = Object.entries(place.mix || {}).sort((a, b) => b[1] - a[1]).filter(([, v]) => v >= 3);
    out.push(card('where', 'Habitat of your finds',
      items.length ? el('ul', { class: 'rv-finds' }, ...items) : el('p', { class: 'meta' }, log.found.length ? 'None of your finds are on the map yet. Drop pins for them with the button above.' : 'No finds to place on this walk.'),
      mix.length ? el('div', { class: 'label rv-gap' }, 'Ground you covered') : null,
      mix.length ? el('div', { class: 'sd-mix' }, ...mix.map(([z, v]) => el('i', { style: `width:${v}%;background:${z === 'none' ? 'var(--line)' : `var(--zone-${z})`}` }))) : null,
      mix.length ? el('div', { class: 'meta' }, `${mix.map(([z, v]) => `${ZONE[z]} ${v}%`).join(', ')}.${typeof place.creekNear === 'number' ? ` ${place.creekNear}% was within 50 m of a mapped creek.` : ''}`) : null,
      el('p', { class: 'meta' }, `Measured on maps from your ${km.estimate || place.finds.some((f) => f.via === 'placed') ? 'drawing and pins, so treat distances as rough' : 'GPS, which can be out by 5 to 20 m in a gully'}. Small creeks are often missing from the maps.${place.part ? ' Some map data could not be loaded: open this again with a connection.' : ''}`)));
  } else if (o.busy && (covering || log.found.some((f) => f.pts?.length))) {
    out.push(card('where', 'Habitat of your finds', el('p', { class: 'meta' }, 'Looking up the habitat, creeks and roads...')));
  }

  // ---- What to take from it ----
  const opt = route?.options?.find((x) => x.pick === 'main') || route?.options?.[0];
  const items = lessons({ log, score: after ?? usual, spot, stops: opt?.stops || [], targets: o.targets, profiles: o.profiles, name });
  const note = el('textarea', { class: 'lg-input', rows: '3', placeholder: 'What would you do differently? What did you notice?', 'aria-label': 'Your own notes for next time' });
  note.value = log.lessons || '';
  note.addEventListener('change', () => o.onNote(note.value.trim()));
  const ul = (kind) => { const xs = items.filter((x) => x.kind === kind); return xs.length ? el('ul', { class: `rv-list ${kind}` }, ...xs.map((x) => el('li', {}, x.text))) : null; };
  out.push(card('next', 'For next time', ul('good'), ul('try'),
    items.length ? null : el('p', { class: 'meta' }, o.busy ? 'Working it out...' : 'Nothing stands out yet. Times and a route give it more to go on.'),
    note,
    el('p', { class: 'meta' }, 'One night is a small sample. It never proves an animal is or is not at a spot.')));
  out.push(button('Edit walk details', { class: 'btn ghost', 'data-rv-edit': '' }, o.onEdit));
  return out;
}

/** @param {object} o { p: findPatterns() result, busy, onBack(), onCopy(button) } */
export function patternNodes({ p, busy, onBack, onCopy }) {
  const items = (xs) => el('ul', { class: 'rv-pat' }, ...xs.map((x) => el('li', {}, x.text, el('div', { class: 'meta' }, `From ${x.basis}`))));
  return [
    el('div', { class: 'rv-head' }, button('\u2039', { class: 'sd-back', 'aria-label': 'Back to the log' }, onBack),
      el('div', {}, el('h2', {}, 'Patterns'), el('div', { class: 'meta' }, `${p.walks} walk${p.walks === 1 ? '' : 's'}, ${p.finds} species logged${busy ? '. Filling in older walks...' : ''}`))),
    p.enough ? el('p', { class: 'meta rv-intro' }, 'Ideas to test, not proof. None of this changes your scores.')
      : el('p', { class: 'lg-flash', 'data-rv-early': '' }, 'Too few walks to trust a pattern yet. Treat anything below as an idea to test.'),
    card('habits', 'What your walks have in common', p.habits.length ? items(p.habits) : el('p', { class: 'meta' }, 'Nothing stands out yet. It takes at least 3 walks with times, weather or a route.')),
    card('found', 'Where finds differ from the ground you covered', p.found.length ? items(p.found) : el('p', { class: 'meta' }, 'Nothing yet. It takes at least 3 placed finds of one group over 2 walks with a route.')),
    p.needs.length ? card('needs', 'What would sharpen this', el('ul', { class: 'rv-list try' }, ...p.needs.map((t) => el('li', {}, `${t}.`)))) : null,
    card('hand', 'Dig deeper with Claude', el('p', { class: 'meta' }, 'Copies the times, weather, habitat and distances for every walk. It leaves out all coordinates, tracks and notes. Paste it into the project chat.'),
      button('Copy walk data', { class: 'btn', 'data-rv-copy': '' }, (e) => onCopy(e.currentTarget)))
  ].filter(Boolean);
}
