// Live park closures (NSW National Parks alerts, fetched by
// scripts/park-alerts.mjs). Pure functions, tested in Node.
//
// A spot is closed when its park is closed, or when a closed-area alert names
// its track or road. Other alerts in its park are shown on the spot but do not
// drop it: an alert that closes one fire trail elsewhere in a big park should
// not hide every spot in it.

const ABBR = [[/\brd\b/g, 'road'], [/\bst\b/g, 'street'], [/\bave?\b/g, 'avenue'], [/\btk\b/g, 'track'], [/\bft\b/g, 'fire trail'], [/\bmt\b/g, 'mount'], [/\bck\b/g, 'creek']];

export function norm(s) {
  let t = ` ${String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  for (const [re, w] of ABBR) t = t.replace(re, w);
  return t.replace(/\s+/g, ' ');
}

// Names that are too generic to match on their own.
const GENERIC = new Set(['track', 'road', 'loop', 'walk', 'creek', 'fire trail', 'trail', 'the']);

/** Names a closure notice might use for this spot: its route and its own name. */
export function spotNames(spot, routeNames = []) {
  const names = [spot.route?.name, spot.name?.split(/[,(]/)[0], ...routeNames]
    .filter(Boolean)
    .map((n) => norm(n).trim())
    .filter((n) => n.length >= 6 && !GENERIC.has(n));
  return [...new Set(names)];
}

/**
 * Closure state of one spot.
 * @returns {{ status: 'closed'|'alert'|null, alerts: object[], reason: string }}
 */
export function spotClosure(spot, access, alerts, routeNames = []) {
  const park = access?.npwsPark;
  const mine = park ? alerts.filter((a) => a.park === park) : [];
  if (!mine.length) return { status: null, alerts: [], reason: '' };
  const parkShut = mine.find((a) => a.kind === 'park-closed');
  if (parkShut) return { status: 'closed', alerts: [parkShut], reason: `${park} closed: ${parkShut.title}` };
  const names = spotNames(spot, routeNames);
  const hit = mine.find((a) => a.kind === 'area-closed' && names.some((n) => norm(`${a.title} ${a.text}`).includes(` ${n} `)));
  if (hit) return { status: 'closed', alerts: [hit], reason: `Closed: ${hit.title}` };
  return { status: 'alert', alerts: mine, reason: `${mine.length} park alert${mine.length === 1 ? '' : 's'} in ${park}` };
}

/** Map of spot id to closure for every spot with a closure or alert. */
export function closuresFor(spots, access, alerts, routesBySpot = new Map()) {
  const byId = new Map(access.map((a) => [a.id, a]));
  const out = new Map();
  for (const s of spots) {
    const c = spotClosure(s, byId.get(s.accessId), alerts, routesBySpot.get(s.id) || []);
    if (c.status) out.set(s.id, c);
  }
  return out;
}
