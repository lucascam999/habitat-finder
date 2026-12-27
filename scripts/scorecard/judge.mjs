#!/usr/bin/env node
// Compare the saved chances with the finds posted since, and write the
// scorecard. Changes no score.
//
//   node scripts/scorecard/judge.mjs --dir <scorecard branch folder>
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { localDate } from '../../src/scoring/live.js';
import { addDays, judge, outings, scorecard, words } from './core.mjs';
import { areaEffort, arg, loadData, read, readIf, savedFiles, walkRows } from './shared.mjs';

/** Days people get to post a find before a date is judged. Judgement call. */
const WAIT = 10;
/** Dates older than this keep the result they have: the sightings file only goes back 90 days. */
const SETTLED = 60;
/** Saved chances are dropped after this, once nothing compares with them. */
const KEEP = 90;

const dir = arg('--dir');
if (!dir) throw new Error('Usage: judge.mjs --dir <folder>');
const today = localDate();
const data = loadData();
const species = new Map(data.species.map((s) => [s.id, s]));
const groupOf = (id) => species.get(id)?.group;
const spots = new Map(data.spots.map((s) => [s.id, s]));
const files = savedFiles(`${dir}/predictions`);
const past = readIf(`${dir}/judged.json`, { days: {} }).days;

const [from, to] = [addDays(today, -SETTLED), addDays(today, -WAIT)];
const outs = outings(read('data/sightings').spots, groupOf).filter((o) => o.date >= from && o.date <= to);
const effort = outs.length && files.length ? await areaEffort(outs, (id) => spots.get(id), addDays(from, -20), today) : undefined;
const fresh = judge(files, outs, { groupOf, effort });
const days = { ...past };
for (const [key, day] of Object.entries(fresh)) { const d = key.split('|')[1]; if (d >= from && d <= to) days[key] = day; }

const inWindow = files.filter((f) => f.day.date <= addDays(to, 1));
const walks = Object.values(days).some((d) => d.outings.length) ? await walkRows(inWindow, days, data.spots, groupOf) : {};
const card = scorecard(days, { groupOf, walks });
const history = readIf(`${dir}/scorecard.json`, { history: [] }).history.filter((h) => h.checked !== today);
const short = Object.fromEntries(Object.entries(card.groups).map(([g, x]) => [g, { finds: x.finds, which: x.which.verdict, when: x.when.verdict, where: x.where.verdict }]));
writeFileSync(`${dir}/judged.json`, `${JSON.stringify({ schemaVersion: 1, days })}\n`);
writeFileSync(`${dir}/scorecard.json`, `${JSON.stringify({ schemaVersion: 1, checked: today, ...card, history: [...history, { checked: today, outings: card.outings, groups: short }] }, null, 1)}\n`);
writeFileSync(`${dir}/README.md`, words(card, {
  name: (id) => species.get(id)?.commonName ?? id,
  title: 'Do the chances come true?',
  intro: `Checked ${today} by .github/workflows/scorecard.yml on main, with no AI. Chances are saved each afternoon, before the finds they are judged on. How to read this: docs/research/scorecard.md on main.`
}));
for (const f of readdirSync(`${dir}/predictions`)) if (f.slice(0, 10) < addDays(today, -KEEP)) rmSync(`${dir}/predictions/${f}`);
console.log(`${files.length} saved days, ${card.outings} outings judged`);
