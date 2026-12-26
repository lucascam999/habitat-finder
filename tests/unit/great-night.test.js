import test from 'node:test';
import assert from 'node:assert/strict';
import { alertIssue, strictFetcher } from '../../src/great-night.js';

// Made-up spot.
const row = { id: 'possum-gully', name: 'Possum Gully Track', km: 4.6, score: 8, snakes: 40, frogs: 90, geckos: 30, dusk: 0, likely: ['Example Frog 70%'], vetoes: [] };

const night = { date: '2026-12-22', threshold: 9, rating: 9.2, great: true, best: [row, { ...row, id: 'b', name: 'B' }] };

test('no alert below the bar', () => {
  assert.equal(alertIssue({ ...night, rating: 8.9, great: false }, { owner: 'someone' }), null);
});

test('alert rates the night, lists the best spots, notifies the owner and links the app', () => {
  const issue = alertIssue(night, { owner: 'someone' });
  // The workflow finds repeats by the text before ":" and the date in brackets.
  assert.equal(issue.title, 'Great night tonight: better than 9 in 10 nights (Tue 22 Dec)');
  assert.equal(issue.assignees, undefined);
  assert.match(issue.body, /^@someone tonight is one of the best nights of the year/);
  assert.match(issue.body, /#spot=possum-gully\)/);
  assert.match(issue.body, /never a guarantee/);
});

test('a test alert says it is one', () => {
  const issue = alertIssue({ ...night, threshold: 4, rating: 4.4 }, { owner: 'someone', test: true });
  assert.match(issue.title, /^Test alert: /);
  assert.match(issue.body, /bar lowered\. Tonight is better than about 4 in 10/);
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
