// "How it lives" on species pages: plain wording, tied to the studied facts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson, loadFiles, loadSchemas } from './helpers.js';
import { checkAll } from '../../src/data.js';
import { groupTexts, lifeGroups, plain, stampOf } from '../../src/species-life.js';

const { records } = readJson('data/species-life.json');
const { profiles } = readJson('data/species-profiles.json');
const byId = new Map(records.map((r) => [r.id, r]));

test('every record passes its checks and has one group per heading', () => {
  const { data, issues } = checkAll(loadFiles('data'), loadSchemas());
  assert.deepEqual(issues.filter((i) => i.dataset === 'species-life'), []);
  assert.equal(data['species-life'].length, records.length);
  for (const r of records) assert.equal(new Set(r.groups.map((g) => g.about)).size, r.groups.length, r.id);
});

test('bullets are short, and nothing written for ourselves reaches the page', () => {
  for (const r of records) for (const g of r.groups) for (const p of g.points) assert.ok(p.length <= 190, `${r.id}: ${p}`);
  const ours = /abstract only|sources read|default to|fidelity|\bscore|et al\b|\bgravid\b|snout to vent/i;
  for (const p of profiles.filter((x) => byId.has(x.id))) {
    const fresh = new Set(byId.get(p.id).groups.filter((g) => g.of === stampOf(groupTexts(p, g.about))).map((g) => g.about));
    for (const g of lifeGroups(p, byId.get(p.id))) if (fresh.has(g.key)) for (const t of g.points) assert.ok(!ours.test(t), `${p.id}: ${t}`);
  }
  for (const p of profiles) for (const g of lifeGroups(p, byId.get(p.id))) for (const t of g.points) assert.ok(!/abstract only|sources read|\bscore[sd]?\b|low fidelity/i.test(t), `${p.id}: ${t}`);
});

test('a corrected fact shows at once, in place of the wording written before it', () => {
  const profile = { id: 'x', ecology: { facts: [{ topic: 'breeding', text: 'Lays 4 eggs (Shine 1980).' }] } };
  const record = { id: 'x', groups: [{ about: 'breeding', points: ['Lays four eggs.'], of: stampOf(groupTexts(profile, 'breeding')) }] };
  assert.deepEqual(lifeGroups(profile, record)[0].points, ['Lays four eggs.']);
  profile.ecology.facts[0].text = 'Lays 5 eggs (Shine 1980).';
  assert.deepEqual(lifeGroups(profile, record)[0].points, ['Lays 5 eggs.']);
});

test('citations and notes about what was read are taken out', () => {
  assert.equal(plain('Mostly insects (NSW BioNet).'), 'Mostly insects.');
  assert.equal(plain('Not given in the sources read. Close relatives eat spiders.'), 'Close relatives eat spiders.');
  assert.equal(plain('Not studied. Frogs default to high fidelity: most stay near their breeding water.'), '');
  assert.equal(plain('Eggs hatched at 25 C.'), 'Eggs hatched at 25 °C.');
});
