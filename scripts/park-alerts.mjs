#!/usr/bin/env node
// Fetch live NSW National Parks alerts and keep the closures that touch our
// parks (access.npwsPark). Runs on a schedule in GitHub Actions
// (.github/workflows/park-alerts.yml) because the sources have no browser CORS.
// Usage: node scripts/park-alerts.mjs [--source parks|rss] [--in file] [--out data/park-alerts.json]
//
// Source "parks" (default, since 26 Dec 2026): each park's page on the parks
// website names its alerts in a data-alerts-url attribute, which points at the
// same alerts API the website itself reads. One page and one API call per park,
// a second apart.
// Source "rss": https://www.nationalparks.nsw.gov.au/api/rssfeed/get, the old
// GeoRSS feed. It stopped updating on 20 October 2026, so it is kept only as a
// fallback and its own build date is used as the data date.
// The file records dataAsOf, the date of the newest data the source vouches
// for. The job fails when that is more than STALE_DAYS old, so a source that
// stops updating is noticed instead of shown as fresh.
// Alerts are (c) State of NSW (DCCEEW), CC BY 4.0.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sync } from './records/sync.mjs';

export const FEED_URL = 'https://www.nationalparks.nsw.gov.au/api/rssfeed/get';
export const ALERTS_PAGE = 'https://www.nationalparks.nsw.gov.au/alerts/alerts-list';
export const SITE = 'https://www.nationalparks.nsw.gov.au';
export const STALE_DAYS = 3;
const UA = 'park alerts reader (GitHub Actions)';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: '...' };

export function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n === 0xa0 ? ' ' : n === 0x2013 || n === 0x2014 ? '-' : String.fromCodePoint(n);
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? unwrap(m[1]) : '';
};
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'gi'))].map((m) => unwrap(m[1]));
const unwrap = (s) => {
  const c = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return c ? c[1] : s;
};

/** HTML to plain text, keeping list items and paragraphs as sentences. */
export function plain(html) {
  return decode(html.replace(/<\s*(br|\/p|\/li|\/div)[^>]*>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function kindOf(category) {
  if (/closed park/i.test(category)) return 'park-closed';
  if (/closed area|closed road|closed track|closure/i.test(category)) return 'area-closed';
  return 'other';
}

// Information worth showing that does not close anything. Fire bans are left
// out: every park has one most of summer and they never stop a walk.
const KEEP_OTHER = /fire|flood|storm|hazard|danger/i;
const DROP_OTHER = /fire ban/i;
// Polluted water or ground is worth knowing whatever type the alert is filed under (Lucas, 27 Dec 2026).
const POLLUTION = /pollut|contaminat|water quality|sewage|asbestos|alga(e|l)|\bpfas\b/i;
const keepOther = (category, title) => POLLUTION.test(title) || (KEEP_OTHER.test(category) && !DROP_OTHER.test(category));

export const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '') || 'alert';

/**
 * Parse the feed. Returns alert records for the named parks only.
 * @param {string} xml  the RSS text
 * @param {Set<string>} parks  park names to keep (exact feed titles)
 * @param {string} checked  YYYY-MM-DD
 */
export function parseFeed(xml, parks, checked) {
  const out = [];
  const seen = new Set();
  for (const item of xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || []) {
    const park = plain(tag(item, 'title'));
    if (!parks.has(park)) continue;
    const cats = tags(item, 'category').map(plain).filter(Boolean);
    const link = plain(tag(item, 'link')) || ALERTS_PAGE;
    const published = plain(tag(item, 'pubDate'));
    // The description is HTML, often entity-encoded twice.
    let html = tag(item, 'description');
    for (let i = 0; i < 2 && /&lt;|&amp;lt;/.test(html); i++) html = decode(html);
    // Each alert starts with "<strong>Category: title</strong>". Other bold
    // text inside an alert's body stays part of that body.
    const sections = [];
    const parts = html.split(/<strong[^>]*>/i);
    let lead = plain(parts[0]);
    for (const p of parts.slice(1)) {
      const [headHtml, ...rest] = p.split(/<\/strong>/i);
      const head = plain(headHtml);
      const body = plain(rest.join(' '));
      const m = head.match(/^([^:]{3,40}):\s*(.*)$/);
      const isHead = m && (cats.some((c) => c.toLowerCase() === m[1].trim().toLowerCase()) || kindOf(m[1]) !== 'other');
      if (isHead) sections.push({ category: m[1].trim(), title: m[2], body });
      else if (sections.length) sections.at(-1).body = `${sections.at(-1).body} ${head} ${body}`.trim();
      else lead = `${lead} ${head} ${body}`.trim();
    }
    if (!sections.length && lead) sections.push({ category: cats[0] || 'Alert', title: '', body: lead });
    sections.forEach((sec, i) => {
      const category = sec.category;
      const title = sec.title.replace(/[.:\s]+$/, '').trim() || category;
      const kind = kindOf(category);
      if (kind === 'other' && !keepOther(category, title)) return;
      let id = slug(`${park}-${title}`);
      for (let n = 2; seen.has(id); n++) id = `${slug(`${park}-${title}`)}-${n}`;
      seen.add(id);
      out.push({
        id, park, category, kind, title,
        text: sec.body.slice(0, 8000),
        ...(published ? { published } : {}),
        source: { url: /^https?:\/\//.test(link) ? link.replace(/^http:/, 'https:') : ALERTS_PAGE, title: `NSW National Parks alerts: ${park}`, checked }
      });
    });
  }
  return out;
}


/** Pages filed under another name than the park's own: the old address leads here (checked 27 and 28 Dec 2026). */
const PAGE_NAMES = {
  'Sherwood Nature Reserve': 'sherwood-national-park',
  'The Rock Nature Reserve': 'the-rock-nature-reserve-kengal-aboriginal-place'
};

/** Park name to the slug of its page on the parks website, from the sitemap. */
export function parkPages(sitemapXml, parks) {
  const n = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const slugs = new Map([...sitemapXml.matchAll(/<loc>https:\/\/www\.nationalparks\.nsw\.gov\.au\/visit-a-park\/parks\/([a-z0-9-]+)<\/loc>/g)].map((m) => [n(m[1]), m[1]]));
  return new Map([...parks].map((p) => [p, slugs.get(n(PAGE_NAMES[p] ?? p)) ?? null]));
}

/**
 * What a park page says about its alerts: the alerts API address
 * (data-alerts-url, the same statewide list for every park) and the park's
 * own location id (data-location-id), which the alerts are filed under.
 */
export function pageInfo(html) {
  const url = html.match(/data-alerts-url="(https:\/\/[^"]+)"/);
  const loc = html.match(/data-location-id="([^"]+)"/);
  return { alertsUrl: url ? decode(url[1]) : null, locationId: loc ? normId(loc[1]) : null };
}

export const normId = (id) => String(id ?? '').toLowerCase().replace(/[{}\s]/g, '');

/** Category word for an API alert type, in the old feed's terms. */
export function kindOfType(type, title = '') {
  if (/closed park|park closed|park closure/i.test(type) || /^park closed/i.test(title)) return 'park-closed';
  if (/clos/i.test(type)) return 'area-closed';
  return 'other';
}

/**
 * Alerts for one park from the statewide alerts API answer
 * ({ Alerts: [{ AlertId, Type, Title, Description, AlertStatus, Locations: [{ ContentDataFeedItemId }], ... }],
 *    AlertsMeta: { LocationAlerts: [{ ContentDataFeedItemId, ParentId, AlertIds }] } }).
 * An alert belongs to the park when one of its locations is the park or sits
 * inside it (a campground, track or road, through ParentId).
 * Upcoming alerts are left out until they start.
 */
export function parseApi(json, park, locationId, pageUrl, checked) {
  const parent = new Map();
  const listed = new Map();
  for (const l of json?.AlertsMeta?.LocationAlerts ?? []) {
    const id = normId(l.ContentDataFeedItemId);
    if (l.ParentId) parent.set(id, normId(l.ParentId));
    for (const a of l.AlertIds ?? []) {
      if (!listed.has(String(a))) listed.set(String(a), []);
      listed.get(String(a)).push(id);
    }
  }
  const inPark = (id) => {
    for (let x = normId(id), n = 0; x && n < 20; x = parent.get(x), n++) if (x === locationId) return true;
    return false;
  };
  const out = [];
  const seen = new Set();
  for (const a of json?.Alerts ?? []) {
    if (a.AlertStatus === 'Upcoming') continue;
    const locs = [...(a.Locations ?? []).map((l) => l.ContentDataFeedItemId), ...(listed.get(String(a.AlertId)) ?? [])];
    if (!locs.some(inPark)) continue;
    const category = plain(String(a.Type ?? 'Alert'));
    // The API title only names the reason ("Closure due to rockfall risk"); the
    // place is in LocationDetail. Put both in the title, which is what the app
    // matches a spot's track against, and mark a "some parts of" closure as
    // partial so it shows as an alert rather than closing the spot.
    const where = whereOf(a.LocationDetail);
    const reason = plain(String(a.Title ?? '')).replace(/[.:\s]+$/, '') || category;
    const title = where.names.length
      ? `${reason}: ${where.names.join(', ')}${where.all ? '' : ` (partial${where.only ? `: ${where.only}` : ''})`}`
      : reason;
    const parkWide = where.all && where.names.some((n) => n.toLowerCase() === park.toLowerCase());
    const kind = parkWide && /clos/i.test(category) ? 'park-closed' : kindOfType(category, reason);
    if (kind === 'other' && !keepOther(category, reason)) continue;
    let id = slug(`${park}-${title}`);
    for (let k = 2; seen.has(id); k++) id = `${slug(`${park}-${title}`)}-${k}`;
    seen.add(id);
    const text = [a.LocationDetail, a.AlertTimeText, a.Description].filter(Boolean).map((x) => plain(unmark(String(x)))).join(' ').slice(0, 8000);
    const published = a.LastReviewedDate || a.FirstPublishDate;
    out.push({
      id, park, category, kind, title, text,
      ...(published ? { published: String(published) } : {}),
      source: { url: pageUrl, title: `NSW National Parks alerts: ${park}`, checked }
    });
  }
  return out;
}

/** Markdown links and bold to plain text. */
export const unmark = (s) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*/g, '');

/**
 * Where an alert applies, from its LocationDetail
 * ("**Where:** Some parts of [Name](/url) (see on map). Only applies to: X (see map).").
 */
export function whereOf(detail) {
  const d = String(detail ?? '');
  const head = d.split(/Only applies to:/i)[0];
  const names = [...head.matchAll(/\[([^\]]+)\]\([^)]*\)/g)].map((m) => plain(m[1]).trim()).filter(Boolean);
  const only = plain(unmark((d.match(/Only applies to:\s*([\s\S]*?)(?:\*\*|$)/i) || [])[1] || '')).replace(/\(see (on )?map\)/gi, '').replace(/[.\s]+$/, '').trim();
  return { all: /\ball parts of\b/i.test(head) && !/\bsome parts of\b/i.test(head), names, only };
}

/** Newest date (YYYY-MM-DD, Sydney) in an RSS feed: its lastBuildDate or newest pubDate. */
export function feedDate(xml) {
  const dates = [...xml.matchAll(/<(?:lastBuildDate|pubDate)>([^<]+)</gi)].map((m) => Date.parse(m[1])).filter(Number.isFinite);
  if (!dates.length) return null;
  return new Date(Math.max(...dates)).toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
}

export function daysBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function get(url, type = 'text', tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA, accept: type === 'json' ? 'application/json' : 'text/html,application/xml' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return type === 'json' ? await res.json() : await res.text();
    } catch (err) {
      last = err;
      if (i < tries - 1) await sleep(3000 * (i + 1));
    }
  }
  throw new Error(`${url}: ${last?.message}`);
}

/** robots.txt says nothing that bars this path for every crawler. */
export function robotsAllow(robots, path) {
  let applies = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^(user-agent|disallow)\s*:\s*(.*)$/i);
    if (!m) continue;
    if (/user-agent/i.test(m[1])) applies = m[2].trim() === '*';
    else if (applies && m[2] && path.startsWith(m[2].trim())) return false;
  }
  return true;
}

// One page per park (for its location id, a second apart) and ONE call to the
// statewide alerts list, which every park page points at.
async function fromParkPages(parks, checked) {
  const pages = parkPages(await get(`${SITE}/sitemap.xml`), parks);
  const failed = [];
  const missing = [];
  const info = [];
  const apis = new Set();
  for (const [park, slugName] of pages) {
    // A name with no page on the parks website (a typo, or land National Parks
    // does not manage) is reported, but does not stop the other parks.
    if (!slugName) { missing.push(park); continue; }
    try {
      const pageUrl = `${SITE}/visit-a-park/parks/${slugName}/local-alerts`;
      const { alertsUrl, locationId } = pageInfo(await get(pageUrl));
      if (!alertsUrl || !locationId) throw new Error('page has no data-alerts-url or data-location-id');
      apis.add(alertsUrl);
      info.push({ park, pageUrl, alertsUrl, locationId });
    } catch (err) {
      failed.push(`${park}: ${err.message}`);
    }
    await sleep(1000);
  }
  const answers = new Map();
  for (const api of apis) {
    try {
      const { origin, pathname } = new URL(api);
      let robots = '';
      try { robots = await get(`${origin}/robots.txt`); } catch { /* no robots.txt: nothing is barred */ }
      if (!robotsAllow(robots, pathname)) throw new Error(`${origin}/robots.txt bars ${pathname}`);
      const json = await get(api, 'json');
      if (!Array.isArray(json?.Alerts)) throw new Error('answer has no Alerts list');
      answers.set(api, json);
    } catch (err) {
      failed.push(`${api}: ${err.message}`);
    }
    await sleep(1000);
  }
  const alerts = info.filter((i) => answers.has(i.alertsUrl))
    .flatMap((i) => parseApi(answers.get(i.alertsUrl), i.park, i.locationId, i.pageUrl, checked));
  return { alerts, failed, missing, read: info.filter((i) => answers.has(i.alertsUrl)).map((i) => i.park) };
}

/** What was read, plus the last known alerts of every park that was not, under the earlier date. */
export function withLast({ alerts, read }, old) {
  const got = new Set(read);
  return { alerts: [...alerts, ...old.alerts.filter((a) => !got.has(a.park))], dataAsOf: old.dataAsOf ?? old.checked };
}

async function main() {
  sync();
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const outPath = opt('--out', 'data/park-alerts.json');
  const source = opt('--source', 'parks');
  const access = JSON.parse(readFileSync('data/access.json', 'utf8')).access;
  const parks = new Set(access.map((a) => a.npwsPark).filter(Boolean));
  const checked = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
  let alerts;
  let dataAsOf;
  let partial = false;
  if (source === 'parks') {
    const got = await fromParkPages(parks, checked);
    for (const f of got.failed) console.error(`failed: ${f}`);
    for (const m of got.missing) console.warn(`not tracked: ${m} has no page on the parks website; fix its npwsPark in records/access`);
    alerts = got.alerts;
    dataAsOf = checked;
    // A park that could not be read keeps its last alerts, so no closure is
    // dropped silently, and the data date stays put until every park reads again.
    if (got.failed.length) {
      let old = null;
      try { old = JSON.parse(readFileSync(outPath, 'utf8')); } catch { /* first run */ }
      if (!old || !got.read.length) {
        console.error('Nothing could be read, or there is no earlier file to fall back on: nothing written.');
        process.exit(1);
      }
      console.error(`${got.failed.length} of ${parks.size} parks could not be read: keeping their last alerts.`);
      ({ alerts, dataAsOf } = withLast(got, old));
      partial = true;
    }
  } else {
    let xml = '';
    if (opt('--in')) xml = readFileSync(opt('--in'), 'utf8');
    else {
      // The feed sometimes drops the connection mid-file (beyondtracks notes), so retry.
      for (let i = 0; i < 4; i++) {
        try {
          xml = await get(FEED_URL);
          if (/<\/rss>\s*$/i.test(xml)) break;
          throw new Error('truncated feed');
        } catch (err) {
          console.warn(`feed try ${i + 1}: ${err.message}`);
          xml = '';
          await sleep(5000 * (i + 1));
        }
      }
    }
    // Keep the last good file rather than claim "no closures" on a failed fetch.
    if (!/<item[\s>]/i.test(xml)) {
      console.error('No feed items: keeping the previous file.');
      process.exit(1);
    }
    alerts = parseFeed(xml, parks, checked);
    dataAsOf = feedDate(xml) ?? checked;
  }
  const file = { schemaVersion: 1, checked, dataAsOf, source, alerts };
  for (const a of alerts) console.log(`${a.kind} | ${a.park} | ${a.category} | ${a.title} | ${a.text.slice(0, 160)}`);

  // Unchanged (same alerts, same day): leave the file so nothing is committed.
  // The checked date still moves once a day, so the app can show freshness.
  let unchanged = false;
  try {
    unchanged = JSON.stringify(JSON.parse(readFileSync(outPath, 'utf8'))) === JSON.stringify(file);
  } catch { /* first run */ }
  if (!unchanged) writeFileSync(outPath, JSON.stringify(file, null, 2) + '\n');
  console.log(`${alerts.length} alerts for ${parks.size} parks from ${source}, data as of ${dataAsOf}${unchanged ? ', unchanged' : ''}.`);
  // Fail loudly when the source has stopped updating: the app shows the real
  // date and a warning, and the failed job emails the repository owner.
  if (partial) process.exit(1);
  const age = daysBetween(dataAsOf, checked);
  if (age > STALE_DAYS) {
    console.error(`STALE: the newest alert data is from ${dataAsOf}, ${age} days old.`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
