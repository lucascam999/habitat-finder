// A spot's warnings are read top to bottom, so none is said twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { spots } = JSON.parse(readFileSync(new URL('../../data/spots.json', import.meta.url)));

test('no spot says the same warning twice', () => {
  const twice = spots.filter((s) => new Set(s.hazards).size !== (s.hazards ?? []).length).map((s) => s.id);
  assert.deepEqual(twice, []);
});
