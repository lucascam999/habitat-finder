#!/usr/bin/env node
// Closures and alerts for spots outside NSW, read on a schedule by GitHub
// Actions (.github/workflows/park-alerts.yml). NSW has its own script,
// park-alerts.mjs, which this one borrows its page reading from.
// Usage: node scripts/state-alerts.mjs [--state VIC|QLD|SA|ACT] [--out data/state-alerts.json]
//
// VIC  Parks Victoria's list of parks with changed conditions (one page), CC BY 4.0.
//      Planned burns and road closures are not read: VicEmergency's terms bar
//      reusing its feed, and VicTraffic has no open one.
// QLD  Queensland Parks' alerts list, then the page of each alert in our parks;
//      and QLDTraffic's district reports for state roads closed to all traffic.
// SA   The parks service's closures and alerts page, then the page of each notice
//      for our parks. Council, forest and road closures are not read.
// ACT  The parks site refuses automated visits, so reserve closures are NOT
//      tracked and the app says so. Two ACT Government open maps are read:
//      trail disruptions and prescribed burns, matched to each walk's line.
//
// Parks are found from the access records (name and land manager), so a new spot
// needs nothing added here. The file lists the parks each source covers: the app
// says "not tracked" for a spot whose park is not on it.
// A state that can't be read keeps its last alerts and their date, and the job
// fails once that is more than a day old. The app warns after 3 days.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sync } from './records/sync.mjs';
import { daysBetween, get, plain, robotsAllow, sleep, slug } from './park-alerts.mjs';
import { norm } from '../src/closures.js';

export const VIC_LIST = 'https://www.parks.vic.gov.au/coc-listing';
export const QLD_LIST = 'https://parks.qld.gov.au/park-alerts';
export const SA_LIST = 'https://www.parks.sa.gov.au/know-before-you-go/closures-and-alerts';
const QLD_ROADS = 'https://data.qldtraffic.qld.gov.au/htmlreports/district-';
const QLD_DISTRICTS = ['South_Coast', 'Metropolitan', 'North_Coast', 'Darling_Downs', 'Wide_Bay-Burnett', 'Fitzroy', 'Mackay-Whitsunday', 'Northern', 'Far_North', 'Central_West', 'North_West', 'South_West'];
const QLD_LOCALITIES = 'https://spatial-gis.information.qld.gov.au/arcgis/rest/services/Boundaries/AdministrativeBoundaries/MapServer/2/query';
const ACT_MAPS = 'https://services1.arcgis.com/E5n4f1VY84i0xSjy/ArcGIS/rest/services';
const TEXT_MAX = 8000;

/** A park's name for comparing: no brackets, punctuation or case. */
export const parkKey = (name) => norm(String(name).replace(/\([^)]*\)/g, ' ')).trim();

// Facilities that make no difference to a night walk, and fire bans, which NSW
// leaves out too: every park has one most of summer and they never stop a walk.
const FACILITY = /\b(toilets?|bbqs?|cafe|coffee|camp ?(ground|site|ing)?s?|booking|jetty|jetties|boat|mooring|permit|drones?|centre|shelter|bus|water available|tap water)\b/i;
const MATTERS = /\b(tracks?|roads?|walks?|walking|trails?|circuits?|bushfire|flood\w*|shoot\w*|park (is )?closed)\b/i;
const FIRE_BAN = /fire (ban|prohibition)/i;
const keep = (title) => !FIRE_BAN.test(title) && (!FACILITY.test(title) || MATTERS.test(title));
const CLOSES = /clos|no access|not accessible|partial(ly)? open/i;
const REOPENS = /re-?open(s|ed|ing)?\b/i;

/** Alerts with ids that stay the same from run to run; an exact repeat is dropped. */
function numbered(alerts) {
  const seen = new Set();
  const said = new Set();
  const out = [];
  for (const a of alerts) {
    const same = `${a.park}|${a.title}|${a.text}`;
    if (said.has(same)) continue;
    said.add(same);
    const base = slug(`${a.state}-${a.park}-${a.title}`);
    let id = base;
    for (let n = 2; seen.has(id); n++) id = `${base}-${n}`;
    seen.add(id);
    out.push({ id, ...a });
  }
  return out;
}

// ---- Victoria ----

/** Every notice on the changed conditions page: [{ park, title, text }]. */
export function parseVic(html) {
  const out = [];
  for (const block of html.split(/<li class="item search__content item--coc"/).slice(1)) {
    const park = plain((block.match(/<h4>([\s\S]*?)<\/h4>/) || [])[1] || '');
    if (!park) continue;
    for (const part of block.split(/class="change-of-conditions__title-text">/).slice(1)) {
      const title = plain(part.split('</span>')[0]).replace(/[.:\s]+$/, '');
      const body = (part.match(/<div class="change-of-conditions__content">([\s\S]*)/) || [])[1] || '';
      if (title) out.push({ park, title, text: plain(body.split(/<h3 class="change-of-conditions__title/)[0]) });
    }
  }
  return out;
}

/** park-closed only when the title says the whole park is shut. */
export function vicKind(park, title, text = '') {
  const t = ` ${parkKey(title)} `;
  const whole = new RegExp(`^ (the )?(${parkKey(park)}|park) (is |remains |temporarily )*(closed|closure) `);
  if (whole.test(t) && !/\bpart(s|ial|ially|ly)?\b/i.test(title)) return 'park-closed';
  if (REOPENS.test(title)) return 'other';
  return CLOSES.test(`${title} ${text}`) && !/remain open to visitors/i.test(text) ? 'area-closed' : 'other';
}

export function vicAlerts(html, names, checked) {
  const byKey = new Map(names.map((n) => [parkKey(n), n]));
  return parseVic(html).filter((n) => byKey.has(parkKey(n.park)) && keep(n.title)).map((n) => {
    const kind = vicKind(n.park, n.title, n.text);
    return {
      state: 'VIC', park: byKey.get(parkKey(n.park)), kind,
      category: kind === 'other' ? 'Notice' : 'Closure', title: n.title, text: n.text.slice(0, TEXT_MAX),
      source: { url: `${VIC_LIST}#${n.park.replace(/\([^)]*\)/g, '').trim().replace(/\s+/g, '-')}`, title: `Parks Victoria changed conditions: ${n.park}`, checked }
    };
  });
}

/**
 * Our Victorian parks the notices can reach: the name matches the park page the
 * access record cites, or a park on the notices page. A misspelt name matches
 * neither, so it shows as not tracked, never as "no alerts".
 */
export function vicParks(access, noticed = []) {
  const flat = (s) => parkKey(s).replace(/ /g, '');
  const known = new Set(noticed.map(flat));
  const page = (a) => a.sources.some((s) => flat(s.url.match(/^https:\/\/www\.parks\.vic\.gov\.au\/places-to-see\/parks\/([a-z0-9-]+)/)?.[1] ?? '-') === flat(a.name));
  return [...new Set(access.filter((a) => /Parks Victoria/i.test(a.landManager) && (known.has(flat(a.name)) || page(a))).map((a) => a.name))];
}

async function readVic({ access, checked }) {
  await obeyRobots('https://www.parks.vic.gov.au', ['/coc-listing']);
  const html = await get(VIC_LIST);
  const noticed = [...new Set(parseVic(html).map((n) => n.park))];
  if (noticed.length < 10) throw new Error('the changed conditions page lists fewer than 10 parks: its layout may have changed');
  const parks = vicParks(access, noticed);
  return { parks, alerts: vicAlerts(html, parks, checked) };
}

// ---- Queensland ----

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "22-29 Dec 2026", "5 Jan to 2 Apr 2027" or "10 Dec 2023 to 1 Jan 2027" as [from, to], or null. */
export function qldDates(words) {
  const ends = plain(words).split(/\s*(?:-|\bto\b)\s*/).map((s) => s.match(/^(\d{1,2})(?:\s+([a-z]{3})[a-z]*)?(?:\s+(\d{4}))?$/i));
  if (ends.some((m) => !m) || ends.length > 2) return null;
  const last = ends.at(-1);
  const iso = ends.map((m) => {
    const month = MONTHS.indexOf((m[2] ?? last[2] ?? '').toLowerCase());
    const year = m[3] ?? last[3];
    return month < 0 || !year ? null : `${year}-${String(month + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  });
  return iso.includes(null) ? null : [iso[0], iso.at(-1)];
}

/** Every alert on the list, once: [{ number, title, dates, updated, parks }]. */
export function parseQldList(html) {
  const out = new Map();
  for (const row of html.split(/<dt data-id="/).slice(1)) {
    const link = row.match(/<h4><a href="[^"]*\/park-alerts\/(\d+)">([\s\S]*?)<\/a>/);
    if (!link || out.has(link[1])) continue;
    out.set(link[1], {
      number: link[1],
      title: plain(link[2]).replace(/[.:\s]+$/, ''),
      updated: plain(row.split('</dt>')[0].replace(/^[^>]*>/, '')),
      dates: qldDates((row.match(/Applies:<\/dt>\s*<dd>([\s\S]*?)<\/dd>/) || [])[1] || ''),
      parks: [...((row.match(/<ul class="parks">([\s\S]*?)<\/ul>/) || [])[1] || '').matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => plain(m[1]))
    });
  }
  return [...out.values()];
}

/**
 * A notice without its lists of what is still open. Those start at a heading
 * ("OPEN Areas:") and run over any smaller headings and lists under it, until
 * a heading about closures or an ordinary sentence.
 */
export function withoutOpen(html) {
  let open = false;
  return html.replace(/<(p|h[2-6]|ul|ol)\b[^>]*>([\s\S]*?)<\/\1>/gi, (all, tag, inner) => {
    if (/^[uo]l$/i.test(tag)) return open ? ' ' : all;
    const words = plain(inner);
    const heading = !/^p$/i.test(tag) || words.endsWith(':') || !plain(inner.replace(/<(strong|b)\b[^>]*>[\s\S]*?<\/\1>/gi, ' '));
    if (!heading || /clos/i.test(words)) open = false;
    else if (/\bopen\b/i.test(words)) open = true;
    return open ? ' ' : all;
  });
}

/** One alert's own page: whether the whole park is shut, and its words without the list of what is still open. */
export function parseQldAlert(html) {
  const status = plain((html.match(/<p class="status[^"]*">([\s\S]*?)<\/p>/) || [])[1] || '');
  const from = html.indexOf('<p class="introduction">');
  const to = html.indexOf('<div id="parks-map"', from);
  if (from < 0 || to < 0) return null;
  const body = withoutOpen(html.slice(from, to));
  return { whole: /entire park is closed/i.test(status), closes: /clos/i.test(status), text: plain(body).slice(0, TEXT_MAX) };
}

/** Rows of a QLDTraffic district report for roads shut to everyone. */
export function parseQldRoads(html) {
  return [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((c) => plain(c[1])))
    .filter((c) => c.length === 10 && /closed to all traffic/i.test(c[5]))
    .map((c) => ({ road: c[1], place: c[2], extra: c[4], reason: c[6], updated: c[7], number: c[9] }));
}

/** The date in a report's "as at 1:00am 28 December 2026", YYYY-MM-DD. */
export function qldReportDate(html) {
  const m = html.match(/as at [\d:apm. ]*?(\d{1,2} [A-Z][a-z]+ \d{4})/);
  return m ? qldDates(m[1])?.[0] ?? null : null;
}

/** Spots whose drive, parking or cruise names this road. Common street names are told apart by distance later. */
export function spotsOnRoad(road, spots) {
  const names = road.split('/').map((r) => norm(r).trim()).filter((r) => r.split(' ').length > 1);
  return spots.filter((s) => {
    const said = norm([s.name, s.route?.name, s.parking?.name, s.parking?.note, s.parking?.roadIn?.note].filter(Boolean).join(' . '));
    return names.some((n) => said.includes(` ${n} `));
  });
}

async function qldPlace(place) {
  const locality = place.split(/[/(]/)[0].trim().toUpperCase().replace(/'/g, "''");
  const q = new URLSearchParams({ where: `UPPER(locality)='${locality}'`, returnExtentOnly: 'true', outSR: '4326', f: 'json' });
  const e = (await get(`${QLD_LOCALITIES}?${q}`, 'json')).extent;
  return Number.isFinite(e?.xmin) ? { lat: (e.ymin + e.ymax) / 2, lng: (e.xmin + e.xmax) / 2 } : null;
}

async function readQld({ access, spots, checked, before }) {
  const ours = access.filter((a) => /Queensland Parks/i.test(a.landManager) && a.sources.some((s) => /^https:\/\/parks\.qld\.gov\.au\/parks\//.test(s.url)));
  const names = [...new Set(ours.map((a) => a.name))];
  const list = parseQldList(await get(QLD_LIST));
  if (list.length < 30) throw new Error(`the alerts list has only ${list.length} alerts: its layout may have changed`);
  const alerts = [];
  for (const row of list) {
    const dated = row.dates;
    if (!keep(row.title) || (dated && (dated[0] > checked || dated[1] < checked))) continue;
    const hit = names.filter((n) => row.parks.some((p) => ` ${parkKey(p)} `.includes(` ${parkKey(n)} `)));
    if (!hit.length) continue;
    const url = `${QLD_LIST}/${row.number}`;
    // An alert's own page is read once, then only when the list says it changed.
    const known = before.find((a) => a.source.url === url && a.published === row.updated && a.text);
    let page = known ? { whole: known.kind === 'park-closed', closes: known.kind !== 'other', text: known.text } : null;
    if (!page) {
      try { page = parseQldAlert(await get(url, 'text', 1)); } catch (err) { console.warn(`alert ${row.number}: ${err.message}`); }
      await sleep(1000);
    }
    for (const park of hit) {
      const itself = row.parks.some((p) => parkKey(p).startsWith(parkKey(park)));
      const kind = page?.whole && itself ? 'park-closed' : page?.closes || page?.whole || (!page && CLOSES.test(row.title)) ? 'area-closed' : 'other';
      alerts.push({
        state: 'QLD', park, kind, category: kind === 'other' ? 'Notice' : 'Closure', title: row.title, text: page?.text ?? '', published: row.updated,
        source: { url, title: `Queensland Parks alert ${row.number}: ${row.title}`, checked }
      });
    }
  }
  alerts.push(...await qldRoads(spots, access, checked));
  return { parks: names, alerts };
}

const kmBetween = (a, b) => Math.hypot((a.lat - b.lat) * 111.2, (a.lng - b.lng) * 111.2 * Math.cos((a.lat * Math.PI) / 180));

async function qldRoads(spots, access, checked) {
  const out = [];
  for (const district of QLD_DISTRICTS) {
    const url = `${QLD_ROADS}${district}.html`;
    const html = await get(url);
    const asAt = qldReportDate(html);
    if (!asAt || daysBetween(asAt, checked) > 1) throw new Error(`${url} is from ${asAt ?? 'an unknown date'}`);
    for (const r of parseQldRoads(html)) {
      const named = spotsOnRoad(r.road, spots);
      if (!named.length) continue;
      const at = await qldPlace(r.place);
      const near = named.filter((s) => !at || kmBetween(at, s.parking) < 25);
      const byPark = Map.groupBy(near, (s) => access.find((a) => a.id === s.accessId)?.name ?? s.accessId);
      for (const [park, on] of byPark) {
        out.push({
          state: 'QLD', park, spots: on.map((s) => s.id).sort(), kind: 'area-closed', category: 'Road closed',
          title: `${r.road}, ${r.place.split(' (')[0]}`, text: [r.reason, r.extra].filter(Boolean).join('. '), published: r.updated,
          source: { url: 'https://qldtraffic.qld.gov.au/', title: `QLDTraffic event ${r.number}: ${r.road} closed to all traffic`, checked }
        });
      }
    }
    await sleep(500);
  }
  return out;
}

// ---- South Australia ----

// The site breaks long words with hidden hyphens and joins short ones with hidden spaces.
const saPlain = (html) => plain(html.replace(/&shy;|&#173;|\u00ad|\u200b/g, '')).replace(/\u00a0/g, ' ').trim();

/** Every notice on the closures and alerts page: [{ park, reason, text, url }]. One notice can name several parks. */
export function parseSaList(html) {
  return html.split(/<p class="font-bold">/).slice(1).map((block) => {
    const links = [...block.matchAll(/<a\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
    const details = links.find((l) => /^\s*Details/.test(l[2]));
    const reason = links.find((l) => l[1].includes('park-closure-descriptions'));
    if (!details) return null;
    const body = block.slice(block.indexOf('</p>') + 4, details.index).replace(reason?.[0] ?? '', '');
    return { park: saPlain(block.split('</p>')[0]), reason: reason ? saPlain(reason[2]) : 'Notice', text: saPlain(body), url: details[1] };
  }).filter((n) => n?.park);
}

/** A notice's own page: its heading, date and words. */
export function parseSaNotice(html) {
  const main = html.slice(html.indexOf('<h1')).split('</main>')[0];
  const title = saPlain((main.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] ?? '');
  const published = saPlain(main).match(/Published: (\d{1,2} [A-Z][a-z]+ \d{4})/)?.[1];
  const text = saPlain(main.split(/<div class="c-text/).slice(1).join('<div class="c-text')).replace(/^[^>]*>\s*/, '');
  return { title, published, text };
}

/** park-closed only when the whole park is shut day and night with no end date. A closure on set dates or hours is a warning. */
export function saKind(park, text) {
  const t = plain(text);
  const start = parkKey(t).startsWith(`${parkKey(park)} is `);
  if (start && /^[^.]*\bis (currently |temporarily )?closed\b[^.]*until further notice/i.test(t) && !/\bpart(s|ial|ially|ly)?\b/i.test(t.split('.')[0])) return 'park-closed';
  return /\bclos(ed|ure|es)\b|no access/i.test(t) ? 'area-closed' : 'other';
}

async function readSa({ access, checked }) {
  await obeyRobots('https://www.parks.sa.gov.au', ['/know-before-you-go/closures-and-alerts']);
  const list = parseSaList(await get(SA_LIST));
  if (list.length < 5) throw new Error(`the closures page has only ${list.length} notices: its layout may have changed`);
  const ours = access.filter((a) => /National Parks and Wildlife Service SA/i.test(a.landManager) && a.sources.some((s) => /^https:\/\/www\.parks\.sa\.gov\.au\/parks\//.test(s.url)));
  const names = [...new Set(ours.map((a) => a.name))];
  const alerts = [];
  for (const n of list) {
    const hit = names.filter((p) => ` ${parkKey(n.park)} `.includes(` ${parkKey(p)} `));
    if (!hit.length) continue;
    let page = null;
    try { page = parseSaNotice(await get(n.url, 'text', 1)); } catch (err) { console.warn(`${n.url}: ${err.message}`); }
    await sleep(1000);
    const title = page?.title || `${n.reason}: ${n.park}`;
    const text = page?.text || n.text;
    if (!keep(title) && !MATTERS.test(n.text)) continue;
    for (const park of hit) {
      const kind = saKind(park, n.text);
      alerts.push({
        state: 'SA', park, kind, category: kind === 'other' ? 'Notice' : 'Closure', title, text: text.slice(0, TEXT_MAX), ...(page?.published && { published: page.published }),
        source: { url: n.url, title: `National Parks and Wildlife Service SA: ${title}`, checked }
      });
    }
  }
  return { parks: names, alerts };
}

// ---- ACT ----

/** Metres from a point to the nearest part of a line, both as [lat, lng]. */
export function metresToLine([lat, lng], line) {
  const kx = 111200 * Math.cos((lat * Math.PI) / 180);
  const xy = line.map(([a, b]) => [(b - lng) * kx, (a - lat) * 111200]);
  let best = Infinity;
  for (let i = 0; i < xy.length; i++) {
    const [x1, y1] = xy[i];
    const [x2, y2] = xy[i + 1] ?? xy[i];
    const len = (x2 - x1) ** 2 + (y2 - y1) ** 2;
    const t = len ? Math.max(0, Math.min(1, -(x1 * (x2 - x1) + y1 * (y2 - y1)) / len)) : 0;
    best = Math.min(best, Math.hypot(x1 + t * (x2 - x1), y1 + t * (y2 - y1)));
  }
  return best;
}

export function inRing([lat, lng], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ay, ax] = ring[i];
    const [by, bx] = ring[j];
    if ((ay > lat) !== (by > lat) && lng < ((bx - ax) * (lat - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/** Points along a route's options no more than 50 m apart. */
export function alongRoute(route) {
  const pts = [];
  for (const o of route?.options ?? []) {
    o.path.forEach(([lat, lng], i) => {
      const next = o.path[i + 1];
      pts.push([lat, lng]);
      if (!next) return;
      const n = Math.ceil(kmBetween({ lat, lng }, { lat: next[0], lng: next[1] }) * 20);
      for (let k = 1; k < n; k++) pts.push([lat + ((next[0] - lat) * k) / n, lng + ((next[1] - lng) * k) / n]);
    });
  }
  return pts;
}

/** Spots whose line comes within `metres` of a map shape (paths or rings of [lng, lat]). */
export function spotsNear(geometry, spots, routes, metres) {
  const flip = (l) => l.map(([x, y]) => [y, x]);
  const lines = (geometry?.paths ?? geometry?.rings ?? []).map(flip);
  return spots.filter((s) => alongRoute(routes.get(s.id)).some((p) => lines.some((l) => (geometry.rings && inRing(p, l)) || metresToLine(p, l) <= metres)));
}

const day = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });

export function actAlerts({ trails, burns }, { spots, routes, access, checked }) {
  const out = [];
  const add = (near, alert) => {
    for (const [park, on] of Map.groupBy(near, (s) => access.find((a) => a.id === s.accessId)?.name ?? s.accessId)) {
      out.push({ state: 'ACT', park, spots: on.map((s) => s.id).sort(), ...alert });
    }
  };
  for (const { attributes: a, geometry } of trails) {
    if ((a.START_DATE && day(a.START_DATE) > checked) || (a.END_DATE && day(a.END_DATE) < checked)) continue;
    const text = plain(a.GENERAL_REMARKS ?? '');
    const kind = CLOSES.test(text) ? 'area-closed' : 'other';
    add(spotsNear(geometry, spots, routes, 40), {
      kind, category: kind === 'other' ? 'Trail works' : 'Trail closed', title: plain(a.DISRUPTION_TYPE ?? '') || 'Trail disruption', text: text.slice(0, TEXT_MAX),
      source: { url: `${ACT_MAPS}/Scheduled_Trail_Disruptions/FeatureServer/0`, title: 'ACT Government: scheduled trail disruptions map', checked }
    });
  }
  for (const { attributes: a, geometry } of burns) {
    const now = /^(in progress|patrol)$/i.test(a.BURN_STATUS ?? '');
    if (!now && !/^scheduled$/i.test(a.BURN_STATUS ?? '')) continue;
    add(spotsNear(geometry, spots, routes, 300), {
      kind: 'other', category: 'Planned burn', title: `${plain(a.BURN_NAME ?? '')}${now ? ', under way' : ', scheduled'}`,
      text: `${Math.max(1, Math.round(a.PLANNED_BURN_AREA ?? 0))} ha within 300 m of this walk. The map does not say which tracks are shut for it.`,
      source: { url: `${ACT_MAPS}/PCS_FMU_Prescribed_Burns/FeatureServer/0`, title: 'ACT Government: prescribed burns map', checked }
    });
  }
  return out;
}

async function readAct({ access, spots, routes, checked }) {
  const features = async (layer) => {
    const json = await get(`${ACT_MAPS}/${layer}/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=json`, 'json');
    if (!Array.isArray(json?.features) || json.exceededTransferLimit) throw new Error(`${layer}: no full list of features`);
    return json.features;
  };
  const trails = await features('Scheduled_Trail_Disruptions');
  const burns = await features('PCS_FMU_Prescribed_Burns');
  return { parks: [], alerts: actAlerts({ trails, burns }, { spots, routes, access, checked }) };
}

// ---- The job ----

async function obeyRobots(origin, paths) {
  const robots = await get(`${origin}/robots.txt`);
  for (const p of paths) if (!robotsAllow(robots, p)) throw new Error(`${origin}/robots.txt bars ${p}`);
}

const READERS = { VIC: readVic, QLD: readQld, SA: readSa, ACT: readAct };
const FAIL_DAYS = 1;

/** One state's part of the file, or its last good part when it can't be read. */
export async function readState(state, reader, input, old) {
  const before = (old?.alerts ?? []).filter((a) => a.state === state);
  try {
    const { parks, alerts } = await reader({ ...input, before });
    return { state, info: { checked: input.checked, parks: parks.sort() }, alerts: numbered(alerts), error: null };
  } catch (err) {
    return { state, info: old?.states?.[state] ?? null, alerts: before, error: err.message };
  }
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const outPath = opt('--out', 'data/state-alerts.json');
  sync();
  const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
  let old = null;
  try { old = json(outPath); } catch { /* first run */ }
  const spots = json('data/spots.json').spots;
  const access = json('data/access.json').access;
  const routes = new Map(json('data/routes.json').routes.map((r) => [r.id, r]));
  const checked = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
  const only = opt('--state');
  const got = await Promise.all(Object.entries(READERS).map(([state, reader]) => {
    if (only && only !== state) return { state, info: old?.states?.[state] ?? null, alerts: (old?.alerts ?? []).filter((a) => a.state === state), error: null };
    const mine = spots.filter((s) => s.state === state);
    const used = new Set(mine.map((s) => s.accessId));
    return readState(state, reader, { spots: mine, access: access.filter((a) => used.has(a.id)), routes, checked }, old);
  }));
  const file = {
    schemaVersion: 1,
    states: Object.fromEntries(got.filter((g) => g.info).map((g) => [g.state, g.info])),
    alerts: got.flatMap((g) => g.alerts)
  };
  const text = `${JSON.stringify(file, null, 2)}\n`;
  if (!old || JSON.stringify(old) !== JSON.stringify(file)) writeFileSync(outPath, text);
  let failed = false;
  for (const g of got) {
    for (const a of g.alerts) console.log(`${g.state} | ${a.kind} | ${a.park} | ${a.category}: ${a.title}${a.spots ? ` | ${a.spots.join(', ')}` : ''} | ${a.text.slice(0, 140)}`);
    console.log(`${g.state}: ${g.alerts.length} alerts, ${g.info?.parks.length ?? 0} parks covered, read ${g.info?.checked ?? 'never'}.`);
    if (!g.error) continue;
    console.log(`::warning::${g.state} closures could not be read, keeping the last ones: ${g.error}`);
    if (!g.info || daysBetween(g.info.checked, checked) > FAIL_DAYS) failed = true;
  }
  if (failed) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
