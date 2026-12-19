// House style: no em-dashes anywhere Lucas reads (app copy, data, docs, comments).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT } from './helpers.js';

const SKIP = new Set(['node_modules', '.git', 'test-results', 'playwright-report', 'vendor']);
const EXT = /\.(js|mjs|json|html|css|md|ya?ml)$/;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || name === 'package-lock.json') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (EXT.test(name)) yield path;
  }
}

test('no em-dashes in any project file', () => {
  const EM_DASH = String.fromCharCode(0x2014);
  const hits = [];
  for (const path of walk(ROOT)) {
    readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
      if (line.includes(EM_DASH)) hits.push(`${relative(ROOT, path)}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, [], `Em-dashes found:\n${hits.join('\n')}`);
});
