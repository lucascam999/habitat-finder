import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KNOWN, askAgain, askable, draw, fairPair, learnt, weightOf, photosUrl, usable, wrongNames, readSetup, countKinds, ofKinds, LENGTHS, QUIZ_KEY, SEEN_KEY, SETUP_KEY } from '../../src/quiz.js';
import { PROFILE_KEYS, looseKeys } from '../../src/account-data.js';

const read = (f) => JSON.parse(readFileSync(new URL(`../../data/${f}.json`, import.meta.url)));
const species = read('species').species.filter((s) => !s.escapee);
const byId = new Map(species.map((s) => [s.id, s]));
const ctx = { pairs: read('lookalikes').pairs, profiles: new Map(read('species-profiles').profiles.map((p) => [p.id, p])) };
const photos = new Map(read('species-photos').photos.map((r) => [r.id, r.photos]));
/** The same numbers every run. */
const steady = (seed = 1) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

test('a pair no photo can settle is never offered together', () => {
  for (const p of ctx.pairs) assert.equal(fairPair(byId.get(p.a.speciesId), byId.get(p.b.speciesId), ctx), p.byEye !== 'hard', p.id);
  const pair = (a, b) => fairPair(byId.get(a), byId.get(b), ctx);
  assert.equal(pair('tylers-toadlet', 'dusky-toadlet'), false);
  assert.equal(pair('montane-toadlet', 'mimic-toadlet'), false);
  assert.equal(pair('mimic-toadlet', 'montane-toadlet'), false);
  assert.equal(pair('lace-monitor', 'heath-monitor'), true);
});

test('every animal with a photo gets three different, fair wrong names', () => {
  const rand = steady();
  const pool = species.filter((s) => photos.get(s.id)?.length);
  for (const sp of pool.filter((_, i) => i % 5 === 0)) {
    for (const rec of [undefined, [3, 5, null]]) {
      const names = wrongNames(sp, pool, rec, ctx, rand);
      assert.equal(new Set([sp, ...names]).size, 4, sp.id);
      for (const n of names) assert.ok(fairPair(sp, n, ctx), `${sp.id} beside ${n.id}`);
    }
  }
});

test('the one it was mixed up with comes back, and better known animals get closer names', () => {
  const pool = species;
  const sp = byId.get('perons-tree-frog');
  assert.ok(wrongNames(sp, pool, undefined, ctx, steady()).every((s) => s.taxon === 'frog'));
  assert.equal(wrongNames(sp, pool, [0, 1, 'cane-toad'], ctx, steady())[0].id, 'cane-toad');
  const kin = (rec) => wrongNames(sp, pool, rec, ctx, steady()).filter((s) => s.family === sp.family).length;
  assert.equal(kin([2, 2, null]), 3);
});

test('a missed animal is asked more, and a known one less', () => {
  let rec = learnt(undefined, false, 'x');
  assert.deepEqual(rec, [0, 1, 'x']);
  assert.ok(weightOf(rec) > weightOf(undefined));
  rec = learnt(rec, true, 'y');
  assert.deepEqual(rec, [1, 2, 'x']);
  rec = learnt(rec, true, 'y');
  assert.deepEqual(rec, [KNOWN, 3, null]);
  assert.ok(weightOf(rec) < weightOf(undefined));
  const rand = steady();
  const times = { a: 0, b: 0 };
  for (let i = 0; i < 2000; i++) times[draw(['a', 'b'], (x) => (x === 'a' ? 8 : 1), 1, rand)[0]]++;
  assert.ok(times.a > 1650 && times.a < 1900, `${times.a}`);
});

test('a miss comes back once in the round, which stays ten long', () => {
  const round = [...'abcdefghij'];
  const next = askAgain(round, 0, 'a');
  assert.deepEqual(next, [...'abcaefghij']);
  assert.equal(askAgain(next, 3, 'a'), next, 'only once');
  assert.equal(askAgain(round, 8, 'i'), round, 'too late in the round');
});

test('the photo asked about shows the animal, not one part of it', () => {
  for (const [id, list] of photos) {
    if (!list.length) continue;
    assert.ok(askable(list).length, id);
    if (list.some((p) => p.view === 'whole' && !p.shows)) assert.ok(askable(list).every((p) => ['whole', 'side', 'above', 'front'].includes(p.view)), id);
  }
});

test('what someone knows goes with their account', () => assert.ok(PROFILE_KEYS.includes(QUIZ_KEY)));

test('photos from iNaturalist: open licence, agreed name, alive, and no place asked for', () => {
  const good = { id: 5, num_identification_agreements: 2, num_identification_disagreements: 0, user: { login: 'made-up', name: '' }, photos: [{ id: 9, url: 'https://inaturalist-open-data.s3.amazonaws.com/photos/9/square.jpeg', license_code: 'cc-by', original_dimensions: { width: 900, height: 1200 } }] };
  assert.deepEqual(usable([good]), [{ photoId: 9, ext: 'jpeg', view: 'another', by: 'made-up', licence: 'cc-by', observationId: 5 }]);
  assert.equal('observationId' in usable([{ ...good, obscured: true }])[0], false);
  const photo = (x) => ({ ...good, photos: [{ ...good.photos[0], ...x }] });
  for (const bad of [{ ...good, num_identification_agreements: 1 }, { ...good, num_identification_disagreements: 1 }, { ...good, annotations: [{ controlled_value_id: 19 }] }, { ...good, photos: [] },
    photo({ license_code: 'cc-by-nd' }), photo({ license_code: null }), photo({ url: 'https://static.inaturalist.org/photos/9/square.jpg' }), photo({ original_dimensions: { width: 400, height: 300 } })]) assert.deepEqual(usable([bad]), []);
  assert.deepEqual(usable(undefined), []);
  assert.doesNotMatch(decodeURIComponent(photosUrl(1)), /location|geojson|place|lat/);
});

test('photos already shown never hold up logging out', () => {
  const store = new Map([[SEEN_KEY, '[1]'], [QUIZ_KEY, '{}'], [SETUP_KEY, '{}']]);
  assert.deepEqual(looseKeys({ length: store.size, key: (i) => [...store.keys()][i], getItem: (k) => store.get(k) }), []);
});

test('the choices before a quiz are kept, and anything unreadable goes back to the usual', () => {
  const kept = (v) => readSetup({ getItem: () => v });
  const usual = { area: 'near', km: null, region: null, state: null, kinds: [], length: 10 };
  assert.deepEqual(kept(null), usual);
  assert.deepEqual(kept('{half'), usual);
  assert.deepEqual(kept('{"area":"moon","km":5000,"kinds":["bird"],"length":7}'), usual);
  const mine = { area: 'state', km: 45, region: 'sydney', state: 'QLD', kinds: ['snake', 'frog'], length: 20 };
  assert.deepEqual(kept(JSON.stringify(mine)), mine);
  assert.equal(LENGTHS.length, 3);
});

test('several kinds can be picked, and none picked means all', () => {
  const n = countKinds(species);
  assert.equal([...n.values()].reduce((a, b) => a + b), species.length);
  assert.equal(ofKinds(species, []), species);
  assert.equal(ofKinds(species, ['snake', 'frog']).length, n.get('snake') + n.get('frog'));
  const frogs = ofKinds(species, ['frog']);
  assert.equal(ofKinds(frogs, ['snake']), frogs, 'none of what was picked lives there');
});

test('a quiz on a handful of animals still has four fair names', () => {
  const others = species.filter((s) => photos.get(s.id)?.length);
  for (const taxon of ['turtle', 'snake', 'crocodile']) {
    const sp = others.find((s) => s.taxon === taxon);
    const names = wrongNames(sp, [sp], undefined, { ...ctx, others }, steady());
    assert.equal(new Set([sp, ...names]).size, 4, taxon);
    for (const o of names) assert.ok(fairPair(sp, o, ctx));
    if (taxon !== 'crocodile') assert.ok(names.every((o) => o.taxon === taxon));
  }
});
