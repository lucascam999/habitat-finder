import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOME_KEY, home, saveHome, setUpPhone, welcomeDone } from '../../src/home.js';
import { DEFAULT_TARGETS, loadTargets } from '../../src/targets.js';
import { HOME } from '../../src/spot-filter.js';

function phone(start = {}) {
  const m = new Map(Object.entries(start));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}

test('a phone already in use keeps its start point, targets and data', () => {
  for (const used of [{ 'hf.mapFilter.v1': '{}' }, { 'hf-targets': '["test-snake"]' }, { 'hf.walkLogs.v1': '[]' }]) {
    const s = phone(used);
    assert.equal(setUpPhone(s), false);
    assert.equal(setUpPhone(s), false);
    assert.deepEqual(home(s), HOME);
    assert.deepEqual(loadTargets(s), used['hf-targets'] ? ['test-snake'] : [...DEFAULT_TARGETS]);
    for (const [k, v] of Object.entries(used)) assert.equal(s.getItem(k), v);
  }
});

test('a new phone is asked once, has no targets and is not called Home, Wahroonga', () => {
  const s = phone({ 'hf.theme.v1': 'dark' });
  assert.equal(setUpPhone(s), true);
  assert.equal(setUpPhone(s), true, 'still unanswered after a reload');
  assert.deepEqual(loadTargets(s), []);
  welcomeDone(s);
  assert.equal(setUpPhone(s), false);
  assert.equal(home(s).name, 'Wahroonga');
});

test('home is saved with a short name, and a damaged one is ignored', () => {
  const s = phone();
  setUpPhone(s);
  assert.equal(saveHome({ lat: -34, lng: 151, name: 'Testville, New South Wales, AU' }, s).name, 'Home, Testville');
  assert.deepEqual(home(s), { lat: -34, lng: 151, name: 'Home, Testville' });
  assert.equal(saveHome({ lat: -34, lng: 151, name: 'My location' }, s).name, 'Home');
  s.setItem(HOME_KEY, '{"lat":"x"}');
  assert.equal(home(s).name, 'Wahroonga');
});
