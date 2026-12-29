// Checks data/stop-places.json: every night animal on a spot's list has a record
// there, and the words each place quotes are still in the animal's own record
// (its profile's "where", or a look tip). Run it after adding a species or
// correcting a profile: node scripts/stop-places.mjs [speciesId]
// With a species id it prints the words to choose from.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));

function sourcedWords() {
  const out = new Map(read('data/species-profiles.json').profiles.map((p) => [p.id, [p.where?.microhabitat, p.where?.text].filter(Boolean)]));
  for (const r of read('data/field-tips.json').records) if (r.kind === 'species') out.set(r.id, [...(out.get(r.id) || []), ...r.tips.filter((t) => t.about === 'look').flatMap((t) => [t.title, t.text])]);
  return out;
}

/** What is wrong, one line each. Empty when all is well. */
export function stopPlaceProblems() {
  const words = sourcedWords();
  const records = new Map(read('data/stop-places.json').records.map((r) => [r.id, r]));
  const night = new Set(read('data/spots.json').spots.flatMap((s) => s.zones.flatMap((z) => z.targets.filter((t) => t.group !== 'dusk').map((t) => t.speciesId))));
  const out = [...night].filter((id) => !records.has(id)).map((id) => `${id}: no record in data/stop-places.json`);
  for (const r of records.values()) {
    for (const u of r.uses) if (!words.get(r.id)?.some((w) => w.includes(u.says))) out.push(`${r.id}, ${u.place}: "${u.says}" is no longer in its profile or look tips`);
    if (new Set(r.uses.map((u) => u.place)).size < r.uses.length) out.push(`${r.id}: a place is listed twice`);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const id = process.argv[2];
  const lines = id ? sourcedWords().get(id) || ['No such species'] : stopPlaceProblems();
  console.log(lines.length ? lines.join('\n') : 'All night animals have their places, and every quote still stands.');
}
