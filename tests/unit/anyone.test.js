// The app is for anyone: nothing it shows may name its owner, speak to them
// alone, or link to their private project.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sync } from '../../scripts/records/sync.mjs';

sync();
const SHOWN = ['spots', 'routes', 'access', 'subareas', 'species', 'species-profiles', 'scoring-model', 'evidence', 'lookalikes', 'field-tips', 'species-life', 'venom-guide', 'explore-regions', 'park-species', 'notable-animals', 'water-tests', 'regional-profiles', 'rock-types', 'park-alerts', 'state-alerts'];

test('no data the app shows is personal to its owner', () => {
  for (const name of SHOWN) {
    // A photographer's credit is their own name, so it is left out.
    const text = readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8').replace(/"by":\s*"[^"]*"/g, '');
    const hit = /.{0,80}(\bLucas\b|you have used|claude\.ai\/code).{0,80}/.exec(text);
    assert.equal(hit?.[0], undefined, `data/${name}.json`);
  }
});
