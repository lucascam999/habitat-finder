// The weekly recheck of tracks and source pages. Made-up spots and pages only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readJson } from './helpers.js';
import { allowed, askOrder, classify, collectPages, pageFlags, rememberPages, rememberTracks, report, resting, trackFlags } from '../../scripts/upkeep/core.mjs';

const PAGE = 'https://parks.example/walks/made-up-track';

test('pages are gathered from a spot, its route and its access record, not from sightings searches', () => {
  const pages = collectPages({
    spots: [{ id: 'made-up', accessId: 'made-up-park', route: { source: { url: `${PAGE}#map` } }, sightings: { source: { url: 'https://www.inaturalist.org/observations?lat=1' } } }],
    routes: [{ id: 'made-up', sources: [{ url: PAGE }] }, { id: 'not-live', sources: [{ url: 'https://old.example/' }] }],
    access: [{ id: 'made-up-park', sources: [{ url: 'https://parks.example/' }] }, { id: 'unused', sources: [{ url: 'https://unused.example/' }] }]
  });
  assert.deepEqual([...pages], [[PAGE, ['made-up']], ['https://parks.example/', ['made-up']]]);
});

test('an answer is read for what it means', () => {
  const is = (r) => classify(PAGE, { status: 200, finalUrl: PAGE, title: 'Made-up Track', ...r });
  assert.equal(is({}), 'ok');
  assert.equal(is({ finalUrl: 'https://parks.example/new/made-up-track' }), 'ok', 'moved, but still there');
  assert.equal(is({ finalUrl: 'https://parks.example/' }), 'gone', 'sent to the front page');
  assert.equal(is({ status: 404 }), 'gone');
  assert.equal(is({ title: 'Page not found | Parks' }), 'gone');
  assert.equal(is({ status: 403 }), 'refused');
  assert.equal(is({ title: 'Just a moment...' }), 'refused');
  assert.equal(is({ status: 503 }), 'trouble');
  assert.equal(is({ error: 'getaddrinfo ENOTFOUND parks.example' }), 'gone');
  assert.equal(is({ error: 'ETIMEDOUT' }), 'trouble');
});

test('robots.txt is obeyed: only rules for every robot, the longest one wins', () => {
  const rules = 'User-agent: BadBot\nDisallow: /\n\nUser-agent: Other\nUser-agent: *\nDisallow: /private/\nAllow: /private/walks\nDisallow: /*.pdf$\nDisallow:\n';
  const may = (path) => allowed(rules, `https://parks.example${path}`);
  assert.deepEqual(['/walks', '/private/x', '/private/walks/a', '/map.pdf', '/map.pdf?v=1'].map(may), [true, false, true, false, true]);
  assert.equal(allowed('', PAGE), true);
});

test('a page is flagged only when it is still gone a week later, and a site that said no is left alone', () => {
  const pages = new Map([[PAGE, ['made-up']]]);
  const one = rememberPages({}, { [PAGE]: 'gone' }, pages, '2026-01-07');
  assert.deepEqual(pageFlags(one, pages, '2026-01-07'), []);
  const two = rememberPages(one, { [PAGE]: 'gone' }, pages, '2026-01-14');
  assert.deepEqual(pageFlags(two, pages, '2026-01-14'), [{ issue: 'page-gone', url: PAGE, spots: ['made-up'], since: '2026-01-07' }]);
  assert.deepEqual(pageFlags(two, pages, '2026-01-14', [{ url: PAGE, reason: 'made up' }]), []);
  assert.deepEqual(pageFlags(rememberPages(two, { [PAGE]: 'ok' }, pages, '2026-01-21'), pages, '2026-01-21'), []);
  const down = rememberPages({}, { [PAGE]: 'trouble' }, pages, '2026-01-07');
  assert.deepEqual(pageFlags(down, pages, '2026-01-14'), []);
  assert.equal(pageFlags(down, pages, '2026-01-28')[0].issue, 'site-down');
  const no = rememberPages({}, { [PAGE]: 'refused' }, pages, '2026-01-07');
  assert.deepEqual(pageFlags(no, pages, '2026-06-07'), []);
  assert.ok(resting(no[PAGE], '2026-02-07') && !resting(no[PAGE], '2026-04-07'));
  assert.deepEqual(rememberPages(no, {}, pages, '2026-01-14'), no, 'not asked, so nothing new is claimed');
});

test('a broken connection is never reported as pages gone', () => {
  const urls = Array.from({ length: 30 }, (_, i) => `${PAGE}/${i}`);
  assert.throws(() => rememberPages({}, Object.fromEntries(urls.map((u) => [u, 'trouble'])), new Map(urls.map((u) => [u, []])), '2026-01-07'), /nothing was saved/);
});

const walk = (more) => ({ id: 'track', mode: 'walk', sig: 'a', goneM: 0, offM: 20, shutM: 0, busyM: 0, ...more });
const measured = (o, pinM = 5) => [{ id: 'made-up', pinM, options: [o] }];
const checks = new Map([['made-up', { parkingToRoadM: 5, options: [{ id: 'track', sig: 'a', unmappedM: 100, busyM: 0 }] }]]);
const issues = (o, pinM, settled) => trackFlags(measured(o, pinM), checks, rememberTracks({}, measured(walk()), '2026-01-01'), settled).map((f) => f.issue);

test('a track is flagged for what changed since its last full check', () => {
  assert.deepEqual(issues(walk({ goneM: 100 })), [], 'the check already knew');
  assert.deepEqual(issues(walk({ goneM: 400, goneAt: [-30, 150] })), ['track-gone']);
  assert.deepEqual(issues(walk({ offM: 300 })), ['track-moved']);
  assert.deepEqual(issues(walk({ shutM: 80 })), ['track-shut']);
  assert.deepEqual(issues(walk({ busyM: 90 })), ['busy-road']);
  assert.deepEqual(issues(walk(), 200), ['parking']);
  assert.deepEqual(issues(walk({ mode: 'cruise', goneM: 90 })), []);
  assert.deepEqual(issues(walk({ mode: 'cruise', goneM: 200 })), ['track-gone']);
  assert.deepEqual(issues(walk({ sig: 'b', goneM: 900 })), [], 'redrawn since');
  const settled = [{ spot: 'made-up', option: 'track', issue: 'track-shut', m: 80, reason: 'made up' }];
  assert.deepEqual(issues(walk({ shutM: 80 }), 5, settled), []);
  assert.deepEqual(issues(walk({ shutM: 400 }), 5, settled), ['track-shut'], 'worse than what was settled');
});

test('the first measurement stays until the line is redrawn', () => {
  const first = rememberTracks({}, measured(walk()), '2026-01-01');
  assert.equal(rememberTracks(first, measured(walk({ offM: 300 })), '2026-01-08')['made-up'].track.offM, 20);
  assert.equal(rememberTracks(first, measured(walk({ sig: 'b', offM: 300 })), '2026-01-08')['made-up'].track.offM, 300);
});

test('a wrong map is never reported as every track gone', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `made-up-${i}`, pinM: 5, options: [walk({ goneM: 900 })] }));
  const all = new Map(many.map((s) => [s.id, checks.get('made-up')]));
  assert.throws(() => trackFlags(many, all, {}), /nothing was saved/);
});

test('the report says what to look at, in plain words', () => {
  const text = report({
    today: '2026-01-14', map: '2026-01-01.0', spots: [{ id: 'made-up', name: 'Made-up Track' }],
    tracks: { measured: 1, modes: [['made-up track', 'walk']], flags: [{ issue: 'track-gone', spot: 'made-up', option: 'track', m: 300, at: [-30, 150] }] },
    pages: [{ issue: 'page-gone', url: PAGE, spots: ['made-up'], since: '2026-01-07' }],
    known: { [PAGE]: { is: 'gone' } }, pageSpots: new Map([[PAGE, ['made-up']]])
  });
  assert.match(text, /300 m of the track is no longer on the map/);
  assert.match(text, /is gone since 2026-01-07\. Used by Made-up Track/);
});

test('every settled entry names what it settles and says why', () => {
  for (const s of readJson('scripts/upkeep/settled.json').settled) {
    assert.ok(s.url || (s.spot && s.issue && s.m >= 0), JSON.stringify(s));
    assert.ok(s.reason?.length >= 20 && /^\d{4}-\d\d-\d\d$/.test(s.date), JSON.stringify(s));
  }
});

test('the newest map release is picked by date and number', () => {
  const src = execFileSync('python3', ['-I', '-c', `
import ast
tree = ast.parse(open('scripts/overture.py').read())
tree.body = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'newest' or isinstance(n, ast.Import) and n.names[0].name == 're']
ns = {}
exec(compile(tree, 'overture', 'exec'), ns)
print(ns['newest'](['release/2026-11-18.0', 'release/2026-12-16.2', 'release/2026-12-16.10/']))`], { encoding: 'utf8' });
  assert.equal(src.trim(), '2026-12-16.10');
});

test('pages are asked in turn: failed ones, new ones, then those asked longest ago', () => {
  const known = { a: { is: 'ok', asked: '2026-02-01' }, b: { is: 'ok', asked: '2026-01-01' }, c: { is: 'gone', asked: '2026-02-01' }, d: { is: 'trouble', asked: '2026-01-15' } };
  assert.deepEqual(askOrder(['a', 'b', 'c', 'd', 'e'], known), ['c', 'd', 'e', 'b', 'a']);
});
