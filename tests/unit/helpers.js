import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DATASETS, buildSchema } from '../../src/data.js';
import { sync } from '../../scripts/records/sync.mjs';

sync(); // so running one test file on its own never reads old data

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const readJson = (rel) => JSON.parse(readFileSync(ROOT + rel, 'utf8'));

export function loadSchemas() {
  const common = readJson('schemas/common.json');
  return Object.fromEntries(DATASETS.map((n) => [n, buildSchema(readJson(`schemas/${n}.schema.json`), common)]));
}

export function loadFiles(dir) {
  return Object.fromEntries(DATASETS.map((n) => {
    try {
      return [n, readJson(`${dir}/${n}.json`)];
    } catch {
      return [n, null];
    }
  }));
}
