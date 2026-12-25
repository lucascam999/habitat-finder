import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIMITS } from '../../src/feasibility.js';

const cfg = JSON.parse(readFileSync(new URL('../../scripts/areas/config.json', import.meta.url), 'utf8'));

test('the area finder uses the same walk limits as hand-checked spots', () => {
  for (const [k, v] of Object.entries(cfg.feasibility)) assert.equal(v, LIMITS[k], k);
});

test('unchecked spots never reach the app: only data.js may read them, to validate the file', () => {
  for (const f of ['main.js', 'map.js', 'spot-filter.js', 'targets.js']) {
    assert.doesNotMatch(readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8'), /data\.candidates|unverified/i, f);
  }
});

test('names that mean danger, no entry or a cultural site are refused', () => {
  const re = new RegExp(cfg.rejectNames.join('|'), 'i');
  for (const n of ['Hat Hill Canyon Entry Track', 'Red Hands Cave Track', 'Lambs Hill Exit Track', 'Private Road']) assert.match(n, re);
  for (const n of ['Boronia Point Trail', 'Waterfall Track']) assert.doesNotMatch(n, re);
});

test('the shortlist still refuses Aboriginal areas and historic sites, and only relaxes nature reserves', () => {
  const strict = cfg.skipParkTypes.split('|');
  assert.deepEqual(strict.filter((t) => !cfg.skipParkTypesShortlist.split('|').includes(t)), ['nature reserve']);
});

test('published walks: every record has a National Parks link and a point in or beside NSW', () => {
  const { walks } = JSON.parse(readFileSync(new URL('../../scripts/areas/published.json', import.meta.url), 'utf8'));
  assert.ok(walks.length > 600);
  for (const w of walks) {
    assert.match(w.url, /^https:\/\/www\.nationalparks\.nsw\.gov\.au\/things-to-do\//);
    assert.ok(w.lat > -38 && w.lat < -28 && w.lng > 140 && w.lng < 160, w.name);
  }
});
