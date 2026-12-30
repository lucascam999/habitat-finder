// A warning that names a snake is only true where that snake lives (fact check, 30 Dec 2026:
// three walks warned of Dugites hundreds of kilometres past the last one on record).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readJson = (p) => JSON.parse(readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8'));
const NEAR = 0.6; // degrees from a mapped square: about 60 km

// Looked up in the Atlas of Living Australia by hand on 30 Dec 2026: on record near these
// walks, but too few, too old or not yet on our range squares.
const CHECKED = {
  'tiger-snake': ['ochre-trail-dryandra', 'wandoo-night-walk-dryandra', 'woylie-walk-dryandra', 'fresh-water-lake-little-dip', 'gunawar-walk-hacks-lagoon', 'tea-tree-boardwalk-bool-lagoon'],
  dugite: ['yued-ponar-trail-lesueur', 'lesueur-trail', 'badji-gabbi-loop-badgingarra', 'iain-wilson-trail-badgingarra']
};

test('a snake named in a spot warning is on record near that spot', () => {
  const venom = new Set(readJson('data/species-profiles.json').profiles.filter((p) => p.venom).map((p) => p.id));
  const snakes = readJson('data/species.json').species.filter((s) => venom.has(s.id));
  const squares = new Map(readJson('data/species-ranges.json').ranges.map((r) => [r.id, r.squares]));
  const bad = [];
  for (const spot of readJson('data/spots.json').spots) {
    const said = spot.hazards.join(' ').toLowerCase();
    for (const s of snakes) {
      if (!said.includes(s.commonName.toLowerCase()) || CHECKED[s.id]?.includes(spot.id)) continue;
      if (s.id === 'lowland-copperhead' && spot.state === 'TAS') continue; // lives all over it; our squares stop at the mainland
      const { lat, lng: lon } = spot.location;
      if (!(squares.get(s.id) ?? []).some(([a, b]) => Math.abs(a - lat) <= NEAR && Math.abs(b - lon) <= NEAR)) bad.push(`${spot.id}: ${s.commonName}`);
    }
  }
  assert.deepEqual(bad, [], 'check these in the Atlas, then fix the warning or add the walk to CHECKED');
});
