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

// Nearly every record is good, so a yes or no comes first, from tests built once
// per schema; check() above then says what is wrong and where. The two must
// agree (tests/unit/validate.test.js runs both on the same good and bad values).
const built = new WeakMap(); // root -> schema -> its test (a shared $def can mean another thing in another file)
function testOf(schema, root) {
  if (!built.has(root)) built.set(root, new WeakMap());
  const tests = built.get(root);
  if (!tests.has(schema)) tests.set(schema, build(schema, root));
  return tests.get(schema);
}
function build(schema, root) {
  for (const key of Object.keys(schema)) if (!SUPPORTED.has(key)) return () => false; // check() names it
  if (schema.$ref) {
    let to = null; // looked up on first use, so a schema may refer to itself
    return (v) => (to ??= testOf(resolveRef(schema.$ref, root), root))(v);
  }
  const types = schema.type === undefined ? null : [].concat(schema.type);
  const allowed = schema.enum ? new Set(schema.enum) : null;
  const pattern = schema.pattern ? new RegExp(schema.pattern) : null;
  const format = schema.format ? FORMATS[schema.format] ?? (() => false) : null;
  const props = Object.entries(schema.properties || {}).map(([key, sub]) => [key, testOf(sub, root)]);
  const known = new Set(Object.keys(schema.properties || {}));
  const required = schema.required || [];
  const closed = schema.additionalProperties === false;
  const oddExtra = !closed && schema.additionalProperties !== undefined && schema.additionalProperties !== true;
  const each = schema.items ? testOf(schema.items, root) : null;
  return (v) => {
    if (types && !types.some((t) => typeMatches(v, t))) return false;
    if (schema.const !== undefined && v !== schema.const) return false;
    if (allowed && !allowed.has(v)) return false;
    if (typeof v === 'string') return !(v.length < schema.minLength) && !(pattern && !pattern.test(v)) && !(format && !format(v));
    if (typeof v === 'number') return !(v < schema.minimum) && !(v > schema.maximum);
    if (Array.isArray(v)) return !(v.length < schema.minItems) && !(v.length > schema.maxItems) && (!each || v.every(each));
    if (v === null || typeof v !== 'object') return true;
    if (oddExtra) return false;
    return required.every((key) => key in v) && props.every(([key, ok]) => !(key in v) || ok(v[key])) && (!closed || Object.keys(v).every((key) => known.has(key)));
  };
}

/** The long way, for every value: every problem with where it is. */
export function problems(value, schema, root = schema, path = '$') {
  const errors = [];
  check(value, schema, root, path, errors);
  return errors;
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
  return testOf(schema, root)(value) ? [] : problems(value, schema, root, path);
}
