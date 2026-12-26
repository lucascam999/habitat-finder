// Contours show steep ground, not what it is made of. A walk may only say
// "sandstone" at a rock stop where the state geology map shows sandstone there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));

test('rock stops name sandstone only where the geology map shows it', () => {
  const ground = new Map(read('spot-habitat').checks.map((c) => [c.id, c.ground]));
  const wrong = read('routes').routes
    .filter((r) => r.options.some((o) => (o.stops ?? []).some((s) => s.kind === 'rock' && /sandstone/i.test(s.text))))
    .filter((r) => !(ground.get(r.id)?.sandstonePct >= 50))
    .map((r) => r.id);
  assert.deepEqual(wrong, []);
});
