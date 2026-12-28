// Are the pages behind each spot still there? Asks every source page a live
// spot, its route or its access record links to, one a second per site.
// Leaves alone what a site's robots.txt rules out, and any site that refuses.
// Stops after --minutes: pages it did not reach keep what is known and go first next time.
// Usage: node scripts/upkeep/links.mjs <out.json> [--state state.json] [--minutes 50]
import { writeFileSync } from 'node:fs';
import { arg, readIf, read, sleep } from '../scorecard/shared.mjs';
import { sync } from '../records/sync.mjs';
import { allowed, askOrder, classify, collectPages, resting } from './core.mjs';

const UA = 'link checker (GitHub Actions)'; // says what it is, not whose it is
const PAUSE = 1000;
const until = Date.now() + Number(arg('--minutes', '50')) * 60000;
const MAX_BYTES = 200000; // enough for the title

async function ask(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
    let text = '';
    if (/html|text\/plain/.test(res.headers.get('content-type') || '')) {
      const decoder = new TextDecoder();
      for await (const part of res.body) { text += decoder.decode(part, { stream: true }); if (text.length > MAX_BYTES) break; }
    } else await res.body?.cancel();
    return { status: res.status, finalUrl: res.url, text, title: text.match(/<title[^>]*>([^<]*)/i)?.[1]?.trim() };
  } catch (e) {
    return { error: String(e.cause?.code || e.cause?.message || e.message || e) };
  }
}

/** One site, in turn. Two refusals running and the rest of it is left alone too. */
async function site(origin, urls, answers) {
  const robots = await ask(`${origin}/robots.txt`);
  await sleep(PAUSE);
  const rules = robots.status === 200 && !/<html/i.test(robots.text) ? robots.text : '';
  let refusals = 0;
  for (const url of askOrder(urls, known)) {
    if (Date.now() > until) return;
    if (refusals >= 2 || !allowed(rules, url)) { answers[url] = 'refused'; continue; }
    let got = classify(url, await ask(url));
    await sleep(PAUSE);
    if (got === 'gone' || got === 'trouble') { // once more before believing it
      await sleep(PAUSE * 4);
      got = classify(url, await ask(url));
    }
    answers[url] = got;
    refusals = got === 'refused' ? refusals + 1 : 0;
  }
}

sync();
const today = new Date().toISOString().slice(0, 10);
const pages = collectPages({ spots: read('data/spots').spots, routes: read('data/routes').routes, access: read('data/access').access });
const known = readIf(arg('--state', ''), {}).pages || {};
const sites = {};
for (const url of pages.keys()) if (!resting(known[url], today)) (sites[new URL(url).origin] ??= []).push(url);
const answers = {};
await Promise.all(Object.entries(sites).map(([origin, urls]) => site(origin, urls, answers)));
writeFileSync(process.argv[2], `${JSON.stringify({ today, answers })}\n`);
const tally = {};
for (const a of Object.values(answers)) tally[a] = (tally[a] || 0) + 1;
console.log(`${Object.keys(answers).length} of ${pages.size} pages asked:`, tally);
