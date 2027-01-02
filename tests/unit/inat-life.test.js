import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inatLifeRows } from '../../src/inat-life.js';
import { byFamily, lifeList } from '../../src/intel.js';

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

test('an animal from overseas gets its family from the groups iNaturalist lists it in, and sorts by family, genus, species', () => {
  const obs = (id, name, up, rank = 'species') => ({ observed_on: '2026-10-01', taxon: { id, rank, name, ancestor_ids: [1, 2, ...up, id] } });
  const rows = inatLifeRows([
    obs(11, 'Phrynoidis asper', [20978, 21359, 10]), obs(12, 'Gekko gecko', [26036, 33177, 13]), obs(14, 'Cyrtodactylus peguensis', [26036, 33177, 15]),
    obs(16, 'Gekko athymus', [26036, 33177, 13]), obs(17, 'Unplaced thing', [20978])
  ], new Map());
  assert.equal(rows[0].family, 'Bufonidae');
  assert.equal(rows[4].family, undefined);
  const life = [...lifeList([], rows).values()].map((l) => ({ family: l.family, scientificName: l.name }));
  assert.deepEqual(life.sort(byFamily).map((l) => l.scientificName), ['Phrynoidis asper', 'Cyrtodactylus peguensis', 'Gekko athymus', 'Gekko gecko', 'Unplaced thing']);
});

// Per-phone iNaturalist username (Intel > Personalise).
import { OWNER_INAT_USER, cachedInatLife, cleanInatLogin, getInatUser, isOwner, refreshInatLife, repoWalksFor, setInatUser } from '../../src/inat-life.js';

function memStore(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

test('typed usernames are tidied: @, profile links and spaces; junk is refused', () => {
  assert.equal(cleanInatLogin('  @frog_fan-2 '), 'frog_fan-2');
  assert.equal(cleanInatLogin('https://www.inaturalist.org/people/someone?tab=x'), 'someone');
  assert.equal(cleanInatLogin('two words'), null);
  assert.equal(cleanInatLogin(''), null);
});

test('a new phone has no username, so no one else\'s life list or walks', async () => {
  const store = memStore();
  assert.equal(getInatUser(store), '');
  assert.equal(cachedInatLife(store), null);
  assert.deepEqual(repoWalksFor({ 'walk-logs': [{ id: 'w' }] }, store), []);
  let called = false;
  assert.equal(await refreshInatLife({ store, fetcher: async () => { called = true; } }), null);
  assert.equal(called, false);
});

test('a phone holding the old cached list keeps the owner username', () => {
  const store = memStore({ 'hf.inatLife.v1': JSON.stringify({ fetchedAt: 1, observations: [] }) });
  assert.equal(getInatUser(store), OWNER_INAT_USER);
  assert.ok(cachedInatLife(store));
  assert.equal(repoWalksFor({ 'walk-logs': [{ id: 'w' }] }, store).length, 1);
});

test('changing the username drops the old list and fetches the new user', async () => {
  const store = memStore({ 'hf.inatLife.v1': JSON.stringify({ fetchedAt: Date.now(), observations: [{}] }) });
  setInatUser('Mate_1', store);
  assert.equal(getInatUser(store), 'Mate_1');
  assert.equal(isOwner('Mate_1'), false);
  assert.equal(cachedInatLife(store), null);
  let url = '';
  const out = await refreshInatLife({ store, fetcher: async (u) => { url = u; return { ok: true, json: async () => ({ results: [] }) }; } });
  assert.match(url, /user_login=Mate_1&/);
  assert.equal(out.user, 'Mate_1');
  assert.ok(cachedInatLife(store));
});

test('each sighting keeps its country and not its list of places, and a name known is not asked for again', async () => {
  const store = memStore({ 'hf.inatUser.v1': 'someone' });
  const asked = [];
  const ob = (id, place_ids) => ({ id, observed_on: '2026-10-01', place_ids, taxon: { id, rank: 'species', name: `T ${id}`, ancestor_ids: [] } });
  const fetcher = async (u) => {
    asked.push(u);
    return { ok: true, json: async () => ({ results: u.includes('/places/') ? [{ id: 6967, name: 'Thailand', admin_level: 0 }] : [ob(1, [6744, 9]), ob(2, [6967, 12]), ob(3, [777]), ob(4, [])] }) };
  };
  const out = await refreshInatLife({ store, fetcher });
  assert.deepEqual(out.observations.map((o) => o.country), ['Australia', 'Thailand', '', undefined]);
  assert.ok(out.observations.every((o) => !('places' in o)));
  assert.match(asked[1], /places\/6967,12,777\?/);
  await refreshInatLife({ store, fetcher, force: true });
  assert.match(asked[3], /places\/777\?/);
});
