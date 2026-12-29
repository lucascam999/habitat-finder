import test from 'node:test';
import assert from 'node:assert/strict';
import { easyFetch } from '../../src/easy-does-it.js';

test('after a refusal nothing is asked for until the pause has passed, and each new refusal waits longer', async () => {
  let clock = 0;
  let asked = 0;
  let answer = { status: 429, ok: false, headers: new Headers() };
  const go = easyFetch({ now: () => clock, get: async (url, o) => { if (o?.cache === 'only-if-cached') return { ok: url === 'on the phone' }; asked++; return answer; } });
  await Promise.all([go('a'), go('b'), go('c')]); // on their way together: one refusal
  await assert.rejects(go('d'), /pause/);
  assert.equal((await go('on the phone')).ok, true, 'what the phone holds still comes');
  assert.equal(asked, 3);
  clock = 5001;
  await go('d'); // refused again: twice as long
  clock = 12000;
  await assert.rejects(go('d'), /pause/);
  clock = 15002;
  answer = { status: 200, ok: true, headers: new Headers() };
  assert.equal((await go('d')).ok, true);
  assert.equal((await go('e')).ok, true);
  answer = { status: 429, ok: false, headers: new Headers({ 'retry-after': '20' }) };
  await go('f'); // the site says how long itself
  clock += 19000;
  await assert.rejects(go('f'), /pause/);
  clock += 1001;
  answer = { status: 404, ok: false, headers: new Headers() };
  assert.equal((await go('f')).status, 404); // a missing file is not a refusal
  assert.equal((await go('f')).status, 404);
});
