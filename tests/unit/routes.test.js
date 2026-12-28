import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAll, kmBetween } from '../../src/data.js';
import { loadSchemas, loadFiles } from './helpers.js';
import { driveMin, sydneyDst, timeLeft } from '../../src/gate-hours.js';
import { directionsUrl, pinUrl, routeMapUrl } from '../../src/google-maps.js';
import { metresToLine } from '../../src/nearest-trail.js';
import { stopTargets, orderedOptions, defaultOption, routeStats, habitatLine, profilePoints, speciesByZone, accessLine, stopSummary, gateWarning, outsideParking, accessLegLine, gateClock } from '../../src/spot-detail.js';

const schemas = loadSchemas();
const { data, issues } = checkAll(loadFiles('data'), schemas);

test('every route record passes its schema and belongs to a live spot', () => {
  assert.deepEqual(issues.filter((i) => i.dataset === 'routes'), []);
  const ids = new Set(data.spots.map((s) => s.id));
  for (const r of data.routes) assert.ok(ids.has(r.id), r.id);
});

test('a route record with no options says why', () => {
  // New spots may arrive before their routes; the spot view says so. This
  // only checks records that exist.
  for (const r of data.routes) assert.ok(r.options.length || r.notMapped, `${r.id}: no options and no notMapped reason`);
});

test('the list and the spot page show the same difficulty', () => {
  // Lists show the spot's level, its page shows the main walk's. If the
  // measured one is wrong, set "level" on that option in records/recipes too.
  const spots = new Map(data.spots.map((s) => [s.id, s]));
  const bad = data.routes.flatMap((r) => {
    const main = defaultOption(r);
    const level = spots.get(r.id).difficulty.level;
    return main && main.mode !== 'cruise' && main.level !== level ? [`${r.id}: list says ${level}, page says ${main.level}`] : [];
  });
  assert.deepEqual(bad, []);
});

test('walking routes start near their parking and stay near their spot', () => {
  const spots = new Map(data.spots.map((s) => [s.id, s]));
  for (const r of data.routes) {
    const spot = spots.get(r.id);
    for (const o of r.options) {
      // A walk that starts at a gate is reached by its access leg, which starts at the parking.
      const [lat, lng] = o.accessLeg ? o.accessLeg.path[0] : o.path[0];
      const park = o.parking || spot.parking;
      if (o.accessLeg) {
        const [elat, elng] = o.accessLeg.path[o.accessLeg.path.length - 1];
        assert.ok(kmBetween({ lat: elat, lng: elng }, { lat: o.path[0][0], lng: o.path[0][1] }) < 0.1, `${r.id}/${o.id}: access leg does not reach the walk`);
      }
      if (o.mode === 'walk') assert.ok(kmBetween({ lat, lng }, park) < 0.3, `${r.id}/${o.id} starts ${kmBetween({ lat, lng }, park).toFixed(2)} km from parking`);
      for (const [plat, plng] of o.path) {
        assert.ok(kmBetween({ lat: plat, lng: plng }, spot.location) < 12, `${r.id}/${o.id} wanders off`);
      }
    }
  }
});

test('route options are unique per spot and at most one per pick', () => {
  for (const r of data.routes) {
    const ids = r.options.map((o) => o.id);
    assert.equal(new Set(ids).size, ids.length, r.id);
    const picks = r.options.map((o) => o.pick);
    assert.equal(new Set(picks).size, picks.length, `${r.id} repeats a pick`);
  }
});

test('stops sit on the route and use a habitat zone', () => {
  for (const r of data.routes) {
    for (const o of r.options) {
      for (const st of o.stops || []) {
        // To the line itself, not its corners: a dead straight trail has corners far apart.
        const near = Math.min(...o.path.map((a, i) => {
          const b = o.path[i + 1] ?? a;
          const k = Math.cos((a[0] * Math.PI) / 180);
          const [dx, dy, px, py] = [(b[1] - a[1]) * k, b[0] - a[0], (st.at[1] - a[1]) * k, st.at[0] - a[0]];
          const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
          return kmBetween({ lat: a[0] + t * (b[0] - a[0]), lng: a[1] + t * (b[1] - a[1]) }, { lat: st.at[0], lng: st.at[1] });
        }));
        assert.ok(near < 0.2, `${r.id}/${o.id} stop ${st.n} is ${near.toFixed(2)} km off the route`);
      }
    }
  }
});

const route = {
  id: 'x',
  options: [
    { id: 'h', pick: 'habitat', mode: 'walk', lengthKm: 3.2, climbM: 65, steepestPct: 16, level: 'moderate', return: 'same-way', habitatMix: {}, profile: [] },
    { id: 'f', pick: 'flat', mode: 'walk', lengthKm: 2.5, climbM: 61, steepestPct: 17, level: 'moderate', return: 'same-way', habitatMix: { 'woodland-ridge': 72, 'wet-forest-gully': 26, none: 2 }, profile: [[0, 100], [500, 120]] },
    { id: 'm', pick: 'main', mode: 'walk', lengthKm: 3, climbM: 52, steepestPct: 16, level: 'moderate', return: 'same-way', habitatMix: {}, profile: [] },
    { id: 's', pick: 'short', mode: 'walk', lengthKm: 1, climbM: 12, steepestPct: 8, level: 'easy', return: 'same-way', habitatMix: {}, profile: [] }
  ]
};

test('options come herping route, short, main, long, flatter, and main opens first', () => {
  assert.deepEqual(orderedOptions(route).map((o) => o.id), ['h', 's', 'm', 'f']);
  assert.equal(defaultOption(route).id, 'm');
  assert.equal(defaultOption(null), null);
});

test('route stats: walk shows grade and search pace, cruise shows steepest', () => {
  assert.deepEqual(routeStats(route.options[2]).map((s) => s.value), ['3 km', '52 m', 'moderate', '~2.5 h']);
  const cruise = routeStats({ mode: 'cruise', lengthKm: 10.9, climbM: 243, steepestPct: 29, return: 'one-way' });
  assert.deepEqual(cruise.map((s) => s.label), ['one way', 'climb', 'slowly', 'steepest']);
});

test('habitat line drops slivers and sorts biggest first', () => {
  assert.deepEqual(habitatLine(route.options[1]).map((h) => h.zone), ['woodland-ridge', 'wet-forest-gully']);
});

test('profile mirrors an out-and-back route and fits the box', () => {
  const p = profilePoints(route.options[1], 100, 50);
  assert.equal(p.xy.length, 3);
  assert.equal(p.xy[2][0], 100);
  assert.equal(p.min, 100);
  assert.equal(p.max, 120);
  assert.equal(profilePoints(route.options[2], 100, 50), null);
});

test('directions link only carries the parking point', () => {
  assert.equal(directionsUrl({ lat: -33.7, lng: 151.1 }), 'https://www.google.com/maps/dir/?api=1&destination=-33.7,151.1&travelmode=driving');
});

test('every route opens Google Maps on its own ground, close enough to show its tracks', () => {
  assert.equal(pinUrl(-33.7000001, 151.1), 'https://www.google.com/maps/search/?api=1&query=-33.7,151.1');
  for (const r of data.routes) for (const o of r.options) {
    const url = new URL(routeMapUrl(o));
    const [lat, lng] = url.searchParams.get('center').split(',').map(Number);
    const zoom = Number(url.searchParams.get('zoom'));
    assert.ok(zoom >= (o.mode === 'cruise' ? 11 : 15) && zoom <= 17, `${r.id} ${o.id}: zoom ${zoom}`);
    // The line comes within the middle part of a phone's screen (340 dots wide).
    const metresPerDot = (40075016 * Math.cos((lat * Math.PI) / 180)) / (256 * 2 ** zoom);
    assert.ok(metresToLine([lat, lng], o.path) < 240 * metresPerDot, `${r.id} ${o.id}: the link misses the route`);
  }
});

test('species by zone lists night targets before dusk ones', () => {
  const spot = { zones: [{ name: 'Z', habitat: 'wet-forest-gully', targets: [
    { speciesId: 'a', group: 'dusk', likelihood: 'likely' },
    { speciesId: 'b', group: 'frogs', likelihood: 'occasional' },
    { speciesId: 'c', group: 'frogs', likelihood: 'likely' }] }] };
  const z = speciesByZone(spot, new Map([['c', { commonName: 'Cee', threatened: true }]]))[0];
  assert.deepEqual(z.species.map((s) => s.id), ['c', 'b', 'a']);
  assert.equal(z.night, 2);
  assert.equal(z.dusk, 1);
  assert.equal(z.species[0].threatened, true);
});

test('access line follows the access record', () => {
  const walk = { methods: ['trail'], route: { kind: 'walking-track' } };
  assert.match(accessLine(walk, { closure: 'none', nightWalkInLegal: true }), /legal at night/);
  assert.match(accessLine(walk, { closure: 'whole-park', nightWalkInLegal: false }), /no walk-ins/);
  const cruise = { methods: ['road-cruise'], route: { kind: 'public-road' } };
  assert.match(accessLine(cruise, { roadCruiseLegal: true }), /Road cruising legal/);
});

test('every walking route of 1 km or more has stops', () => {
  for (const r of data.routes) {
    for (const o of r.options) {
      if (o.mode === 'walk' && o.lengthKm >= 1) assert.ok((o.stops || []).length > 0, `${r.id}/${o.id} has no stops`);
    }
  }
});

test('stop targets: creek stops take frogs from any zone, rock stops their own zone, no dusk species', () => {
  const spot = { zones: [
    { name: 'Gully', habitat: 'wet-forest-gully', targets: [{ speciesId: 'frog1', group: 'frogs', likelihood: 'possible' }, { speciesId: 'rbbs', group: 'dusk', likelihood: 'likely' }] },
    { name: 'Rock', habitat: 'heath-rock', targets: [{ speciesId: 'gecko1', group: 'geckos', likelihood: 'likely' }] }] };
  const names = new Map([['frog1', { commonName: 'Frog One' }], ['gecko1', { commonName: 'Gecko One' }]]);
  assert.deepEqual(stopTargets(spot, { kind: 'crossing', habitat: 'wetland-creek' }, names).map((t) => t.name), ['Frog One']);
  assert.deepEqual(stopTargets(spot, { kind: 'rock', habitat: 'heath-rock' }, names).map((t) => t.name), ['Gecko One']);
  assert.deepEqual(stopTargets(spot, { kind: 'note', habitat: 'heath-rock' }, names), []);
});

test('stopSummary counts stops by kind and skips notes', () => {
  const stops = [{ kind: 'rock' }, { kind: 'crossing' }, { kind: 'rock' }, { kind: 'note' }, { kind: 'waterfall' }];
  assert.equal(stopSummary(stops), '1 creek crossing, 1 waterfall, 2 rock walls');
  assert.equal(stopSummary([{ kind: 'note' }]), '');
  assert.equal(stopSummary(undefined), '');
});

test('gate warning: vehicle gate vs whole park, right time for the season', () => {
  const hours = { daylightSaving: { open: '06:00', close: '20:30' }, standard: { open: '06:00', close: '18:00' } };
  const summer = new Date('2027-01-10T08:00:00Z');
  const winter = new Date('2027-07-10T08:00:00Z');
  assert.equal(sydneyDst(summer), true);
  assert.equal(sydneyDst(winter), false);
  assert.equal(gateClock('20:30'), '8:30pm');
  assert.equal(gateClock('06:00'), '6am');
  const cruise = { methods: ['road-cruise'], route: { kind: 'public-road' } };
  const walk = { methods: ['trail'], route: { kind: 'walking-track' } };
  const gate = { closure: 'vehicle-gate', hours, roadCruiseLegal: true };
  const g = gateWarning(cruise, gate, summer);
  assert.equal(g.kind, 'vehicle-gate');
  assert.match(g.title, /8:30pm to 6am/);
  assert.match(g.text, /standard time it is 6pm to 6am/);
  assert.match(gateWarning(cruise, gate, winter).title, /6pm to 6am/);
  assert.equal(g.level, 'warn');
  // Walks get the smaller yellow note, never the red warning.
  const wg = gateWarning(walk, gate, summer);
  assert.equal(wg.level, 'note');
  assert.match(wg.title, /Vehicle gate locks at 8:30pm/);
  assert.match(wg.text, /Walking in is legal: after that, park outside the gate/);
  const park = gateWarning(walk, { closure: 'whole-park', npwsPark: 'Made-up National Park', hours, roadCruiseLegal: false }, summer);
  assert.equal(park.kind, 'whole-park');
  assert.equal(park.level, 'note');
  assert.match(park.text, /NPWS says entering after close is an offence/);
  assert.equal(gateWarning(cruise, { closure: 'whole-park', hours, roadCruiseLegal: false }, summer).level, 'warn');
  assert.equal(gateWarning(walk, { closure: 'none', hours: { daylightSaving: null, standard: null } }, summer), null);
  assert.doesNotMatch(gateWarning(walk, { closure: 'whole-park', hours }, summer).text, /NPWS/, 'a council reserve is not National Parks');
  const only = gateWarning({ ...cruise, openHoursOnly: { reason: 'vehicle-gate', outByMinutes: 15 } }, gate, summer);
  assert.match(only.text, /be out by 8:15pm/);
});

test('a road behind a gate stays on while one drive still fits before the gate shuts', () => {
  const spot = { openHoursOnly: { outByMinutes: 15 } };
  const access = { hours: { daylightSaving: { open: '06:00', close: '20:30' }, standard: { open: '06:00', close: '18:00' } } };
  const route = { options: [{ mode: 'cruise', return: 'same-way', lengthKm: 5, path: [[0, 0], [1, 1]] }] };
  assert.equal(driveMin(route), 24);
  const left = (iso) => timeLeft(spot, access, route, new Date(iso));
  assert.deepEqual(left('2027-01-10T18:10:00+11:00'), { startMin: 1080, endMin: 1215 });
  assert.ok(left('2027-01-10T19:51:00+11:00'));
  assert.equal(left('2027-01-10T19:52:00+11:00'), null);
  assert.ok(left('2027-07-10T17:21:00+10:00'));
  assert.equal(left('2027-07-10T17:22:00+10:00'), null);
  assert.equal(timeLeft({}, access, route, new Date('2027-01-10T12:00:00+11:00')), null);
});

test('parking behind a gate: the note says the car must be out and gives the parking outside', () => {
  const hours = { daylightSaving: { open: '06:00', close: '20:30' }, standard: { open: '06:00', close: '18:00' } };
  const gate = { closure: 'vehicle-gate', hours };
  const base = { accessId: 'made-up-gate', methods: ['trail'], route: { kind: 'walking-track' } };
  const inside = { ...base, id: 'in', parking: { name: 'Inner', lat: -33.6, lng: 151.2, insideGate: true } };
  const near = { ...base, id: 'near', parking: { name: 'Outer', lat: -33.63, lng: 151.2 } };
  const far = { ...base, id: 'far', parking: { name: 'Far', lat: -33.7, lng: 151.2 } };
  const other = { ...base, id: 'other', accessId: 'another', parking: { name: 'Wrong park', lat: -33.601, lng: 151.2 } };
  const out = outsideParking(inside, [inside, far, near, other]);
  assert.equal(out.parking.name, 'Outer');
  assert.equal(out.km, 3.3);
  assert.equal(outsideParking(near, [inside, near]), null);
  // A built walk in (the dotted line) wins over the straight line.
  const walked = outsideParking(inside, [inside, near], { afterGate: { parking: { name: 'Built', lat: 1, lng: 2 }, lengthKm: 5.3, path: [[1, 2], [3, 4]] } });
  assert.equal(walked.km, 5.3);
  assert.equal(walked.walked, true);
  assert.equal(walked.unconfirmed, false);
  const g = gateWarning(inside, gate, new Date('2027-01-10T08:00:00Z'), out);
  assert.equal(g.level, 'note');
  assert.match(g.text, /car must be out before 8:30pm/);
  assert.match(gateWarning(inside, gate, new Date('2027-01-10T08:00:00Z'), walked).text, /park at Built and walk in, 5\.3 km each way along the dotted line/);
  assert.match(g.text, /park at Outer and walk in, at least 3\.3 km each way/);
});

test('every spot whose parking is described as inside a gate carries the insideGate field', () => {
  const spots = data.spots;
  for (const s of spots) {
    const text = `${s.parking.name}. ${s.parking.note || ''}`;
    if (!s.openHoursOnly && /inside the (\w+ ){0,3}gate/i.test(text)) {
      assert.equal(s.parking.insideGate, true, `${s.id}: parking.insideGate missing`);
      // Lucas, 28 Dec: a gate that can lock the car in is no reason to leave a walk out. With no
      // legal parking outside, the gate warning at the top of the page (nightGate locks) carries it.
      if (s.parking.nightGate?.status !== 'locks') assert.ok(outsideParking(s, spots, data.routes.find((r) => r.id === s.id)), `${s.id}: no parking outside the gate in the data`);
    }
  }
});

test('a place to stop and look is published, sits beside a walk, and is never a target', () => {
  const sites = data.routes.flatMap((r) => r.options.flatMap((o) => (o.stops || []).filter((st) => st.kind === 'site').map((st) => ({ ...st, id: r.id }))));
  assert.ok(sites.length, 'some walks pass one');
  for (const st of sites) {
    assert.match(st.source?.url ?? '', /^https:\/\/(www\.nationalparks\.nsw\.gov\.au|[\w.-]+\.nsw\.gov\.au|www\.parks\.vic\.gov\.au|parks\.qld\.gov\.au|www\.parks\.sa\.gov\.au|visitcanberra\.com\.au)\//, `${st.id}: only sites National Parks (NSW, Queensland or SA), Parks Victoria, a council or the ACT Government publishes for visitors`);
    assert.match(st.text, /never touch/i, `${st.id}: says not to touch`);
    assert.deepEqual(stopTargets({ zones: [{ habitat: st.habitat, targets: [{ speciesId: 'diamond-python', group: 'snakes', likelihood: 'likely' }] }] }, st, 'night'), []);
  }
});

test('access leg line names the open road and says it is not part of the walk', () => {
  const t = accessLegLine({ lengthKm: 0.41, openRoadM: 360, roads: ['General San Martin Drive'], path: [[1, 2]] }, { name: 'Pull-off' });
  assert.match(t, /0\.41 km from Pull-off/);
  assert.match(t, /not part of the walk/);
  assert.match(t, /360 m of it is on General San Martin Drive, open to traffic/);
  assert.equal(accessLegLine(null), '');
});

test('no walk follows a road open to night traffic: only the West Head Rd stretch behind the gate', () => {
  const r = data.routes.find((x) => x.id === 'west-head-rd-night-walk');
  assert.ok(r, 'night walk has routes');
  for (const o of r.options) {
    // Every walk starts at the gate (north of the Liberator General San Martin Dr junction), never at Duckholes.
    assert.ok(o.path[0][0] > -33.655, `${o.id} starts on the open road below the gate`);
    for (const st of o.stops || []) assert.ok(st.at[0] > -33.655, `${o.id} stop ${st.n} is on the open road`);
    assert.ok(o.accessLeg && o.accessLeg.openRoadM > 0, `${o.id} access leg must carry its open-road metres`);
  }
});

test('cruise routes get walk stops where a walk parks on the road, in driving order', async () => {
  const { withWalkStops } = await import('../../src/cruise-stops.js');
  const cruise = { id: 'c', methods: ['road-cruise'] };
  const near = { id: 'w1', name: 'Near Walk', methods: ['trail'], parking: { name: 'Car park', lat: -33.0, lng: 151.0021 }, walkInKm: 2 };
  const far = { id: 'w2', name: 'Far Walk', methods: ['trail'], parking: { name: 'Far park', lat: -33.05, lng: 151.0 } };
    const route = { id: 'c', options: [{ id: 'road', mode: 'cruise', path: [[-33, 151], [-33, 151.002], [-33, 151.004], [-33, 151.006]], stops: [{ n: 1, at: [-33, 151.005], kind: 'crossing', title: 'Creek' }] }] };
  const out = withWalkStops(route, cruise, [near, far]);
  const stops = out.options[0].stops;
  assert.deepEqual(stops.map((s) => [s.n, s.kind]), [[1, 'walk'], [2, 'crossing']]);
  assert.equal(stops[0].walkId, 'w1');
  assert.match(stops[0].text, /Park at Car park \(beside the road\)/);
  assert.equal(route.options[0].stops.length, 1, 'input left alone');
  // The real Bobbin Head cruise passes the Gibberagong Track parking.
  const r = data.routes.find((x) => x.id === 'bobbin-head-roads-night-cruise');
  const s = data.spots.find((x) => x.id === r.id);
  const real = withWalkStops(r, s, data.spots);
  assert.ok(real.options.some((o) => (o.stops || []).some((st) => st.walkId === 'gibberagong-track-bobbin-head')));
});
