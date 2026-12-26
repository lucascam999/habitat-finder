import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, SETS, add, cut, joined, sync } from '../../scripts/records/sync.mjs';

// A small copy to play with: three records of every set.
function copy(t) {
  const root = `${mkdtempSync(join(tmpdir(), 'records-'))}/`;
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, set] of Object.entries(SETS)) {
    const from = `${ROOT}records/${name}/`;
    mkdirSync(`${root}records/${name}`, { recursive: true });
    mkdirSync(join(root, set.file, '..'), { recursive: true });
    const ids = readdirSync(from).filter((f) => !f.startsWith('_')).slice(0, 3);
    for (const f of [...ids, '_file.json', '_order.json']) cpSync(from + f, `${root}records/${name}/${f}`);
  }
  sync({ root });
  return root;
}
const read = (f) => readFileSync(f, 'utf8');

test('every joined file is its record files, in order, each once', () => {
  for (const [name, set] of Object.entries(SETS)) {
    const text = joined(name);
    const ids = JSON.parse(text)[set.key].map((r) => r[set.id || 'id']);
    const files = readdirSync(`${ROOT}records/${name}`).filter((f) => !f.startsWith('_')).map((f) => f.slice(0, -5));
    assert.deepEqual([...ids].sort(), files.sort(), name);
    assert.equal(read(ROOT + set.file), text, `${set.file} is up to date`);
    assert.equal(cut(text, set.key).items.length, ids.length);
  }
});

test('a new record in the joined file is saved to one new file and nothing else changes', (t) => {
  const root = copy(t);
  for (const [name, set] of Object.entries(SETS)) {
    const dir = `${root}records/${name}/`;
    const before = Object.fromEntries(readdirSync(dir).map((f) => [f, read(dir + f)]));
    const file = JSON.parse(read(root + set.file));
    file[set.key].push({ ...file[set.key][0], [set.id || 'id']: 'aa-made-up-spot' });
    writeFileSync(root + set.file, `${JSON.stringify(file)}\n`); // laid out differently on purpose
    sync({ root });
    const after = readdirSync(dir);
    assert.deepEqual(after.filter((f) => !(f in before)), ['aa-made-up-spot.json'], name);
    for (const [f, text] of Object.entries(before)) {
      if (f === '_file.json') continue; // the layout above changed it
      assert.deepEqual(JSON.parse(read(dir + f)), JSON.parse(text), `${name}/${f}`);
    }
    assert.equal(JSON.parse(read(root + set.file))[set.key].at(-1)[set.id || 'id'], 'aa-made-up-spot', 'newer records follow the older ones');
  }
});

test('records changed on disk reach the joined file, numbers keep how they were written', (t) => {
  const root = copy(t);
  const f = `${root}records/routes/zz-made-up.json`;
  writeFileSync(f, '{"id":"zz-made-up","options":[],"climbM":3.0}\n');
  sync({ root });
  assert.ok(read(`${root}data/routes.json`).endsWith(',{"id":"zz-made-up","options":[],"climbM":3.0}]}'));
  rmSync(f);
  sync({ root });
  assert.ok(!read(`${root}data/routes.json`).includes('zz-made-up'));
});

test('--add saves the routes in a build output and keeps the rest', (t) => {
  const root = copy(t);
  const count = JSON.parse(read(`${root}data/routes.json`)).routes.length;
  const out = `${root}out.json`;
  writeFileSync(out, '{"schemaVersion":1,"built":"2030-01-01","routes":[{"id":"zz-made-up","options":[]}]}');
  assert.deepEqual(add('routes', out, { root }), ['zz-made-up']);
  assert.equal(JSON.parse(read(`${root}data/routes.json`)).routes.length, count + 1);
});

test('stops when both sides changed, and says which to keep', (t) => {
  const root = copy(t);
  const file = `${root}data/access.json`;
  const [id] = readdirSync(`${root}records/access`).filter((f) => !f.startsWith('_'));
  const part = `${root}records/access/${id}`;
  const was = read(part);
  writeFileSync(file, read(file).replace('"id": "', '"note": "from the joined file",\n      "id": "'));
  writeFileSync(part, was.replace('"id": "', '"note": "from the record file",\n  "id": "'));
  assert.throws(() => sync({ root }), /both changed.*--take/);
  sync({ root, take: 'records' });
  assert.ok(read(file).includes('from the record file') && !read(file).includes('from the joined file'));
});

test('a record under the wrong file name or a broken file stops it', (t) => {
  const root = copy(t);
  writeFileSync(`${root}records/spots/zz-wrong.json`, '{"id":"other"}\n');
  assert.throws(() => sync({ root }), /file name must be the id/);
  writeFileSync(`${root}records/spots/zz-wrong.json`, '{"id":');
  assert.throws(() => sync({ root }), /records\/spots\/zz-wrong\.json/);
});
