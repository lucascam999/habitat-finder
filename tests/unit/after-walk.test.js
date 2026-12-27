import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASKS, answer, asksFor, cleanConditions, conditionRows } from '../../src/after-walk.js';
import { toSchemaRecord } from '../../src/log-core.js';
import { validate } from '../../src/validate.js';
import { walkRow } from '../../src/walk-patterns.js';
import { prints } from '../../src/backup-core.js';
import { learnFromWalks } from '../../src/scoring/learn.js';
import { loadSchemas } from './helpers.js';

const schema = loadSchemas()['walk-logs'];
const base = { id: '2030-01-02-x', date: '2030-01-02', spotId: 'x', hours: 2, method: 'walk', found: [], targets: [{ speciesId: 'f', group: 'frogs', presence: 0.8, p2: 0.5, exposure: 1 }], modelVersion: 'v', source: 's' };

test('the questions and the schema hold the same names', () => {
  const props = schema.$defs.record.properties.conditions.properties;
  assert.deepEqual(Object.keys(props), ASKS.map((a) => a.key));
  for (const a of ASKS) assert.deepEqual(props[a.key].enum, Object.keys(a.options));
});

test('one answer each, a second tap clears it, and a skipped question is never "none"', () => {
  let c = answer(undefined, 'frogs', 'few');
  c = answer(c, 'frogs', 'chorus');
  assert.deepEqual(c, { frogs: 'chorus' });
  assert.equal(cleanConditions(answer(c, 'frogs', 'chorus')), undefined);
  assert.deepEqual(cleanConditions({ frogs: 'toString', wind: 'still', other: 'x' }), { wind: 'still' });
  assert.deepEqual(conditionRows({ ground: 'wet' }, 'cruise'), [['Road surface', 'Wet']]);
});

test('drives and day walks are only asked what fits', () => {
  const keys = (w) => asksFor(w).map((a) => a.key);
  assert.equal(keys({ method: 'walk' }).length, 7);
  assert.deepEqual(keys({ method: 'cruise' }), ['frogs', 'wind', 'ground', 'insects', 'disturbance']);
  assert.ok(!keys({ method: 'walk', day: true }).includes('insects'));
});

test('answers are backed up and exported, and change no score', () => {
  const log = { ...base, conditions: { frogs: 'none', search: 'careful' } };
  const out = toSchemaRecord(log);
  assert.deepEqual(validate(out, schema.$defs.record, schema), []);
  assert.deepEqual(out.conditions, log.conditions);
  assert.equal('conditions' in toSchemaRecord(base), false);
  assert.deepEqual(walkRow(log).conditions, log.conditions);
  assert.equal(walkRow(base).conditions, null);
  assert.notEqual(prints(log).core, prints(base).core);
  assert.deepEqual(learnFromWalks([log]), learnFromWalks([base]));
});
