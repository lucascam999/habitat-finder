import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { peakingList, seasonSource, seasonStage } from '../../src/peaking.js';

// Made-up curves: best in January (0) or July (6).
const summer = [1, 0.95, 0.7, 0.4, 0.2, 0.1, 0.1, 0.2, 0.4, 0.6, 0.8, 0.92];
const winter = [0.1, 0.2, 0.4, 0.6, 0.8, 0.9, 1, 0.8, 0.6, 0.4, 0.2, 0.1];
const prof = (season, total = 100) => ({ season, records: { total } });
const sp = (id, group = 'frogs') => ({ id, commonName: id, group });

test('stage compares a month with the species own best month', () => {
  assert.equal(seasonStage(prof(summer), 11).stage, 'peak');
  assert.equal(seasonStage(prof(summer.map((v) => v / 2)), 11).stage, 'peak', 'scale does not matter');
  assert.equal(seasonStage(prof(summer), 10).stage, 'building');
  assert.equal(seasonStage(prof(summer), 2).stage, 'easing');
  assert.equal(seasonStage(prof(winter), 11).stage, 'quiet');
  assert.equal(seasonStage(prof([0.8, 1, 0.7, 0.5, 0.3, 0.2, 0.2, 0.3, 0.6, 0.75, 0.7, 0.7]), 11).stage, 'building', 'December looks ahead to February');
  assert.equal(seasonStage(prof(summer), 2).best, 0);
  assert.equal(seasonStage(undefined, 2), null);
});

test('targets always show, best first; the rest only when peaking here on their own records', () => {
  const species = [sp('t-winter', 'snakes'), sp('t-summer'), sp('frog'), sp('frog-off'), sp('frog-few'), sp('frog-away'), sp('pet', 'geckos'), sp('day-skink', 'dusk')];
  const profiles = new Map(Object.entries({
    't-winter': prof(winter), 't-summer': prof(summer, 2), frog: prof(summer), 'frog-off': prof(winter),
    'frog-few': prof(summer, 3), 'frog-away': prof(summer), pet: prof(summer), 'day-skink': prof(summer)
  }));
  const out = peakingList(species, profiles, {
    month: 0, targets: new Set(['t-winter', 't-summer']),
    atSpots: new Set(species.map((s) => s.id).filter((id) => id !== 'frog-away')), skip: (s) => s.id === 'pet'
  });
  assert.deepEqual(out.targets.map((r) => r.sp.id), ['t-summer', 't-winter']);
  assert.equal(out.targets[0].borrowed, true);
  assert.deepEqual(out.night.map((r) => r.sp.id), ['frog']);
  assert.deepEqual(out.dusk.map((r) => r.sp.id), ['day-skink']);
});

test('the page says where its best months really come from', () => {
  const { profiles } = JSON.parse(readFileSync(new URL('../../data/activity-profiles.json', import.meta.url), 'utf8'));
  for (const p of profiles) {
    const said = seasonSource(p, null);
    assert.doesNotMatch(said, /undefined|null|few records there are/, `${p.id}: ${said}`);
    // Only an animal with records near Sydney may claim them.
    if (/from records around Sydney/.test(said)) assert.ok(p.records.total >= 20 && /^\d+ records \(season weight/.test(p.basis), `${p.id}: ${said}`);
    if (/iNaturalist/.test(p.basis)) assert.match(said, /sightings in /, p.id);
    if (/ group[;,]/.test(p.basis) && /season, hour/.test(p.basis)) assert.match(said, /usual pattern/, p.id);
  }
  const base = { id: 'a', basis: '4 records (season weight 0.06)', records: { total: 4 } };
  const region = { id: 'r', label: 'Hills', species: [{ id: 'a', season: [1], records: 30, seasonWeight: 0.33 }] };
  assert.match(seasonSource(base, region), /^Estimated from 30 records nearby \(Hills\).*blended with/);
  assert.match(seasonSource(base, null), /its own few records around Sydney/);
});
