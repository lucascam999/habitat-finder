// Spot detail: the zoomed-in site view opened by tapping a spot.
// Layout (Lucas, 19 Dec 2026, mockups/spot-detail): the map shows the site
// with every route option drawn, and the sheet below holds route chips, the
// chosen route's numbers, climb profile, habitat along it, numbered stops,
// species by zone, access and directions.
//
// The pure helpers at the top have no DOM, so Node tests check them directly.

import { sciName, speciesLink, speciesLinks } from './species-link.js';
import { stopLooks } from './stops.js';
import { outByMin, sydneyDst } from './gate-hours.js';
import { dayText } from './sydney-time.js';
import { roadInNote } from './road-in.js';
import { crocodileWarning } from './crocodiles.js';
import { cautionsFor } from './cautions.js';
import { hasLines } from './route-lines.js';
import { directionsUrl, pinUrl, routeMapUrl } from './google-maps.js';
import { kmBetween } from './data.js';
import { targetMark } from './marks.js';
import { levelOf, levelTag } from './status.js';
import { goFor } from './scoring/go.js';
import { chanceText } from './scoring/view.js';
import { ROCK_COLOURS, loadRock, rockMix } from './rock.js';
import { pollutionView, waterView } from './spot-habitat.js';
import { clockNote, stateOf } from './states.js';
import { spotScores } from './spot-scores.js';
import { foundCard } from './found-here.js';
import { feedBySpecies, speciesLine, clock } from './sightings.js';

export const ROUTE_COLOURS = { main: 'var(--route-main)', short: 'var(--route-short)', long: 'var(--route-long)', flat: 'var(--route-flat)', habitat: 'var(--route-habitat)' };
export const PICK_LABEL = { main: 'Main', short: 'Short', long: 'Long', flat: 'Flatter nearby', habitat: 'Herping route' };
const PICK_ORDER = ['habitat', 'short', 'main', 'long', 'flat'];
const ZONE_LABEL = {
  'wet-forest-gully': 'Wet forest, gully',
  'woodland-ridge': 'Woodland, ridge',
  'grassy-woodland': 'Grassy woodland, grassland',
  'mallee-woodland': 'Mallee, dry inland woodland',
  'saltbush-mulga': 'Saltbush, mulga',
  spinifex: 'Spinifex',
  'heath-rock': 'Heath and rock',
  'wetland-creek': 'Wetland, creek',
  none: 'Unmapped or cleared'
};
const GROUP_LABEL = { frogs: 'Frogs', snakes: 'Night snakes', geckos: 'Geckos', dusk: 'Day reptiles' };
const LIKELY_ORDER = { likely: 0, possible: 1, occasional: 2 };
// Judgement call, not from a source: a slow herping search covers roughly
// 1 to 1.5 km an hour. Shown as an estimate only.
const SEARCH_KMH = 1.2;

/** Route options in chip order: short, main, long, then the flatter one nearby. */
export function orderedOptions(route) {
  if (!route) return [];
  return [...route.options].sort((a, b) => PICK_ORDER.indexOf(a.pick) - PICK_ORDER.indexOf(b.pick));
}

/** The option to show first: the main one if there is one. */
export function defaultOption(route) {
  const opts = orderedOptions(route);
  return opts.find((o) => o.pick === 'main') || opts[0] || null;
}

/** Numbers for the stats row of one route option. */
export function routeStats(o) {
  const ret = { 'same-way': 'return', loop: 'loop', 'one-way': 'one way' }[o.return] || 'return';
  const stats = [
    { value: `${o.lengthKm} km`, label: ret },
    { value: `${Math.round(o.climbM)} m`, label: 'climb' },
    { value: o.mode === 'cruise' ? 'drive' : o.level, label: o.mode === 'cruise' ? 'slowly' : 'grade' }
  ];
  if (o.mode === 'walk') {
    const h = Math.max(0.5, Math.round((o.lengthKm / SEARCH_KMH) * 2) / 2);
    stats.push({ value: `~${h} h`, label: 'search pace' });
  } else {
    stats.push({ value: `${o.steepestPct}%`, label: 'steepest' });
  }
  return stats;
}

/** Habitat along the route, biggest first, dropping slivers under 3%. */
export function habitatLine(o) {
  return Object.entries(o.habitatMix || {})
    .filter(([, v]) => v >= 3)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => ({ zone: k, label: ZONE_LABEL[k] || k, pct: v }));
}

/**
 * Climb profile as SVG points (x across, y down). An out-and-back route is
 * mirrored so the profile covers the walk back as well.
 */
export function profilePoints(o, width, height) {
  const p = o.profile || [];
  if (p.length < 2) return null;
  const pts = p.map(([d, z]) => [d, z]);
  if (o.return === 'same-way') {
    const last = p[p.length - 1][0];
    for (let i = p.length - 2; i >= 0; i--) pts.push([2 * last - p[i][0], p[i][1]]);
  }
  const maxD = pts[pts.length - 1][0] || 1;
  const zs = pts.map((x) => x[1]);
  const lo = Math.min(...zs) - 4;
  const hi = Math.max(...zs) + 4;
  const xy = pts.map(([d, z]) => [
    Math.round((d / maxD) * width * 10) / 10,
    Math.round((height - 2 - ((z - lo) / (hi - lo)) * (height - 4)) * 10) / 10
  ]);
  return { xy, min: Math.min(...zs), max: Math.max(...zs) };
}

/** Species grouped by zone: night targets first by likelihood, day reptiles last. */
export function speciesByZone(spot, speciesById) {
  return spot.zones.map((z) => {
    const targets = [...z.targets].sort((a, b) =>
      (a.group === 'dusk') - (b.group === 'dusk') || LIKELY_ORDER[a.likelihood] - LIKELY_ORDER[b.likelihood]);
    return {
      name: z.name,
      habitat: z.habitat,
      tidal: !!z.tidal,
      habitatLabel: ZONE_LABEL[z.habitat],
      night: targets.filter((t) => t.group !== 'dusk').length,
      dusk: targets.filter((t) => t.group === 'dusk').length,
      species: targets.map((t) => ({
        id: t.speciesId,
        name: speciesById.get(t.speciesId)?.commonName ?? t.speciesId,
        group: GROUP_LABEL[t.group],
        dusk: t.group === 'dusk',
        likelihood: t.likelihood,
        threatened: Boolean(speciesById.get(t.speciesId)?.threatened),
        level: levelOf(speciesById.get(t.speciesId))
      }))
    };
  });
}

const STOP_KIND = { walk: 'Walk', crossing: 'Creek crossing', 'road-crossing': 'Creek under the road', waterfall: 'Waterfall', creekside: 'Creekside', rock: 'Rock walls', habitat: 'Habitat', site: 'Aboriginal site', note: 'Note' };

/** Highlight one stop in the list (from a list tap or a map pin tap). */
export function markStop(root, n, scroll = false) {
  let hit = null;
  for (const li of root.querySelectorAll('.sd-stops li')) {
    const on = li.dataset.stop === String(n);
    li.classList.toggle('hot', on);
    if (on) hit = li;
  }
  const box = hit?.closest('details');
  if (box && !box.open) box.open = true;
  if (hit && scroll) hit.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return hit;
}

const STOP_COUNT = { walk: ['walk to park and do', 'walks to park and do'], crossing: ['creek crossing', 'creek crossings'], 'road-crossing': ['creek under the road', 'creeks under the road'], waterfall: ['waterfall', 'waterfalls'], creekside: ['creekside stretch', 'creekside stretches'], rock: ['rock wall', 'rock walls'], pond: ['pond or lake', 'ponds or lakes'], swamp: ['swamp', 'swamps'], habitat: ['stretch of bush', 'stretches of bush'], site: ['place to stop and look', 'places to stop and look'] };

/** "2 creek crossings, 3 rock walls": what the route's stops add up to. Notes are left out. */
export function stopSummary(stops) {
  const n = new Map();
  for (const st of stops || []) if (STOP_COUNT[st.kind]) n.set(st.kind, (n.get(st.kind) || 0) + 1);
  return Object.keys(STOP_COUNT).filter((k) => n.has(k)).map((k) => `${n.get(k)} ${STOP_COUNT[k][n.get(k) === 1 ? 0 : 1]}`).join(', ');
}

/** One line on getting from the car to where the walk starts, and how much of it is on open road. */
export function accessLegLine(leg, parking) {
  if (!leg) return '';
  const where = parking?.name ? ` from ${parking.name}` : '';
  const road = leg.openRoadM ? ` ${leg.openRoadM} m of it is on ${leg.roads.length ? leg.roads.join(' and ') : 'a road'}, open to traffic: hi-vis, headlamp, face oncoming cars, step right off for every car.` : '';
  return `Getting to the start: ${leg.lengthKm} km${where} along the dotted line. This is not part of the walk.${road}`;
}

/** Tonight's gate line for a walk stop on a cruise, and a link to the walk's page. */
function walkStopExtra(st, ctx) {
  const walk = ctx.spotsById?.get(st.walkId);
  if (!walk) return null;
  const access = ctx.accessById?.get(walk.accessId);
  const gate = gateWarning(walk, access, ctx.now || new Date(), null);
  const btn = el('button', { type: 'button', class: 'sd-walk-link', 'data-walk-stop': walk.id }, 'Open this walk');
  btn.addEventListener('click', (e) => { e.stopPropagation(); ctx.onOpenSpot?.(walk.id); });
  return el('div', {}, gate ? el('div', { class: 'sd-walk-gate', 'data-walk-gate': gate.level }, `${gate.title}. ${walk.parking.insideGate ? 'Its parking is inside the gate.' : 'Its parking is outside any gate.'}`) : null, btn);
}

/** A link inside a stop. Opening it must not also jump to the map. */
function stopLink(url, text, cls = 'sd-look') {
  const a = el('a', { class: cls, href: url, target: '_blank', rel: 'noopener' }, text);
  a.addEventListener('click', (e) => e.stopPropagation());
  a.addEventListener('keydown', (e) => e.stopPropagation());
  return a;
}

export function stopKindLabel(kind) {
  return STOP_KIND[kind] || 'Stop';
}

/** One plain line on whether a night visit is legal, from the access record. */
export function accessLine(spot, access) {
  if (!access) return 'Access record missing.';
  const cruise = spot.methods.includes('road-cruise') && spot.route.kind === 'public-road';
  if (cruise && access.closure === 'vehicle-gate') return 'Road cruising only until the gate locks.';
  if (cruise) return access.roadCruiseLegal ? 'Road cruising legal at night.' : 'Road cruising not allowed at night.';
  // Where nobody official says a place is open, the caution says so, and this never says more.
  if (spot.cautions?.some((c) => c.kind === 'open')) return 'No official opening hours found.';
  if (access.closure === 'none' || access.closure === 'vehicle-gate') return 'Open all night on foot.';
  return access.nightWalkInLegal ? 'Walk-in legal at night.' : 'Park closes at night: no walk-ins after dark.';
}

// ---- DOM ------------------------------------------------------------------

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

/**
 * Live sightings feed for a spot (layout B "by species", built as the recommended
 * option on 20 Dec 2026 while Lucas was away; mockups/sightings-feed). Night species first,
 * then day. Tap a species for its records. Returns null with no feed.
 */
export function sightingsCard(feed, speciesById, today, checked, lat, lng) {
  if (!feed) return null;
  const g = feedBySpecies(feed, speciesById, today, lat, lng);
  const row = (r) => el('details', { class: `sf-row${r.night ? '' : ' day'}`, 'data-sighting': r.key },
    el('summary', {},
      el('i', { class: 'sf-dot' }),
      el('span', { class: 'sf-text' },
        el('span', { class: 'name' }, speciesLink(speciesById.has(r.key) ? r.key : null, r.name), ' ', sciName(r.key), r.isNew ? el('em', { class: 'sf-new' }, 'new') : null),
        el('small', {}, speciesLine(r), r.threatened ? ', threatened, area level only' : ''))),
    el('ul', { class: 'sf-recs' }, ...r.records.map((x) => el('li', {},
      `${x.observed}${x.time ? `, ${clock(x.time)}` : ''}${x.grade === 'needs_id' ? ', awaiting ID' : ''}${x.obscured ? ', location obscured' : ''}. `,
      el('a', { href: x.url, target: '_blank', rel: 'noopener' }, 'iNaturalist')))));
  const total = g.last90Days;
  const head = total
    ? `${total} record${total === 1 ? '' : 's'} within ${feed.radiusKm} km in 90 days, ${g.last7Days} this week.${checked ? ` ${checked.text}` : ''}`
    : `No herp records within ${feed.radiusKm} km in the last 90 days.${checked ? ` ${checked.text}` : ''}`;
  return el('div', { class: 'sd-sightings', 'data-sightings': '', 'data-total': total },
    el('div', { class: 'meta' }, head),
    checked?.stale ? el('div', { class: 'meta', 'data-sightings-stale': '' }, 'New sightings have not come in since then, so newer finds may be missing.') : null,
    g.night.length ? el('div', { class: 'sf-list' }, ...g.night.map(row)) : null,
    g.day.length ? el('div', { class: 'label sf-day-label' }, 'By day') : null,
    g.day.length ? el('div', { class: 'sf-list' }, ...g.day.map(row)) : null,
    el('div', { class: 'meta' }, 'From iNaturalist. People log most finds near houses, roads and trails, and animals move on, so this shows what lives in the area, not where to look. A frog or day reptile found within 300 m of the walk in the last month lifts its chance there a little; snakes and geckos showed no such lift.'),
    el('a', { href: feed.source.url, target: '_blank', rel: 'noopener' }, 'Open on iNaturalist'));
}

const SVG = 'http://www.w3.org/2000/svg';
function profileSvg(o, colour) {
  const W = 320;
  const H = 64;
  const p = profilePoints(o, W, H);
  if (!p) return el('div', { class: 'meta' }, 'No height data for this route.');
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'profile');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Height from ${p.min} m to ${p.max} m`);
  const line = p.xy.map(([x, y]) => `${x},${y}`).join(' ');
  const area = document.createElementNS(SVG, 'polygon');
  area.setAttribute('points', `0,${H} ${line} ${W},${H}`);
  area.setAttribute('fill', colour);
  area.setAttribute('fill-opacity', '0.18');
  const pl = document.createElementNS(SVG, 'polyline');
  pl.setAttribute('points', line);
  pl.setAttribute('fill', 'none');
  pl.setAttribute('stroke', colour);
  pl.setAttribute('stroke-width', '2');
  svg.append(area, pl);
  return el('div', { class: 'profile-box' },
    el('div', { class: 'profile-axis' }, el('span', {}, `${p.max} m`), el('span', {}, `${p.min} m`)),
    svg);
}

/**
 * Draw the spot detail into root.
 * @param {HTMLElement} root
 * @param {object} ctx { spot, route, access, speciesById, scoreView, selected, onSelect(optionId), onClose(), linesFailed, onRetryLines() }
 */
function shareButton(onShare) {
  const b = el('button', { type: 'button', class: 'btn', 'data-share-night': '' }, 'Share');
  b.addEventListener('click', onShare);
  return b;
}

function logButton(onLog) {
  const b = el('button', { type: 'button', class: 'btn', 'data-log-here': '' }, 'Log a walk');
  b.addEventListener('click', onLog);
  return b;
}

/**
 * Potential species with today's chance and a bar relative to the most
 * likely one (Lucas, 20 Dec: "a list of the potential species ... and their
 * relative likelihood"). Shows `first` rows, the rest behind a tap.
 * @param {object[]} items  spotView().allSpecies
 */
export function speciesChanceList(items, first = 6, night = undefined, more = `All ${items.length} potential species`) {
  // The bar is the number; the colour says how good that is for the species (Lucas, 26 Dec).
  // An animal of the other outing at 0% is plain, not red: it does not count against the spot.
  const some = items.some((s) => s.chance > 0);
  const row = (s) => { const go = goFor(s.chance, { speciesId: s.id, spotBest: s.best }, night); return el('li', { class: `sc-row g-${s.group} go-${s.chance > 0 || !some ? go.level : 'na'}` },
    el('div', { class: 'sc-top' },
      el('span', { class: 'sc-name' }, ...[targetMark(s.id)].filter(Boolean), speciesLink(s.id, s.name), s.level ? levelTag(s.level) : '', ' ', sciName(s.id) ?? ''),
      el('b', { title: `${go.word}: ${go.why}` }, chanceText(s))),
    el('div', { class: 'sc-bar' }, el('i', { style: `width: ${s.pct}%` })),
    el('small', {}, [s.kind, s.estimate ? `${s.likelihood}, estimate from its habitat` : s.likelihood, s.walks, s.drive, s.threatened ? 'threatened, area level only' : null].filter(Boolean).join(', '))); };
  const list = el('ul', { class: 'sc-list' }, ...items.slice(0, first).map(row));
  if (items.length <= first) return list;
  const rest = el('details', { class: 'sc-more' }, el('summary', {}, more), el('ul', { class: 'sc-list' }, ...items.slice(first).map(row)));
  return first ? el('div', {}, list, rest) : rest;
}

/**
 * Live NPWS closure or alert for a spot (src/closures.js), with each alert's
 * reason and a link to the NPWS page. Returns null when there is none.
 */
/** "20:30" as "8:30pm". */
export function gateClock(t) {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

/**
 * The red warning at the top of a spot with a gate or park hours: when it
 * locks tonight (daylight saving or standard time), and whether only the
 * vehicle gate shuts or the whole park closes. Null when nothing closes.
 */
/** Zoom the map out to the dotted walk in from the parking outside the gate. */
function afterGateButton(ctx) {
  const b = el('button', { type: 'button', class: 'linkish gate-show', 'data-show-after-gate': '' }, 'Show the walk in on the map');
  b.addEventListener('click', () => ctx.onShowAfterGate());
  return b;
}

/** Link under the gate warning to a nearby spot that stays legal after close. */
function gateBackup(ctx) {
  if (!ctx.backupSpot) return null;
  const b = el('button', { type: 'button', class: 'linkish gate-backup', 'data-backup': ctx.backupSpot.id },
    el('b', {}, 'After the gate locks: '), `${ctx.backupSpot.name} \u203a`);
  b.addEventListener('click', () => ctx.onOpenSpot?.(ctx.backupSpot.id));
  return b;
}

/**
 * For a walk whose own parking is behind a gate that locks: the nearest
 * parking outside it (another spot under the same access record), with the
 * straight-line km to walk back in. Null when the parking is outside.
 */
export function outsideParking(spot, spots = [], route = null) {
  if (!spot.parking?.insideGate || spot.parking.noWalkIn) return null;
  // Built route: the real walk along mapped tracks and roads (the dotted line on the map).
  if (route?.afterGate) return { parking: route.afterGate.parking, km: route.afterGate.lengthKm, walked: true, openRoadM: route.afterGate.openRoadM || 0, unconfirmed: !!route.afterGate.parking.unconfirmed, note: route.afterGate.parking.note };
  let best = null;
  for (const s of spots) {
    if (s.accessId !== spot.accessId || s.parking.insideGate || s.openHoursOnly) continue;
    const km = kmBetween(s.parking, spot.parking);
    if (!best || km < best.km) best = { parking: s.parking, km: Math.round(km * 10) / 10 };
  }
  return best;
}

/** "Park at X. No gate locks it.": in a line, under the length and grade. `boxed`: a box above has the gate already. */
export function parkLine(spot, o, boxed = false) {
  const own = o?.parking && o.parking.name !== spot.parking.name;
  const status = spot.parking.nightGate?.status;
  // A route's own parking has no gate record of its own, so nothing is said about one.
  const gate = own || boxed ? '' : status === 'none' ? ' No gate locks it.' : status === 'unknown' ? ' Not known if a gate shuts at night.' : '';
  return { name: (own ? o.parking : spot.parking).name, gate };
}

/** For a spot whose gate nobody could settle: what was found, in one line. */
export function gateUnknown(spot) {
  const g = spot.parking?.nightGate;
  return g?.status === 'unknown' ? `Not known if a gate shuts at night. ${g.why}` : null;
}

export function gateWarning(spot, access, now = new Date(), outside = null) {
  const locks = spot.parking?.nightGate?.status === 'locks' ? spot.parking.nightGate.why : null;
  // The park stays open but the gate for cars keeps hours: its own words, from the spot.
  if (access?.closure === 'none' && locks) return { kind: 'vehicle-gate', level: 'note', title: 'Gate hours for cars', text: locks };
  if (!access || access.closure === 'none') return null;
  const dst = sydneyDst(now);
  const h = access.hours?.[dst ? 'daylightSaving' : 'standard'];
  const other = access.hours?.[dst ? 'standard' : 'daylightSaving'];
  if (!h) return null;
  const tonight = `${gateClock(h.close)} to ${gateClock(h.open)}`;
  const season = dst ? 'daylight saving' : 'standard time';
  const otherLine = other && (other.close !== h.close || other.open !== h.open)
    ? ` In ${dst ? 'standard time' : 'daylight saving'} it is ${gateClock(other.close)} to ${gateClock(other.open)}.` : '';
  // Western Australia and Queensland have no daylight saving, and some gates keep one time all year.
  const when = otherLine ? ` (${season})` : '';
  const cruise = spot.methods.includes('road-cruise') && spot.route.kind === 'public-road';
  // Spots usable only while the gate or park is open (data thread field, optional).
  const only = spot.openHoursOnly;
  let outBy = '';
  if (only) {
    const t = outByMin(spot, access, now);
    outBy = ` This spot only works while it is open: be out by ${gateClock(`${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`)}.`;
  }
  if (!cruise) {
    const otherClose = other && other.close !== h.close ? ` In ${dst ? 'standard time' : 'daylight saving'} it is ${gateClock(other.close)}.` : '';
    // Walks never drop out at closing time (Lucas, 22 Dec): a smaller yellow note.
    if (access.closure === 'vehicle-gate') {
      // Parked outside the gate and not walking the road behind it: the gate changes nothing.
      if (!spot.parking?.insideGate && spot.parking?.nightGate?.status === 'none' && spot.route?.kind !== 'public-road') return null;
      return {
        kind: 'vehicle-gate', level: 'note',
        title: `Vehicle gate locks at ${gateClock(h.close)}`,
        text: spot.parking?.insideGate
          ? `This track's own parking is inside the gate, so the car must be out before ${gateClock(h.close)} tonight${when}.${otherClose} ${spot.parking.noWalkIn || `Walking in after that is legal${outside ? `: park at ${outside.parking.name} and walk in, ${outside.walked ? `${outside.km} km each way along the dotted line${outside.openRoadM ? ` (the first ${outside.openRoadM} m is on a road open to traffic: hi-vis, headlamp, face oncoming cars)` : ''}` : `at least ${outside.km} km each way`}${(outside.note || outside.unconfirmed) ? `. ${(outside.note || 'That parking is unconfirmed: check the signs').replace(/\.$/, '')}` : ''}` : ', from parking outside the gate'}.`}`
          : `Tonight${when} only the vehicle gate locks, at ${gateClock(h.close)}.${otherClose} Walking in is legal: after that, park outside the gate.`
      };
    }
    return {
      kind: 'whole-park', level: 'note',
      title: `Park closes at ${gateClock(h.close)}`,
      text: `Tonight${when} the park closes at ${gateClock(h.close)}.${otherClose}${access.npwsPark ? ' NPWS says entering after close is an offence.' : ''}${locks ? ` ${locks}` : ''}`
    };
  }
  if (access.closure === 'vehicle-gate') {
    return {
      kind: 'vehicle-gate', level: 'warn',
      title: `Vehicle gate locked ${tonight}`,
      text: `Tonight${when} the gate locks at ${gateClock(h.close)}.${otherLine} Be out before it locks: cruising past the gate stops then. Never park inside the gate.` + outBy
    };
  }
  return {
    kind: 'whole-park', level: 'warn',
    title: `Whole park closed ${tonight}`,
    text: `Tonight${when} the park closes at ${gateClock(h.close)}.${otherLine} Entering after close is an offence.`
      + (access.roadCruiseLegal ? ' Through public roads stay open to drive, but do not stop or walk in.' : ' No cruising after close.') + outBy
  };
}

// How many days old NPWS alert data may be before the app says it can't
// vouch for it. The jobs read the parks websites every few hours.
export const ALERTS_STALE_DAYS = 3;

/** Days from the date of the newest NPWS alert data to today (both YYYY-MM-DD). */
export function alertsAgeDays(asOf, today) {
  if (!asOf || !today) return null;
  return Math.round((Date.parse(today) - Date.parse(asOf)) / 86400000);
}

/** Warning when the alert data is too old to trust, for any spot in an NPWS park. */
export function staleAlertsNote(asOf, today, who = 'National Parks') {
  const age = alertsAgeDays(asOf, today);
  if (age === null || age <= ALERTS_STALE_DAYS) return null;
  return el('div', { class: 'closure-note alert', 'data-closure': 'stale' },
    el('div', { class: 'label' }, 'Park alerts out of date'),
    el('div', { class: 'meta' }, `The newest ${who} alert data the app has is from ${dayText(asOf)}, ${age} days ago. A closure since then would not show here: check the park's alerts page before you go.`));
}

/**
 * For a spot outside NSW: that its closures are not tracked, with the official
 * page, or what the state's notices leave out. Null when there is nothing to say.
 */
export function untrackedNote(spot, tracking) {
  if (!tracking) return null;
  const c = stateOf(spot).closures;
  const a = ([label, url]) => el('a', { href: url, target: '_blank', rel: 'noopener' }, label);
  if (!tracking.tracked) {
    return el('div', { class: 'closure-note alert', role: 'note', 'data-closure': 'untracked' },
      el('div', { class: 'label' }, 'Closures not tracked here'),
      el('div', { class: 'meta' }, 'This place could be shut without the app knowing. Check before you go', ...(c.page ? [': ', a(c.page)] : []), '.'));
  }
  if (!c.gaps) return null;
  return el('div', { class: 'closure-note other', 'data-closure': 'gaps' },
    el('div', { class: 'meta' }, `${c.gaps.text} `, ...c.gaps.links.flatMap((l, i) => [...(i ? [' and '] : []), a(l)]), '.'));
}

export function closureNote(c, checked, withOthers = false) {
  const others = withOthers ? c?.others || [] : [];
  if (!c?.status && !others.length) return null;
  const any = c.alerts?.[0] ?? others[0];
  const { who } = stateOf(any).closures;
  const item = (a) => el('li', {},
    el('b', {}, `${a.category}: ${a.title}. `),
    a.text ? `${a.text.length > 220 ? `${a.text.slice(0, 220).replace(/\s\S*$/, '')}...` : a.text} ` : '',
    el('a', { href: a.source.url, target: '_blank', rel: 'noopener' }, any.state ? 'Official notice' : 'NPWS alert'));
  const when = checked ? ` ${who} alert data from ${dayText(checked)}.` : '';
  const fold = others.length ? el('details', { class: 'closure-others' },
    el('summary', {}, `${others.length} other ${who} alert${others.length === 1 ? '' : 's'} in this park`),
    el('ul', {}, ...others.map(item))) : null;
  if (!c.status) return el('div', { class: 'closure-note other', 'data-closure': 'other' }, fold, el('div', { class: 'meta' }, `None of them names this spot's track or road.${when}`));
  return el('div', { class: `closure-note ${c.status}`, 'data-closure': c.status },
    el('div', { class: 'label' }, c.status === 'closed' ? `Closed by ${who}` : `${who} alert`),
    el('ul', {}, ...c.alerts.map(item)),
    el('div', { class: 'meta' }, `${c.status === 'closed' ? 'Left out of Today, Plan and the map until it reopens.' : any.state ? 'This affects or names this spot, so read it before you go.' : 'This spot stays in: the alert names it but does not close its track.'}${when}`),
    fold);
}

export function renderSpotDetail(root, ctx) {
  const { spot, route, access, speciesById } = ctx;
  const options = orderedOptions(route);
  const o = options.find((x) => x.id === ctx.selected) || defaultOption(route);
  // The line, heights and stops arrive just after the page (src/route-lines.js).
  const waiting = Boolean(o) && !hasLines(route);
  const waitText = (what) => el('div', { class: 'meta' }, ctx.linesFailed ? `No signal to load ${what}.` : `Loading ${what}...`);

  const gate = gateWarning(spot, access, ctx.now || new Date(), ctx.outside);
  // Closing times are said once: in the yellow box when the walk is affected, else here (Lucas, 31 Dec 2026).
  const where = [spot.suburb, gate ? '' : accessLine(spot, access).replace(/\.$/, '')].filter(Boolean).join('. ');
  const head = el('div', { class: 'sd-head' },
    el('button', { type: 'button', class: 'sd-back', 'aria-label': 'Back' }, '\u2039'),
    el('div', { class: 'sd-title' },
      el('h2', {}, spot.name),
      el('div', { class: 'meta' }, where ? `${where}.` : spot.tenure.landManager)));
  head.querySelector('.sd-back').addEventListener('click', () => ctx.onClose?.());
  if (ctx.onToggleSave) {
    const on = !!ctx.isSaved;
    const star = el('button', { type: 'button', class: 'sd-save', 'aria-pressed': String(on), 'aria-label': on ? 'Saved. Tap to remove from saved spots' : 'Save this spot' }, on ? '\u2605' : '\u2606');
    star.addEventListener('click', () => ctx.onToggleSave());
    head.append(star);
  }

  const parts = [head];
  const croc = crocodileWarning(spot);
  if (croc) parts.push(el('div', { class: 'gate-warn', role: 'note', 'data-crocodiles': '' },
    el('div', { class: 'gate-title' }, croc.title),
    el('div', {}, croc.where),
    el('div', {}, `${croc.text} `, el('a', { href: croc.source.url, target: '_blank', rel: 'noopener' }, 'Official advice'), ' and ', el('a', { href: croc.more.url, target: '_blank', rel: 'noopener' }, 'factsheet'))));
  const cautions = cautionsFor(spot);
  const cautionLine = (c) => `${c.where}${c.text ? ` ${c.text}` : ''} `;
  const cautionLink = (c) => (c.source ? el('a', { href: c.source.url, target: '_blank', rel: 'noopener' }, 'Source') : null);
  for (const c of cautions.dangers) parts.push(el('div', { class: 'gate-warn', role: 'note', 'data-caution': c.kind },
    el('div', { class: 'gate-title' }, c.title),
    el('div', {}, cautionLine(c), cautionLink(c))));
  if (gate) parts.push(el('div', { class: `gate-warn ${gate.kind} ${gate.level}`, role: gate.level === 'warn' ? 'alert' : 'note', 'data-gate': gate.kind, 'data-level': gate.level },
    el('div', { class: 'gate-title' }, gate.title),
    el('div', {}, gate.text),
    ctx.outside ? el('div', { class: 'gate-links' },
      ctx.outside.walked && ctx.onShowAfterGate ? afterGateButton(ctx) : null,
      el('a', { href: directionsUrl(ctx.outside.parking), target: '_blank', rel: 'noopener', 'data-outside-parking': '' }, 'Directions to the parking outside the gate')) : null,
    gate.level === 'warn' ? gateBackup(ctx) : null));
  const closed = closureNote(ctx.closure, ctx.tracking ? ctx.tracking.checked : ctx.alertsChecked, true);
  const tracking = ctx.tracking ?? null;
  const stale = tracking?.tracked ? staleAlertsNote(tracking.checked, ctx.today, stateOf(spot).closures.who)
    : access?.npwsPark ? staleAlertsNote(ctx.alertsChecked, ctx.today) : null;
  if (stale) parts.push(stale);
  // Alerts that don't touch this walk, and what the notices leave out, are under Access.
  const aside = [];
  const untracked = untrackedNote(spot, tracking);
  for (const n of [closed, untracked]) if (n) (n.matches('.other') ? aside : parts).push(n);
  // What someone said is wrong here: a lead, dated and unconfirmed.
  if (ctx.reportCard) parts.push(ctx.reportCard);
  // What a person needs to decide and to set off, before any score (Lucas, 31 Dec 2026).
  const park = o?.parking || spot.parking;
  if (options.length) {
    const chips = el('div', { class: 'sd-chips', role: 'group', 'aria-label': 'Route options' });
    for (const x of options) {
      const b = el('button', { type: 'button', 'data-route': x.id, 'aria-pressed': String(x.id === o.id) },
        el('i', { style: `background: ${ROUTE_COLOURS[x.pick]}` }), `${PICK_LABEL[x.pick]}: ${x.label}`);
      b.addEventListener('click', () => ctx.onSelect?.(x.id));
      chips.append(b);
    }
    if (options.length > 1) parts.push(chips); // one route is no choice
    // Keep the chosen chip in view when the row scrolls sideways.
    // Scroll only the row: scrollIntoView also moved the sheet and hid the title.
    requestAnimationFrame(() => { const on = chips.querySelector('[aria-pressed="true"]'); if (on) chips.scrollLeft = on.offsetLeft - chips.offsetLeft - (chips.clientWidth - on.offsetWidth) / 2; });

    const stats = el('div', { class: 'sd-stats' });
    for (const s of routeStats(o)) stats.append(el('div', {}, el('b', {}, s.value), el('span', {}, s.label)));
    parts.push(stats);
    if (waiting && ctx.linesFailed) {
      const again = el('button', { type: 'button', class: 'linkish', 'data-lines-again': '' }, 'Try again');
      again.addEventListener('click', () => ctx.onRetryLines?.());
      parts.push(el('div', { class: 'card sd-note', role: 'status', 'data-lines-failed': '' }, 'The line of this walk could not load, so it is not on the map. ', again));
    }
  }
  const parkAt = parkLine(spot, o, Boolean(gate));
  parts.push(el('p', { class: 'meta sd-park' }, el('b', {}, 'Park at '), `${parkAt.name}.${parkAt.gate}`));
  parts.push(el('div', { class: 'sd-buttons sd-go' },
    el('a', { class: 'btn pri', href: directionsUrl(park), target: '_blank', rel: 'noopener', 'data-directions': '' }, 'Directions'),
    ctx.onLog ? logButton(ctx.onLog) : null,
    ctx.onShare ? shareButton(ctx.onShare) : null));
  // One box for all of these, so the page stays short.
  if (cautions.notes.length) parts.push(el('div', { class: 'gate-warn note', role: 'note', 'data-cautions': '' },
    ...cautions.notes.map((c) => el('div', { 'data-caution': c.kind }, el('b', {}, `${c.title}. `), cautionLine(c), cautionLink(c)))));
  const road = roadInNote(spot);
  if (road) parts.push(el('div', { class: `gate-warn note${road.strong ? '' : ' plain'}`, role: 'note', 'data-road-in': spot.parking.roadIn.level },
    el('div', { class: 'gate-title' }, road.title),
    el('div', {}, `${road.text} `, el('a', { href: road.source.url, target: '_blank', rel: 'noopener' }, 'Source'))));
  const clock = ctx.today ? clockNote(spot, ctx.today) : null;
  if (clock) parts.push(el('div', { class: 'gate-warn note plain', role: 'note', 'data-clock': '' }, el('div', {}, clock)));
  const habitatCheck = (ctx.habitatChecks || []).find((c) => c.id === spot.id);
  const pollution = pollutionView(habitatCheck, o?.id, ctx.waterTests, stateOf(spot));
  // A drive never touches the water, so it only gets the details in the Water section.
  if (pollution?.warning && spot.route.kind !== 'public-road') parts.push(el('div', { class: 'gate-warn note', role: 'note', 'data-pollution': '' },
    el('div', { class: 'gate-title' }, 'Water may be polluted'),
    el('div', {}, pollution.warning)));
  // The night for the colours is the spot's own, as on every list.
  const scores = ctx.scores ? spotScores({ ...ctx.scores, moreList: (items) => speciesChanceList(items, 0, ctx.night, `${items.length} more species`), photosOf: ctx.photosOf, onOpenSpecies: ctx.onOpenSpecies }) : null;
  if (scores) parts.push(scores);
  // What people using the app added: unconfirmed, so kept apart from the checked access data.
  if (ctx.recceCard) parts.push(ctx.recceCard);

  if (options.length) {
    const google = routeMapUrl(o);
    parts.push(el('p', { class: 'sd-summary' }, o.summary), el('div', { class: 'sd-buttons' },
      google ? el('a', { class: 'btn', href: google, target: '_blank', rel: 'noopener', 'data-google-route': '' }, `${o.mode === 'cruise' ? 'Road' : 'Trail'} on Google Maps`) : null,
      el('a', { class: 'btn', href: spot.route.source.url, target: '_blank', rel: 'noopener' }, 'Track info')));
    if (o.accessLeg) parts.push(el('div', { class: `gate-warn note sd-access${o.accessLeg.openRoadM ? ' road' : ''}`, role: 'note', 'data-access-leg': '' }, accessLegLine(o.accessLeg, o.parking)));
    if (o.parking) {
      parts.push(el('div', { class: 'card sd-note' }, `Starts from ${o.parking.name}, not the main spot parking.`));
    }

    const mix = habitatLine(o);
    const bar = el('div', { class: 'sd-mix' });
    for (const m of mix) bar.append(el('i', { style: `width: ${m.pct}%; background: var(--zone-${m.zone})` }));
    const stops = o.stops || [];
    const walk = el('div', { class: 'card sd-section', 'data-section': 'climb', 'data-fold': 'Climb and stops' },
        el('div', { class: 'label' }, stops.length ? 'Climb and stops' : 'Climb and habitat'),
        el('div', { class: 'label sd-sub' }, o.return === 'same-way' ? 'Climb, there and back' : 'Climb'),
        waiting ? el('div', { class: 'profile-wait' }, waitText('the climb')) : profileSvg(o, ROUTE_COLOURS[o.pick]),
        el('div', { class: 'label sd-gap' }, 'Habitat along this route'),
        bar,
        el('div', { class: 'meta' }, mix.map((m) => `${m.label} ${m.pct}%`).join(', ')));
    parts.push(walk);
    const stopsHead = () => el('div', { class: 'label sd-gap' }, 'Stops along this route');
    if (stops.length && waiting) {
      walk.append(stopsHead(), waitText('the stops'));
    } else if (stops.length) {
      const list = el('ol', { class: 'sd-stops' });
      const said = new Map(); // text already shown, so repeat stops stay short
      for (const st of stops) {
        const looks = stopLooks(spot, st, { mode: o.mode, speciesById, places: ctx.stopPlaces, month: ctx.today ? Number(ctx.today.slice(5, 7)) : null });
        const li = el('li', { 'data-stop': String(st.n), 'data-kind': st.kind || 'note', tabindex: '0', role: 'button', 'aria-label': `Show stop ${st.n} on the map: ${st.title}` },
          el('span', { class: `sd-pin k-${st.kind || 'note'}` }, String(st.n)),
          el('div', {},
            el('div', { class: 'name' }, st.title),
            el('div', { class: 'meta' }, said.has(st.text) ? `Same as stop ${said.get(st.text)}.` : st.text),
            ...looks.map((l) => el('div', { class: 'sd-look' }, `${l.label}: `, ...speciesLinks(l.animals))),
            st.source ? stopLink(st.source.url, 'About this place') : null,
            st.walkId ? walkStopExtra(st, ctx) : null,
            // Shown on the chosen stop only, so a long list stays easy to read (styles.css).
            st.at ? stopLink(pinUrl(...st.at), 'Open in Google Maps', 'sd-look sd-stop-google') : null));
        if (!said.has(st.text)) said.set(st.text, st.n);
        const pick = () => { markStop(root, st.n); ctx.onStopTap?.(st.n); };
        li.addEventListener('click', pick);
        li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
        list.append(li);
      }
      walk.append(stopsHead(), ...(stopSummary(stops) ? [el('div', { class: 'sd-stop-sum', 'data-stop-summary': '' }, stopSummary(stops))] : []), el('div', { class: 'meta' }, `Tap a stop to find it on the map. ${stops.some((x) => x.walkId) ? 'Walk stops are walks in this app with parking on or just off this road. ' : ''}Water stops come from mapped creeks, ponds and swamps, rock stops from steep ground on the contour map, bush stops from the habitat map. Nobody has checked for logs or leaves there: look on the night.`), list);
    }
  } else {
    parts.push(el('div', { class: 'card sd-note', 'data-no-route': '' },
      el('div', { class: 'name' }, 'No mapped route yet'),
      el('div', { class: 'meta' }, `${spot.route.name}. ${ctx.noRouteReason || 'This track is not in the mapped track data yet.'} Follow the source below.`),
      el('a', { href: spot.route.source.url, target: '_blank', rel: 'noopener' }, spot.route.source.title)));
  }

  if (ctx.myStopsCard) parts.push(ctx.myStopsCard);

  // How to herp it: the spot's own sourced steps.
  const how = el('ol', { class: 'sd-how' });
  for (const step of spot.howTo) how.append(el('li', {}, step));
  parts.push(el('div', { class: 'card sd-section' }, el('div', { class: 'label' }, 'How to herp it'), how));

  // Species by zone: what the habitat suits, folded inside the section below.
  const zones = el('div', { class: 'sd-zones' });
  for (const z of speciesByZone(spot, speciesById)) {
    const list = el('ul', { class: 'sd-species' });
    for (const s of z.species) {
      list.append(el('li', { class: s.dusk ? 'dusk' : '' },
        el('span', {}, speciesLink(s.id, s.name), s.level ? levelTag(s.level) : null, ' ', sciName(s.id), s.threatened ? el('em', {}, ' threatened, area level only') : null),
        el('span', { class: `lk ${s.likelihood}` }, s.dusk ? `day, ${s.likelihood}` : s.likelihood)));
    }
    zones.append(el('details', { class: 'sd-zone' },
      el('summary', {},
        el('i', { class: 'sw', style: `background: var(--zone-${z.habitat})` }),
        el('span', { class: 'name' }, z.name, z.tidal ? el('em', {}, ' tidal water: frogs keep to fresh soaks') : null),
        el('span', { class: 'meta' }, `${z.night} night${z.dusk ? `, ${z.dusk} day` : ''}`)),
      list));
  }
  // What is on record here all year, apart from today's chances (Lucas, 27 Dec).
  parts.push(foundCard({ spot, record: ctx.localRecord, speciesById, park: ctx.parkSpecies, suited: ctx.suited, zones, photosOf: ctx.photosOf, count: ctx.speciesCount, onOpenSpecies: ctx.onOpenSpecies,
    lately: sightingsCard(ctx.sightings, speciesById, ctx.today, ctx.sightingsChecked, spot.location.lat, spot.location.lng) }));

  // Water beside the chosen route: fresh or tidal, what drains into it, and
  // any published test.
  const water = waterView(habitatCheck, o?.id, ctx.waterTests);
  const ground = el('div', { class: 'card sd-section', 'data-section': 'ground' }, el('div', { class: 'label' }, water ? 'Water and rock' : 'Rock underfoot'));
  parts.push(ground);
  if (water) {
    ground.append(el('div', { 'data-water': water.kind },
      el('div', { class: 'label sd-sub' }, 'Water'),
      el('p', { class: 'sd-water-head' }, water.headline),
      water.frogs ? el('p', { class: 'meta' }, water.frogs) : null,
      el('div', { class: 'sd-zones' },
        ...water.tests.map((t) => el('details', { class: 'sd-zone' },
          el('summary', {}, el('span', { class: 'name' }, `Tested: ${t.creek}`), el('span', { class: 'meta' }, t.result === 'clean' ? 'natural' : 'affected')),
          el('div', { class: 'meta' }, `${t.summary} ${[t.ph ? `pH ${t.ph}` : '', t.conductivity ? `salts ${t.conductivity} µS/cm` : ''].filter(Boolean).join(', ')}`.trim()),
          el('div', { class: 'meta' }, `${t.where}. ${t.when}. `, ...t.sources.map((x) => el('a', { href: x.url, target: '_blank', rel: 'noopener' }, `${x.title} `))))),
        water.creeks.length ? el('details', { class: 'sd-zone' },
          el('summary', {}, el('span', { class: 'name' }, 'What drains into it'), el('span', { class: 'meta' }, 'estimate')),
          el('ul', { class: 'sd-rock-notes' }, ...water.creeks.map((c) => el('li', {}, `${c.name}: ${c.text}`))),
          el('div', { class: 'meta' }, 'Worked out from government creek maps and satellite land cover (ESA WorldCover 2021).')) : null),
pollution ? el('div', { class: 'sd-pollution' },
        el('div', { class: 'label sd-gap' }, 'Pollution'),
        pollution.items.length ? el('ul', { class: 'sd-rock-notes' }, ...pollution.items.map((x) => el('li', {}, `${x.text}. `, el('a', { href: x.url, target: '_blank', rel: 'noopener' }, pollution.link)))) : null,
        el('div', { class: 'meta' }, pollution.note)) : null,
      water.tests.length || water.kind === 'none' ? null : el('p', { class: 'meta' }, 'No published water test found for this creek yet, so how clean it is stays unknown.')));
  }

  // Rock underfoot along the chosen route (or at the spot), from NSW Seamless
  // Geology, with what the research says each rock means for herps.
  const rockBody = el('div', {}, el('div', { class: 'meta' }, 'Loading the rock map...'));
  const rockBox = el('div', { class: 'sd-rock', 'data-rock': 'loading' }, water ? el('div', { class: 'label sd-gap' }, 'Rock underfoot') : null, rockBody);
  ground.append(rockBox);
  const points = o?.path?.length ? o.path : [[spot.location.lat, spot.location.lng]];
  // While the line is on its way the page is about to be drawn again, so wait for it.
  if (!waiting || ctx.linesFailed) loadRock().then((fc) => {
    const mix = rockMix(fc, points);
    rockBox.dataset.rock = mix.length ? 'ready' : 'none';
    if (!mix.length) {
      rockBody.textContent = 'No rock type mapped here.';
      return;
    }
    const rows = mix.map((m) => {
      const r = (ctx.rockTypes || []).find((x) => x.id === m.rock);
      const notes = (r?.herps || []).map((h) => el('li', {}, `${h.text}${h.judgementCall ? ' (judgement call)' : ''}`));
      return el('details', { class: 'sd-zone' },
        el('summary', {},
          el('i', { class: 'sw', style: `background: ${ROCK_COLOURS[m.rock]}` }),
          el('span', { class: 'name' }, r?.name || m.rock),
          el('span', { class: 'meta' }, `${Math.round(m.share * 100)}%`)),
        el('div', { class: 'meta' }, r?.ground || ''),
        notes.length ? el('ul', { class: 'sd-rock-notes' }, ...notes) : el('div', { class: 'meta' }, 'No herp research found tied to this rock type yet.'));
    });
    rockBody.replaceChildren(
      el('div', { class: 'meta' }, points.length > 1 ? 'Share of the route on each rock type.' : 'Rock at the spot.'),
      el('div', { class: 'sd-zones' }, ...rows));
  });

  // Access, parking and hazards.
  const hours = access?.hours?.daylightSaving
    ? `Daylight saving ${access.hours.daylightSaving.open} to ${access.hours.daylightSaving.close}; standard ${access.hours.standard?.open ?? '?'} to ${access.hours.standard?.close ?? '?'}.`
    : 'No closing hours listed.';
  const hazards = el('ul', { class: 'sd-hazards' });
  for (const h of spot.hazards) hazards.append(el('li', {}, h));
  parts.push(el('div', { class: 'card sd-section' },
    el('div', { class: 'label' }, 'Access, parking and hazards'),
    el('div', { class: 'meta' }, `${access?.name ?? spot.accessId}, ${spot.tenure.landManager}.${gate ? '' : ` ${hours}`}`),
    el('div', { class: 'meta' }, `Park: ${spot.parking.name}. ${spot.parking.note ?? ''}`),
    el('div', {}, el('a', { href: pinUrl(park.lat, park.lng), target: '_blank', rel: 'noopener', 'data-google-parking': '' }, 'Parking on Google Maps')),
    gateUnknown(spot) ? el('div', { class: 'meta', 'data-gate-unknown': '' }, gateUnknown(spot)) : null,
    access?.parking?.rule ? el('div', { class: 'meta' }, access.parking.rule) : null,
    ctx.confirmRow || null,
    hazards,
    ...aside,
    ...(access?.sources || []).map((s) => el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title))));

  if (route?.sources) {
    parts.push(el('details', { class: 'meta sd-sources' }, el('summary', {}, 'Map credits'),
      ...route.sources.flatMap((s, i) => [i ? '; ' : '', el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title)])));
  }
  // For whoever wants to add or fix something, so it is out of the way of everyone else.
  if (ctx.editButton) parts.push(ctx.editButton);
  root.replaceChildren(...foldSections(parts, spot.id));
}

// Folded sections (Lucas, 24 Dec): every information card on a spot page is a
// heading that drops down, all closed when a spot opens, with one switch to open
// or close them all. What is open stays open while you switch routes on the same spot.
const openSections = { spot: null, names: new Set(), boxes: [] };

/** Turn each `.card.sd-section` (a label then its content) into a closed dropdown. */
export function foldSections(parts, spotId) {
  if (openSections.spot !== spotId) { openSections.spot = spotId; openSections.names = new Set(); openSections.boxes = []; }
  // A page redrawn right after a tap (a score arriving) beats the toggle event, so read what is open now.
  for (const b of openSections.boxes) openSections.names[b.open ? 'add' : 'delete'](b.dataset.fold);
  const allBtn = el('button', { type: 'button', class: 'sd-open-all', 'data-open-all': '' });
  const folded = [];
  const boxes = [];
  const syncAll = () => {
    const all = boxes.length > 0 && boxes.every((b) => b.open);
    allBtn.textContent = all ? 'Close all sections' : 'Open all sections';
    allBtn.setAttribute('aria-pressed', String(all));
  };
  for (const part of parts) {
    if (!(part instanceof Element) || !part.matches('.card.sd-section') || !part.firstElementChild?.matches('.label')) { folded.push(part); continue; }
    const label = part.firstElementChild.textContent;
    const name = part.dataset.fold ?? label; // stays the same when the heading changes with the route
    const box = el('details', { class: part.className, 'data-fold': name });
    for (const a of part.attributes) if (a.name !== 'class') box.setAttribute(a.name, a.value);
    if (openSections.names.has(name)) box.open = true;
    box.append(el('summary', { class: 'label' }, label, part.dataset.count ? el('b', { class: 'sd-count' }, part.dataset.count) : null), el('div', { class: 'sd-body' }, ...[...part.childNodes].slice(1)));
    box.addEventListener('toggle', () => {
      if (box.open) openSections.names.add(name); else openSections.names.delete(name);
      syncAll();
    });
    if (!boxes.length) folded.push(allBtn);
    boxes.push(box);
    folded.push(box);
  }
  allBtn.addEventListener('click', () => {
    const open = !boxes.every((b) => b.open);
    for (const b of boxes) b.open = open; // each toggle event updates the label
  });
  openSections.boxes = boxes;
  syncAll();
  return folded;
}
