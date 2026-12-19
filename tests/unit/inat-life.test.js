import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inatLifeRows } from '../../src/inat-life.js';
import { lifeList } from '../../src/intel.js';

test('iNat observations become life list rows: subspecies roll up, earliest date kept, extras kept', () => {
  const byTaxon = new Map([[100, 'eastern-bluetongue'], [200, 'marsh-snake']]);
  const obs = [
    { observed_on: '2026-09-14', taxon: { id: 101, rank: 'subspecies', name: 'T. s. scincoides', ancestor_ids: [1, 100, 101] } },
    { observed_on: '2026-03-01', taxon: { id: 100, rank: 'species', name: 'T. scincoides', ancestor_ids: [1, 100] } },
    { observed_on: '2026-05-01', taxon: { id: 900, rank: 'species', name: 'Far away', preferred_common_name: 'Faraway Skink', ancestor_ids: [1, 900] } },
    { observed_on: '2026-05-02', taxon: { id: 5, rank: 'genus', name: 'Some genus', ancestor_ids: [1, 5] } }
  ];
  const rows = inatLifeRows(obs, byTaxon);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.find((r) => r.id === 'eastern-bluetongue'), { id: 'eastern-bluetongue', taxonId: 100, name: 'T. s. scincoides', commonName: 'T. s. scincoides', first: '2026-03-01', count: 2 });
  const life = lifeList([{ date: '2026-02-01', spotId: 's', found: [{ speciesId: 'marsh-snake', how: 'heard' }] }], [...rows, { id: 'marsh-snake', taxonId: 200, first: '2026-01-01', count: 1 }]);
  assert.equal(life.get('marsh-snake').seen, true);
  assert.equal(life.get('marsh-snake').firstFrom, 'inat');
  assert.equal(life.get('inat-900').extra, true);
});
