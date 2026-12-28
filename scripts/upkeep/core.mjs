// The decisions behind the weekly spot upkeep. Pure functions, no network:
// links.mjs asks the pages, tracks.py measures the walks, report.mjs joins them.

export const GONE_DAYS = 5; // gone on two weekly runs, not one bad afternoon
export const TROUBLE_DAYS = 20; // a site that has been down for three weeks
export const REFUSED_DAYS = 60; // leave a page or site that said no alone this long
export const LIMITS = {
  goneM: 60, // nothing mapped under the walk, beyond what its last full check found
  driveGoneM: 100,
  offM: 150, // the track is still mapped but has shifted away from our line
  shutM: 50, // mapped as closed to walkers, or to cars on a drive
  busyM: 60,
  pinM: 40 // as parkingToRoadM in src/feasibility.js
};
/** Searches built from a spot's position, not pages anyone could take down. */
const NOT_PAGES = /^https?:\/\/(www|api)\.inaturalist\.org\//;

export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/** Every page a live spot leans on: Map url -> sorted spot ids. */
export function collectPages({ spots, routes, access }) {
  const pages = new Map();
  const walk = (x, ids) => {
    if (typeof x === 'string') {
      if (!/^https?:\/\//.test(x) || NOT_PAGES.test(x)) return;
      const url = x.split('#')[0];
      if (!pages.has(url)) pages.set(url, new Set());
      for (const id of ids) pages.get(url).add(id);
    } else if (x && typeof x === 'object') for (const v of Object.values(x)) walk(v, ids);
  };
  for (const s of spots) walk(s, [s.id]);
  const live = new Set(spots.map((s) => s.id));
  for (const r of routes) if (live.has(r.id)) walk(r, [r.id]);
  for (const a of access) {
    const ids = spots.filter((s) => s.accessId === a.id).map((s) => s.id);
    if (ids.length) walk(a, ids);
  }
  return new Map([...pages].map(([url, ids]) => [url, [...ids].sort()]));
}

/** May we ask for this path? Reads the rules a site's robots.txt gives every robot. */
export function allowed(robots, url) {
  const rules = [];
  let agents = [];
  let inRules = false;
  for (const raw of (robots || '').split(/\r?\n/)) {
    const m = raw.replace(/#.*/, '').match(/^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === 'user-agent') {
      if (inRules) { agents = []; inRules = false; }
      agents.push(m[2]);
    } else {
      inRules = true;
      if (agents.includes('*') && m[2]) rules.push({ allow: key === 'allow', path: m[2] });
    }
  }
  const { pathname, search } = new URL(url);
  const hits = rules.filter((r) => new RegExp(`^${r.path.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$(?!$)/g, '\\$')}`).test(pathname + search));
  hits.sort((a, b) => b.path.length - a.path.length || b.allow - a.allow); // the longest rule wins
  return hits[0]?.allow ?? true;
}

/** One answer from a page, in one word: ok, gone, refused or trouble. */
export function classify(url, { status, finalUrl, title, error }) {
  if (error) return /ENOTFOUND/.test(error) ? 'gone' : 'trouble';
  if (status === 404 || status === 410) return 'gone';
  if ([401, 403, 405, 406, 407, 429, 451].includes(status)) return 'refused';
  if (status < 200 || status >= 300) return 'trouble';
  if (/just a moment|access denied|attention required|are you a robot/i.test(title || '')) return 'refused';
  if (/page not found|not found|page (doesn.t|does not) exist|^\W*404\b|page unavailable/i.test(title || '')) return 'gone';
  // Sent to the site's front page instead: the page itself has been taken down.
  const deep = (u) => new URL(u).pathname.replace(/\/+$/, '') !== '' || new URL(u).search !== '';
  if (finalUrl && deep(url) && !deep(finalUrl)) return 'gone';
  return 'ok';
}

/** Should this run leave a page alone because it lately said no? */
export const resting = (was, today) => was?.is === 'refused' && daysBetween(was.asked, today) < REFUSED_DAYS;

/** The order to ask in, for a run that may not get through them all: failed last time, then never asked, then asked longest ago. */
export const askOrder = (urls, known) => {
  const at = (u) => (['gone', 'trouble'].includes(known[u]?.is) ? '0' : known[u]?.asked ?? '1');
  return [...urls].sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : a < b ? -1 : 1));
};

/**
 * What is known of each page after a run. `since` is when its present state began.
 * @param {object} was     url -> { is, since, asked, ok }
 * @param {object} answers url -> 'ok' | 'gone' | 'refused' | 'trouble', only the pages asked
 */
export function rememberPages(was, answers, pages, today) {
  const asked = Object.values(answers);
  const bad = asked.filter((a) => a === 'gone' || a === 'trouble').length;
  // Half the web does not vanish in a week: that is our connection, or this script.
  if (asked.length >= 20 && bad > asked.length * 0.3) throw new Error(`${bad} of ${asked.length} pages failed, so nothing was saved`);
  const out = {};
  for (const url of [...pages.keys()].sort()) {
    const old = was[url];
    const is = answers[url];
    if (!is) { if (old) out[url] = old; continue; }
    out[url] = { is, since: old?.is === is ? old.since : today, asked: today };
    const ok = is === 'ok' ? today : old?.ok;
    if (ok) out[url].ok = ok;
  }
  return out;
}

export function pageFlags(known, pages, today, settled = []) {
  const skip = new Set(settled.filter((s) => s.url).map((s) => s.url));
  return [...pages].flatMap(([url, spots]) => {
    const k = known[url];
    if (!k || skip.has(url)) return [];
    const days = daysBetween(k.since, today);
    if (k.is === 'gone' && days >= GONE_DAYS) return [{ issue: 'page-gone', url, spots, since: k.since }];
    if (k.is === 'trouble' && days >= TROUBLE_DAYS) return [{ issue: 'site-down', url, spots, since: k.since }];
    return [];
  });
}

/** The first measurement of each line as it is now drawn, to notice a later shift. */
export function rememberTracks(was, measured, today) {
  const out = {};
  for (const s of measured) {
    out[s.id] = {};
    for (const o of s.options) {
      const old = was[s.id]?.[o.id];
      out[s.id][o.id] = old?.sig === o.sig ? old : { sig: o.sig, goneM: o.goneM, offM: o.offM, set: today };
    }
  }
  return out;
}

/**
 * What changed under each walk and drive since it was last checked in full.
 * @param {Array} measured     from tracks.py
 * @param {Map}   checks       spot id -> its data/feasibility.json record
 * @param {object} first       rememberTracks()
 */
export function trackFlags(measured, checks, first, settled = []) {
  const flags = [];
  for (const s of measured) {
    const check = checks.get(s.id);
    if (!check) continue; // taken out since
    const add = (issue, option, m, at) => {
      const done = settled.find((x) => x.spot === s.id && x.issue === issue && (x.option || null) === (option || null));
      if (done && m <= done.m + 50) return;
      flags.push({ issue, spot: s.id, ...(option && { option }), m, ...(at && { at }) });
    };
    if (s.pinM > LIMITS.pinM && s.pinM > check.parkingToRoadM + 20) add('parking', null, s.pinM);
    for (const o of s.options) {
      const known = check.options.find((x) => x.id === o.id);
      if (known?.sig !== o.sig) continue; // redrawn since, and check.py has passed the new line
      const start = first[s.id]?.[o.id] ?? o;
      const drive = o.mode === 'cruise';
      const gone = drive ? (o.goneM >= LIMITS.driveGoneM) : o.goneM - known.unmappedM >= LIMITS.goneM;
      if (gone) add('track-gone', o.id, o.goneM - (known.unmappedM || 0), o.goneAt);
      else if (o.offM - start.offM >= LIMITS.offM) add('track-moved', o.id, o.offM - start.offM);
      if (o.shutM >= LIMITS.shutM) add('track-shut', o.id, o.shutM, o.shutAt);
      if (!drive && o.busyM - known.busyM - (known.accessBusyM || 0) >= LIMITS.busyM) add('busy-road', o.id, o.busyM);
    }
  }
  const spots = new Set(flags.map((f) => f.spot)).size;
  if (measured.length >= 20 && spots > measured.length * 0.15) throw new Error(`${spots} of ${measured.length} spots flagged at once: the map or tracks.py is wrong, so nothing was saved`);
  return flags;
}

const WORDS = {
  'track-gone': (f, drive) => `${f.m} m of the ${drive ? 'road' : 'track'} is no longer on the map`,
  'track-moved': (f, drive) => `${f.m} m of the ${drive ? 'road' : 'track'} has shifted on the map, away from our line`,
  'track-shut': (f, drive) => `${f.m} m is now mapped as closed to ${drive ? 'cars' : 'walkers'}`,
  'busy-road': (f) => `${f.m} m now runs along a main road`,
  parking: (f) => `the parking pin is now ${f.m} m from any mapped road or car park`
};
const link = ([lat, lng]) => `[map](https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng})`;

/** The report, in plain words. */
export function report({ today, map, tracks, pages, known, pageSpots, spots }) {
  const name = new Map(spots.map((s) => [s.id, s.name]));
  const modes = new Map(tracks.modes);
  const who = (ids) => `${ids.slice(0, 5).map((id) => `${name.get(id) || id} (\`${id}\`)`).join(', ')}${ids.length > 5 ? ` and ${ids.length - 5} more` : ''}`;
  const states = Object.values(known);
  const count = (is) => states.filter((k) => k.is === is).length;
  const waiting = [...pageSpots.keys()].filter((u) => ['gone', 'trouble'].includes(known[u]?.is) && !pages.some((p) => p.url === u));
  const lines = [
    '# Spot upkeep', '',
    `Checked ${today}. ${tracks.measured} spots against OpenStreetMap (Overture Maps ${map}), and ${states.length} source pages.`,
    'Nothing here changes the app. Each line is something to look at, not proof that a spot is closed.', '',
    `## Tracks to look at: ${tracks.flags.length}`, '',
    ...tracks.flags.map((f) => `- **${name.get(f.spot) || f.spot}** (\`${f.spot}\`${f.option ? `, ${f.option}` : ''}): ${WORDS[f.issue](f, modes.get(`${f.spot} ${f.option}`) === 'cruise')}.${f.at ? ` ${link(f.at)}` : ''}`),
    '', `## Source pages gone: ${pages.length}`, '',
    ...pages.map((p) => `- <${p.url}> ${p.issue === 'page-gone' ? 'is gone' : 'has not loaded'} since ${p.since}. Used by ${who(p.spots)}.`)
  ];
  if (waiting.length) lines.push('', `## Failed lately, asked again next week: ${waiting.length}`, '', ...waiting.map((u) => `- <${u}>`));
  lines.push('', '## Can\'t be checked', '', `${count('refused')} pages are on sites that refuse automated visits. They are left alone, so nobody has checked that they are still there.`);
  return `${lines.join('\n')}\n`;
}
