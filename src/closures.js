// Live park closures: NSW National Parks alerts, fetched by
// scripts/park-alerts.mjs, and other states' (alerts with a `state`), fetched by
// scripts/state-alerts.mjs. Pure functions, tested in Node.
//
// A spot is closed when its park is closed, or when a closed-area alert names
// its track or road in the title. Alerts that only mention it are shown on the
// spot without dropping it: an alert that closes one fire trail elsewhere in
// a big park should not hide every spot in it.
//
// Outside NSW a notice's title is free text ("Planned works and closures for
// ..."), so naming a track there is a warning, never a closed spot. Only a whole
// park being shut takes its spots out.

const ABBR = [[/\brd\b/g, 'road'], [/\bst\b/g, 'street'], [/\bave?\b/g, 'avenue'], [/\btk\b/g, 'track'], [/\bft\b/g, 'fire trail'], [/\bmt\b/g, 'mount'], [/\bck\b/g, 'creek']];

export function norm(s) {
  let t = ` ${String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  for (const [re, w] of ABBR) t = t.replace(re, w);
  return t.replace(/\s+/g, ' ');
}

// Every spot is checked against every notice of its park, so each notice's text is tidied once.
const tidied = new Map();
function tidy(s) {
  if (!tidied.has(s)) tidied.set(s, norm(s));
  return tidied.get(s);
}

// Names that are too generic to match on their own.
const GENERIC = new Set(['track', 'road', 'loop', 'walk', 'creek', 'fire trail', 'trail', 'the']);

/** The spot's state when it isn't NSW, else null. */
export const outsideNsw = (spot) => (spot?.state && spot.state !== 'NSW' ? spot.state : null);

/**
 * Whether closures reach this spot outside NSW, and how fresh they are.
 * @param {Record<string, {checked: string, parks: string[]}>} states  from data/state-alerts.json
 * @returns {{ tracked: boolean, checked: string|null }|null} null for an NSW spot
 */
export function trackingOf(spot, access, states) {
  const state = outsideNsw(spot);
  if (!state) return null;
  const s = states?.[state];
  return { tracked: !!s?.parks?.includes(access?.name), checked: s?.checked ?? null };
}

/** Names a closure notice might use for this spot: its route and its own name. */
export function spotNames(spot, routeNames = []) {
  const names = [spot.route?.name, spot.name?.split(/[,(]/)[0], ...(spot.formerNames || []).map((n) => n.split(/[,(]/)[0]), ...routeNames]
    .filter(Boolean)
    .map((n) => norm(n).trim())
    .filter((n) => n.length >= 6 && !GENERIC.has(n));
  return [...new Set(names)];
}

/**
 * Closure state of one spot.
 * @returns {{ status: 'closed'|'alert'|null, alerts: object[], others: object[], reason: string }}
 * others: the park's other alerts, folded away on the spot page.
 */
export function spotClosure(spot, access, alerts, routeNames = []) {
  const state = outsideNsw(spot);
  const park = state ? access?.name : access?.npwsPark;
  // `spots`: the job matched this alert to walks by map, so it is only theirs.
  const mine = park ? alerts.filter((a) => (a.state ?? null) === state && a.park === park && (!a.spots || a.spots.includes(spot.id))) : [];
  if (!mine.length) return { status: null, alerts: [], others: [], reason: '' };
  const parkShut = mine.find((a) => a.kind === 'park-closed');
  if (parkShut) return { status: 'closed', alerts: [parkShut], others: [], reason: `${park} closed: ${parkShut.title}` };
  // A notice closes a spot only when its title names the spot's track or road
  // and it is not a partial closure. A name only in the body (often a road
  // mentioned for directions or parking) or a partial closure is shown as an
  // alert and the spot stays in. Alerts that name nothing of the spot are
  // left off it, to keep the spot page clean.
  const names = spotNames(spot, routeNames);
  const named = (s) => names.some((n) => tidy(s).includes(` ${n} `));
  const areas = mine.filter((a) => a.kind === 'area-closed');
  const hit = areas.find((a) => !a.state && named(a.title) && !/partial/i.test(a.title));
  // A road shut to cars but open on foot takes a road cruise out, not a walk.
  const cruiseOnly = spot.methods?.length > 0 && spot.methods.every((m) => m === 'road-cruise');
  const noCars = cruiseOnly && areas.find((a) => !a.state && named(a.title) && /\broad\b|\brd\b/i.test(a.title) && /walkers?\b[^.)]*\b(permitted|allowed|welcome)/i.test(a.title));
  const rest = (used) => mine.filter((a) => !used.includes(a));
  if (hit) return { status: 'closed', alerts: [hit], others: rest([hit]), reason: `Closed: ${hit.title}` };
  if (noCars) return { status: 'closed', alerts: [noCars], others: rest([noCars]), reason: `Closed to cars: ${noCars.title}` };
  const near = mine.filter((a) => a.spots || named(`${a.title} ${a.text}`));
  if (near.length) return { status: 'alert', alerts: near, others: rest(near), reason: near.map((a) => a.title).join('; ') };
  // Nothing names the spot: keep the park's alerts folded away on its page,
  // since a track can be named differently in a notice.
  return { status: null, alerts: [], others: mine, reason: '' };
}

/** Map of spot id to closure for every spot with a closure or alert. */
export function closuresFor(spots, access, alerts, routesBySpot = new Map()) {
  const byId = new Map(access.map((a) => [a.id, a]));
  const out = new Map();
  for (const s of spots) {
    const c = spotClosure(s, byId.get(s.accessId), alerts, routesBySpot.get(s.id) || []);
    if (c.status || c.others.length) out.set(s.id, c);
  }
  return out;
}
