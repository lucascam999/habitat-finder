// Shared walks against Google's own rules engine: what works, and above all
// what must be refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackup } from '../../src/backup.js';
import { createSharing } from '../../src/sharing.js';
import { readJoined } from '../../src/shared-core.js';
import { LOGS_KEY } from '../../src/log-core.js';

const config = { projectId: 'demo-habitat', apiKey: 'fake', auth: 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1', token: 'http://127.0.0.1:9099/securetoken.googleapis.com/v1/token', store: 'http://127.0.0.1:8080/v1' };
const walk = (id, extra = {}) => ({ id, date: '2030-01-02', spotId: 'test-spot', hours: 2, method: 'walk', found: [{ speciesId: 'test-frog', how: 'heard' }], notes: 'private words', endedAt: '2030-01-02T12:00:00Z', track: [[-1, 1, 't'], [-1.1, 1, 't', 1]], ...extra });
const denied = (p) => assert.rejects(p, (e) => e.code === 'PERMISSION_DENIED');
let n = 0;

async function person(name, logs = [], pics = []) {
  const m = new Map([[LOGS_KEY, JSON.stringify(logs)]]);
  const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
  const store = new Map(pics.map((p) => [p.id, p]));
  const photos = { allPhotos: async () => [...store.values()], photosFor: async (id) => [...store.values()].filter((p) => p.logId === id), putPhoto: async (p) => store.set(p.id, p), removePhoto: async (id) => store.delete(id), toBase64: async (b) => b, fromBase64: (t) => t, setAside: async () => {}, bringBack: async () => 0, removePhotos: async (id) => { for (const [k, x] of store) if (x.logId === id) store.delete(k); } };
  const backup = createBackup({ storage, config, photos });
  const sharing = createSharing({ backup, storage, photos });
  await backup.signUp(`share${++n}@test.example`, 'a-long-password');
  assert.equal(backup.status().error, '');
  sharing.setName(name);
  const s = await backup.session();
  return { m, storage, store, backup, sharing, ...s, joined: () => readJoined(storage), set: (l) => m.set(LOGS_KEY, JSON.stringify(l)), row: (walkId, who) => sharing.peopleFor(walkId).people.find((p) => p.name === who) };
}
async function linked() {
  const alex = await person('Alex', [walk('w1'), walk('w2')], [{ id: 'p1', logId: 'w1', blob: btoa('photo') }]);
  const sam = await person('Sam');
  const code = await alex.sharing.newLink(walk('w1'));
  const invite = await sam.sharing.openLink(code);
  await sam.sharing.joinLink(invite);
  await alex.sharing.look('w1');
  return { alex, sam, code, invite, sid: sam.joined()[0].joined.sid };
}

test('link, join, see the walk, then tap the name on the next one', async () => {
  const { alex, sam } = await linked();
  assert.equal(alex.row('w1', 'Sam').state, 'joined');
  await sam.sharing.sync();
  const [got] = sam.joined();
  assert.equal(got.found[0].speciesId, 'test-frog');
  assert.equal(got.joined.by, 'Alex');
  assert.deepEqual(got.joined.people, ['Sam']);
  assert.ok(!JSON.stringify(got).includes('private words'));
  assert.equal([...sam.store.values()][0].blob, btoa('photo'));
  assert.equal(sam.sharing.peopleFor('w1').people[0].name, 'Alex');

  await alex.sharing.ask(walk('w2'), alex.row('w2', 'Sam'));
  assert.equal(alex.row('w2', 'Sam').state, 'asked');
  await sam.sharing.sync();
  assert.equal(sam.joined().length, 1); // nothing until the yes
  const [ask] = sam.sharing.asks();
  assert.equal(ask.fromName, 'Alex');
  await denied(sam.api.get(sam.token, `shares/${ask.sid}`));
  await sam.sharing.accept(ask);
  assert.equal(sam.joined().length, 2);
  assert.equal(sam.sharing.asks().length, 0);

  // An edit reaches them. Leaving takes it off their phone only.
  alex.set([walk('w1', { hours: 3 }), walk('w2')]);
  await alex.sharing.sync();
  await sam.sharing.sync();
  const w1 = sam.joined().find((l) => l.hours === 3);
  assert.ok(w1);
  await sam.sharing.leave(w1.joined.sid);
  await sam.sharing.sync();
  assert.equal(sam.joined().length, 1);
  assert.equal(sam.store.size, 0);
  await denied(sam.api.get(sam.token, `shares/${w1.joined.sid}`));
  await alex.sharing.look('w1');
  assert.equal(alex.row('w1', 'Sam').state, 'off');
});

test('removed means out: no reading, no coming back with the old link or ask', async () => {
  const { alex, sam, code, sid } = await linked();
  await alex.sharing.remove(walk('w1'), alex.row('w1', 'Sam'));
  await denied(sam.api.get(sam.token, `shares/${sid}`));
  await denied(sam.api.get(sam.token, `shares/${sid}/photos/p1`));
  await assert.rejects(sam.sharing.openLink(code), (e) => ['LINK_USED', 'LINK_GONE'].includes(e.code));
  const join = (c) => sam.api.commit(sam.token, [{ path: `shares/${sid}/members/${sam.uid}`, fields: { name: 'Sam', code: c, joinedAt: 'x' } }]);
  await denied(join(code));
  await denied(join(''));
  await denied(join('a/b'));
  await sam.sharing.sync();
  assert.equal(sam.joined().length, 0);
  assert.equal(sam.store.size, 0);
});

test('an ask can be used once, and only while it stands', async () => {
  const { alex, sam } = await linked();
  await alex.sharing.ask(walk('w2'), alex.row('w2', 'Sam'));
  await sam.sharing.sync();
  const [ask] = sam.sharing.asks();
  // Joining without giving up the ask would leave a way back in.
  await denied(sam.api.commit(sam.token, [{ path: `shares/${ask.sid}/members/${sam.uid}`, fields: { name: 'Sam', code: '', joinedAt: 'x' } }]));
  await alex.sharing.remove(walk('w2'), alex.row('w2', 'Sam'));
  await denied(sam.sharing.accept(ask));
  await alex.sharing.ask(walk('w2'), alex.row('w2', 'Sam'));
  await sam.sharing.sync();
  await sam.sharing.decline(sam.sharing.asks()[0], { stop: true });
  await sam.sharing.sync();
  assert.equal(sam.sharing.asks().length, 0);
  await alex.sharing.remove(walk('w2'), alex.row('w2', 'Sam')); // already declined: still fine
  await assert.rejects(alex.sharing.ask(walk('w2'), alex.row('w2', 'Sam')), (e) => e.code === 'NEEDS_LINK');
});

test('outsiders get nothing, with or without an account', async () => {
  const { alex, sam, sid, code } = await linked();
  const eve = await person('Eve');
  for (const p of [`shares/${sid}`, `shares/${sid}/photos/p1`, `shares/${sid}/members/${sam.uid}`, `users/${alex.uid}/walks/w1`, `users/${alex.uid}/sharing/w1`, `users/${alex.uid}/people/${sam.uid}`]) {
    await denied(eve.api.get(eve.token, p));
    assert.equal((await fetch(`${config.store}/projects/${config.projectId}/databases/(default)/documents/${p}`)).status, 403);
  }
  for (const p of ['shares', 'invites', `shares/${sid}/members`, `shares/${sid}/photos`, 'users', `users/${alex.uid}/walks`]) await denied(eve.api.list(eve.token, p, ['name']));
  // A member sees the walk, never the rest of the owner's things or who else was asked.
  for (const p of [`users/${alex.uid}/walks/w1`, `users/${alex.uid}/walks/w2`, `users/${alex.uid}/sharing/w1`]) await denied(sam.api.get(sam.token, p));
  await denied(sam.api.list(sam.token, `shares/${sid}/members`, ['name']));
  // Writing.
  const put = (who, path, fields) => who.api.commit(who.token, [{ path, fields }]);
  const share = await sam.api.get(sam.token, `shares/${sid}`);
  await denied(put(sam, `shares/${sid}`, { owner: alex.uid, json: '{}', hash: 'x' }));
  await denied(put(sam, `shares/${sid}`, { owner: sam.uid, json: share.json, hash: 'x' }));
  await denied(put(sam, `shares/${sid}/photos/p2`, { type: 'image/jpeg' }));
  await denied(put(eve, `shares/${sid}/members/${eve.uid}`, { name: 'Eve', code: '', joinedAt: 'x' }));
  await denied(put(eve, `shares/${sid}/members/${eve.uid}`, { name: 'Eve', code, joinedAt: 'x' }));
  await denied(put(alex, `shares/${sid}/members/${eve.uid}`, { name: 'Eve', code: '', joinedAt: 'x' })); // nobody is added without a yes
  await denied(eve.api.commit(eve.token, [{ path: `shares/${sid}/members/${sam.uid}`, remove: true }]));
  // No asking someone who never linked with you, or about a walk that is not yours.
  const ask = { from: eve.uid, fromName: 'Eve', place: 'x', date: '2030-01-02', hours: '2', species: '0' };
  await denied(put(eve, `users/${sam.uid}/asks/${sid}`, ask));
  await denied(put(alex, `users/${sam.uid}/asks/${sid}`, { ...ask, from: eve.uid }));
  await denied(put(alex, `users/${sam.uid}/asks/${'0'.repeat(32)}`, { ...ask, from: alex.uid }));
  // No link to a walk that is not yours, none that lasts for ever.
  const invite = { owner: eve.uid, ownerName: 'Eve', sid, usedBy: '', expires: String(Date.now() + 1000), place: 'x', date: 'x', hours: '1', species: '0' };
  await denied(put(eve, `invites/${'1'.repeat(32)}`, invite));
  await denied(put(alex, `invites/${'1'.repeat(32)}`, { ...invite, owner: alex.uid, expires: String(Date.now() + 90 * 86400000) }));
});

test('a link works for one person, not after it runs out, and not on another walk', async () => {
  const { alex, sam, sid } = await linked();
  const eve = await person('Eve');
  const second = await alex.sharing.newLink(walk('w1'));
  const v = await eve.sharing.openLink(second);
  const { id, updateTime, ...fields } = v;
  // Pointing the used link at another walk.
  const own = await person('Kim', [walk('k1')]);
  await own.sharing.newLink(walk('k1'));
  const other = JSON.parse(own.m.get('hf.sharing.v1')).walks.k1.sid;
  await denied(eve.api.commit(eve.token, [{ path: `invites/${id}`, fields: { ...fields, sid: other, usedBy: eve.uid } }, { path: `shares/${other}/members/${eve.uid}`, fields: { name: 'Eve', code: id, joinedAt: 'x' } }]));
  await denied(eve.api.commit(eve.token, [{ path: `invites/${id}`, fields: { ...fields, usedBy: eve.uid } }, { path: `shares/${other}/members/${eve.uid}`, fields: { name: 'Eve', code: id, joinedAt: 'x' } }]));
  await eve.sharing.joinLink(v);
  assert.equal(eve.joined()[0].joined.sid, sid);
  await assert.rejects(own.sharing.openLink(second), (e) => e.code === 'LINK_USED');
  await denied(own.sharing.joinLink(v));
  // Run out.
  const old = '2'.repeat(32);
  await alex.api.commit(alex.token, [{ path: `invites/${old}`, fields: { ...fields, owner: alex.uid, usedBy: '', expires: String(Date.now() - 1000) } }]);
  await assert.rejects(own.sharing.openLink(old), (e) => e.code === 'LINK_OLD');
  await denied(own.sharing.joinLink({ ...fields, id: old, owner: alex.uid, expires: String(Date.now() - 1000) }));
  await alex.sharing.cancelLinks(walk('w1'));
  assert.equal(alex.sharing.peopleFor('w1').links, 0);
  assert.equal(sam.joined().length, 1);
});

test('deleting the walk ends it for everyone; a phone that has not loaded it does not', async () => {
  const { alex, sam, sid } = await linked();
  const code = await alex.sharing.newLink(walk('w1'));
  await alex.backup.sync();
  alex.m.delete(LOGS_KEY); // storage lost, not deleted
  await alex.sharing.sync();
  await sam.sharing.sync();
  assert.equal(sam.joined().length, 1);
  await alex.backup.sync();
  alex.set(JSON.parse(alex.m.get(LOGS_KEY)).filter((l) => l.id !== 'w1'));
  await alex.backup.sync();
  await alex.sharing.sync();
  await sam.sharing.sync();
  assert.equal(sam.joined().length, 0);
  assert.equal(await sam.api.find(sam.token, `invites/${code}`), null);
  await denied(sam.api.get(sam.token, `shares/${sid}/photos/p1`));
});
