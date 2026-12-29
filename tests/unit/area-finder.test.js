import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { LIMITS } from '../../src/feasibility.js';

const cfg = JSON.parse(readFileSync(new URL('../../scripts/areas/config.json', import.meta.url), 'utf8'));

test('the area finder uses the same walk limits as hand-checked spots', () => {
  for (const [k, v] of Object.entries(cfg.feasibility)) assert.equal(v, LIMITS[k], k);
});

test('unchecked spots never reach the app: only data.js may read them, to validate the file', () => {
  for (const f of ['main.js', 'map.js', 'spot-filter.js', 'targets.js']) {
    assert.doesNotMatch(readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8'), /data\.candidates|unverified/i, f);
  }
});

test('names that mean danger or no entry are refused, and names of Aboriginal sites are not', () => {
  const re = new RegExp(cfg.rejectNames.join('|'), 'i');
  for (const n of ['Hat Hill Canyon Entry Track', 'Lambs Hill Exit Track', 'Private Road']) assert.match(n, re);
  for (const n of ['Boronia Point Trail', 'Waterfall Track', 'Red Hands Cave Track', 'Elvina Trail', 'Aboriginal Heritage Walk']) assert.doesNotMatch(n, re);
});

test('the shortlist still refuses historic sites, and only relaxes nature reserves', () => {
  const strict = cfg.skipParkTypes.split('|');
  assert.deepEqual(strict.filter((t) => !cfg.skipParkTypesShortlist.split('|').includes(t)), ['nature reserve']);
});

test('published walks: every record has a National Parks link and a point in or beside NSW', () => {
  const { walks } = JSON.parse(readFileSync(new URL('../../scripts/areas/published.json', import.meta.url), 'utf8'));
  assert.ok(walks.length > 600);
  for (const w of walks) {
    assert.match(w.url, /^https:\/\/www\.nationalparks\.nsw\.gov\.au\/things-to-do\//);
    assert.ok(w.lat > -38 && w.lat < -28 && w.lng > 140 && w.lng < 160, w.name);
  }
});

test('the finder has a worth for every kind of habitat on the map, so a new one cannot stop a search', () => {
  const { $defs, properties } = JSON.parse(readFileSync(new URL('../../schemas/routes.schema.json', import.meta.url), 'utf8'));
  const kinds = [...JSON.stringify({ $defs, properties }).matchAll(/"enum":(\[[^\]]*"heath-rock"[^\]]*\])/g)].flatMap((m) => JSON.parse(m[1]));
  assert.ok(kinds.length > 3);
  for (const k of kinds) assert.equal(typeof cfg.zoneWeight[k], 'number', k);
});

test('only too little real bush, or being closed now, may leave a place out (Lucas, 29 Dec 2026)', () => {
  const src = readFileSync(new URL('../../scripts/areas/progress.py', import.meta.url), 'utf8');
  const allowed = [...src.match(/^ALLOWED = \{(.*?)\}/ms)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(allowed, ['not enough bush', 'closed now']);
  const never = src.match(/^NEVER = \{(.*?)\}/ms)[1];
  for (const r of ['crocodiles', 'closing hours', 'gate may lock', 'aboriginal site', 'no car park mapped', 'few records', 'no parking', 'no track', 'too short', 'near a live spot', 'beside houses', 'cliffs', 'steep', 'rough 4wd', 'not confirmed open', 'land owner not shown', 'private land', 'no entry', 'unsafe']) {
    assert.ok(never.includes(`'${r}'`), r);
  }
  const real = readFileSync(new URL('../../scripts/areas/shortlist.py', import.meta.url), 'utf8').match(/^REAL = \{(.*?)\}/ms)[1];
  assert.deepEqual([...real.matchAll(/'([^']+)'/g)].map((m) => m[1]), ['no mapped bush along its tracks', 'named in a current NPWS closure notice']);
});

test('every note the finder puts on a walk is worded for the person checking it', () => {
  const find = readFileSync(new URL('../../scripts/areas/find.py', import.meta.url), 'utf8');
  const list = readFileSync(new URL('../../scripts/areas/shortlist.py', import.meta.url), 'utf8');
  const named = [...find.matchAll(/notes\.append\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(named.length > 5);
  const worded = list.match(/^NOTES = \{(.*?)\}/ms)[1];
  for (const n of named.filter((x) => x !== 'unnamed track on one map only')) assert.ok(worded.includes(`'${n}'`), n); // that one already has its own line
});

test('every area finder script is whole: Python can read it', () => {
  const dir = new URL('../../scripts/areas/', import.meta.url).pathname;
  const run = spawnSync('python3', ['-I', '-c', 'import ast, pathlib, sys\nfor f in pathlib.Path(sys.argv[1]).glob("*.py"): ast.parse(f.read_text(), str(f))', dir], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});
