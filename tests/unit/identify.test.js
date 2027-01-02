// The Identify tab: how long it gets, males and females, young and adults.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { lifeSources } from '../../src/species-life.js';
import { shortSize } from '../../src/intel.js';

const { profiles } = readJson('data/species-profiles.json');
const ids = profiles.filter((p) => p.identification?.lengths || p.identification?.sexes || p.identification?.young);

test('each line is plain words with no source or year in it, and its source is listed on the page', () => {
  assert.ok(ids.length > 50);
  for (const p of ids) {
    const { lengths = [], sexes = [], young = [] } = p.identification;
    const urls = new Set(lifeSources(p, p.sources).map((s) => s.url));
    for (const l of [...lengths, ...sexes, ...young]) {
      assert.ok(!/snout|SVL|\bvent\b|\([^)]*\d{4}|Museum/i.test(l.text), `${p.id}: ${l.text}`);
      assert.ok(urls.has(l.source.url), `${p.id}: ${l.source.url}`);
    }
    for (const d of [...sexes, ...young]) assert.ok(d.text.endsWith('.'), `${p.id}: ${d.text}`);
    assert.equal(new Set(lengths.map((l) => l.of)).size, lengths.length, `${p.id}: two lines for one measurement`);
  }
});

test('a total length is short enough for the box at the top of the page', () => {
  for (const p of ids) {
    const total = p.identification.lengths?.find((l) => l.of === 'total');
    if (total) assert.ok(shortSize(total.text)?.length <= 24, `${p.id}: ${shortSize(total.text)}`);
  }
});
