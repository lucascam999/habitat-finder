import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { licenceUrl } from '../../src/photo-credit.js';

test('every Explore photo has a name, a licence with its own page, and a way to the original', () => {
  const { regions } = JSON.parse(readFileSync(new URL('../../data/explore-regions.json', import.meta.url)));
  for (const p of regions.flatMap((r) => r.photos)) {
    assert.ok(p.by && /^https:\/\//.test(p.page), p.file);
    assert.match(licenceUrl(p.licence), /^https:\/\/creativecommons\.org\/(licenses\/by(-nc)?(-sa|-nd)?\/\d\.\d|publicdomain\/zero\/1\.0)\/$/, p.file);
  }
  assert.equal(licenceUrl('CC BY-NC 4.0'), 'https://creativecommons.org/licenses/by-nc/4.0/');
});
