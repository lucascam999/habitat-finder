// ID photos: enough views of every species shown, credited and licensed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson, loadFiles, loadSchemas } from './helpers.js';
import { checkAll } from '../../src/data.js';
import { VIEW, photoSource, captionFor, zoomTo } from '../../src/species-photos.js';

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

test('feature photos say what to look for, after the first 2 or 3 views', () => {
  for (const r of photos.values()) {
    const first = r.photos.findIndex((p) => p.shows);
    if (first === -1) continue;
    assert.ok(first >= 2, `${r.id}: the main photos come first`);
    assert.ok(r.photos.slice(first).every((p) => p.shows), `${r.id}: a feature photo is out of order`);
    const said = r.photos.slice(first).map((p) => p.shows);
    assert.equal(new Set(said).size, said.length, `${r.id}: two photos make the same point`);
    for (const s of said) assert.match(s, /^\S.*[^\s.!]$/, `${r.id}: "${s}" is a phrase, not a sentence`);
  }
  assert.equal(captionFor({ view: 'head', shows: 'a red eye' }), 'Look for: a red eye');
  assert.equal(captionFor({ view: 'head' }), 'Head');
});

test('only feature photos zoom in, and never one licensed against altered copies', () => {
  const bad = [...photos.values()].flatMap((r) => r.photos.filter((p) => p.focus && (!p.shows || p.licence.endsWith('-nd'))).map((p) => `${r.id} ${p.photoId}`));
  assert.deepEqual(bad, []);
});

test('zooming in keeps the feature in the frame and leaves no blank edge', () => {
  assert.deepEqual(zoomTo([50, 50, 100], 1000, 750), { width: 100, left: -0, top: -0 });
  assert.deepEqual(zoomTo([50, 50, 50], 1000, 750), { width: 200, left: -50, top: -50 });
  for (const [w, h] of [[1024, 683], [683, 1024], [1024, 400]]) {
    for (const focus of [[0, 0, 40], [100, 100, 40], [50, 50, 100], [90, 10, 28]]) {
      const z = zoomTo(focus, w, h);
      const height = (z.width * (h / w)) / 0.75; // percent of the frame's height
      assert.ok(z.left <= 0 && z.left + z.width >= 99.99, `${w}x${h} ${focus}: sideways`);
      assert.ok(z.top <= 0 && z.top + height >= 99.99, `${w}x${h} ${focus}: up and down`);
    }
  }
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
