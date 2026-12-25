import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOME_KEY, clearHome, home, saveHome, savedHome, setUpPhone, welcomeDone } from '../../src/home.js';
import { DEFAULT_TARGETS, loadTargets } from '../../src/targets.js';
import { START } from '../../src/spot-filter.js';

function phone(start = {}) {
  const m = new Map(Object.entries(start));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}

test('a phone already in use keeps its targets and data, and its first start point as home', () => {
  for (const [used, own] of [[{ 'hf.mapFilter.v1': '{}' }, false], [{ 'hf-targets': '["test-snake"]' }, false], [{ 'hf.walkLogs.v1': '[{"id":"a"}]' }, true], [{ 'hf.phone.v1': 'before', 'hf.inatUser.v1': 'someone' }, true], [{ 'hf.phone.v1': 'new', 'hf.inatUser.v1': 'someone' }, false]]) {
    const s = phone(used);
    assert.equal(setUpPhone(s), false);
    assert.equal(setUpPhone(s), false);
    assert.equal(Boolean(savedHome(s)), own, JSON.stringify(used));
    if (!own) assert.deepEqual(home(s), START);
    if (!used['hf.phone.v1']) assert.deepEqual(loadTargets(s), used['hf-targets'] ? ['test-snake'] : [...DEFAULT_TARGETS]);
    for (const [k, v] of Object.entries(used)) if (k !== 'hf.phone.v1') assert.equal(s.getItem(k), v);
  }
});

test('a home set earlier is never replaced, and a removed one stays removed', () => {
  const s = phone({ 'hf.phone.v1': 'before', 'hf.inatUser.v1': 'someone', [HOME_KEY]: '{"lat":-34,"lng":151,"name":"Home, Testville"}' });
  setUpPhone(s);
  assert.equal(home(s).name, 'Home, Testville');
  clearHome(s);
  setUpPhone(s);
  assert.equal(savedHome(s), null);
});

test('a new phone is asked once, has no targets and no home', () => {
  const s = phone({ 'hf.theme.v1': 'dark' });
  assert.equal(setUpPhone(s), true);
  assert.equal(setUpPhone(s), true, 'still unanswered after a reload');
  assert.deepEqual(loadTargets(s), []);
  welcomeDone(s);
  assert.equal(setUpPhone(s), false);
  assert.equal(savedHome(s), null);
  assert.equal(home(s), START);
});

test('home is saved with a short name, and a damaged one is ignored', () => {
  const s = phone();
  setUpPhone(s);
  assert.equal(saveHome({ lat: -34, lng: 151, name: 'Testville, New South Wales, AU' }, s).name, 'Home, Testville');
  assert.deepEqual(home(s), { lat: -34, lng: 151, name: 'Home, Testville' });
  assert.equal(saveHome({ lat: -34, lng: 151, name: 'My location' }, s).name, 'Home');
  s.setItem(HOME_KEY, '{"lat":"x"}');
  assert.equal(home(s), START);
});
