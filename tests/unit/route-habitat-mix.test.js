// A walk's habitat mix feeds its score. Routes built before their area's habitat
// map say "none" all the way, which scores real bush as if it were cleared
// (77 far spots had this until 28 Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The finished map really has no habitat colour along these.
const BLANK = new Set(['tailby-forest-track', 'victoria-park-boardwalk', 'walk-on-water-ukerebagh', 'warrie-forest-track', 'warrie-forest-track-2', 'warrie-forest-track-3', 'forbes-rd-track', 'upper-pappinbarra-bush-track-4', 'reids-rd-track', 'cpt-76-2-trail', 'pipers-creek-rd-track', 'bakers-trail', 'comboyne-forest-track', 
  // Native woodland near Kyeamba, seen on the aerial photo, that the map leaves out.
  'kyeamba-bush-track-3', 'tumbarumba-rd-track-kyeamba',
  // Woodland and restored wetland at Mookerawa, Mudgee and a town common, seen on the aerial photo, that the map leaves out.
  'bulls-ground-forest-track', 'common-park', 'mookerawa-state-recreation-area', 'putta-bucca-wetlands',
  // Native forest in and beside Carrai and Capoompeta National Parks, seen on the aerial photo, that the map leaves out.
  'cochrane-fire-trail', 'warrick-road-carrai', 'coxs-road-trail',
  // Forest of Chambigne Nature Reserve, and at Elrington, Monivae and Hawks Nest, seen on the aerial photo.
  'rockview-road-trail', 'elrington-bush-track', 'dolomite-rd-track-monivae', 'mungo-brush-rd-track-hawks-nest',
  // Forest at the edge of Cooperabung and Bago country, seen on the aerial photo.
  'forest-range-road-trail',
  // Forest at Falls Creek and Penrose, seen on the aerial photo.
  'sinclair-rd-track-falls-creek', 'victoria-st-track-penrose',
  // Native forest at Hazelgrove, seen on the aerial photo, that the map leaves out.
  'town-view-rd-track-hazelgrove',
  // A road along the edge of Pilliga forest, seen on the aerial photo: the map's forest starts just past its edge.
  'keigha-rd',
  'ration-point-turon-river-sofala', 'government-road-track-bargo', 'castlereagh-reserve-church-street', 'ferntree-gully-rylstone',
  'long-point-road-night-cruise', 'ophir-reserve-track', 'putta-bucca-wetlands-mudgee',
  // Paperbark forest on land beside the park that the map leaves out.
  'keatings-lagoon-walk',
  // A cleared road reserve between forest, on the edge of Wollemi.
  'cerones-trail',
  // Forest on private and Crown land the map leaves out.
  'lawsons-long-alley',
  // Bidjigal Reserve's western side: council bushland the map leaves out.
  'bidjigal-reserve-baulkham-hills',
  // Council reserves in western Sydney the map leaves out.
  'morreau-reserve', 'morreau-reserve-church-st', 'nurragingy-reserve', 'nurragingy-reserve-doonside',
  'western-sydney-parklands-track',
  // Forest around Mount Tomah, Bell and Clarence the state map leaves out.
  'mount-tomah-forest-track', 'sandham-rd-track-bell', 'donald-rd-track-clarence', 'chifley-rd-track-dargan',
  // Heath above Killcare Heights the map leaves out.
  'baden-st-track-killcare-heights',
  // The botanic garden and Palm Grove, which the map leaves out.
  'mount-annan-garden-woodland-loop', 'palm-grove-landcare-track', 'palm-grove-highway-track',
  // A reed swamp by the Hawkesbury the map leaves out.
  'river-rd-swamp-track-leets-vale',
  // Bush at Hill Top and beside Wirrimbirra Road the state map leaves out.
  'wilson-drive-track', 'wirrimbirra-road',
  // Rainforest by Centre Ridge Road and open shrubland in Tarawi the state map leaves out.
  'centre-ridge-rd-track', 'tarawi-rd-track',
  // Forest at Sassafras, Dondingalong, Maroota, Attunga and the edge of Matong State Forest, seen on the aerial photo.
  'ettrema-tops-trail', 'hassells-road', 'roberts-road-trail-track', 'inlet-road-track', 'matong-bush-track-5',
  // Cattle leases and other private land either side: never coloured.
  'iron-knob-road-cruise', 'point-lowly-road-cruise', 'william-creek-road-cruise']);

test('every route has the habitat along it filled in', () => {
  const { routes } = JSON.parse(readFileSync('data/routes.json', 'utf8'));
  const empty = routes.filter((r) => !BLANK.has(r.id) && r.options.every((o) => (o.habitatMix?.none ?? 0) === 100)).map((r) => r.id);
  assert.deepEqual(empty, [], 'run scripts/routes/mix.py with the habitat map (or tiles built locally) unpacked');
});
