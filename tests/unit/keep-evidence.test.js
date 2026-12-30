// The daily refresh cites records a little further out only when they exist
// (scripts/records/keep-evidence.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { reason } from '../../scripts/records/keep-evidence.mjs';

test('a cited reason names how many records, how far, and one to open', () => {
  assert.equal(reason([{ id: 7, km: 0.02 }], '2026-12-30'),
    'An iNaturalist research-grade record 0.1 km from this spot or its route (2026-12-30), such as https://www.inaturalist.org/observations/7. The daily count reaches only 3 km.');
  assert.match(reason([{ id: 1, km: 3.34 }, { id: 2, km: 9.6 }], '2026-12-30'), /^2 iNaturalist research-grade records 3\.3 to 9\.6 km .*observations\/1\./);
});
