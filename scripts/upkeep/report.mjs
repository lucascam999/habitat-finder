// Joins a week's track and page checks into the report on the `upkeep` branch.
// Usage: node scripts/upkeep/report.mjs --tracks tracks.json --links links.json --dir <folder>
import { writeFileSync } from 'node:fs';
import { arg, read, readIf } from '../scorecard/shared.mjs';
import { sync } from '../records/sync.mjs';
import { collectPages, pageFlags, rememberPages, rememberTracks, report, trackFlags } from './core.mjs';

sync();
const dir = arg('--dir');
const was = readIf(`${dir}/state.json`, { pages: {}, tracks: {} });
const settled = read('scripts/upkeep/settled').settled;
const { map, spots: measured } = readIf(arg('--tracks'), null);
const { today, answers } = readIf(arg('--links'), null);
const spots = read('data/spots').spots;
const pageSpots = collectPages({ spots, routes: read('data/routes').routes, access: read('data/access').access });
const checks = new Map(read('data/feasibility').checks.map((c) => [c.id, c]));

const known = rememberPages(was.pages, answers, pageSpots, today);
const first = rememberTracks(was.tracks, measured, today);
const flags = trackFlags(measured, checks, first, settled);
const pages = pageFlags(known, pageSpots, today, settled);
const modes = measured.flatMap((s) => s.options.map((o) => [`${s.id} ${o.id}`, o.mode]));
writeFileSync(`${dir}/state.json`, `${JSON.stringify({ checked: today, map, pages: known, tracks: first }, null, 1)}\n`);
writeFileSync(`${dir}/flags.json`, `${JSON.stringify({ checked: today, map, tracks: flags, pages }, null, 1)}\n`);
writeFileSync(`${dir}/README.md`, report({ today, map, tracks: { flags, modes, measured: measured.length }, pages, known, pageSpots, spots }));
console.log(`${flags.length} tracks and ${pages.length} pages to look at`);
