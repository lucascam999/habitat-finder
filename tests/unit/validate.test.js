import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DATASETS } from '../../src/data.js';
import { problems, validate } from '../../src/validate.js';
import { loadFiles, loadSchemas } from './helpers.js';

test('accepts a valid object', () => {
  const schema = { type: 'object', required: ['a'], additionalProperties: false, properties: { a: { type: 'integer', minimum: 1 } } };
  assert.deepEqual(validate({ a: 2 }, schema), []);
});

test('reports missing, unknown and out-of-range keys with paths', () => {
  const schema = { type: 'object', required: ['a', 'b'], additionalProperties: false, properties: { a: { type: 'integer', minimum: 1 }, b: { type: 'string' } } };
  const errors = validate({ a: 0, c: true }, schema);
  const messages = errors.map((e) => `${e.path} ${e.message}`);
  assert.ok(messages.includes('$ missing required key "b"'));
  assert.ok(messages.includes('$ unknown key "c"'));
  assert.ok(messages.includes('$.a must be >= 1'));
});

test('integer is a number but a float is not an integer', () => {
  assert.deepEqual(validate(3, { type: 'number' }), []);
  assert.equal(validate(3.5, { type: 'integer' }).length, 1);
});

test('nullable types, enum, const, pattern, formats', () => {
  assert.deepEqual(validate(null, { type: ['integer', 'null'] }), []);
  assert.equal(validate('certain', { enum: ['likely', 'possible', 'occasional'] }).length, 1);
  assert.equal(validate('exact', { const: 'area' }).length, 1);
  assert.equal(validate('24:00', { type: 'string', pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' }).length, 1);
  assert.deepEqual(validate('https://www.nationalparks.nsw.gov.au/', { type: 'string', format: 'uri' }), []);
  assert.equal(validate('not a url', { type: 'string', format: 'uri' }).length, 1);
  assert.equal(validate('2026-13-40', { type: 'string', format: 'date' }).length, 1);
});

test('resolves $defs references and checks array items', () => {
  const schema = { $defs: { n: { type: 'number' } }, type: 'array', minItems: 1, items: { $ref: '#/$defs/n' } };
  assert.deepEqual(validate([1, 2], schema), []);
  assert.equal(validate([], schema).length, 1);
  assert.equal(validate([1, 'x'], schema)[0].path, '$[1]');
});

test('throws on keywords it does not support, so schemas cannot silently skip checks', () => {
  assert.throws(() => validate({}, { oneOf: [] }), /not supported/);
});

test('the quick check and the full one agree on every record, good or spoilt', () => {
  const files = loadFiles('data');
  const schemas = loadSchemas();
  // One thing changed at a time, anywhere in a record: gone, unknown, or the wrong value.
  const spoil = (record, n) => {
    const copy = structuredClone(record);
    const places = [];
    const walk = (x) => { for (const k of Object.keys(x)) { places.push([x, k]); if (x[k] && typeof x[k] === 'object') walk(x[k]); } };
    walk(copy);
    const [at, k] = places[(n * 7919) % places.length];
    const how = n % 6;
    if (how === 0) delete at[k]; else if (how === 1 && !Array.isArray(at)) at.notInTheSchema = 1; else at[k] = [null, '', -1e9, 1e9, 'x y', {}][how];
    return copy;
  };
  let bad = 0;
  for (const name of DATASETS) {
    const schema = schemas[name];
    const records = files[name][schema.file.key];
    records.slice(0, 40).forEach((record, i) => {
      for (const r of [record, spoil(record, i), spoil(record, i + 101), spoil(record, i + 1003)]) {
        const full = problems(r, schema.$defs.record, schema);
        if (full.length) bad++;
        assert.deepEqual(validate(r, schema.$defs.record, schema), full, `${name} ${record.id}`);
      }
    });
  }
  assert.ok(bad > 200, `only ${bad} spoilt records`);
});
