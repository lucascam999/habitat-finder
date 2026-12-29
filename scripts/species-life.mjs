// Which headings of "How it lives" need rewording, because the facts behind
// them in data/species-profiles.json have changed since.
//   node scripts/species-life.mjs             list them, old wording and new facts
//   node scripts/species-life.mjs stamp <id>  mark that species' wording as up to date
import { readFileSync, writeFileSync } from 'node:fs';
import { groupTexts, stampOf } from '../src/species-life.js';

const FILE = new URL('../data/species-life.json', import.meta.url);
const read = (url) => JSON.parse(readFileSync(url, 'utf8'));
const life = read(FILE);
const profiles = new Map(read(new URL('../data/species-profiles.json', import.meta.url)).profiles.map((p) => [p.id, p]));
const [command, id] = process.argv.slice(2);

if (command === 'stamp') {
  const record = life.records.find((r) => r.id === id);
  if (!record) throw new Error(`no wording for "${id}"`);
  for (const g of record.groups) g.of = stampOf(groupTexts(profiles.get(id), g.about));
  writeFileSync(FILE, `${JSON.stringify(life, null, 1)}\n`);
} else {
  let count = 0;
  for (const r of life.records) {
    for (const g of r.groups) {
      const facts = groupTexts(profiles.get(r.id), g.about);
      if (g.of === stampOf(facts)) continue;
      count += 1;
      console.log(`${r.id}, ${g.about}\n  wording: ${g.points.join(' | ') || '(hidden)'}\n  facts:   ${facts.join(' | ')}`);
    }
  }
  console.log(`${count} headings to reword`);
}
