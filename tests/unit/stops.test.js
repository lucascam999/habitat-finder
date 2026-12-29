import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STOP_PLACES, isTidal, stopTargets, usesPlace } from '../../src/stops.js';
import { loadSchemas, readJson } from './helpers.js';
import { stopPlaceProblems } from '../../scripts/stop-places.mjs';

const species = new Map(readJson('data/species.json').species.map((s) => [s.id, s]));
const places = new Map(readJson('data/stop-places.json').records.map((r) => [r.id, r]));
const spots = new Map(readJson('data/spots.json').spots.map((s) => [s.id, s]));
const routes = readJson('data/routes.json').routes;
const stopOf = (kind, habitat = 'woodland-ridge') => ({ kind, habitat, text: '' });
const LINKED = new Set(['note', 'site', 'walk']); // stops that never name an animal

test('every night animal has its places, in the words of its own record', () => {
  assert.deepEqual(stopPlaceProblems(), [], 'see scripts/stop-places.mjs');
});

test('every kind of stop says which places it stands for', () => {
  const real = loadSchemas()['stop-places'].$defs.place.enum;
  const kinds = loadSchemas().routes.$defs.stop.properties.kind.enum;
  for (const k of kinds) assert.ok(LINKED.has(k) || STOP_PLACES[k]?.length, `${k} has no places in src/stops.js`);
  for (const [k, list] of Object.entries(STOP_PLACES)) for (const p of list) assert.ok(real.includes(p), `${k}: ${p}`);
});

test('every animal at every kind of stop: named only where its record puts it', () => {
  // Listed as likely in every habitat, so only its places can keep it off a stop.
  for (const sp of species.values()) {
    if (!places.has(sp.id)) continue;
    const spot = { zones: [{ habitat: 'woodland-ridge', targets: [{ speciesId: sp.id, group: sp.group, likelihood: 'likely' }] }] };
    for (const kind of [...Object.keys(STOP_PLACES), ...LINKED]) {
      const named = stopTargets(spot, stopOf(kind), { speciesById: species, places }).length > 0;
      const allowed = places.get(sp.id).uses.some((u) => (STOP_PLACES[kind] || []).includes(u.place));
      assert.equal(named, allowed, `${sp.id} at ${kind}`);
    }
  }
});

test('nothing that lives under the ground or in leaves is named at a rock wall', () => {
  const never = [...species.values()].filter((s) => /blind-snake|death-adder/.test(s.id) || ['bandy-bandy', 'golden-crowned-snake', 'dwarf-crowned-snake', 'red-naped-snake'].includes(s.id));
  assert.ok(never.length > 8);
  for (const s of never) assert.ok(!usesPlace(places.get(s.id), STOP_PLACES.rock), s.id);
  assert.ok(usesPlace(places.get('broad-tailed-gecko'), STOP_PLACES.rock));
});

test('the real stops: every animal named uses that place, and none is a day animal', () => {
  let named = 0;
  for (const r of routes) for (const o of r.options) for (const st of o.stops || []) {
    for (const month of [1, 7]) for (const t of stopTargets(spots.get(r.id), st, { speciesById: species, places, month })) {
      named++;
      assert.ok(usesPlace(places.get(t.id), STOP_PLACES[st.kind], month), `${r.id} stop ${st.n}: ${t.id}`);
      assert.notEqual(species.get(t.id).activity, 'diurnal', t.id);
      if (isTidal(st)) assert.notEqual(species.get(t.id).group, 'frogs', `${r.id} stop ${st.n}: frogs at tidal water`);
    }
  }
  assert.ok(named > 5000, `only ${named} named`);
});

test('an animal with no record is left out, months are kept to, and a stretch of bush keeps to its own habitat', () => {
  const spot = { zones: [{ habitat: 'heath-rock', targets: [{ speciesId: 'a', group: 'snakes', likelihood: 'possible' }, { speciesId: 'b', group: 'geckos', likelihood: 'likely' }, { speciesId: 'c', group: 'geckos', likelihood: 'likely' }] }] };
  const list = new Map([['a', { uses: [{ place: 'rock', months: [6] }, { place: 'trees' }] }], ['b', { uses: [{ place: 'rock' }] }]]);
  const ids = (stop, month) => stopTargets(spot, stop, { speciesById: new Map(), places: list, month }).map((t) => t.id);
  assert.deepEqual(ids(stopOf('rock'), 6), ['b', 'a']);
  assert.deepEqual(ids(stopOf('rock'), 1), ['b']);
  assert.deepEqual(ids(stopOf('habitat', 'heath-rock'), 1), ['a']);
  assert.deepEqual(ids(stopOf('habitat', 'wet-forest-gully'), 1), []);
});
