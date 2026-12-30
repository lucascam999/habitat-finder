import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coolCut, curvesFor, FIRST, monthChances, MOST, newForYou, nextWords, parkNames, reachOf, waitFor } from '../../src/next-new.js';

const row = (id, chance) => ({ id, chance });
const seen = { seen: true };

test('only animals not seen yet, most likely first; heard still counts as new', () => {
  const rows = [row('a', 0.6), row('b', 0.5), row('c', 0.4), row('rare', 0.001)];
  const out = newForYou(rows, { life: new Map([['a', seen], ['b', { seen: false }]]), targets: new Set() });
  assert.deepEqual(out.likely.map((r) => r.id), ['b', 'c']);
});

test('an empty life list gets everything, and the list is kept short', () => {
  const rows = Array.from({ length: 40 }, (_, i) => row(`s${i}`, 0.9 - i / 100));
  const out = newForYou(rows, { life: new Map(), targets: new Set() });
  assert.equal(out.likely.length, MOST);
  assert.equal(out.likely[0].id, 's0');
});

test('targets are listed once, and one on no walk is said', () => {
  const rows = Array.from({ length: 20 }, (_, i) => row(`s${i}`, 0.9 - i / 100));
  const out = newForYou(rows, { life: new Map([['done', seen]]), targets: new Set(['s1', `s${FIRST + 1}`, 's18', 'gone', 'done']) });
  assert.deepEqual(out.targets.map((r) => r.id), [`s${FIRST + 1}`, 's18']);
  assert.ok(out.likely.some((r) => r.id === 's1'));
  assert.ok(!out.likely.some((r) => r.id === `s${FIRST + 1}`));
  assert.deepEqual(out.missing, ['gone']);
});

test('a park is named only when it holds more than one walk', () => {
  const parkOf = parkNames([{ accessId: 'x' }, { accessId: 'y' }, { accessId: 'z' }], [{ id: 'x', npwsPark: 'Big Park' }, { id: 'y', npwsPark: 'Big Park' }, { id: 'z', name: 'Small Reserve' }]);
  assert.equal(parkOf({ accessId: 'x' }), 'Big Park');
  assert.equal(parkOf({ accessId: 'z' }), null);
});

const models = new Map(JSON.parse(readFileSync(new URL('../../data/scoring-model.json', import.meta.url), 'utf8')).groups.map((g) => [g.id, g]));

test('the weather to wait for reads well for every animal, warm month or cold', () => {
  for (const [group, gm] of models) for (const id of ['none', ...(gm.guilds ?? []).flatMap((g) => g.species)]) for (const reach of [null, 14, 40]) {
    const { model } = curvesFor(models, group, id);
    const said = waitFor(model, { day: group === 'dusk', reach, month: 'July' });
    assert.match(said, /^([A-Z][a-z, ]* (day|night)|Day|Night)(, |$)/, `${id}: ${said}`);
    assert.doesNotMatch(said, /NaN|undefined|null|,,/, `${id}: ${said}`);
    if (reach === 14 && /or more/.test(said)) assert.ok(Number(said.match(/(\d+)° or more/)[1]) <= 14, `${id}: ${said}`);
  }
});

test('a cold month never counts a warm night it does not get', () => {
  const region = { climate: { evening: [22, 21, 20, 17, 14, 11, 10, 12, 14, 17, 18, 21] } };
  const { model } = curvesFor(models, 'geckos', 'none');
  assert.equal(coolCut(model, reachOf(region, 'geckos', '2027-01-15')), 1);
  assert.ok(coolCut(model, reachOf(region, 'geckos', '2027-07-15')) < 0.3);
  assert.equal(coolCut(model, null), 1, 'a region with no climate is left alone');
});

test('the nearest of the walks that are as good is named, and a threatened animal never gets one', async () => {
  const spots = [{ id: 'far', name: 'Far Walk', accessId: 'x' }, { id: 'near', name: 'Near Walk', accessId: 'x' }, { id: 'poor', name: 'Poor Walk', accessId: 'x' }];
  const presence = { far: 0.9, near: 0.85, poor: 0.1 };
  const scorer = {
    date: '2027-01-03', weatherBest: () => 1, modelsAt: () => models, profilesAt: () => new Map(['frog', 'secret'].map((id) => [id, { season: Array(12).fill(1) }])),
    scoreGiven: (s) => ({ region: 'r', groups: { frogs: { id: 'frogs', species: ['frog', 'secret'].map((id) => ({ speciesId: id, presence: presence[s.id], p2: 0.5 })) } } })
  };
  const rows = await monthChances({ spots, scorer, date: '2027-01-15', month: 'January', regionOf: () => null, kmTo: (s) => ({ far: 50, near: 5, poor: 1 })[s.id], parkOf: () => 'Big Park', speciesById: new Map([['frog', {}], ['secret', { threatened: true }]]) });
  assert.equal(rows.find((r) => r.id === 'frog').walk, 'Near Walk');
  const secret = rows.find((r) => r.id === 'secret');
  assert.equal(secret.park, 'Big Park');
  for (const k of ['walk', 'spotId', 'km']) assert.equal(secret[k], undefined);
});

test('the next good night is the first that suits the animal; a safety limit never does, and no forecast says nothing', async () => {
  const model = models.get('frogs');
  const best = (input) => { const f = model.factors.find((x) => x.input === input); return f.points.find((p) => p[1] === Math.max(...f.points.map((q) => q[1])))[0]; };
  const good = Object.fromEntries(model.factors.map((f) => [f.input, best(f.input)]));
  const poor = { ...good, tempWindow: 2 };
  const over = { ...good, [model.vetoes[0].input]: model.vetoes[0].above + 1 };
  const week = ['2027-01-03', '2027-01-04', '2027-01-05'];
  const nextWith = async (weather) => {
    const scorer = {
      date: week[0], weatherBest: () => 1, modelsAt: () => models, profilesAt: () => new Map([['frog', { season: Array(12).fill(1) }]]),
      scoreGiven: () => ({ region: 'r', groups: { frogs: { id: 'frogs', species: [{ speciesId: 'frog', presence: 0.5, p2: 0.5 }] } } }),
      nextDates: () => week, dayOver: () => false, weatherAt: (_, d) => (weather ? { night: weather[week.indexOf(d)], dusk: null } : null)
    };
    const [row] = await monthChances({ spots: [{ id: 'a', name: 'A' }], scorer, date: '2027-01-15', month: 'January', regionOf: () => null, kmTo: () => 1, parkOf: () => null, speciesById: new Map([['frog', {}]]) });
    return row.next();
  };
  assert.equal(await nextWith([good, good, good]), week[0]);
  assert.equal(await nextWith([poor, over, good]), week[2]);
  assert.equal(await nextWith([poor, over, poor]), null);
  assert.equal(await nextWith(null), undefined);
});

test('the next good night in words', () => {
  assert.equal(nextWords('2026-12-31', '2026-12-31', false), 'tonight');
  assert.equal(nextWords('2027-01-01', '2026-12-31', false), 'tomorrow');
  assert.equal(nextWords('2027-01-01', '2026-12-31', true), 'tomorrow');
  assert.equal(nextWords('2027-01-02', '2026-12-31', false), 'Sat 2 Jan');
});
