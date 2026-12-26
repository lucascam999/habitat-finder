// ID photos: enough views of every species shown, credited and licensed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson, loadFiles, loadSchemas } from './helpers.js';
import { checkAll } from '../../src/data.js';
import { VIEW, photoSource } from '../../src/species-photos.js';

const species = readJson('data/species.json').species;
const photos = new Map(readJson('data/species-photos.json').photos.map((r) => [r.id, r]));

test('every species in Intel has at least 3 ID photos showing at least 2 kinds of view', () => {
  for (const sp of species.filter((s) => !s.escapee)) {
    const list = photos.get(sp.id)?.photos || [];
    if (sp.noOpenPhotos) { assert.equal(list.length, 0, `${sp.id} has photos now: drop noOpenPhotos`); continue; }
    if (sp.fewOpenPhotos) { assert.ok(list.length === 1 || list.length === 2, `${sp.id} has ${list.length} photos: drop fewOpenPhotos at 3`); continue; }
    assert.ok(list.length >= 3, `${sp.id} has ${list.length} photos (see scripts/species-photos.py)`);
    assert.ok(new Set(list.map((p) => p.view)).size >= 2, `${sp.id}: photos all show the same view`);
  }
});

test('view names match the schema', () => {
  assert.deepEqual(Object.keys(VIEW).sort(), readJson('schemas/species-photos.schema.json').$defs.photo.properties.view.enum.slice().sort());
});

test('threatened species photos never link to an observation', () => {
  const bad = species.filter((s) => s.threatened && photos.get(s.id)?.photos.some((p) => p.observationId));
  assert.deepEqual(bad.map((s) => s.id), []);
  assert.equal(photoSource({ observationId: 5 }, { threatened: true, inatTaxonId: 9 }), 'https://www.inaturalist.org/taxa/9');
  const files = loadFiles('tests/fixtures/good');
  files.species.species[0].threatened = true;
  files['species-photos'].photos[0].photos[0].observationId = 5;
  const { data, issues } = checkAll(files, loadSchemas());
  assert.equal(data['species-photos'].length, 0);
  assert.ok(issues.some((i) => i.dataset === 'species-photos'));
});
