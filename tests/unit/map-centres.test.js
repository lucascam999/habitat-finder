// Circles "around Sydney" in links, scripts and jobs are centred on the middle
// of the city, the same start point the app gives everyone (src/spot-filter.js).
// Nothing public may be centred on a suburb someone picked by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { kmBetween } from '../../src/data.js';
import { START } from '../../src/spot-filter.js';

const root = new URL('../../', import.meta.url);
const files = (...dirs) => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', ...dirs], { cwd: root, encoding: 'utf8' }).trim().split('\n');
const text = (f) => readFileSync(new URL(f, root), 'utf8');

test('wide iNaturalist source links near Sydney are centred on the middle of it', () => {
  let seen = 0;
  for (const f of files('data/*.json', 'src/*.js')) {
    for (const [url, lat, lng, km] of text(f).matchAll(/inaturalist\.org\/[^"'\s]*?lat=(-?[\d.]+)&lng=(-?[\d.]+)&radius=(\d+)/g)) {
      if (km < 50 || kmBetween(START, { lat: +lat, lng: +lng }) > 50) continue;
      seen += 1;
      assert.ok(kmBetween(START, { lat: +lat, lng: +lng }) < 1, `${f}: ${url}`);
    }
  }
  assert.ok(seen > 100, 'the links are still found');
});

test('no code, script or job starts from one suburb', () => {
  for (const f of files('src', 'scripts/candidates/config.json', 'scripts/areas/areas.py', 'scripts/habitat', '.github/workflows')) {
    if (/\.(png|webp|jpe?g)$/.test(f)) continue;
    for (const m of text(f).matchAll(/(-3[34]\.\d{3,})[, ]+(?:"?lng"?: )?(15[01]\.\d{2,})/g)) {
      const km = kmBetween(START, { lat: +m[1], lng: +m[2] });
      assert.ok(km < 1 || km > 35, `${f}: ${m[0]}`);
    }
  }
});
