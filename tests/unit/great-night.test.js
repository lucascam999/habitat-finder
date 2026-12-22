import test from 'node:test';
import assert from 'node:assert/strict';
import { alertIssue, strictFetcher } from '../../src/great-night.js';

// Made-up spot.
const row = { id: 'possum-gully', name: 'Possum Gully Track', km: 4.6, score: 8, snakes: 40, frogs: 90, geckos: 30, dusk: 0, likely: ['Example Frog 70%'], vetoes: [] };

test('no alert when nothing reaches the threshold', () => {
  assert.equal(alertIssue({ date: '2026-12-22', threshold: 8, great: [] }, { owner: 'someone' }), null);
});

test('alert names the best spot, notifies the owner and links the app', () => {
  const issue = alertIssue({ date: '2026-12-22', threshold: 8, great: [row, { ...row, id: 'b', name: 'B' }] }, { owner: 'someone' });
  assert.equal(issue.title, 'Great night tonight: Possum Gully Track 8.0/10 (Tue 22 Dec)');
  assert.deepEqual(issue.assignees, ['someone']);
  assert.match(issue.body, /^@someone 2 spots score 8\/10 or better/);
  assert.match(issue.body, /#spot=possum-gully\)/);
  assert.match(issue.body, /never a guarantee/);
});

test('a test alert says it is one', () => {
  const issue = alertIssue({ date: '2026-12-22', threshold: 4, great: [row] }, { owner: 'someone', test: true });
  assert.match(issue.title, /^Test alert: /);
  assert.match(issue.body, /not a great night/);
});

test('strict fetcher retries, then records the failure', async () => {
  let calls = 0;
  const flaky = strictFetcher({ waitMs: 0, fetcher: async () => ({ ok: ++calls > 1, status: 503 }) });
  assert.equal((await flaky.run('https://example.org/x')).ok, true);
  assert.equal(flaky.state.failed, null);

  const down = strictFetcher({ waitMs: 0, fetcher: async () => ({ ok: false, status: 429 }) });
  await assert.rejects(down.run('https://example.org/x'));
  assert.equal(down.state.failed, 'example.org: HTTP 429');
});
