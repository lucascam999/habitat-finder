// Conservation status: the tag a species gets, and that the data behind it holds together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.js';
import { levelOf, listings } from '../../src/status.js';

const species = JSON.parse(readFileSync(join(ROOT, 'data/species.json'), 'utf8')).species;
const sp = (nsw, national, redList) => ({ status: { nsw: { level: nsw }, national: { level: national }, ...(redList && { redList: { level: redList } }) } });

test('the tag is the more serious of the NSW and national lists', () => {
  assert.equal(levelOf(sp('E', 'V', 'NT')), 'E');
  assert.equal(levelOf(sp('NL', 'CE')), 'CE');
  assert.equal(levelOf(sp('V', 'NL', 'CE')), 'V', 'the Red List does not raise a listed animal');
});

test('near threatened comes from the Red List, for an animal on neither list', () => {
  assert.equal(levelOf(sp('NL', 'NL', 'NT')), 'NT');
  assert.equal(levelOf(sp('NL', 'NL', 'LC')), null);
  assert.equal(levelOf({}), null);
  assert.equal(levelOf(undefined), null);
});

test('every threatened species has a status, and only those are marked threatened', () => {
  const wrong = species.filter((s) => !s.escapee && s.threatened !== ['V', 'E', 'CE'].includes(levelOf(s))).map((s) => s.id);
  assert.deepEqual(wrong, [], 'run python3 -I scripts/conservation-status.py');
});

test('a status is only kept where it gives a tag, with a source for each list', () => {
  for (const s of species.filter((x) => x.status)) {
    assert.ok(levelOf(s), `${s.id} has a status but no tag`);
    for (const l of listings(s)) assert.ok(l.source.url && l.source.checked, `${s.id}: ${l.name}`);
  }
});
