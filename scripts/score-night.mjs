#!/usr/bin/env node
// Score spots for a night from the command line, with live weather and
// records. Also fills in the predicted targets for walk logs that lack them.
//
//   node scripts/score-night.mjs [YYYY-MM-DD] [spot-id ...]
//   node scripts/score-night.mjs --backfill-logs

import { readFileSync, writeFileSync } from 'node:fs';
import { scoreSpotLive, localDate } from '../src/scoring/live.js';
import { toTen } from '../src/scoring/model.js';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
const data = {
  species: read('species').species,
  spots: read('spots').spots
};
const groupModels = new Map(read('scoring-model').groups.map((g) => [g.id, g]));
const profiles = new Map(read('activity-profiles').profiles.map((p) => [p.id, p]));
const MODEL_VERSION = 'v2-2026-12-19';

const pct = (p) => `${Math.round(p * 100)}%`;

async function scoreOne(spot, date, hours = 2) {
  return scoreSpotLive({ spot, data, groupModels, profiles, date, hours });
}

async function backfill() {
  const path = new URL('../data/walk-logs.json', import.meta.url);
  const file = JSON.parse(readFileSync(path));
  for (const log of file.logs) {
    if (log.targets.length) continue;
    const spot = data.spots.find((s) => s.id === log.spotId);
    const r = await scoreOne(spot, log.date, log.hours);
    log.targets = Object.values(r.groups).flatMap((g) => g.species.map((s) => ({
      speciesId: s.speciesId,
      group: g.id,
      presence: s.presence,
      p2: s.p2,
      exposure: Math.round(s.season * s.weather * 1000) / 1000
    })));
    log.modelVersion = MODEL_VERSION;
    console.log(`${log.id}: night ${pct(r.today)} (${toTen(r.today)}/10), ${log.targets.length} targets`);
  }
  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--backfill-logs') return backfill();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(args[0] ?? '') ? args.shift() : localDate();
  const spots = args.length ? data.spots.filter((s) => args.includes(s.id)) : data.spots;
  for (const spot of spots) {
    const r = await scoreOne(spot, date);
    console.log(`\n${spot.name} on ${date}: night ${pct(r.today)} (best day ${pct(r.bestDay)}), expected ${r.expected.toFixed(1)} species${r.vetoes.length ? `, VETO: ${r.vetoes.map((v) => v.label).join(', ')}` : ''}`);
    for (const g of Object.values(r.groups)) {
      const c = g.conditions;
      console.log(`  ${g.label}: ${pct(g.today)} of ${pct(g.bestDay)}${c ? `  [activity ${c.activity.toFixed(2)}, detection ${c.detection.toFixed(2)}]` : ''}`);
      if (c) console.log(`    ${c.factors.map((f) => `${f.key} ${f.value ?? '?'} x${f.multiplier}`).join(', ')}`);
      for (const s of g.species) console.log(`    ${s.speciesId}: ${pct(s.today)} (presence ${s.presence} ${s.presenceBasis}, p2 ${s.p2}, season ${s.season}, weather ${s.weather})`);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
