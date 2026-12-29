import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readJson } from './helpers.js';
import { createMyStops, letterOf, looksAt, mergeMyStops, MY_KINDS, MY_STOPS_KEY } from '../../src/my-stops.js';
import { mergeProfile, PROFILE_KEYS, readProfile } from '../../src/account-data.js';
import { cleanEdit } from '../../src/recce-core.js';

const spot = readJson('tests/fixtures/good/spots.json').spots[0];
const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const at = { lat: spot.location.lat, lng: spot.location.lng };
const pile = { spot, type: 'flip', name: '  Tin  and logs ', at, via: 'gps', seenOn: '2026-12-29' };

test('a stop is kept, edited in place and removed, and each change asks for the account to be saved', () => {
  const storage = memory();
  let asked = 0;
  const mine = createMyStops({ storage, changed: () => { asked += 1; } });
  assert.equal(mine.save(pile), null);
  const [one] = mine.forSpot(spot.id);
  assert.deepEqual([one.letter, one.type, one.name, one.via], ['A', 'flip', 'Tin and logs', 'gps']);
  assert.equal(mine.save({ ...pile, id: one.id, type: 'rock' }), null);
  assert.deepEqual(mine.forSpot(spot.id).map((s) => [s.id, s.type]), [[one.id, 'rock']]);
  assert.deepEqual(mine.forSpot('elsewhere'), []);
  mine.remove(one.id);
  assert.deepEqual(mine.forSpot(spot.id), []);
  assert.equal(asked, 3);
});

test('a place far from the spot, a full phone and junk in the store are all handled', () => {
  const storage = memory();
  const mine = createMyStops({ storage });
  assert.match(mine.save({ ...pile, at: { lat: -10, lng: 151 } }), /km from the spot/);
  assert.match(createMyStops({ storage: { getItem: () => null, setItem() { throw new Error('quota'); } } }).save(pile), /out of storage/);
  for (const junk of ['[]', '5', 'null', '{', '{"a":null,"b":{"spotId":"test-gully-walk"},"c":{"spotId":"test-gully-walk","type":"constructor","lat":1,"lng":1,"name":"","seenOn":"2026-12-29"}}']) {
    storage.setItem(MY_STOPS_KEY, junk);
    assert.deepEqual(mine.forSpot('test-gully-walk'), [], junk);
  }
});

test('they go with the account, and two phones keep both lists without bringing a removed one back', () => {
  assert.ok(PROFILE_KEYS.includes(MY_STOPS_KEY));
  assert.deepEqual(mergeMyStops({ a: { name: 'mine' }, c: { name: 'old' } }, { a: { name: 'theirs' }, b: {}, c: { gone: true } }), { a: { name: 'mine' }, b: {}, c: { gone: true } });
  const side = (v) => ({ ...readProfile(memory()), [MY_STOPS_KEY]: JSON.stringify(v) });
  const out = mergeProfile(side({ c: { name: 'old' } }), side({ a: {}, c: { name: 'old' } }), side({ c: { gone: true } }));
  assert.deepEqual(JSON.parse(out[MY_STOPS_KEY]), { a: {}, c: { gone: true } });
});

test('they are private: nothing that sends shared edits knows of them, and a shared copy would be refused', () => {
  for (const f of ['src/spot-edits.js', 'src/recce-core.js']) assert.doesNotMatch(readFileSync(f, 'utf8'), /my-stops|myStops/, f);
  assert.equal(cleanEdit({ id: 'stop-1', spotId: spot.id, kind: 'stop', name: '', ...at, via: 'map', seenOn: '2026-12-29' }, 'stop-1', new Map([[spot.id, spot]])), null);
});

test('each kind names only animals that use such a place, and a pile to flip names none', () => {
  const known = readJson('schemas/stop-places.schema.json');
  const places = JSON.stringify(known);
  for (const [k, v] of Object.entries(MY_KINDS)) for (const p of v.places) assert.ok(places.includes(`"${p}"`), `${k}: ${p}`);
  assert.deepEqual(MY_KINDS.flip.places, []);
  const here = { zones: [{ habitat: 'heath', targets: [{ speciesId: 'gecko', group: 'geckos', likelihood: 'likely' }, { speciesId: 'adder', group: 'snakes', likelihood: 'likely' }] }] };
  const o = { speciesById: new Map([['gecko', { commonName: 'Gecko' }], ['adder', { commonName: 'Adder' }]]), places: new Map([['gecko', { uses: [{ place: 'rock' }] }], ['adder', { uses: [{ place: 'leaf-litter' }] }]]), month: 12 };
  const names = (type) => looksAt({ type }, here, o).map((a) => a.name);
  assert.deepEqual([names('rock'), names('litter'), names('flip')], [['Gecko'], ['Adder'], []]);
});

test('letters carry on past Z', () => assert.deepEqual([0, 25, 26, 27].map(letterOf), ['A', 'Z', 'AA', 'AB']));
