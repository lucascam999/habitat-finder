import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { FROGID_KEY, frogMatcher, frogidRows, frogidText, frogidTime, mergeFrogid, parseCsv, parseFrogid, placeCaptures } from '../../src/frogid.js';
import { PROFILE_KEYS } from '../../src/account-data.js';
import { lifeList } from '../../src/intel.js';
import { heardAs, toSchemaRecord } from '../../src/log-core.js';
import { trialsFromLogs } from '../../src/scoring/calibrate.js';
import { inatLifeRows } from '../../src/inat-life.js';

// Same shape as FrogID's export. Every capture here is made up.
const HEAD = 'id,user_id,date_last_modified,lat,lng,location_accuracy,capture_time_in_zone,call_audio,state,status,validated_type,not_a_frog_type,validated_frog_names,date_validated,note,validator_comment,null_record,is_bam';
const row = ({ id, user = '7', changed = '2026-02-01 09:00:00 +1100', lat = '-30.00000', at = '2026-01-02 21:30:00 +1100', status = 'published_frogs', type = 'frogs', names = "['Aus bus']", comment = '' }) => `${id},${user},${changed},${lat},140.00000,12.5,${at},https://example.org/a.aac,NSW,${status},${type},,"${names}",,,"${comment}",False,False`;
const csv = (...rows) => ['"A note, with a comma, about the data."', HEAD, ...rows.map(row)].join('\n');
const species = [{ id: 'a', group: 'frogs', scientificName: 'Aus bus' }, { id: 'b', group: 'frogs', scientificName: 'Cus dochrous', family: 'Pelodryadidae' }, { id: 'p1', group: 'frogs', scientificName: 'Dus peronii' }, { id: 'p2', group: 'frogs', scientificName: 'Eus peronii' }, { id: 's', group: 'snakes', scientificName: 'Fus gus' }];
const match = frogMatcher(species);

test('CSV: quotes, commas, doubled quotes and new lines inside a cell', () => {
  assert.deepEqual(parseCsv('a,"b, ""c""\nd",e\r\n1,,3'), [['a', 'b, "c"\nd', 'e'], ['1', '', '3']]);
});

test('FrogID file: only confirmed frogs have names, and times keep their zone', () => {
  const got = parseFrogid(csv({ id: '1', names: "['Aus bus', 'Cus dochrous']", comment: 'Thanks!\nKeep going, please' }, { id: '2', status: 'pending_submitted', type: 'unidentified', names: '[]' }, { id: '3', status: 'validated_not_a_frog', type: 'not_a_frog', names: '[]' }, { id: '4', status: 'pending_processed_by_ai', type: 'frogs' }));
  assert.equal(got.total, 4);
  assert.equal(got.user, '7');
  assert.deepEqual(got.captures.map((c) => c.names), [['Aus bus', 'Cus dochrous'], [], [], []]);
  assert.equal(got.captures[0].at, '2026-01-02T10:30:00.000Z');
  assert.equal(frogidTime('nonsense'), null);
  assert.throws(() => parseFrogid('name,age\nx,3'), /not-frogid/);
});

test('FrogID file: reads the emailed zip as well as the CSV', async () => {
  const text = csv({ id: '1' });
  const body = deflateRawSync(Buffer.from(text));
  const name = Buffer.from('user-captures.csv');
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
  const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(body.length, 20); dir.writeUInt32LE(text.length, 24); dir.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + body.length, 16);
  assert.equal(await frogidText(new Blob([local, name, body, dir, name, end])), text);
  assert.equal(await frogidText(new Blob([text])), text);
  await assert.rejects(frogidText(new Blob([local, name])), /not-frogid/);
});

test('a newer file updates the same captures and never doubles them', () => {
  const first = mergeFrogid({}, parseFrogid(csv({ id: '1' }, { id: '2', names: '[]', type: 'unidentified' })));
  assert.deepEqual(Object.keys(first), ['1']);
  first['1'].walk = 'w';
  const newer = parseFrogid(csv({ id: '1', changed: '2026-03-01 09:00:00 +1100', names: "['Cus dochrous']" }, { id: '2', changed: '2026-03-01 09:00:00 +1100' }));
  const second = mergeFrogid(first, newer);
  assert.deepEqual([second['1'].names, second['1'].walk, second['2'].names], [['Cus dochrous'], 'w', ['Aus bus']]);
  assert.deepEqual(mergeFrogid(second, newer), second);
  assert.deepEqual(mergeFrogid(second, parseFrogid(csv({ id: '1' }))), second, 'an older file changes nothing');
  assert.deepEqual(Object.keys(mergeFrogid(second, parseFrogid(csv({ id: '9', user: '8' })))), ['9'], 'another person\u2019s file replaces, never mixes');
});

test('frog names: exact, or one clear match under another genus', () => {
  assert.equal(match('Aus bus'), 'a');
  assert.equal(match('Cus dochroa'), 'b', 'another ending');
  assert.equal(match('Litoria dochroa'), 'b', 'a tree frog FrogID still keeps in Litoria');
  assert.equal(match('Oldus dochroa'), null, 'the same ending in another genus is another animal');
  assert.equal(match('Oldus peronii'), null);
  assert.equal(match('Fus gus'), null);
});

test('life list: confirmed frogs count as heard, beside walks and iNaturalist', () => {
  const saved = mergeFrogid({}, parseFrogid(csv({ id: '1' }, { id: '2', at: '2025-01-03 00:30:00 +1100' }, { id: '3', names: "['Zus yus']" })));
  const rows = frogidRows(saved, match);
  assert.deepEqual(rows[1] && rows.find((r) => r.id === 'a'), { id: 'a', name: 'Aus bus', first: '2025-01-02', count: 2 });
  const life = lifeList([{ id: 'w', date: '2026-01-02', spotId: 's', found: [{ speciesId: 'a', how: 'seen' }] }], [], rows);
  assert.deepEqual([life.get('a').seen, life.get('a').first, life.get('a').firstFrom, life.get('a').frogid], [true, '2025-01-02', 'frogid', 2]);
  assert.deepEqual([life.get('frogid-Zus yus').seen, life.get('frogid-Zus yus').extra], [false, true]);
});

test('walks: each capture is placed once, confirms a guess and leaves other finds alone', () => {
  const saved = mergeFrogid({}, parseFrogid(csv({ id: '1', names: "['Aus bus', 'Cus dochrous']" }, { id: '2', at: '2026-01-09 21:30:00 +1100' })));
  const walk = [{ speciesId: 'a', how: 'heard', guess: true, tags: { x: 1 } }];
  const put = placeCaptures(saved, (c) => (c.at.startsWith('2026-01-02') ? 'w' : null), () => walk, match);
  assert.deepEqual(put.walks.get('w'), [{ speciesId: 'a', how: 'heard', tags: { x: 1 } }, { speciesId: 'b', how: 'heard', at: '2026-01-02T10:30:00.000Z', pts: [[-30, 140, '2026-01-02T10:30:00.000Z', 'gps']] }]);
  assert.equal(put.saved['2'].walk, undefined, 'waits for a walk that fits');
  assert.equal(placeCaptures(put.saved, () => 'w', () => [], match).walks.get('w').length, 1, 'only the waiting one');
  assert.equal(placeCaptures(saved, () => 'w', () => [{ speciesId: 'a', how: 'seen' }, { speciesId: 'b', how: 'heard' }], match).walks.size, 0);
});

test('FrogID captures go with the account, not the phone', () => assert.ok(PROFILE_KEYS.includes(FROGID_KEY)));

test('an old sound guess says likely heard, stays off the life list and is neither found nor missed', () => {
  const log = { id: 'x', date: '2026-01-01', spotId: 's', hours: 2, method: 'walk', found: [{ speciesId: 'a', how: 'heard', guess: true }, { speciesId: 'b', how: 'heard' }], targets: [{ speciesId: 'a', group: 'frogs' }, { speciesId: 'b', group: 'frogs' }] };
  assert.deepEqual(log.found.map(heardAs), ['likely heard', 'heard']);
  assert.deepEqual([...lifeList([log]).keys()], ['b']);
  assert.deepEqual(trialsFromLogs([log]).map((t) => t.speciesId), ['b']);
  assert.equal(toSchemaRecord(log).found[0].guess, true);
});

test('a sound on iNaturalist counts as heard, only once someone there agrees', () => {
  const by = new Map([[1, 'a']]);
  const obs = (extra) => ({ observed_on: '2026-01-02', taxon: { id: 1, rank: 'species', name: 'Aus bus', ancestor_ids: [1] }, ...extra });
  assert.deepEqual(inatLifeRows([obs({ sound: true, agreed: false })], by), []);
  assert.equal(lifeList([], inatLifeRows([obs({ sound: true, agreed: true })], by)).get('a').seen, false);
  assert.equal(lifeList([], inatLifeRows([obs({ sound: true, agreed: true }), obs({})], by)).get('a').seen, true);
});

test('when FrogID changes its answer the walk follows, and a frog he took off stays off', () => {
  const match = (n) => ({ A: 'a', B: 'b', C: 'c' })[n] || null;
  const cap = (names, changed) => ({ user: '7', captures: [{ id: '1', at: '2026-01-02T10:30:00.000Z', lat: 1, lng: 1, acc: 5, changed, names }] });
  const first = placeCaptures(mergeFrogid({}, cap(['A', 'B'], '1')), () => 'w', () => [], match);
  assert.deepEqual([...first.on], [['w', 2]]);
  const kept = first.walks.get('w').filter((f) => f.speciesId !== 'b'); // he took b off
  const second = placeCaptures(mergeFrogid(first.saved, cap(['B', 'C'], '2')), () => null, () => kept, match);
  assert.deepEqual(second.walks.get('w').map((f) => f.speciesId), ['c']);
  assert.equal(second.saved['1'].was, undefined);
  assert.equal(placeCaptures(second.saved, () => 'w', () => kept, match).walks.size, 0);
  // Taken back altogether, and the walk since deleted.
  const gone = mergeFrogid(second.saved, cap([], '3'));
  assert.deepEqual(placeCaptures(gone, () => null, () => second.walks.get('w'), match).walks.get('w'), []);
  assert.deepEqual(placeCaptures(gone, () => null, () => undefined, match).saved, {});
  // His own find of the same frog is never taken off.
  const seen = [{ speciesId: 'c', how: 'seen' }];
  assert.equal(placeCaptures(gone, () => null, () => seen, match).walks.size, 0);
});
