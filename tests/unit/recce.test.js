import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.js';
import { fakeFirebase } from '../fake-firebase.js';
import { createBackup } from '../../src/backup.js';
import { createSpotEdits } from '../../src/spot-edits.js';
import { cleanEdit, makeRecord, makeReport, mergeStores, pathKm, readShared, recordProblems, simplify, threatenedNamed } from '../../src/recce-core.js';

const spot = readJson('tests/fixtures/good/spots.json').spots[0];
const spots = new Map([[spot.id, spot]]);
const park = (over = {}) => ({ ...makeRecord({ id: 'parking-1', spotId: spot.id, kind: 'parking', name: 'Side of the road', at: { lat: -33.701234567, lng: 151.1 }, signs: 'none-seen', via: 'map', seenOn: '2026-12-23' }), ...over });
const species = [{ commonName: "Test's Broad-headed Snake", scientificName: 'Testus fakus', threatened: true }, { commonName: 'Common Test Frog', scientificName: 'Rana testa' }];

test('an edit from the panel comes back whole, and anything else in it is dropped', () => {
  const road = makeRecord({ id: 'road-1', spotId: spot.id, kind: 'road', name: ' ', path: [[-33.7, 151.1], [-33.71, 151.11]], via: 'gps', seenOn: '2026-12-23' });
  for (const r of [park(), road]) assert.deepEqual(cleanEdit({ ...r, html: '<b>', uid: 'x' }, r.id, spots), r);
  assert.equal(park().lat, -33.70123);
});

test('an edit that is not usable is refused', () => {
  for (const over of [{ lat: -35 }, { lat: 'x' }, { kind: 'road' }, { kind: 'constructor' }, { spotId: 'nope' }, { name: 5 }, { seenOn: '<i>' }, { kind: 'road', path: [[1], [2]] }]) {
    assert.equal(cleanEdit(park(over), 'parking-1', spots), null, JSON.stringify(over));
  }
  for (const x of [null, 5, 'x', {}]) assert.equal(cleanEdit(x, 'a', spots), null);
  assert.equal(cleanEdit(park(), 'Bad id', spots), null);
  assert.deepEqual(readShared('{"edits":[null,{}],"correct":{"a":null}}', spots), { edits: [], correct: {} });
});

test('a note far from its spot, or the wrong shape, is refused', () => {
  assert.match(recordProblems(park({ lat: -35 }), spot)[0], /km from the spot/);
  assert.match(recordProblems(park({ kind: 'road' }), spot)[0], /needs a path/);
  assert.match(recordProblems(park(), undefined)[0], /not found/);
});

test('a long recorded drive is thinned but keeps its ends and length', () => {
  const path = Array.from({ length: 2000 }, (_, i) => [-33.7 + i * 0.00002, 151.1 + Math.sin(i / 90) * 0.004]);
  const out = simplify(path);
  assert.ok(out.length <= 60 && out.length > 10, String(out.length));
  assert.deepEqual([out[0], out.at(-1)], [path[0], path.at(-1)]);
  assert.ok(Math.abs(pathKm(out) - pathKm(path)) / pathKm(path) < 0.05);
});

test('threatened species names are caught, others are not', () => {
  assert.equal(threatenedNamed('saw a tests broad headed snake here', species).length, 1);
  assert.equal(threatenedNamed('common test frog calling', species).length, 0);
});

test('two phones changing edits at once keep both', () => {
  const out = mergeStores({ records: [park({ name: 'Mine' })], removed: ['old'] }, { records: [park(), park({ id: 'two' }), park({ id: 'old' })], removed: [] });
  assert.deepEqual(out.records.map((r) => [r.id, r.name]), [['parking-1', 'Mine'], ['two', 'Side of the road']]);
});

function phone(fire, { approver = false } = {}) {
  const m = new Map();
  const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
  const config = { projectId: 'p', apiKey: 'k' };
  const backup = createBackup({ storage, config, fetcher: fire.fetcher });
  const edits = createSpotEdits({ backup, config, fetcher: fire.fetcher, storage, spots: [spot], species, isApprover: () => approver });
  const see = () => edits.forSpot(spot.id).map((x) => [x.rec.name, x.state, x.mine]);
  return { m, backup, edits, see };
}
const PASS = 'long-enough-one';
async function three() {
  const fire = fakeFirebase();
  const boss = phone(fire, { approver: true });
  await boss.backup.signUp('boss@test.example', PASS);
  fire.approver = boss.backup.status().uid;
  const ann = phone(fire);
  await ann.backup.signUp('ann@test.example', PASS);
  return { fire, boss, ann, guest: phone(fire) };
}

test('own edit at once, everyone else only after it is approved, and it can be taken down', async () => {
  const { fire, boss, ann, guest } = await three();
  ann.edits.save(park());
  assert.deepEqual(ann.see(), [['Side of the road', 'here', true]]);
  await ann.edits.sync();
  assert.deepEqual(ann.see(), [['Side of the road', 'waiting', true]]);
  await guest.edits.sync();
  assert.deepEqual(guest.see(), []);

  await boss.edits.sync();
  assert.deepEqual(boss.see(), [['Side of the road', 'asked', false]]);
  await boss.edits.approve(['parking-1']);
  assert.deepEqual(boss.edits.queue(), []);
  await guest.edits.sync();
  assert.deepEqual(guest.see(), [['Side of the road', 'live', false]]);
  await ann.edits.sync();
  assert.deepEqual(ann.see(), [['Side of the road', 'live', true]]);

  // A change goes back to be looked over; the approved one stays up meanwhile.
  ann.edits.save(park({ name: 'Newer' }));
  await ann.edits.sync();
  await boss.edits.sync();
  assert.equal(boss.edits.queue()[0].was.name, 'Side of the road');
  await guest.edits.sync();
  assert.deepEqual(guest.see(), [['Side of the road', 'live', false]]);
  await boss.edits.approve(['parking-1']);
  await boss.edits.takeDown('parking-1');
  await guest.edits.sync();
  assert.deepEqual(guest.see(), []);
  await ann.edits.sync();
  assert.deepEqual(ann.see(), [['Newer', 'refused', true]]);
  assert.equal([...fire.docs.keys()].filter((k) => k.startsWith('edits/')).length, 0);
});

test('rejected stays with its author and is not sent again until changed', async () => {
  const { boss, ann } = await three();
  ann.edits.save(park());
  await ann.edits.sync();
  await boss.edits.sync();
  await boss.edits.reject('parking-1');
  await ann.edits.sync();
  await ann.edits.sync();
  assert.deepEqual(ann.see(), [['Side of the road', 'refused', true]]);
  await boss.edits.sync();
  assert.deepEqual(boss.edits.queue(), []);
  ann.edits.save(park({ name: 'Better' }));
  await ann.edits.sync();
  await boss.edits.sync();
  assert.equal(boss.edits.queue()[0].rec.name, 'Better');
});

test('removing: a waiting one is withdrawn, an approved one is asked about', async () => {
  const { boss, ann, guest } = await three();
  ann.edits.save(park());
  await ann.edits.sync();
  ann.edits.remove('parking-1');
  await ann.edits.sync();
  await boss.edits.sync();
  assert.deepEqual(boss.edits.queue(), []);
  ann.edits.save(park({ id: 'two' }));
  await ann.edits.sync();
  await boss.edits.sync();
  await boss.edits.approve(['two']);
  await ann.edits.sync();
  ann.edits.remove('two');
  assert.deepEqual(ann.see(), []);
  await ann.edits.sync();
  assert.deepEqual(ann.see(), []);
  await boss.edits.sync();
  assert.equal(boss.edits.queue()[0].takeBack, true);
  await boss.edits.approve(['two']);
  await guest.edits.sync();
  assert.deepEqual(guest.see(), []);
});

test('the approver\'s own edits go straight to everyone', async () => {
  const { boss, guest } = await three();
  boss.edits.save(park());
  await boss.edits.sync();
  await guest.edits.sync();
  assert.deepEqual(guest.see(), [['Side of the road', 'live', false]]);
  boss.edits.remove('parking-1');
  await boss.edits.sync();
  await guest.edits.sync();
  assert.deepEqual(guest.see(), []);
});

test('a threatened species name is never sent, and never approved if someone sends it anyway', async () => {
  const { fire, boss, ann } = await three();
  ann.edits.save(park({ name: 'Testus fakus under rock' }));
  await ann.edits.sync();
  assert.deepEqual(ann.see(), [['Testus fakus under rock', 'blocked', true]]);
  assert.equal([...fire.docs.keys()].some((k) => k.startsWith('edits/')), false);
  fire.docs.set('edits/bad', { updateTime: 't0', fields: { uid: { stringValue: 'u2' }, json: { stringValue: JSON.stringify(park({ name: 'Testus fakus under rock' })) }, at: { stringValue: 'x' } } });
  fire.docs.set('edits/junk', { updateTime: 't0', fields: { uid: { stringValue: 'u2' }, json: { stringValue: '{' }, at: { stringValue: 'y' } } });
  await boss.edits.sync();
  await boss.edits.approve(['bad', 'junk']);
  assert.equal(boss.edits.queue().length, 2);
  assert.equal(fire.docs.has('public/spotEdits'), false);
});

test('confirm spot: one checklist each, counted once approved', async () => {
  const { boss, ann, guest } = await three();
  ann.edits.confirm(spot.id, '2030-01-01', ['parking']);
  ann.edits.confirm(spot.id, '2030-01-02', ['parking', 'gate']);
  const own = ann.edits.correct(spot.id);
  assert.deepEqual([own.n, own.last, own.right, own.mine.right], [1, '2030-01-02', { parking: 1, gate: 1 }, ['parking', 'gate']]);
  await ann.edits.sync();
  await boss.edits.sync();
  assert.equal(boss.edits.queue().length, 1);
  await boss.edits.approve(boss.edits.queue().map((q) => q.id));
  boss.edits.confirm(spot.id, '2030-01-03', ['parking']);
  await boss.edits.sync();
  await guest.edits.sync();
  assert.deepEqual(guest.edits.correct(spot.id), { n: 2, last: '2030-01-03', right: { parking: 2, gate: 1 }, mine: null });
  boss.edits.unconfirm(spot.id);
  await boss.edits.sync();
  await guest.edits.sync();
  assert.equal(guest.edits.correct(spot.id).n, 1);
});

test('confirm spot: unknown items are dropped, an empty list is refused', () => {
  const raw = { spotId: spot.id, kind: 'correct', seenOn: '2030-01-01' };
  assert.deepEqual(cleanEdit({ ...raw, right: ['parking', '<b>', 5] }, 'a', spots).right, ['parking']);
  for (const right of [undefined, [], ['x'], 'parking']) assert.equal(cleanEdit({ ...raw, right }, 'a', spots), null);
});

test('no signal: nothing is lost and approved edits still show', async () => {
  const { fire, boss, ann, guest } = await three();
  boss.edits.save(park());
  await boss.edits.sync();
  await guest.edits.sync();
  fire.down = true;
  ann.edits.save(park({ id: 'two', name: 'Two' }));
  await assert.rejects(ann.edits.sync());
  await assert.rejects(guest.edits.sync());
  assert.deepEqual(guest.see(), [['Side of the road', 'live', false]]);
  assert.match(ann.edits.problem(), /No connection/);
  fire.down = false;
  await ann.edits.sync();
  assert.equal(ann.see().find((x) => x[0] === 'Two')[1], 'waiting');
});

const report = (over = {}) => makeReport({ id: 'report-1', spotId: spot.id, what: 'gate', name: ' Chained at the second bend ', seenOn: '2026-12-30', ...over });

test('report: holds only what was picked, the note and the date', () => {
  assert.deepEqual(report(), { id: 'report-1', spotId: spot.id, kind: 'report', what: 'gate', name: 'Chained at the second bend', seenOn: '2026-12-30' });
  assert.deepEqual(cleanEdit({ ...report(), lat: -33.7, lng: 151.1, uid: 'x', who: 'Ann' }, 'report-1', spots), report());
  for (const over of [{ what: 'constructor' }, { what: undefined }, { what: 'other', name: ' ' }]) assert.equal(report(over), null, JSON.stringify(over));
  assert.equal(report({ name: 'x'.repeat(900) }).name.length, 140);
  assert.equal(report({ name: 5 }).name, undefined);
});

test('report: waits for approval, then everyone sees it apart from added details, until taken down', async () => {
  const { fire, boss, ann, guest } = await three();
  const reports = (p) => p.edits.reports(spot.id).map((x) => [x.rec.what, x.state, x.mine]);
  ann.edits.save(report());
  assert.deepEqual(reports(ann), [['gate', 'here', true]]);
  await ann.edits.sync();
  assert.deepEqual(reports(ann), [['gate', 'waiting', true]]);
  await guest.edits.sync();
  assert.deepEqual(reports(guest), []);
  await boss.edits.sync();
  assert.deepEqual(reports(boss), [['gate', 'asked', false]]);
  await boss.edits.approve(['report-1']);
  await guest.edits.sync();
  await ann.edits.sync();
  assert.deepEqual(reports(guest), [['gate', 'live', false]]);
  assert.deepEqual(reports(ann), [['gate', 'live', true]]);
  assert.deepEqual([guest.see(), ann.see()], [[], []], 'never among the pins and details');
  assert.ok(!JSON.stringify(fire.docs.get('public/spotEdits')).includes(ann.backup.status().uid), 'nothing public says who sent it');
  await boss.edits.takeDown('report-1');
  await guest.edits.sync();
  assert.deepEqual(reports(guest), []);
});
