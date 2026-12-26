#!/usr/bin/env node
// Fetch live NSW National Parks alerts and keep the closures that touch our
// parks (access.npwsPark). Runs on a schedule in GitHub Actions
// (.github/workflows/park-alerts.yml) because the feed has no browser CORS.
// Usage: node scripts/park-alerts.mjs [--in feed.xml] [--out data/park-alerts.json]
//
// Feed: https://www.nationalparks.nsw.gov.au/api/rssfeed/get (GeoRSS, one item
// per park, alerts as "<strong>Category: title</strong> text" sections).
// Alerts are (c) State of NSW (DCCEEW), CC BY 4.0.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sync } from './records/sync.mjs';

sync();

export const FEED_URL = 'https://www.nationalparks.nsw.gov.au/api/rssfeed/get';
export const ALERTS_PAGE = 'https://www.nationalparks.nsw.gov.au/alerts/alerts-list';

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

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '') || 'alert';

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
      if (kind === 'other' && (!KEEP_OTHER.test(category) || DROP_OTHER.test(category))) return;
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

async function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const outPath = opt('--out', 'data/park-alerts.json');
  const access = JSON.parse(readFileSync('data/access.json', 'utf8')).access;
  const parks = new Set(access.map((a) => a.npwsPark).filter(Boolean));
  let xml = '';
  if (opt('--in')) xml = readFileSync(opt('--in'), 'utf8');
  else {
    // The feed sometimes drops the connection mid-file (beyondtracks notes), so retry.
    for (let i = 0; i < 4; i++) {
      try {
        const res = await fetch(FEED_URL, { headers: { 'user-agent': 'habitat-finder park alerts (GitHub Actions)' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        xml = await res.text();
        if (/<\/rss>\s*$/i.test(xml)) break;
        throw new Error('truncated feed');
      } catch (err) {
        console.warn(`feed try ${i + 1}: ${err.message}`);
        xml = '';
        await new Promise((r) => setTimeout(r, 5000 * (i + 1)));
      }
    }
  }
  // Keep the last good file rather than claim "no closures" on a failed fetch.
  if (!/<item[\s>]/i.test(xml)) {
    console.error('No feed items: keeping the previous file.');
    process.exit(1);
  }
  const checked = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
  const alerts = parseFeed(xml, parks, checked);
  const file = { schemaVersion: 1, checked, alerts };
  for (const a of alerts) console.log(`${a.kind} | ${a.park} | ${a.category} | ${a.title} | ${a.text.slice(0, 160)}`);

  // Unchanged (same alerts, same day): leave the file so nothing is committed.
  // The checked date still moves once a day, so the app can show freshness.
  try {
    const old = JSON.parse(readFileSync(outPath, 'utf8'));
    if (JSON.stringify(old) === JSON.stringify(file)) {
      console.log(`${alerts.length} alerts, unchanged.`);
      return;
    }
  } catch { /* first run */ }
  writeFileSync(outPath, JSON.stringify(file, null, 2) + '\n');
  console.log(`${alerts.length} alerts for ${parks.size} parks written to ${outPath}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
