#!/usr/bin/env node
// Are sightings still coming in? Run at the end of every light check
// (.github/workflows/new-sightings.yml), whether it worked or not. One open
// issue at a time, mentioning the owner so GitHub emails it, closed again when
// sightings are fresh. A single missed run is not worth an email: the next one
// catches up by itself.
import { readFileSync, readdirSync } from 'node:fs';
import { unread } from './sightings-turn.mjs';

export const LIGHT_HOURS = 8;
export const DAILY_DAYS = 2;
/** Spots with no sightings yet that are too many to be the last day's additions (judgement call). */
export const UNREAD_SHARE = 0.1;
const LABEL = 'sightings-stale';

/** What is wrong, in plain words. Empty when all is well. */
export function troubles({ checkedAt, daily, now, spots = 0, missing = 0 }) {
  const out = [];
  const hours = checkedAt ? (now - Date.parse(checkedAt)) / 3600000 : Infinity;
  if (hours > LIGHT_HOURS) out.push(checkedAt ? `The 2-hourly check for new sightings has not worked for ${Math.floor(hours)} hours.` : 'The 2-hourly check for new sightings has never worked.');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date(now));
  const days = Math.round((Date.parse(today) - Date.parse(daily)) / 86400000);
  if (days >= DAILY_DAYS) out.push(`The daily sightings refresh last worked ${days} days ago (${daily}).`);
  if (missing > spots * UNREAD_SHARE) out.push(`${missing} of ${spots} spots have never had their sightings read, so neither check looks at them. The daily refresh reads those first.`);
  return out;
}

async function main() {
  const { GH_TOKEN, OWNER, GITHUB_REPOSITORY: repo } = process.env;
  const api = async (path, method = 'GET', body = undefined) => {
    const res = await fetch(`https://api.github.com/repos/${repo}/${path}`, { method, headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: 'application/vnd.github+json' }, body: body && JSON.stringify(body) });
    if (res.status === 404 && method === 'GET') return null;
    if (!res.ok) throw new Error(`GitHub ${method} ${path}: HTTP ${res.status}`);
    return res.json();
  };
  // The API, not the raw file: that can be 5 minutes behind.
  const file = await api('contents/new-sightings.json?ref=sightings');
  const checkedAt = file ? JSON.parse(Buffer.from(file.content, 'base64')).checkedAt : null;
  const feed = JSON.parse(readFileSync(new URL('../data/sightings.json', import.meta.url), 'utf8'));
  const spots = readdirSync(new URL('../records/spots', import.meta.url)).filter((f) => !f.startsWith('_')).map((f) => ({ id: f.replace(/\.json$/, '') }));
  const bad = troubles({ checkedAt, daily: feed.checked, now: Date.now(), spots: spots.length, missing: unread(spots, feed.spots).length });
  const [open] = await api(`issues?labels=${LABEL}&state=open`);
  if (bad.length && !open) {
    await api('issues', 'POST', { title: 'Sightings have stopped updating', labels: [LABEL], body: `@${OWNER}\n\n${bad.map((b) => `- ${b}`).join('\n')}\n\nRuns: https://github.com/${repo}/actions. This closes by itself once sightings are fresh again.` });
  } else if (!bad.length && open) await api(`issues/${open.number}`, 'PATCH', { state: 'closed' });
  console.log(bad.length ? bad.join(' ') : 'Sightings are fresh.');
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
