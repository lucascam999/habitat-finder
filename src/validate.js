// Small JSON Schema validator (a subset of draft 2020-12).
// Runs unchanged in the browser and in Node, so the app and the tests
// check data with exactly the same code.
//
// Supported keywords: type, enum, const, required, properties,
// additionalProperties (false only), items, minItems, maxItems,
// minimum, maximum, minLength, pattern, format ("uri", "date"), $ref to
// "#/$defs/<name>", oneOf is not supported on purpose (keep schemas simple).

const SUPPORTED = new Set([
  '$schema', '$id', '$defs', '$ref', 'title', 'description', 'type', 'enum', 'const',
  'required', 'properties', 'additionalProperties', 'items', 'minItems',
  'maxItems', 'minimum', 'maximum', 'minLength', 'pattern', 'format', 'examples'
]);

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function typeMatches(value, expected) {
  const actual = typeOf(value);
  if (expected === 'number') return actual === 'number' || actual === 'integer';
  return actual === expected;
}

const FORMATS = {
  uri: (v) => /^https?:\/\/[^\s]+$/.test(v),
  date: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
};

function resolveRef(ref, root) {
  const m = /^#\/\$defs\/([A-Za-z0-9_-]+)$/.exec(ref);
  if (!m || !root.$defs || !root.$defs[m[1]]) {
    throw new Error(`Unresolvable $ref: ${ref}`);
  }
  return root.$defs[m[1]];
}

function check(value, schema, root, path, errors) {
  for (const key of Object.keys(schema)) {
    if (!SUPPORTED.has(key)) throw new Error(`Schema keyword not supported: ${key} at ${path}`);
  }
  if (schema.$ref) {
    check(value, resolveRef(schema.$ref, root), root, path, errors);
    return;
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => typeMatches(value, t))) {
      errors.push({ path, message: `expected ${types.join(' or ')}, got ${typeOf(value)}` });
      return;
    }
  }
  if (schema.const !== undefined && value !== schema.const) {
    errors.push({ path, message: `must be ${JSON.stringify(schema.const)}` });
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push({ path, message: `must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}` });
  }
  const t = typeOf(value);
  if (t === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push({ path, message: `must have at least ${schema.minLength} characters` });
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      errors.push({ path, message: `does not match pattern ${schema.pattern}` });
    }
    if (schema.format) {
      const f = FORMATS[schema.format];
      if (!f) throw new Error(`Format not supported: ${schema.format}`);
      if (!f(value)) errors.push({ path, message: `is not a valid ${schema.format}` });
    }
  }
  if (t === 'number' || t === 'integer') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push({ path, message: `must be >= ${schema.minimum}` });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push({ path, message: `must be <= ${schema.maximum}` });
    }
  }
  if (t === 'array') {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push({ path, message: `must have at least ${schema.minItems} item(s)` });
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push({ path, message: `must have at most ${schema.maxItems} item(s)` });
    }
    if (schema.items) {
      value.forEach((item, i) => check(item, schema.items, root, `${path}[${i}]`, errors));
    }
  }
  if (t === 'object') {
    for (const key of schema.required || []) {
      if (!(key in value)) errors.push({ path, message: `missing required key "${key}"` });
    }
    const props = schema.properties || {};
    for (const [key, sub] of Object.entries(props)) {
      if (key in value) check(value[key], sub, root, `${path}.${key}`, errors);
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in props)) errors.push({ path, message: `unknown key "${key}"` });
      }
    } else if (schema.additionalProperties !== undefined && schema.additionalProperties !== true) {
      throw new Error(`Only additionalProperties: false is supported (at ${path})`);
    }
  }
}

/**
 * Validate a value against a schema.
 * @param {unknown} value
 * @param {object} schema  The schema to apply.
 * @param {object} [root]  Schema that holds $defs (defaults to schema).
 * @param {string} [path]  Path label used in error messages.
 * @returns {{path: string, message: string}[]} An empty array when valid.
 */
export function validate(value, schema, root = schema, path = '$') {
  const errors = [];
  check(value, schema, root, path, errors);
  return errors;
}
