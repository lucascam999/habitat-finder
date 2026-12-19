import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../../src/validate.js';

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
