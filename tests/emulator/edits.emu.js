import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi } from '../../src/backup-api.js';

const config = { projectId: 'demo-habitat', apiKey: 'fake', auth: 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1', token: 'http://127.0.0.1:9099/securetoken.googleapis.com/v1/token', store: 'http://127.0.0.1:8080/v1' };
const api = createApi(config);
const no = (p, what) => assert.rejects(p, (e) => e.code === 'PERMISSION_DENIED', what);
let n = 0;
const join = () => api.signUp(`edits${++n}@test.example`, 'a-long-password');
const edit = (uid, over = {}) => ({ uid, json: '{"kind":"note"}', at: '2030-01-01T00:00:00Z', ...over });
const RULES = 'http://127.0.0.1:8080/emulator/v1/projects/demo-habitat:securityRules';
const text = readFileSync('scripts/backup/firestore.rules', 'utf8');
const publish = async (content) => assert.ok((await fetch(RULES, { method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }) })).ok);

test('spot edits: people reach only their own, the approver decides, everyone reads the result', async () => {
  const [boss, ann, bob] = [await join(), await join(), await join()];
  const put = (who, path, fields, when) => api.commit(who.idToken, [{ path, fields, when }]);
  const drop = (who, path) => api.commit(who.idToken, [{ path, remove: true }]);

  // Before the uid is filled in, nobody approves anything.
  await no(put(boss, 'public/spotEdits', { json: '{}' }), 'no approver yet');
  await no(api.list(boss.idToken, 'edits', ['json']), 'no approver yet');
  await publish(text.replaceAll('APPROVER_UID', boss.uid));
  try {
    await put(ann, 'edits/a1', edit(ann.uid));
    await put(ann, 'edits/a1', edit(ann.uid, { json: '{"kind":"parking"}' }));
    assert.equal((await api.find(ann.idToken, 'edits/a1')).uid, ann.uid);
    assert.equal(await api.find(ann.idToken, 'edits/none'), null);
    await drop(ann, 'edits/none');

    await no(api.find(bob.idToken, 'edits/a1'), 'another person reads it');
    await no(put(bob, 'edits/a1', edit(bob.uid)), 'another person takes it over');
    await no(drop(bob, 'edits/a1'), 'another person drops it');
    await no(api.list(bob.idToken, 'edits', ['json']), 'another person lists them');
    await no(put(bob, 'edits/b1', edit(ann.uid)), 'sent in another name');
    await no(put(bob, 'edits/b1', edit(bob.uid, { extra: 'x' })), 'extra field');
    await no(put(bob, 'edits/b1', edit(bob.uid, { json: 'x'.repeat(6001) })), 'too long');
    await no(put(bob, 'edits/B_1', edit(bob.uid)), 'bad id');
    await no(api.find(null, 'edits/a1'), 'no login');
    await no(put(bob, 'public/spotEdits', { json: '{}' }), 'another person publishes');

    assert.deepEqual((await api.list(boss.idToken, 'edits', ['json'])).map((d) => d.id), ['a1']);
    await api.commit(boss.idToken, [{ path: 'public/spotEdits', fields: { json: '{"edits":[]}' }, when: 'new' }, { path: 'edits/a1', remove: true }]);
    assert.equal((await api.find(null, 'public/spotEdits')).json, '{"edits":[]}');
    assert.equal(await api.find(ann.idToken, 'edits/a1'), null);
    await no(drop(boss, 'public/spotEdits'), 'nobody deletes it');
    await no(api.find(boss.idToken, `users/${ann.uid}/versions/profile`), 'the approver still cannot read anyone\'s account');
  } finally { await publish(text); }
});
