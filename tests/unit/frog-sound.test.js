import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createHeard, matchLabels, whenText } from '../../src/frog-sound.js';
import { CACHE, FILES, TOTAL, level } from '../../src/frog-listen.js';
import { heardAs, toSchemaRecord } from '../../src/log-core.js';
import { lifeList } from '../../src/intel.js';
import { trialsFromLogs } from '../../src/scoring/calibrate.js';
import { inatLifeRows } from '../../src/inat-life.js';
import { walkSightings } from '../../src/inat-walks.js';
import { toWav } from '../../src/call-store.js';
import { lookTip } from '../../src/frog-panel.js';

const labels = JSON.parse(readFileSync('vendor/frog-sound/labels.json', 'utf8'));
const species = JSON.parse(readFileSync('data/species.json', 'utf8')).species;

test('sound model: the sizes the download is checked against are the real ones', () => {
  for (const [path, size] of Object.values(FILES)) assert.equal(statSync(path).size, size, `${path}: update FILES in src/frog-listen.js, and give CACHE a new name`);
  assert.equal(TOTAL, Object.values(FILES).reduce((n, [, s]) => n + s, 0));
  assert.match(readFileSync('src/help.js', 'utf8'), new RegExp(`downloads ${Math.round(TOTAL / 1e6)} MB`));
  assert.ok(CACHE.startsWith('hf-frog-sound-'));
});

test('sound model: the common Sydney frogs all have a page in the app', () => {
  const rows = matchLabels(labels, species);
  assert.equal(rows.length, labels.length);
  const ids = new Set(rows.filter(Boolean).map((s) => s.id));
  for (const id of ['striped-marsh-frog', 'common-eastern-froglet', 'perons-tree-frog', 'eastern-dwarf-tree-frog', 'red-crowned-toadlet', 'giant-burrowing-frog', 'leaf-green-tree-frog']) assert.ok(ids.has(id), id);
  for (const s of rows.filter(Boolean)) assert.match(s.group, /frog/);
});

test('frogs heard: one weak hint shows nothing, two close together do, a strong one is likely', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id }));
  const h = createHeard([a, b, c, null]);
  h.add([0.3, 0.1, 0.85, 0.99], 0);
  assert.deepEqual(h.list(0).map((f) => [f.id, f.level, f.calling]), [['c', 'likely', true]]);
  h.add([0.3, 0.1, 0, 0], 3000);
  assert.deepEqual(h.list(3000).map((f) => [f.id, f.level]), [['a', 'possible'], ['c', 'likely']]);
  h.add([0, 0.3, 0, 0], 4000);
  h.add([0, 0.3, 0, 0], 60000); // too far apart to be one frog calling
  assert.equal(h.list(60000).some((f) => f.id === 'b'), false);
  assert.equal(h.list(130000).find((f) => f.id === 'a').when, '2 min ago');
  h.add([0.55, 0, 0, 0], 200000);
  h.add([0.55, 0, 0, 0], 203000);
  assert.equal(h.list(203000).find((f) => f.id === 'a').level, 'likely');
});

test('frogs heard: one not recorded around here needs strong evidence', () => {
  const h = createHeard([{ id: 'far' }], new Set(['near']));
  h.add([0.3], 0);
  h.add([0.3], 2000);
  assert.deepEqual(h.list(2000), []);
  h.add([0.9], 4000);
  assert.equal(h.list(4000)[0].level, 'likely');
  assert.equal(whenText(5000), 'calling now');
});

test('a quiet microphone is brought up to the same loudness', () => {
  const quiet = level(new Float32Array([0.001, -0.002, 0]));
  assert.ok(Math.abs(quiet[1] + 0.5) < 1e-6);
  assert.deepEqual([...level(new Float32Array(3))], [0, 0, 0]);
});

test('a sound guess says likely heard, stays off the life list and is neither found nor missed', () => {
  const log = { id: 'x', date: '2026-01-01', spotId: 's', hours: 2, method: 'walk', found: [{ speciesId: 'a', how: 'heard', guess: true }, { speciesId: 'b', how: 'heard' }], targets: [{ speciesId: 'a', group: 'frogs' }, { speciesId: 'b', group: 'frogs' }] };
  assert.equal(heardAs(log.found[0]), 'likely heard');
  assert.equal(heardAs(log.found[1]), 'heard');
  assert.deepEqual([...lifeList([log]).keys()], ['b']);
  assert.deepEqual(trialsFromLogs([log]).map((t) => t.speciesId), ['b']);
  assert.equal(toSchemaRecord(log).found[0].guess, true);
});

test('where to look: a tip for any weather comes first', () => {
  assert.equal(lookTip([{ about: 'spot', title: 'x' }, { about: 'look', if: ['wet'], title: 'wet' }, { about: 'look', title: 'any' }]), 'any');
  assert.equal(lookTip([]), null);
});

test('a call sent to iNaturalist counts as heard only once someone there agrees', () => {
  const t = { id: 1, rank: 'species', name: 'A a', ancestor_ids: [1] };
  const by = new Map([[1, 'a']]);
  const row = (extra) => ({ observed_on: '2026-01-02', taxon: t, ...extra });
  assert.deepEqual(inatLifeRows([row({ sound: true, agreed: false })], by), []);
  const heard = inatLifeRows([row({ sound: true, agreed: true })], by);
  assert.equal(lifeList([], heard).get('a').seen, false);
  assert.equal(lifeList([], inatLifeRows([row({ sound: true, agreed: true }), row({})], by)).get('a').seen, true);
  assert.equal(inatLifeRows([row({}), row({ sound: true, agreed: true })], by)[0].heard, undefined);
});

test('the night review knows which logged frogs iNaturalist has confirmed', () => {
  const log = { id: 'w', date: '2026-01-02', startedAt: '2026-01-02T10:00:00Z', endedAt: '2026-01-02T12:00:00Z', found: [{ speciesId: 'a', how: 'heard', guess: true }] };
  const obs = (grade) => ({ id: 5, at: '2026-01-02T11:00:00Z', lat: -30, lng: 140, acc: 10, hidden: false, grade, taxon: { id: 1, name: 'A a', common: 'A', up: [20978, 1] } });
  const run = (grade) => walkSightings(log, { obs: [obs(grade)] }, { loc: { lat: -30, lng: 140 }, speciesByTaxon: new Map([[1, 'a']]) }).confirmed.map((x) => x.speciesId);
  assert.deepEqual(run('needs_id'), []);
  assert.deepEqual(run('research'), ['a']);
});

test('a kept call is a proper WAV, with a quiet one turned up', () => {
  const wav = new DataView(toWav(new Float32Array([0, 0.1, -0.1]), 32000));
  assert.equal(wav.byteLength, 50);
  assert.equal(wav.getUint32(24, true), 32000);
  assert.equal(wav.getInt16(46, true), Math.round(0.9 * 32767));
});
