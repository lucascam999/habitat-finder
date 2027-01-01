// Every spot must have had its water and habitat measured on the route as it is
// now (scripts/spot-habitat/check.py), and must not break a limit in
// src/spot-habitat.js without a written reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readJson } from './helpers.js';
import { kmBetween } from '../../src/data.js';
import { profileZones } from '../../src/scoring/habitat-prior.js';
import { parseLocal } from '../../src/scoring/local.js';
import { problems, unsettled, noCleanHeadwater, pollutionView, waterView } from '../../src/spot-habitat.js';

const byId = (list) => new Map(list.map((x) => [x.id, x]));
const { spots } = readJson('data/spots.json');
const routes = byId(readJson('data/routes.json').routes);
const checks = byId(readJson('data/spot-habitat.json').checks);
const { species } = readJson('data/species.json');
const records = byId(readJson('data/local-records.json').spots);
const tests = readJson('data/water-tests.json').tests;
const ctx = { species: byId(species), records, spots, profileZones: profileZones(readJson('data/species-profiles.json').profiles), km: kmBetween };

// Same as signature() in check.py.
const signature = (o) => createHash('sha1').update(o.path.map(([a, b]) => `${a.toFixed(5)},${b.toFixed(5)}`).join(';')).digest('hex').slice(0, 12);

test('every spot had its water and habitat measured on the route as it is now', () => {
  for (const s of spots) {
    const run = `run: python3 -I scripts/spot-habitat/check.py <cacheDir> ${s.id}`;
    assert.ok(checks.has(s.id), `${s.id} was never checked, ${run}`);
    assert.deepEqual(checks.get(s.id).options.map((o) => [o.id, o.sig]), routes.get(s.id).options.map((o) => [o.id, signature(o)]), `${s.id}: the route changed since its check, ${run}`);
  }
});

test('every spot was checked for known pollution beside it and upstream', () => {
  const missing = spots.filter((s) => !checks.get(s.id)?.options.every((o) => o.pollution)).map((s) => s.id);
  assert.deepEqual(missing, [], `run: python3 -I scripts/spot-habitat/pollution.py <cacheDir> ${missing.join(' ')}`);
});

test('no spot breaks a habitat limit without a written reason', () => {
  // The daily record refresh cannot fix a species losing its last record, so it
  // must not be blocked by one: the next change to the data catches it here.
  const daily = process.env.HF_DAILY_REFRESH === '1';
  const bad = spots.flatMap((s) => (checks.has(s.id) ? unsettled(problems(s, checks.get(s.id), ctx), checks.get(s.id).reviewed).filter((p) => !daily || !['no-records', 'wrong-habitat'].includes(p.issue)).map((p) => `${s.id} [${p.issue}] ${p.text}`) : []));
  assert.deepEqual(bad, []);
});

test('a species listed at several spots has records at one of them at least', () => {
  // Catches a broken lookup: Diamond Python read as zero everywhere until 24 Dec 2026.
  const listed = new Map();
  for (const s of spots) for (const id of new Set(s.zones.flatMap((z) => z.targets.map((t) => t.speciesId)))) listed.set(id, (listed.get(id) ?? 0) + 1);
  const recorded = new Set([...records.values()].flatMap((r) => r.species.map((x) => x.id)));
  // A species with no stored record anywhere is fine only when every spot that
  // lists it carries a dated, written review of the records found by hand
  // (for example ALA records in the wider square). Anything else is a broken lookup.
  const handChecked = (id) => spots.every((s) => !s.zones.some((z) => z.targets.some((t) => t.speciesId === id))
    || (checks.get(s.id)?.reviewed ?? []).some((r) => r.issue === 'no-records' && r.item === id && r.reason && r.date));
  assert.deepEqual([...listed].filter(([id, n]) => n >= 3 && !recorded.has(id) && !handChecked(id)).map(([id]) => id), []);
});

test('a species we list as a subspecies is counted from its iNaturalist species total', () => {
  for (const s of species) if (s.scientificName.split(' ').length > 2) assert.ok(s.inatRollupId, `${s.id} needs inatRollupId`);
  const resp = { results: [{ count: 39, taxon: { id: 900, ancestor_ids: [1, 900] } }, { count: 2, taxon: { id: 901, ancestor_ids: [1, 900, 901] } }] };
  const { local } = parseLocal({ allTime: resp, recent: null, total: null }, [{ id: 'made-up-python', inatTaxonId: 901, inatRollupId: 900 }]);
  assert.deepEqual(local, { 'made-up-python': { allTime: 41, last90: 0 } });
});

test('a species with two of our subspecies counts for the one that lives there', () => {
  const resp = { results: [{ count: 9, taxon: { id: 50238, ancestor_ids: [1, 50238] } }] };
  const at = (lat) => parseLocal({ allTime: resp, recent: null, total: null }, species, lat).local;
  assert.deepEqual(Object.keys(at(-33.7)), ['diamond-python']);
  assert.deepEqual(Object.keys(at(-28.4)), ['coastal-carpet-python']);
});

test('published water tests point at real spots', () => {
  for (const t of tests) for (const id of t.spots) assert.ok(spots.some((s) => s.id === id), `${t.id}: ${id}`);
});

const option = (over = {}) => ({ id: 'a', sig: '0'.repeat(12), freshM: 500, tidalM: 0, builtPct: 20, creeks: [], headwaters: { near: 1, nearClean: 0, wide: 2, wideClean: 0 }, habitatNear: { 'wet-forest-gully': 50 }, sandstonePct: 0, burntPct: 0, ...over });

test('made-up faults are caught, and a written reason settles one', () => {
  const place = { lat: -33, lng: 151 };
  const spot = { id: 's', location: place, zones: [
    { name: 'Gully', habitat: 'wet-forest-gully', targets: [{ speciesId: 'red-crowned-toadlet', group: 'frogs', likelihood: 'possible' }, { speciesId: 'swamp-snake', group: 'snakes', likelihood: 'likely' }] },
    { name: 'Rock', habitat: 'heath-rock', targets: [] }] };
  const c = { species: new Map([['red-crowned-toadlet', { threatened: true }]]), records: new Map(), spots: [spot], profileZones: new Map([['swamp-snake', ['woodland-ridge']]]), km: kmBetween };
  const found = problems(spot, { options: [option()] }, c);
  assert.deepEqual(new Set(found.map((p) => p.issue)), new Set(['clean-water-frog', 'zone-not-there', 'wrong-habitat', 'no-records']));
  assert.ok(unsettled(found, [{ issue: 'zone-not-there', item: 'Rock' }]).every((p) => p.issue !== 'zone-not-there'));
  assert.ok(problems(spot, { options: [option({ freshM: 0, tidalM: 400 })] }, c).some((p) => p.issue === 'tidal-frogs'));
});

test('water card: one clean side creek is enough for the clean-water frogs, and no mapped creek changes nothing', () => {
  assert.equal(noCleanHeadwater({ options: [option()] }), true);
  assert.equal(noCleanHeadwater({ options: [option(), option({ headwaters: { near: 0, nearClean: 0, wide: 3, wideClean: 1 } })] }), false);
  assert.equal(noCleanHeadwater({ options: [option({ headwaters: { near: 0, nearClean: 0, wide: 0, wideClean: 0 } })] }), false);
  assert.equal(waterView({ id: 's', options: [option()] }, 'a').kind, 'runoff');
  assert.equal(waterView({ id: 's', options: [option({ builtPct: 2 })] }, 'a').kind, 'clean');
  assert.equal(waterView({ id: 's', options: [option({ freshM: 0, tidalM: 300, builtPct: null })] }, 'a').kind, 'tidal');
  assert.equal(waterView({ id: 's', options: [option({ freshM: 0, builtPct: null })] }, 'a').kind, 'none');
});

const source = (over = {}) => ({ kind: 'sewage', what: 'sewage treatment plant', place: 'Example Town', creek: 'Made Up Creek', km: 1.2, warn: true, licence: 1, ...over });

test('pollution: a source upstream counts a small creek as not clean, only once it must be a clean one', () => {
  const heads = (hit) => ({ options: [option({ headwaters: { near: 0, nearClean: 0, wide: 3, wideClean: 1 }, pollution: { sources: [], smallHit: hit } })] });
  assert.equal(noCleanHeadwater(heads(0)), false);
  assert.equal(noCleanHeadwater(heads(2)), false, 'both could be the creeks that already take runoff');
  assert.equal(noCleanHeadwater(heads(3)), true);
});

test('pollution note: says what is listed, never that unlisted water is clean', () => {
  const view = (sources, tests = []) => pollutionView({ id: 's', options: [option({ pollution: { sources, smallHit: 0 } })] }, 'a', tests);
  assert.match(view([source()]).warning, /^Made Up Creek runs below a sewage treatment plant at Example Town, about 1\.2 km upstream\. Keep out of the water/);
  assert.match(view([source({ kind: 'landfill', what: 'landfill', km: undefined, creek: undefined, besideM: 40 })]).warning, /^This walk passes a landfill at Example Town/);
  const pfas = view([source({ kind: 'pfas', what: 'PFAS investigation', place: 'Example Lake', warn: false, url: 'https://example.org/' })]);
  assert.equal(pfas.warning, null);
  assert.match(pfas.items[0].text, /PFAS investigation site Example Lake/);
  assert.deepEqual([view([]).warning, view([]).items], [null, []]);
  assert.match(view([]).note, /does not prove the water is clean/);
  assert.equal(pollutionView({ id: 's', options: [option()] }, 'a'), null, 'never checked is not the same as nothing listed');
  assert.match(view([], [{ spots: ['s'], result: 'affected', creek: 'Made Up Creek', when: 'May 2026' }]).warning, /tested below natural quality \(May 2026\)/);
});

test('water share: frogs and water species are searched only within reach of fresh water (26 Dec)', async () => {
  const { waterShare, waterNeed, WATER_FLOOR } = await import('../../src/spot-habitat.js');
  // Made-up spots, walks and species.
  const opt = (id, freshNearPct, freshWidePct) => ({ id, freshNearPct, freshWidePct });
  const checks = [{ id: 'creek', options: [opt('short', 80, 100), opt('long', 20, 60)] }, { id: 'heath', options: [opt('a', 0, 10)] },
    { id: 'ridge', options: [opt('a', 30, 90)] }, { id: 'old', options: [{ id: 'a' }] }];
  const routes = [{ id: 'creek', options: [{ id: 'short', pick: 'main' }, { id: 'long', pick: 'long' }] }];
  const profiles = [{ id: 'sandy-frog', needs: { water: 'wide', why: 'made up' } }, { id: 'swamp-snake', needs: { water: 'near', why: 'made up' } }];
  const group = { 'pond-frog': 'frogs', 'sandy-frog': 'frogs', 'common-eastern-froglet': 'frogs', 'swamp-snake': 'snakes', 'ridge-snake': 'snakes' };
  const need = waterNeed(profiles, (id) => group[id]);
  assert.equal(need('pond-frog'), 'near', 'a frog with no water need of its own');
  assert.equal(need('sandy-frog'), 'wide', 'its source says it lives a few hundred metres from water');
  assert.equal(need('common-eastern-froglet'), 'near', 'breeds only in water a little salty (27 Dec): a tidal creek does not count for it');
  assert.equal(need('ridge-snake'), null, 'no source ties it to water');
  const at = waterShare(checks, routes, need);
  assert.equal(at('creek')('pond-frog'), 0.8, 'the main walk, not the longest');
  assert.equal(at('heath')('pond-frog'), WATER_FLOOR, 'no mapped water: unmapped soaks, never no frogs');
  assert.equal(at('ridge')('sandy-frog'), 0.9);
  assert.equal(at('ridge')('swamp-snake'), 0.3);
  assert.equal(at('ridge')('ridge-snake'), 1);
  assert.equal(at('old')('pond-frog'), 1, 'never measured: unknown, unchanged');
  assert.equal(at('nowhere')('pond-frog'), 1);
  // A walk beside a tidal creek only (made up): the tidal water and its flats count for no frog.
  const tidal = [{ id: 'mangrove', options: [{ id: 'a', trailWater: { near: 5, nearAny: 5, wide: 10, wideAny: 10, nearAll: 95, wideAll: 100, gully: 0 } }] }];
  const t = waterShare(tidal, [], need, (id) => group[id]);
  assert.equal(t('mangrove')('common-eastern-froglet'), WATER_FLOOR);
  assert.equal(t('mangrove')('pond-frog'), WATER_FLOOR);
});

test('a zone researched as woodland stands where the map now says grassy woodland', () => {
  // Made-up spot and check: only the mapped habitat matters here.
  const spot = { id: 'test-grassy', location: { lat: -33.9, lng: 150.8 }, zones: [{ name: 'Woodland', habitat: 'woodland-ridge', targets: [] }] };
  const option = { id: 'track', freshM: 0, tidalM: 0, headwaters: { near: 0, nearClean: 0, wide: 0, wideClean: 0 }, sandstonePct: 0, creeks: [] };
  const issues = (habitatNear) => problems(spot, { id: spot.id, options: [{ ...option, habitatNear }] }, { ...ctx, records: new Map() }).map((p) => p.issue);
  assert.ok(!issues({ 'grassy-woodland': 40 }).includes('zone-not-there'));
  assert.ok(issues({ 'wet-forest-gully': 40 }).includes('zone-not-there'));
});

test('habitat share: each species is searched only on the part of the walk in its own habitat and ground (26 Dec)', async () => {
  const { habitatShare, HABITAT_FLOOR } = await import('../../src/spot-habitat.js');
  // Made-up spots, walks and species.
  const routes = [
    { id: 'mixed', options: [{ id: 'main', pick: 'main', habitatMix: { 'heath-rock': 30, 'woodland-ridge': 20, 'grassy-woodland': 10, 'wet-forest-gully': 20, none: 20 } }] },
    { id: 'gully', options: [{ id: 'main', pick: 'main', habitatMix: { 'wet-forest-gully': 100 } }] },
    { id: 'town', options: [{ id: 'main', pick: 'main', habitatMix: { 'heath-rock': 10, none: 90 } }] },
  ];
  const checks = [{ id: 'mixed', ground: { sandstonePct: 50, rockPct: 10, sandPct: 0, clayPct: 40 }, options: [] }];
  const profiles = [
    { id: 'heath-gecko', where: { zones: ['heath-rock'] } },
    { id: 'woodland-snake', where: { zones: ['woodland-ridge'] } },
    { id: 'rock-gecko', where: { zones: ['heath-rock'] }, needs: { ground: 'sandstone', why: 'made up' } },
    { id: 'anywhere-skink', where: { zones: ['heath-rock', 'woodland-ridge', 'grassy-woodland', 'wet-forest-gully'] } },
    { id: 'pond-frog', where: { zones: ['heath-rock'] } },
  ];
  const at = habitatShare(checks, routes, profiles, (id) => (id === 'pond-frog' ? 'near' : null));
  assert.equal(at('mixed')('heath-gecko'), 30 / 80, 'share of the mapped walk, houses left to besideHouses');
  assert.equal(at('mixed')('woodland-snake'), 30 / 80, 'grassy woodland counts as woodland');
  assert.equal(at('mixed')('rock-gecko'), HABITAT_FLOOR, 'its own habitat times its own ground (0.19), floored');
  assert.equal(at('mixed')('anywhere-skink'), 1);
  assert.equal(at('mixed')('pond-frog'), 1, 'scored on water instead');
  assert.equal(at('gully')('heath-gecko'), HABITAT_FLOOR, 'none of its habitat mapped: small patches, never none');
  assert.equal(at('town')('heath-gecko'), 1, 'too little mapped to judge');
  assert.equal(at('nowhere')('heath-gecko'), 1);
});

test('a frog that nests on land is not scored on water', async () => {
  const { waterNeed } = await import('../../src/spot-habitat.js');
  const need = waterNeed([{ id: 'land-frog', needs: { water: 'none', why: 'made up' } }], () => 'frogs');
  assert.equal(need('land-frog'), null);
  assert.equal(need('pond-frog'), 'near');
});

test('trail water: water beside the trail, small streams over rivers, gullies after rain (26 Dec)', async () => {
  const { waterShare, waterNeed, WATER_FLOOR, GULLY } = await import('../../src/spot-habitat.js');
  // Made-up spots and species.
  const tw = (near, nearAny, gully) => ({ near, nearAny, wide: near, wideAny: nearAny, gully });
  const checks = [
    { id: 'creekside', options: [{ id: 'a', trailWater: tw(80, 80, 0) }] },
    { id: 'river', options: [{ id: 'a', trailWater: tw(24, 80, 0) }] },
    { id: 'ridge', options: [{ id: 'a', trailWater: tw(0, 0, 30) }] },
    { id: 'old', options: [{ id: 'a', freshNearPct: 60 }] },
  ];
  const group = { 'pond-frog': 'frogs', 'puddle-toadlet': 'frogs', 'river-dragon': 'dusk' };
  const need = waterNeed([{ id: 'river-dragon', needs: { water: 'near', why: 'made up' } }], (id) => group[id]);
  const at = waterShare(checks, [], need, (id) => group[id], new Set(['puddle-toadlet']));
  assert.equal(at('creekside')('pond-frog'), 0.8);
  assert.equal(at('river')('pond-frog'), WATER_FLOOR, 'a big river beside the trail counts little for frogs');
  assert.equal(at('river')('river-dragon'), 0.8, 'but in full for a species that uses rivers');
  assert.equal(at('ridge', 0)('pond-frog'), WATER_FLOOR, 'a dry gully adds little for a pond frog');
  assert.ok(Math.abs(at('ridge', 0)('puddle-toadlet') - Math.max(0.3 * GULLY.ephemeralDry, WATER_FLOOR)) < 1e-9);
  assert.equal(at('ridge', 60)('puddle-toadlet'), 0.3 * GULLY.ephemeralSoaked, 'after heavy rain gullies count in full for temporary-water breeders');
  assert.equal(at('ridge', 60)('river-dragon'), WATER_FLOOR, 'gullies never count for water species that are not frogs');
  assert.equal(at('old')('pond-frog'), 0.6, 'trail not measured yet: the 100 m share');
});

test('land shape: each species gains on the land its sources name, never on land it avoids (26 Dec)', async () => {
  const { landShare, LAND } = await import('../../src/spot-habitat.js');
  // Made-up walks and species.
  const checks = [
    { id: 'ridge-walk', options: [{ id: 'a', trailLand: { ridge: 60, valley: 0, rockFace: 30, sunny: 40, flat: 20, cellM: 5 } }] },
    { id: 'gully-walk', options: [{ id: 'a', trailLand: { ridge: 0, valley: 70, rockFace: 0, sunny: 0, flat: 30, cellM: 5 } }] },
    { id: 'plain-walk', options: [{ id: 'a', trailLand: { ridge: 10, valley: 10, rockFace: 0, sunny: 10, flat: 80, cellM: 5 } }] },
    { id: 'unmeasured', options: [{ id: 'a' }] }
  ];
  const profiles = [
    { id: 'rock-gecko', land: { likes: ['rockFace', 'ridge'], avoids: ['valley'] } },
    { id: 'stream-frog', land: { likes: ['valley'], avoids: [] } },
    { id: 'no-land' }
  ];
  const at = landShare(checks, [], profiles, (id) => (id === 'stream-frog' ? 'near' : null));
  assert.equal(at('plain-walk')('rock-gecko'), 1, 'its median walk keeps its chance');
  assert.ok(at('ridge-walk')('rock-gecko') > 1, 'its own land lifts it');
  assert.ok(at('ridge-walk')('rock-gecko') <= LAND.cap);
  assert.ok(at('gully-walk')('rock-gecko') < 1, 'no liked land and mostly avoided: cut');
  assert.ok(at('gully-walk')('rock-gecko') < at('ridge-walk')('rock-gecko'), 'a dry-ridge species never gains from a gully');
  assert.equal(at('ridge-walk')('stream-frog'), 1, 'water species score on water, not counted twice');
  assert.equal(at('ridge-walk')('no-land'), 1, 'no sourced land: unknown, left alone');
  assert.equal(at('unmeasured')('rock-gecko'), 1, 'walk not measured: unknown, never zero');
});

test('tidal water counts only for species shown to use brackish water (27 Dec)', async () => {
  const { waterShare } = await import('../../src/spot-habitat.js');
  // Made-up walk beside a tidal creek with little fresh water.
  const checks = [{ id: 'tidal-walk', options: [{ id: 'a', trailWater: { near: 10, nearAny: 10, wide: 40, wideAny: 40, nearAll: 90, wideAll: 100, gully: 0 } }] }];
  const need = (id) => ({ 'salt-lizard': 'near', 'fresh-lizard': 'near', 'pond-frog': 'near' })[id] ?? null;
  const group = (id) => (id === 'pond-frog' ? 'frogs' : 'dusk');
  const at = waterShare(checks, [], need, group, new Set(), new Set(['salt-lizard']))('tidal-walk');
  assert.equal(at('salt-lizard'), 0.9);
  assert.equal(at('fresh-lizard'), 0.25, 'fresh-water species: tidal water never counts');
  assert.equal(at('pond-frog'), 0.25, 'frogs: tidal water never counts');
});

test('fire: only tested preferences count; unmapped outside parks stays unknown (27 Dec)', async () => {
  const { fireShare, FIRE } = await import('../../src/spot-habitat.js');
  // Made-up walks; the species ids are real only so FIRE_TESTED applies.
  const checks = [
    { id: 'just-burnt', options: [{ id: 'a', fire: { parkPct: 90, fires: [], lastSeason: '2024-25', lastPct: 80, lastType: 'planned', seasons10: 1, seasons20: 1, seasons30: 1 } }] },
    { id: 'mid', options: [{ id: 'a', fire: { parkPct: 90, fires: [], lastSeason: '2014-15', lastPct: 80, lastType: 'wildfire', seasons10: 0, seasons20: 1, seasons30: 1 } }] },
    { id: 'old', options: [{ id: 'a', fire: { parkPct: 90, fires: [], lastSeason: '1994-95', lastPct: 80, lastType: 'wildfire', seasons10: 0, seasons20: 0, seasons30: 1 } }] },
    { id: 'town', options: [{ id: 'a', fire: { parkPct: 0, fires: [], seasons10: 0, seasons20: 0, seasons30: 0 } }] }
  ];
  const profiles = [{ id: 'copper-tailed-skink', fire: { prefers: 'recent' } }, { id: 'untested', fire: { prefers: 'recent' } }];
  const at = fireShare(checks, [], profiles, 2026);
  assert.ok(at('just-burnt')('copper-tailed-skink') > at('old')('copper-tailed-skink'), 'recent fire lifts a species that likes it');
  assert.ok(at('just-burnt')('copper-tailed-skink') <= FIRE.cap);
  assert.equal(at('town')('copper-tailed-skink'), 1, 'no fire mapped outside parks: unknown');
  assert.equal(at('old')('untested'), 1, 'a preference that failed the records test is not scored');
});

test('bush around the walk: species whose records follow bush are marked down where little surrounds the walk, never up (27 Dec)', async () => {
  const { coverShare, BUSH_FLOOR } = await import('../../src/spot-habitat.js');
  // Made-up walks and species.
  const opt = (id, m1000) => ({ id, bushCover: { m500: m1000, m1000, m2000: m1000 } });
  const checks = [{ id: 'park', options: [opt('a', 10)] }, { id: 'bush', options: [opt('a', 95)] }, { id: 'edge', options: [opt('a', 60)] }, { id: 'old', options: [{ id: 'a' }] }];
  const profiles = [{ id: 'bush-snake', bush: { slope: 3, ref: 0.9, walks: 20, source: 'made up' } }, { id: 'yard-skink' }];
  const at = coverShare(checks, [], profiles);
  assert.equal(at('bush')('bush-snake'), 1, 'more bush than where it is usually recorded: never lifted');
  assert.ok(Math.abs(at('edge')('bush-snake') - Math.exp(3 * (0.6 - 0.9))) < 1e-9);
  assert.equal(at('park')('bush-snake'), BUSH_FLOOR, 'almost no bush: the floor');
  assert.equal(at('park')('yard-skink'), 1, 'no fitted need for bush: unchanged');
  assert.equal(at('old')('bush-snake'), 1, 'never measured: unknown, unchanged');
});

test('big bush first: the score out of 100 falls with the natural land around the walk, chances do not (1 Jan 2027)', async () => {
  const { bigBush, bushAround, BIG_BUSH } = await import('../../src/spot-habitat.js');
  const { siteScore, bestTen } = await import('../../src/scoring/site.js');
  const opt = (natural3000, joined3000) => ({ id: 'a', bushCover: { m500: 5, m1000: 5, m2000: 5, natural3000, joined3000 } });
  assert.equal(bushAround(opt(100, 100)).share, 1, 'open arid country is natural habitat, whatever the tree cover');
  assert.equal(bushAround(opt(30, 0)).share, 0.15, 'cut-off pieces count half');
  assert.equal(bushAround({ id: 'a', bushCover: { m1000: 90 } }), null);
  const at = bigBush([{ id: 'town', options: [opt(30, 0)] }, { id: 'old', options: [{ id: 'a' }] }]);
  assert.ok(Math.abs(at('town').factor - 0.15 ** BIG_BUSH.power) < 1e-9);
  assert.deepEqual([at('old').factor, at('old').share], [1, null], 'never measured: unknown, unchanged');

  const sp = { speciesId: 'x', today: 0.4, bestDay: 0.6, likelihood: 'likely' };
  const score = { groups: { frogs: { id: 'frogs', species: [sp] } }, vetoes: [] };
  const o = { spot: { id: 's', difficulty: { level: 'easy', distanceKm: 2 } }, speciesById: new Map([['x', { id: 'x', group: 'frogs' }]]), profiles: new Map([['x', { p2: 0.5 }]]), km: 5, ref: 0.6 };
  const big = siteScore(score, o);
  const small = siteScore(score, { ...o, bush: 0.5 });
  assert.ok(big.ten > 0 && Math.abs(small.ten - big.ten / 2) <= 0.1, `${big.ten} to ${small.ten}`);
  assert.equal(small.value, big.value, 'the value the scale is fitted from is before the bush');
  assert.ok(bestTen(small) >= small.ten && bestTen(small) < bestTen(big));
});

test('every walk has its bush measured', () => {
  const routes = new Map(readJson('data/routes.json').routes.map((r) => [r.id, r]));
  const missing = readJson('data/spot-habitat.json').checks
    .filter((c) => routes.has(c.id) && c.options.some((o) => o.bushCover?.joined3000 === undefined || !o.bushBeside)).map((c) => c.id);
  assert.deepEqual(missing, [], 'run python3 -I scripts/spot-habitat/cover.py <cacheDir> <spotId>');
});

test('natural land: arid country counts, a strip ringed by houses does not (1 Jan 2027)', async () => {
  const { bigBush } = await import('../../src/spot-habitat.js');
  const at = bigBush(readJson('data/spot-habitat.json').checks, readJson('data/routes.json').routes);
  assert.ok(at('millstream-road-cruise').share > 0.95, 'spinifex');
  assert.ok(at('smalls-creek-shared-path').share < 0.25, 'suburbs');
});

test('water after visits: two or more finds near a walk show water the map missed; one does not (27 Dec)', async () => {
  const { waterAfterVisits, WATER_FLOOR } = await import('../../src/spot-habitat.js');
  assert.equal(waterAfterVisits(WATER_FLOOR, 0, 0.4), WATER_FLOOR);
  assert.equal(waterAfterVisits(WATER_FLOOR, 1, 0.4), WATER_FLOOR, 'one find can be a frog on the move');
  assert.ok(Math.abs(waterAfterVisits(WATER_FLOOR, 2, 0.4) - 0.64) < 1e-9);
  assert.equal(waterAfterVisits(0.9, 2, 0.4), 0.9, 'never lowers a share');
});
