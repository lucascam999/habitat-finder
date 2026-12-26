// Field tips: every record passes, points at a real species, and never tells
// anyone to handle an animal or turn over its home.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson, loadFiles, loadSchemas } from './helpers.js';
import { checkAll } from '../../src/data.js';
import { KINDS, TICKS_KEY, readTicks } from '../../src/field-tips.js';

const { records } = readJson('data/field-tips.json');
const { data, issues } = checkAll(loadFiles('data'), loadSchemas());
const lines = records.flatMap((r) => [
  ...(r.lead ? [[r.id, r.lead]] : []),
  ...r.tips.map((t) => [r.id, `${t.title}. ${t.text}`]),
  ...(r.facts || []).map((f) => [r.id, f.text])
]);

test('every tip record passes its checks', () => {
  assert.deepEqual(issues.filter((i) => i.dataset === 'field-tips'), []);
  assert.equal(data['field-tips'].length, records.length);
});

test('each kind of animal has general tips', () => {
  assert.deepEqual(records.filter((r) => r.kind === 'animals').map((r) => r.id).sort(), KINDS.map(([id]) => id).sort());
});

test('general tips say when they apply, so the checklist can group them; species tips do not', () => {
  for (const r of records) for (const t of r.tips) assert.equal(Boolean(t.when), r.kind === 'animals', `${r.id}: ${t.title}`);
});

test('ticks last one outing, past midnight included', () => {
  const at = Date.parse('2026-12-27T10:00:00Z');
  const store = { getItem: (k) => (k === TICKS_KEY ? JSON.stringify({ at, done: ['frog|A'] }) : null) };
  assert.ok(readTicks(store, at + 5 * 3600000).has('frog|A'));
  assert.equal(readTicks(store, at + 13 * 3600000).size, 0);
});

test('every species shown has tips, or facts alone when it is not a field target', () => {
  const have = new Map(records.filter((r) => r.kind === 'species').map((r) => [r.id, r]));
  const pets = new Set(data.species.filter((s) => s.escapee).map((s) => s.id));
  const missing = data['species-profiles'].filter((p) => {
    const r = have.get(p.id);
    if (pets.has(p.id)) return false;
    return (p.how?.methods || []).includes('not-a-field-target') ? !r?.facts?.length : !(r?.tips.length >= 2);
  }).map((p) => p.id);
  assert.deepEqual(missing, []);
});

test('short enough to read by torch', () => {
  for (const r of records) for (const t of r.tips) {
    assert.ok(t.title.length <= 60, `${r.id}: ${t.title}`);
    assert.ok(t.text.length <= 260, `${r.id}: ${t.title}`);
  }
});

test('no advice to handle animals or turn over rocks and logs', () => {
  // Fine when the same sentence says not to.
  const bad = /\b(lift|flip|turn over|roll|pick (it|them) up|catch|grab|hold (it|them)|rake|dig (for|it|them))\b/i;
  const not = /\b(do not|don't|never|without|leave|no need)\b/i;
  for (const [id, text] of lines) for (const s of text.split(/(?<=[.!?])\s+/)) {
    assert.ok(!bad.test(s) || not.test(s), `${id}: ${s}`);
  }
});
